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

    const watchDir = (dir) => {
        if (disposed || typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
        const resolved = path.resolve(dir);
        const key = pathKey(resolved);
        if (watchers.has(key)) return true;
        try {
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return false;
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

    const syncDirs = (dirs = []) => {
        const desired = new Set();
        for (const d of Array.isArray(dirs) ? dirs : []) {
            if (typeof d === 'string' && path.isAbsolute(d)) {
                desired.add(pathKey(d));
                watchDir(d);
            }
        }
        for (const [key, entry] of [...watchers.entries()]) {
            if (!desired.has(key)) unwatchDir(entry.dir);
        }
    };

    const dispose = () => {
        disposed = true;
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
