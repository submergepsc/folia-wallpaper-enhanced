'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const seed = require('../data/r2-gallery-seed.json');
const { normalizeString } = require('../../shared/schema.cjs');
const { fetchGallery, importProject, preview, validPath } = require('../gallery-importer.cjs');

const DEFAULT_ID = 'r2-default';
const defaults = { enabled: true, mediaMode: 'video-only', videoQuality: 'hd', cachePolicy: 'auto-lru' };
const builtin = {
    ...defaults, id: DEFAULT_ID, name: '精选云端壁纸库', importKind: 'builtin',
    siteOrigin: 'https://wallpaper.submergepsc.asia', mediaOrigin: seed.mediaOrigin,
};
const entriesOf = (source) => source.entries || (source.id === DEFAULT_ID ? seed.entries : []);
const prefix = (source) => 'r2:' + source.id + ':';

function options(input = {}) {
    const patch = {};
    if (typeof input.enabled === 'boolean') patch.enabled = input.enabled;
    if (normalizeString(input.name, 80)) patch.name = normalizeString(input.name, 80);
    if (['video-only', 'image-only', 'auto'].includes(input.mediaMode)) patch.mediaMode = input.mediaMode;
    if (['hd', 'lite'].includes(input.videoQuality)) patch.videoQuality = input.videoQuality;
    if (['thumbs-only', 'auto-lru'].includes(input.cachePolicy)) patch.cachePolicy = input.cachePolicy;
    return patch;
}

function variant(source, entry) {
    if (source.mediaMode !== 'image-only') {
        if (entry.video && (source.videoQuality === 'hd' || !entry.previewVideo)) return 'video';
        if (entry.previewVideo) return 'preview-video';
    }
    if (source.mediaMode !== 'video-only' && entry.image) return 'image';
    return null;
}

function describe(source) {
    const { entries, projectDir, localThumbsDir, ...info } = source;
    const items = entriesOf(source);
    return { ...info, itemCount: items.length, videoCount: items.filter((e) => e.video || e.previewVideo).length };
}

function assetFor(source, entry, role, requested) {
    const selected = variant(source, entry);
    if (!selected || !source.enabled) return null;
    if (role === 'thumb') {
        if (!entry.cover || !validPath(entry.cover) || !entry.cover.startsWith('assets/thumbs/')) return null;
        return {
            role, sourceId: source.id, path: entry.cover, bytes: 0,
            localRoot: source.localThumbsDir && source.projectDir,
            url: source.siteOrigin ? new URL(entry.cover, source.siteOrigin).href : null,
        };
    }
    if (role === 'media' && selected !== requested) return null;
    if (role === 'preview' && selected === 'image') return null;
    const key = role === 'preview' || selected === 'preview-video' ? 'previewVideo' : selected;
    const ref = entry[key];
    if (!ref || !validPath(ref.path)) return null;
    return {
        ...ref, sourceId: source.id, role: key === 'previewVideo' ? 'preview' : key,
        autoCache: source.cachePolicy === 'auto-lru', url: new URL(ref.path, source.mediaOrigin).href,
    };
}

function createR2Provider({ dataDir, guard, media, getState }) {
    const file = dataDir && path.join(dataDir, 'remote-sources.json');
    const stop = new AbortController();
    let sources = [builtin];
    let queue = Promise.resolve();
    let revision = 0;

    // A single atomic snapshot keeps catalog entries and source settings in sync.
    // The bundled catalog is never copied into the data directory until refreshed.
    const ready = (async () => {
        if (!file) return;
        try {
            const data = JSON.parse(await fs.readFile(file, 'utf8'));
            if (Array.isArray(data.sources) && data.sources.every((s) =>
                /^(r2-default|wg-[a-f0-9]{16})$/.test(s?.id) && (s.id === DEFAULT_ID || Array.isArray(s.entries)))) {
                sources = data.sources;
                const saved = sources.find((source) => source.id === DEFAULT_ID);
                if (saved?.name === 'Cloudflare R2') saved.name = builtin.name;
            }
            if (Number.isSafeInteger(data.limitBytes) && data.limitBytes > 0) media.cache.restoreLimit(data.limitBytes);
        } catch { /* First run or damaged snapshot: retain the packaged catalog. */ }
    })();
    const find = (id) => sources.find((s) => s.id === id);
    const mutate = (operation) => {
        const task = queue.then(async () => {
            await ready;
            stop.signal.throwIfAborted();
            const next = [...sources];
            const result = await operation(next);
            stop.signal.throwIfAborted();
            if (file) {
                await fs.mkdir(dataDir, { recursive: true });
                const tmp = file + '.' + randomUUID() + '.tmp';
                try {
                    await fs.writeFile(tmp, JSON.stringify({ sources: next, limitBytes: media.cache.limit }), { flag: 'wx' });
                    await fs.rename(tmp, file);
                } finally { await fs.unlink(tmp).catch(() => {}); }
            }
            sources = next;
            revision++;
            return result;
        });
        queue = task.catch(() => {});
        return task;
    };
    const remote = (url, dynamicOnly = false) => fetchGallery(url, guard, {
        signal: stop.signal, dynamicOnly,
        captions: dynamicOnly ? new Map(seed.entries.map((e) => [e.id, e.title])) : undefined,
    });
    const add = (input, local) => mutate(async (next) => {
        const catalog = local ? await importProject(input.projectDir) : await remote(input.url);
        const key = catalog.projectDir || catalog.catalogUrl;
        const id = 'wg-' + createHash('sha256').update(key).digest('hex').slice(0, 16);
        const old = find(id);
        const source = {
            ...defaults, ...catalog, id, importKind: local ? 'local-project' : 'remote-url',
            ...options(old), ...options(input), lastSyncAt: Date.now(),
        };
        if (old) next[next.indexOf(old)] = source;
        else next.push(source);
        return { source: describe(source), stats: { total: catalog.entries.length } };
    });

    return {
        id: 'r2-gallery', label: '云端壁纸', origin: 'remote',
        capabilities: ['sync', 'importProject', 'probeUrl', 'addUrlSource', 'updateSource', 'removeSource'],
        get revision() { return revision; },
        ready, listSources: async () => { await ready; return sources.map(describe); },
        async listItems({ base, state }) {
            await ready;
            const items = [];
            const hidden = new Set(state.hiddenIds);
            for (const source of sources) {
                if (!source.enabled || state.includeRemote === false) continue;
                const root = base + '/r/' + source.id;
                for (const entry of entriesOf(source)) {
                    const id = prefix(source) + entry.id;
                    const chosen = variant(source, entry);
                    if (!chosen || hidden.has(id)) continue;
                    const video = chosen !== 'image';
                    const ref = chosen === 'preview-video' ? entry.previewVideo : entry[chosen];
                    const key = entry.id + '?v=' + (source.lastSyncAt || 0);
                    items.push({
                        id, title: state.wallpaperMeta?.[id]?.title || entry.title,
                        kind: video ? 'video' : 'image', live: video ? 'video' : null, status: 'ready',
                        origin: 'remote', source: 'r2-gallery', sourceId: source.id, sourceName: source.name,
                        tags: [...new Set([...entry.themes, ...entry.themeLabels, ...(entry.tags || [])])],
                        previewUrl: entry.cover && (source.siteOrigin || source.localThumbsDir) ? root + '/thumb/' + key : null,
                        hoverPreviewUrl: video && entry.previewVideo ? root + '/preview/' + key : null,
                        fileUrl: root + '/media/' + chosen + '/' + key,
                        sizeBytes: ref.bytes, visual: entry.visual, remoteTuning: entry.tuning,
                    });
                }
            }
            return items;
        },
        async handleMediaRequest(req, res, { sourceId, role, variant: requested, wpId }) {
            await ready;
            const state = await getState();
            const source = find(sourceId);
            const entry = source && entriesOf(source).find((it) => it.id === wpId);
            if (!entry || state.includeRemote === false || state.hiddenIds.includes(prefix(source) + wpId)) return res.writeHead(404).end();
            return media.handle(req, res, assetFor(source, entry, role, requested));
        },
        async setPlaying(id) {
            await ready;
            const source = sources.find((s) => id?.startsWith(prefix(s)));
            const entry = source && entriesOf(source).find((it) => prefix(source) + it.id === id);
            media.setPlaying(entry && assetFor(source, entry, 'media', variant(source, entry)));
        },
        async probeUrl({ url }) { return { ok: true, preview: preview(await remote(url)) }; },
        importProject: (input) => add(input, true),
        addUrlSource: (input) => add(input, false),
        sync: (sourceId) => mutate(async (next) => {
            const old = find(sourceId);
            if (!old) throw new Error('找不到云端壁纸来源');
            const index = next.indexOf(old);
            try {
                const data = old.projectDir ? await importProject(old.projectDir)
                    : await remote(old.id === DEFAULT_ID ? builtin.siteOrigin : old.catalogUrl, old.id === DEFAULT_ID);
                const updated = { ...old, ...data, name: old.name, lastSyncAt: Date.now(), lastSyncError: null };
                next[index] = updated;
                return { sourceId, ok: true, itemCount: data.entries.length, revision: data.revision };
            } catch {
                const error = '同步失败，已保留上次目录';
                next[index] = { ...old, lastSyncError: error };
                return { sourceId, ok: false, error, itemCount: entriesOf(old).length };
            }
        }),
        updateSource: ({ sourceId, patch }) => mutate((next) => {
            const old = find(sourceId);
            if (!old) throw new Error('找不到云端壁纸来源');
            const source = { ...old, ...options(patch) };
            next[next.indexOf(old)] = source;
            return { source: describe(source) };
        }),
        removeSource: ({ sourceId }) => mutate((next) => {
            const old = find(sourceId);
            if (old) next.splice(next.indexOf(old), 1);
            return { removed: Boolean(old) };
        }),
        restoreDefault: () => mutate((next) => {
            if (!find(DEFAULT_ID)) next.unshift(builtin);
        }),
        setCacheLimit: (bytes) => mutate(() => media.cache.setLimit(bytes)),
        async dispose() {
            stop.abort();
            await Promise.allSettled([queue, ready, media.dispose()]);
        },
    };
}

module.exports = { createR2Provider, DEFAULT_ID };
