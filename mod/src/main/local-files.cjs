'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { MAX_LOCAL_FILES } = require('../shared/schema.cjs');
const { readLegacyValue } = require('./legacy-data.cjs');
const { sameFileContent } = require('./dedupe.cjs');

const LIMIT = MAX_LOCAL_FILES;
const ANIMATED_IMAGE = /\.(gif|apng)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|apng|tiff?)$/i;
const VIDEO = /\.(mp4|m4v|webm|mov|mkv|avi|wmv|flv|ts|m2ts|3gp|ogv)$/i;

const mediaKind = (file) => {
    if (typeof file !== 'string') return null;
    if (VIDEO.test(file)) return 'video';
    if (ANIMATED_IMAGE.test(file)) return 'animated-image';
    if (IMAGE.test(file)) return 'image';
    return null;
};

const pathKey = (file) => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));
const localId = (file) => `local-${crypto.createHash('sha256').update(pathKey(file)).digest('hex').slice(0, 24)}`;
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico', 'apng', 'tif', 'tiff'];
const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'ts', 'm2ts', '3gp', 'ogv'];
const mediaFilters = (kind) => [{
    name: '图片与视频',
    extensions: kind === 'image' ? IMAGE_EXTENSIONS : kind === 'video' ? VIDEO_EXTENSIONS : [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS],
}];

/**
 * Safely resolve a relative path inside an authorized root directory.
 * Rejects path traversal (`..`), absolute paths, null bytes, and symlink escapes (T-10).
 */
const safeResolveInside = async (rootDir, relPath) => {
    if (typeof rootDir !== 'string' || typeof relPath !== 'string') return null;
    if (!rootDir || relPath.includes('\0')) return null;
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) return null;
    const parts = cleaned.split('/');
    if (parts.some((segment) => segment === '..')) return null;

    let realRoot;
    let realTarget;
    try {
        realRoot = await fs.promises.realpath(rootDir);
        const candidate = path.resolve(realRoot, cleaned);
        realTarget = await fs.promises.realpath(candidate);
    } catch {
        return null;
    }

    const rootNorm = pathKey(realRoot);
    const targetNorm = pathKey(realTarget);
    const prefix = rootNorm.endsWith(path.sep) ? rootNorm : `${rootNorm}${path.sep}`;
    if (targetNorm !== rootNorm && !targetNorm.startsWith(prefix)) return null;
    return realTarget;
};

const registeredSteamRoots = async () => {
    if (process.platform !== 'win32') return [];
    const queries = [
        ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
        ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
    ];
    return (await Promise.all(queries.map(([key, value]) => new Promise((resolve) => {
        execFile('reg.exe', ['query', key, '/v', value], { windowsHide: true, timeout: 2000, maxBuffer: 65536 }, (error, stdout) => {
            const match = !error && /REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i.exec(stdout);
            resolve(match ? match[1].trim() : null);
        });
    })))).filter(Boolean);
};

// Read current WE local imports and active playlists; do not crawl account history.
const engineFiles = (config) => {
    const files = new Set();
    let desktopFile = null;
    const accounts = [config, ...Object.values(config || {})];
    for (const account of accounts) {
        const general = account && typeof account === 'object' ? account.general : null;
        if (!general || typeof general !== 'object') continue;
        for (const file of Array.isArray(general.localfiles) ? general.localfiles : []) {
            if (typeof file === 'string' && path.isAbsolute(file)) files.add(path.resolve(file));
        }
        for (const monitor of Object.values(general.wallpaperconfig?.selectedwallpapers || {})) {
            if (!monitor || typeof monitor !== 'object') continue;
            if (typeof monitor.file === 'string' && path.isAbsolute(monitor.file)) {
                desktopFile ||= path.resolve(monitor.file);
                files.add(path.resolve(monitor.file));
            }
            for (const file of Array.isArray(monitor.playlist?.items) ? monitor.playlist.items : []) {
                if (typeof file === 'string' && path.isAbsolute(file)) files.add(path.resolve(file));
            }
        }
    }
    return { files: [...files], desktopFile };
};

const mediaItem = async (file, source = 'custom') => {
    const kind = mediaKind(file);
    if (!kind) return null;
    let resolved;
    let stat;
    try {
        resolved = await fs.promises.realpath(file);
        stat = await fs.promises.stat(resolved);
        if (!stat.isFile()) return null;
    } catch {
        return null;
    }
    const isImage = kind === 'image' || kind === 'animated-image';
    return {
        id: localId(resolved),
        title: path.basename(resolved, path.extname(resolved)),
        kind,
        origin: 'local',
        live: kind === 'video' ? 'video' : null,
        source,
        workshopId: null,
        file: path.basename(resolved),
        preview: isImage ? path.basename(resolved) : null,
        absFile: resolved,
        absPreview: isImage ? resolved : null,
        dir: path.dirname(resolved),
        tags: [],
        singleFile: true,
        status: 'ready',
        sizeBytes: stat.size,
        createdAt: Math.round(stat.mtimeMs || Date.now()),
    };
};

const collectFolder = async (folder, { maxDepth = 16, limit = LIMIT } = {}) => {
    const pending = [{ dir: folder, depth: 0 }];
    const files = [];
    let visited = 0;
    while (pending.length && files.length < limit && visited < limit) {
        const { dir, depth } = pending.shift();
        visited += 1;
        let entries;
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            if (entry.isSymbolicLink()) continue;
            const file = path.join(dir, entry.name);
            if (entry.isFile() && mediaKind(file)) {
                files.push(file);
            } else if (entry.isDirectory() && depth < maxDepth) {
                pending.push({ dir: file, depth: depth + 1 });
            }
            if (files.length >= limit) break;
        }
    }
    return { files, truncated: pending.length > 0 || files.length >= limit };
};

const createLocalFiles = (api, { filesPath = null } = {}) => {
    let storeFile = filesPath;
    if (!storeFile && api && api.storage && api.storage.paths) {
        try {
            const dir = api.storage.paths.data;
            if (typeof dir === 'string' && dir) storeFile = path.join(dir, 'local-files.json');
        } catch {
            storeFile = null;
        }
    }

    let rows = null;
    let loading = null;
    let busy = false;
    let writes = Promise.resolve();

    const readJsonArraySafe = async (target) => {
        try {
            const text = await fs.promises.readFile(target, 'utf8');
            const parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
            return Array.isArray(parsed) ? parsed : null;
        } catch {
            return null;
        }
    };

    const readRows = async () => {
        if (storeFile) {
            const primary = await readJsonArraySafe(storeFile);
            if (primary) return { value: primary };
            const backup = await readJsonArraySafe(`${storeFile}.bak`);
            if (backup) return { value: backup, migrate: true };
        }
        if (api && api.storage && typeof api.storage.get === 'function') {
            try {
                const value = await api.storage.get('batch-files-v1');
                if (Array.isArray(value)) return { value };
            } catch {}
        }
        const legacy = await readLegacyValue(api, 'local-files.json', 'batch-files-v1');
        return { value: legacy || [], migrate: Boolean(legacy) };
    };

    const writeRows = async (next) => {
        if (storeFile) {
            await fs.promises.mkdir(path.dirname(storeFile), { recursive: true });
            const tmp = `${storeFile}.${crypto.randomUUID()}.tmp`;
            const bak = `${storeFile}.bak`;
            try {
                await fs.promises.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
                if (await readJsonArraySafe(storeFile)) {
                    await fs.promises.copyFile(storeFile, bak).catch(() => {});
                }
                await fs.promises.rename(tmp, storeFile);
            } finally {
                await fs.promises.unlink(tmp).catch(() => {});
            }
            return;
        }
        if (api && api.storage && typeof api.storage.set === 'function') {
            await api.storage.set('batch-files-v1', next);
        }
    };

    const load = async () => {
        if (rows) return rows;
        loading ||= readRows()
            .then(async ({ value, migrate }) => {
                const ids = new Set();
                const paths = new Set();
                const entries = [];
                for (const row of value) {
                    if (entries.length >= LIMIT) break;
                    if (typeof row?.path !== 'string' || !path.isAbsolute(row.path) || !mediaKind(row.path)) continue;
                    const key = pathKey(row.path);
                    const id = /^local-[a-f0-9]{24}$/.test(row.id) ? row.id : localId(row.path);
                    if (paths.has(key) || ids.has(id)) continue;
                    ids.add(id);
                    paths.add(key);
                    entries.push({ path: row.path, id });
                }
                if (migrate) await writeRows(entries);
                rows = entries;
                return rows;
            })
            .finally(() => { loading = null; });
        return loading;
    };

    const readItem = async (row) => {
        const item = await mediaItem(row.path);
        if (item && pathKey(row.path) === pathKey(item.absFile)) {
            return { ...item, id: row.id, assetVersion: `${item.id}-${item.createdAt}-${item.sizeBytes}` };
        }
        return {
            id: row.id, title: path.basename(row.path, path.extname(row.path)), file: path.basename(row.path),
            kind: mediaKind(row.path), origin: 'local', source: 'custom', status: 'missing',
        };
    };
    const items = async () => {
        const stored = await load();
        const result = [];
        for (let i = 0; i < stored.length; i += 32) {
            result.push(...await Promise.all(stored.slice(i, i + 32).map(readItem)));
        }
        return result;
    };

    const updateRows = (change) => {
        const task = writes.then(async () => {
            const { next, result } = await change(await load());
            if (next) {
                await writeRows(next);
                rows = next;
            }
            return result;
        });
        writes = task.catch(() => {});
        return task;
    };

    const remember = (files, { conflictResolution = 'skip', onNameConflict = null, externalPaths = null } = {}) => updateRows(async (stored) => {
        const known = new Map(stored.map((row) => [pathKey(row.path), row.id]));
        const externalSet = externalPaths instanceof Set ? externalPaths : null;
        const knownByName = new Map();
        for (const row of stored) {
            const base = path.basename(row.path).toLowerCase();
            if (!knownByName.has(base)) knownByName.set(base, row);
        }
        const ids = new Set(known.values());
        let added = 0;
        let replaced = 0;
        let skippedConflicts = 0;
        let duplicates = 0;
        let skipped = 0;
        let firstId = null;
        const next = [...stored];
        const nameConflicts = [];

        for (const file of files) {
            const item = await mediaItem(file, 'custom');
            if (!item) { skipped += 1; continue; }
            const key = pathKey(item.absFile);
            if (known.has(key)) {
                firstId ||= known.get(key);
                duplicates += 1;
                continue;
            }
            if (externalSet && externalSet.has(key)) {
                duplicates += 1;
                continue;
            }
            const base = path.basename(item.absFile).toLowerCase();
            const sameNameRow = knownByName.get(base);
            if (sameNameRow) {
                const identical = await sameFileContent(item.absFile, sameNameRow.path);
                if (identical) {
                    firstId ||= sameNameRow.id;
                    duplicates += 1;
                    continue;
                }
                nameConflicts.push({ incoming: item, existing: sameNameRow });
                continue;
            }
            if (next.length >= LIMIT) { skipped += 1; continue; }
            const id = ids.has(item.id) ? `local-${crypto.randomBytes(12).toString('hex')}` : item.id;
            ids.add(id);
            known.set(key, id);
            knownByName.set(base, { path: item.absFile, id });
            firstId ||= id;
            next.push({ path: item.absFile, id });
            added += 1;
        }

        if (nameConflicts.length > 0) {
            let decision = conflictResolution;
            if (typeof onNameConflict === 'function') {
                try {
                    const asked = await onNameConflict(nameConflicts);
                    if (asked === 'replace' || asked === 'keep' || asked === 'skip') decision = asked;
                    else decision = 'skip';
                } catch {
                    decision = 'skip';
                }
            }
            if (decision === 'replace') {
                for (const { incoming, existing } of nameConflicts) {
                    const key = pathKey(incoming.absFile);
                    if (known.has(key)) { duplicates += 1; continue; }
                    const idx = next.findIndex((row) => row.id === existing.id);
                    if (idx >= 0) {
                        known.delete(pathKey(next[idx].path));
                        next[idx] = { id: existing.id, path: incoming.absFile };
                        known.set(key, existing.id);
                        knownByName.set(path.basename(incoming.absFile).toLowerCase(), next[idx]);
                        firstId ||= existing.id;
                        replaced += 1;
                    }
                }
            } else if (decision === 'keep') {
                for (const { incoming } of nameConflicts) {
                    const key = pathKey(incoming.absFile);
                    if (known.has(key)) { duplicates += 1; continue; }
                    if (next.length >= LIMIT) { skipped += 1; continue; }
                    const id = ids.has(incoming.id) ? `local-${crypto.randomBytes(12).toString('hex')}` : incoming.id;
                    ids.add(id);
                    known.set(key, id);
                    firstId ||= id;
                    next.push({ path: incoming.absFile, id });
                    added += 1;
                }
            } else {
                skippedConflicts = nameConflicts.length;
            }
        }

        const changed = added > 0 || replaced > 0;
        return {
            next: changed ? next : null,
            result: { added, replaced, skippedConflicts, duplicates, skipped, total: next.length, firstId },
        };
    });

    // Folia 0.8.x api.dialog only exposes single-file pickFile(); multiSelections
    // and openDirectory still require Electron's dialog.showOpenDialog.
    const chooseFiles = async (spec) => {
        if (busy) throw new Error('已有文件选择窗口打开');
        busy = true;
        try {
            const { dialog, BrowserWindow } = require('electron');
            const parent = BrowserWindow.getFocusedWindow()
                || BrowserWindow.getAllWindows().find((win) => !win.isDestroyed() && win.isVisible());
            const chosen = parent ? await dialog.showOpenDialog(parent, spec) : await dialog.showOpenDialog(spec);
            return chosen.canceled ? [] : (chosen.filePaths || []);
        } finally {
            busy = false;
        }
    };

    const promptNameConflict = async (conflicts) => {
        try {
            const { dialog, BrowserWindow } = require('electron');
            const parent = BrowserWindow.getFocusedWindow()
                || BrowserWindow.getAllWindows().find((win) => !win.isDestroyed() && win.isVisible());
            const previewNames = conflicts.slice(0, 8).map((c) => `• ${path.basename(c.incoming.absFile)}`);
            if (conflicts.length > 8) previewNames.push(`…以及其余 ${conflicts.length - 8} 个文件`);
            const spec = {
                type: 'question',
                title: '发现同名壁纸',
                message: `发现 ${conflicts.length} 个与已有壁纸同名但内容不同的文件，是否替换？`,
                detail: `${previewNames.join('\n')}\n\n默认「不替换」将跳过这些同名文件；「全部替换」会更新路径并保留原有评分、收藏与绑定。`,
                buttons: ['不替换（默认）', '全部替换', '同时保留'],
                defaultId: 0,
                cancelId: 0,
            };
            const res = parent ? await dialog.showMessageBox(parent, spec) : await dialog.showMessageBox(spec);
            if (res?.response === 1) return 'replace';
            if (res?.response === 2) return 'keep';
            return 'skip';
        } catch {
            return 'skip';
        }
    };

    const pick = async (options = {}) => {
        const folder = options.folder === true;
        const files = await chooseFiles({
            title: folder ? '选择壁纸文件夹（包含子文件夹）' : '批量选择壁纸',
            properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
            ...(folder ? {} : { filters: mediaFilters(options.kind) }),
        });
        if (!files.length) return { canceled: true };
        const batch = folder ? await collectFolder(files[0]) : { files, truncated: false };
        return {
            ...await remember(batch.files, {
                onNameConflict: promptNameConflict,
                externalPaths: options.externalPaths || null,
            }),
            truncated: batch.truncated,
            folderPath: folder ? files[0] : null,
        };
    };

    const relink = (id, file) => updateRows(async (stored) => {
        const previous = stored.find((row) => row.id === id);
        if (!previous) return { result: false };
        const replacement = await mediaItem(file);
        if (!replacement) throw new Error('替换文件不可用，或格式不受支持');
        if ((mediaKind(previous.path) === 'video') !== (replacement.kind === 'video')) {
            throw new Error('请选择同类型的图片或视频');
        }
        if (stored.some((row) => row.id !== id && pathKey(row.path) === pathKey(replacement.absFile))) {
            throw new Error('该文件已作为另一项壁纸导入');
        }
        const next = stored.map((row) => row.id === id ? { id, path: replacement.absFile } : row);
        return { next, result: true };
    });

    const pickReplacement = async (id) => {
        const row = (await load()).find((entry) => entry.id === id);
        if (!row) return { relinked: false };
        const filters = mediaFilters(mediaKind(row.path) === 'video' ? 'video' : 'image');
        let file = null;
        if (typeof api?.dialog?.pickFile === 'function') {
            if (busy) throw new Error('已有文件选择窗口打开');
            busy = true;
            try {
                file = await api.dialog.pickFile({ filters });
            } finally {
                busy = false;
            }
        } else {
            const files = await chooseFiles({
                title: '重新定位壁纸文件',
                properties: ['openFile'],
                filters,
            });
            file = files[0] || null;
        }
        if (!file) return { canceled: true };
        return { relinked: await relink(id, file) };
    };

    const remove = (id) => updateRows((stored) => {
        const next = stored.filter((row) => row.id !== id);
        const removed = next.length < stored.length;
        return { next: removed ? next : null, result: removed };
    });

    const removeBatch = (ids) => updateRows((stored) => {
        const target = new Set(Array.isArray(ids) ? ids : []);
        const removedIds = [];
        const next = stored.filter((row) => {
            if (!target.has(row.id)) return true;
            removedIds.push(row.id);
            return false;
        });
        return { next: removedIds.length ? next : null, result: { removed: removedIds.length, removedIds, remaining: next.length } };
    });

    const pruneMissing = () => updateRows(async (stored) => {
        const kept = [];
        const removedIds = [];
        for (const row of stored) {
            const exists = await fs.promises.stat(row.path).then(
                (stat) => stat.isFile(),
                (error) => error.code !== 'ENOENT' && error.code !== 'ENOTDIR',
            );
            if (exists) kept.push(row);
            else removedIds.push(row.id);
        }
        return { next: removedIds.length ? kept : null, result: { removed: removedIds.length, removedIds, remaining: kept.length } };
    });

    const clearAll = () => updateRows(() => ({ next: [] }));

    return { items, remember, pick, chooseFiles, pickReplacement, relink, remove, removeBatch, pruneMissing, clearAll };
};

module.exports = {
    LIMIT,
    mediaKind,
    pathKey,
    safeResolveInside,
    registeredSteamRoots,
    engineFiles,
    mediaItem,
    collectFolder,
    createLocalFiles,
};
