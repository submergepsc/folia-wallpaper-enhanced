'use strict';

const fs = require('fs');
const path = require('path');
const { collectFolder, mediaKind, pathKey } = require('./local-files.cjs');

/**
 * Debounced folder watcher manager: monitors user-authorized directories for
 * newly added images/videos, incrementally imports them via localFiles, and
 * notifies listeners. Disposes all FSWatcher handles cleanly on shutdown.
 */
const createFolderWatcher = ({ localFiles, onImported = () => {}, debounceMs = 600 } = {}) => {
    const watchers = new Map(); // normalizedPath -> { watcher, dir, timer }
    const pending = new Set(); // normalizedPath currently awaiting fs.promises.stat
    let disposed = false;

    const triggerScan = (dir, key) => {
        const entry = watchers.get(key);
        if (!entry || disposed) return;
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(async () => {
            entry.timer = null;
            if (disposed) return;
            try {
                const batch = await collectFolder(dir);
                const result = await localFiles.remember(batch.files);
                if (result.added > 0) onImported({ dir, ...result });
            } catch {
                // Directory may have been removed or temporarily locked.
            }
        }, debounceMs);
    };

    const watchDir = async (dir) => {
        if (disposed || typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
        const resolved = path.resolve(dir);
        const key = pathKey(resolved);
        if (watchers.has(key) || pending.has(key)) return true;
        pending.add(key);
        try {
            const stat = await fs.promises.stat(resolved);
            if (disposed || !stat.isDirectory()) return false;
            if (watchers.has(key)) return true;
            const watcher = fs.watch(resolved, { persistent: false }, (_eventType, filename) => {
                if (!filename || mediaKind(String(filename)) || !path.extname(String(filename))) {
                    triggerScan(resolved, key);
                }
            });
            watcher.on('error', () => {
                unwatchDir(resolved);
            });
            watchers.set(key, { watcher, dir: resolved, timer: null });
            return true;
        } catch {
            return false;
        } finally {
            pending.delete(key);
        }
    };

    const unwatchDir = (dir) => {
        if (typeof dir !== 'string') return;
        const key = pathKey(dir);
        const entry = watchers.get(key);
        if (!entry) return;
        watchers.delete(key);
        if (entry.timer) clearTimeout(entry.timer);
        try { entry.watcher.close(); } catch {}
    };

    const syncDirs = async (dirs = []) => {
        const desired = new Set();
        const tasks = [];
        for (const d of Array.isArray(dirs) ? dirs : []) {
            if (typeof d === 'string' && path.isAbsolute(d)) {
                desired.add(pathKey(d));
                tasks.push(watchDir(d));
            }
        }
        for (const [key, entry] of [...watchers.entries()]) {
            if (!desired.has(key)) unwatchDir(entry.dir);
        }
        await Promise.all(tasks);
    };

    const dispose = () => {
        disposed = true;
        pending.clear();
        for (const entry of watchers.values()) {
            if (entry.timer) clearTimeout(entry.timer);
            try { entry.watcher.close(); } catch {}
        }
        watchers.clear();
    };

    return {
        watchDir,
        unwatchDir,
        syncDirs,
        activeCount: () => watchers.size,
        dispose,
    };
};

module.exports = { createFolderWatcher };
