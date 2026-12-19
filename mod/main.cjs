'use strict';

const { createRemoteLibrary } = require('./src/main/remote-library.cjs');
const { createStateStore } = require('./src/main/storage.cjs');
const { createLibraryManager } = require('./src/main/library.cjs');
const { createLocalFiles } = require('./src/main/local-files.cjs');
const { createFolderWatcher } = require('./src/main/folder-watcher.cjs');
const { readWeProjectProperties } = require('./src/main/we-properties.cjs');
const { dedupeLibraryCandidates, pathKey } = require('./src/main/dedupe.cjs');
const { scanLibrary, startServer, startSceneServer, startWebServer } = require('./src/main/we-engine-core.cjs');

const normalizeWeKind = (rawKind) => {
    if (rawKind === 'scene') return 'we-scene';
    if (rawKind === 'web') return 'we-web';
    if (rawKind === 'video') return 'we-video';
    return rawKind || 'image';
};

const readDefaultProperties = async (dir) => Object.fromEntries(
    (await readWeProjectProperties(dir)).map(({ key, defaultValue }) => [key, defaultValue]),
);

/**
 * Main entry for folia-wallpaper-enhanced.
 * Keeps WE scanning/isolation, local batch imports, unified library state, and
 * scoped loopback media serving cleanly separated.
 *
 * @param {import('../../folia-major/mods/folium').FoliumMainApi} api
 */
module.exports = function activate(api) {
    const store = createStateStore(api);
    const libraryMgr = createLibraryManager(store);
    const localFiles = createLocalFiles(api);
    const remote = createRemoteLibrary(api, store, localFiles, libraryMgr);
    const folderWatcher = createFolderWatcher({
        localFiles,
        onImported: async (info) => {
            await refreshCustom();
            try { api.rpc.send?.('library.updated', { added: info.added, dir: info.dir }); } catch {}
        },
    });
    void libraryMgr.getState().then((st) => {
        if (!disposed) return folderWatcher.syncDirs(st.watchedFolders || []);
    }).catch(() => {});

    let weLibrary = null;
    let customList = [];
    let lastDedupedLocalByWinner = new Map();
    let dedupeReady = false;
    let localRevision = 0;
    let scanPromise = null;
    let server = null;
    let base = null;
    let openingServer = null;
    let disposed = false;

    const webServers = new Map();
    const sceneServers = new Map();

    const closeServer = (srv) => new Promise((resolve) => {
        if (!srv) { resolve(); return; }
        try {
            if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
            srv.close(() => resolve());
        } catch {
            resolve();
        }
    });

    const refreshWe = async (force = false) => {
        if (!force && weLibrary) return weLibrary;
        if (scanPromise) return scanPromise;
        scanPromise = scanLibrary()
            .then((scanned) => {
                weLibrary = scanned;
                return scanned;
            })
            .catch((error) => {
                api.log?.warn?.('WE library scan failed', String(error && error.message || error));
                weLibrary = { items: [], desktopId: null, steamRoots: [], errors: [String(error && error.message || error)] };
                return weLibrary;
            })
            .finally(() => { scanPromise = null; });
        return scanPromise;
    };

    // A slow Steam library must not hold up the packaged catalog. The client
    // already listens for library.updated and will merge the completed scan.
    const initialWe = async (refresh) => {
        if (refresh || weLibrary || !api.rpc.send) return refreshWe(refresh);
        const scan = refreshWe();
        let timer;
        const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(null), 900); });
        const result = await Promise.race([scan, deadline]);
        clearTimeout(timer);
        if (result) return result;
        void scan.then(() => {
            if (!disposed) api.rpc.send('library.updated', { source: 'we' });
        }).catch(() => {});
        return { items: [], currentId: null };
    };

    const refreshCustom = async () => {
        const revision = ++localRevision;
        const items = await localFiles.items();
        if (revision === localRevision) customList = items;
        return items;
    };

    const ensureServer = async () => {
        if (disposed) return null;
        if (base) return base;
        openingServer ??= startServer(() => weLibrary, () => customList, remote.handleMediaRequest)
            .then(async (started) => {
                if (disposed) {
                    await closeServer(started.server);
                    return null;
                }
                server = started.server;
                base = started.base;
                return base;
            })
            .finally(() => { openingServer = null; });
        return openingServer;
    };

    const serializeWeItem = (item, currentBase) => {
        const kind = normalizeWeKind(item.kind);
        const enc = encodeURIComponent(item.id);
        const previewUrl = currentBase && item.preview
            ? `${currentBase}/i/${enc}/r/${item.preview.split('/').map(encodeURIComponent).join('/')}`
            : (currentBase && kind === 'we-scene' ? `${currentBase}/i/${enc}/art` : null);
        const videoVersion = kind === 'we-video' && (item.assetVersion || (item.createdAt && `${item.sizeBytes}-${item.createdAt}`));
        const fileUrl = currentBase && item.file
            ? `${currentBase}/i/${enc}/r/${item.file.split('/').map(encodeURIComponent).join('/')}${videoVersion ? `?v=${encodeURIComponent(videoVersion)}` : ''}`
            : null;
        return {
            id: item.id,
            title: item.title || item.id,
            kind,
            origin: 'we',
            live: item.live || (kind === 'we-scene' ? 'scene' : kind === 'we-web' ? 'web' : kind === 'we-video' ? 'video' : null),
            source: item.source || 'workshop',
            workshopId: item.workshopId || null,
            tags: Array.isArray(item.tags) ? item.tags : [],
            previewUrl,
            fileUrl,
            artUrl: currentBase && kind === 'we-scene' ? `${currentBase}/i/${enc}/art` : null,
            sceneUrl: currentBase && kind === 'we-scene' ? `${currentBase}/i/${enc}/scene` : null,
            file: item.file || null,
            status: 'ready',
        };
    };

    const serializeLocalItem = (item, currentBase) => {
        const enc = encodeURIComponent(item.id);
        const mediaUrl = currentBase && item.status === 'ready'
            ? `${currentBase}/f/${enc}?v=${encodeURIComponent(item.assetVersion)}` : null;
        return {
            id: item.id,
            title: item.title || item.file || item.id,
            kind: item.kind,
            origin: 'local',
            live: item.kind === 'video' ? 'video' : null,
            source: item.source || 'custom',
            workshopId: null,
            tags: [],
            previewUrl: (item.kind === 'image' || item.kind === 'animated-image') ? mediaUrl : null,
            fileUrl: mediaUrl,
            artUrl: null,
            sceneUrl: null,
            file: item.file || null,
            sizeBytes: item.sizeBytes || 0,
            status: item.status,
        };
    };

    const buildSnapshot = async ({ refresh = false } = {}) => {
        const state = await libraryMgr.getState();
        const includeWe = state.includeWe !== false;
        const [currentBase, we, custom, remoteInfo] = await Promise.all([
            ensureServer(),
            includeWe ? initialWe(refresh) : Promise.resolve({ items: [], currentId: null }),
            refreshCustom(),
            remote.info(),
        ]);
        const hiddenSet = new Set(state.hiddenIds || []);
        const weRaw = includeWe ? (we?.items || []).filter((it) => !hiddenSet.has(it.id)) : [];
        const candidates = [
            ...weRaw.map((it) => ({ raw: it, serialized: serializeWeItem(it, currentBase) })),
            ...custom.map((it) => ({ raw: it, serialized: serializeLocalItem(it, currentBase) })),
        ];
        const { items, removedCount, duplicateLocalByWinner } = await dedupeLibraryCandidates(candidates, state);
        lastDedupedLocalByWinner = duplicateLocalByWinner || new Map();
        dedupeReady = true;
        const remoteItems = await remote.listItems({ base: currentBase, state });
        items.push(...remoteItems);
        const weCount = items.filter((item) => item.origin === 'we').length;
        const localCount = items.filter((item) => item.origin === 'local').length;
        return {
            base: currentBase,
            remote: remoteInfo,
            items,
            counts: {
                total: items.length,
                we: weCount,
                local: localCount,
                remote: remoteItems.length,
                missing: items.filter((item) => item.status === 'missing').length,
                deduped: removedCount,
            },
            desktopId: includeWe ? (we?.currentId || null) : null,
            state,
        };
    };

    // --- RPC handlers ---

    api.rpc.handle('ping', async () => ({ ok: true, base: await ensureServer() }));

    api.rpc.handle('library.snapshot', async (options = {}) => buildSnapshot({ refresh: options?.refresh === true }));

    const getWeExternalPaths = async () => {
        const state = await libraryMgr.getState();
        if (state.includeWe === false) return new Set();
        const hiddenSet = new Set(state.hiddenIds || []);
        const we = await refreshWe(false);
        const set = new Set();
        for (const it of we?.items || []) {
            if (hiddenSet.has(it.id)) continue;
            if (typeof it?.absFile === 'string' && it.absFile) set.add(pathKey(it.absFile));
        }
        return set;
    };

    const syncOrphanState = async (removedIds) => {
        const validIds = new Set([...customList, ...(weLibrary?.items || [])].map((it) => it.id));
        return libraryMgr.pruneOrphanLocalIds(validIds, { onlyIds: new Set(removedIds) });
    };

    api.rpc.handle('local.pick', async (options = {}) => {
        const externalPaths = await getWeExternalPaths();
        const result = await localFiles.pick({ ...(options || {}), externalPaths });
        if (!result.canceled) {
            await refreshCustom();
            if (options?.watch === true && result.folderPath) {
                const { state } = await libraryMgr.addWatchedFolder(result.folderPath);
                await folderWatcher.syncDirs(state.watchedFolders || []);
            }
        }
        return result;
    });

    api.rpc.handle('local.importWe', async () => {
        const we = await refreshWe(true);
        const candidates = (we?.items || [])
            .filter((item) => item.singleFile && item.absFile)
            .map((item) => item.absFile);
        const result = await localFiles.remember(candidates);
        await refreshCustom();
        return result;
    });

    api.rpc.handle('local.remove', async (options = {}) => {
        if (!dedupeReady) await buildSnapshot({ refresh: false });
        const id = typeof options?.id === 'string' ? options.id : '';
        const extra = id ? (lastDedupedLocalByWinner.get(id) || []) : [];
        const targets = id ? [id, ...extra] : [];
        const res = targets.length ? await localFiles.removeBatch(targets) : { removed: 0 };
        if (res.removed > 0) {
            await refreshCustom();
            await syncOrphanState(res.removedIds);
        }
        return { removed: res.removed > 0, count: res.removed };
    });

    api.rpc.handle('local.removeBatch', async (options = {}) => {
        if (!dedupeReady) await buildSnapshot({ refresh: false });
        const ids = Array.isArray(options?.ids) ? options.ids : [];
        const expanded = new Set(ids);
        for (const id of ids) {
            const extra = lastDedupedLocalByWinner.get(id);
            if (extra) {
                for (const dupId of extra) expanded.add(dupId);
            }
        }
        const res = await localFiles.removeBatch([...expanded]);
        if (res.removed > 0) {
            await refreshCustom();
            await syncOrphanState(res.removedIds);
        }
        return res;
    });

    api.rpc.handle('local.pruneMissing', async () => {
        const { removed, removedIds, remaining } = await localFiles.pruneMissing();
        if (!removed) return { removed: 0, removedMissing: 0, removedDuplicates: 0, removedOrphans: 0, remaining };
        await refreshCustom();
        const { removedRefs } = await syncOrphanState(removedIds);
        return {
            removed: removed + removedRefs,
            removedMissing: removed,
            removedDuplicates: 0,
            removedOrphans: removedRefs,
            remaining,
        };
    });
    api.rpc.handle('local.relink', async (options = {}) => {
        const id = typeof options?.id === 'string' ? options.id : '';
        const result = id ? await localFiles.pickReplacement(id) : { relinked: false };
        if (result.relinked) await refreshCustom();
        return result;
    });

    api.rpc.handle('state.setIncludeWe', async (options = {}) => libraryMgr.setIncludeWe(options?.enabled));
    api.rpc.handle('state.toggleFavorite', async (options = {}) => libraryMgr.toggleFavorite(options?.id));
    api.rpc.handle('state.toggleBlacklist', async (options = {}) => libraryMgr.toggleBlacklist(options?.id));
    api.rpc.handle('state.addBlacklistBatch', async (options = {}) => libraryMgr.addBlacklistBatch(options?.ids));
    api.rpc.handle('state.removeBlacklistBatch', async (options = {}) => libraryMgr.removeBlacklistBatch(options?.ids));
    api.rpc.handle('state.hideWallpapersBatch', async (options = {}) => libraryMgr.hideWallpapersBatch(options?.ids));
    api.rpc.handle('state.clearHiddenWallpapers', async () => libraryMgr.clearHiddenWallpapers());
    api.rpc.handle('state.saveCollection', async (options = {}) => libraryMgr.saveCollection(options || {}));
    api.rpc.handle('state.addToCollection', async (options = {}) => libraryMgr.addToCollection(options?.collectionId, options?.wallpaperIds));
    api.rpc.handle('state.removeFromCollection', async (options = {}) => libraryMgr.removeFromCollection(options?.collectionId, options?.wallpaperId));
    api.rpc.handle('state.removeFromCollectionBatch', async (options = {}) => libraryMgr.removeFromCollectionBatch(options?.collectionId, options?.wallpaperIds));
    api.rpc.handle('state.deleteCollection', async (options = {}) => libraryMgr.deleteCollection(options?.collectionId));
    api.rpc.handle('state.upsertBinding', async (options = {}) => libraryMgr.upsertBinding(options || {}));
    api.rpc.handle('state.toggleBinding', async (options = {}) => libraryMgr.toggleBindingEnabled(options?.id));
    api.rpc.handle('state.deleteBinding', async (options = {}) => libraryMgr.deleteBinding(options?.id));
    api.rpc.handle('state.setPerWallpaper', async (options = {}) => libraryMgr.setPerWallpaper(options?.id, options?.config));
    api.rpc.handle('state.setWallpaperMeta', async (options = {}) => libraryMgr.setWallpaperMeta(options?.id, options?.patch));
    api.rpc.handle('state.setWallpaperMetaBatch', async (options = {}) => libraryMgr.setWallpaperMetaBatch(options?.ids, options?.patch));
    api.rpc.handle('state.removeWatchedFolder', async (options = {}) => {
        const res = await libraryMgr.removeWatchedFolder(options?.path);
        await folderWatcher.syncDirs(res.state.watchedFolders || []);
        return res;
    });
    api.rpc.handle('state.savePreset', async (options = {}) => libraryMgr.savePreset(options || {}));
    api.rpc.handle('state.deletePreset', async (options = {}) => libraryMgr.deletePreset(options?.id));
    api.rpc.handle('state.setWeProperties', async (options = {}) => libraryMgr.setWeProperties(options?.id, options?.patch));
    api.rpc.handle('state.resetWeProperties', async (options = {}) => libraryMgr.resetWeProperties(options?.id));
    api.rpc.handle('state.saveSmartCollection', async (options = {}) => libraryMgr.saveSmartCollection(options || {}));
    api.rpc.handle('state.deleteSmartCollection', async (options = {}) => libraryMgr.deleteSmartCollection(options?.id));
    api.rpc.handle('state.saveTimeline', async (options = {}) => libraryMgr.saveTimeline(options || {}));
    api.rpc.handle('state.deleteTimeline', async (options = {}) => libraryMgr.deleteTimeline(options?.id));
    api.rpc.handle('state.saveCustomShader', async (options = {}) => libraryMgr.saveCustomShader(options || {}));
    api.rpc.handle('state.deleteCustomShader', async (options = {}) => libraryMgr.deleteCustomShader(options?.id));

    api.rpc.handle('we.getProperties', async (options = {}) => {
        const id = typeof options?.id === 'string' ? options.id : '';
        const we = await refreshWe(false);
        const item = (we?.items || []).find((entry) => entry.id === id);
        if (!item || !item.dir) return { properties: [], overrides: {} };
        const [properties, state] = await Promise.all([
            readWeProjectProperties(item.dir),
            libraryMgr.getState(),
        ]);
        return {
            properties,
            overrides: state.weProperties?.[id] || {},
        };
    });

    api.rpc.handle('frame.scene', async (options = {}) => {
        const id = typeof options?.id === 'string' ? options.id : '';
        const we = await refreshWe(false);
        const item = (we?.items || []).find((entry) => entry.id === id && entry.kind === 'scene');
        if (!item) return { ok: false, error: 'Scene wallpaper not found' };
        const [started, defaultProperties] = await Promise.all([
            startSceneServer(item), readDefaultProperties(item.dir),
        ]);
        if (disposed) {
            await closeServer(started.server);
            return { ok: false, error: 'Mod disposed' };
        }
        const frameId = started.token;
        sceneServers.set(frameId, started.server);
        return {
            ok: true,
            frameId,
            origin: started.origin,
            hostUrl: `${started.base}/host.html`,
            defaultProperties,
        };
    });

    api.rpc.handle('frame.releaseScene', async (options = {}) => {
        const frameId = typeof options?.frameId === 'string' ? options.frameId : '';
        const srv = sceneServers.get(frameId);
        if (srv) {
            sceneServers.delete(frameId);
            await closeServer(srv);
        }
        return { ok: true };
    });

    api.rpc.handle('frame.web', async (options = {}) => {
        const id = typeof options?.id === 'string' ? options.id : '';
        const we = await refreshWe(false);
        const item = (we?.items || []).find((entry) => entry.id === id && entry.kind === 'web');
        if (!item || !item.file) return { ok: false, error: 'Web wallpaper not found' };
        const [started, defaultProperties] = await Promise.all([
            startWebServer(item), readDefaultProperties(item.dir),
        ]);
        if (disposed) {
            await closeServer(started.server);
            return { ok: false, error: 'Mod disposed' };
        }
        const frameId = started.token;
        webServers.set(frameId, started.server);
        const rel = item.file.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
        return {
            ok: true,
            frameId,
            origin: started.origin,
            url: `${started.base}/${rel}`,
            defaultProperties,
        };
    });

    api.rpc.handle('frame.releaseWeb', async (options = {}) => {
        const frameId = typeof options?.frameId === 'string' ? options.frameId : '';
        const srv = webServers.get(frameId);
        if (srv) {
            webServers.delete(frameId);
            await closeServer(srv);
        }
        return { ok: true };
    });

    api.rpc.handle('diagnostics.get', async () => {
        const state = await libraryMgr.getState();
        return {
            ...await remote.diagnostics(state),
            version: api.manifest?.version || 'unknown',
            serverRunning: Boolean(server && base),
            activeSceneFrames: sceneServers.size,
            activeWebFrames: webServers.size,
            weCount: weLibrary?.items?.length ?? 0,
            localCount: customList.length,
            collections: state.collections.length,
            smartCollections: (state.smartCollections || []).length,
            bindings: state.bindings.length,
            timelines: (state.timelines || []).length,
            customShaders: (state.customShaders || []).length,
            presets: state.presets.length,
            wePropertyOverrides: Object.keys(state.weProperties || {}).length,
            favorites: state.favorites.length,
            blacklist: state.blacklist.length,
            watchedFolders: folderWatcher.activeCount(),
            stateFile: store.getFilePath() ? 'mods-data/files/state.json' : 'kv-storage',
        };
    });

    const cleanup = async () => {
        if (disposed) return;
        disposed = true;
        folderWatcher.dispose();
        const all = [server, ...sceneServers.values(), ...webServers.values()];
        server = null;
        base = null;
        sceneServers.clear();
        webServers.clear();
        await Promise.allSettled([...all.map((srv) => closeServer(srv)), openingServer, remote.dispose()]);
    };

    api.onDispose(cleanup);
    return cleanup;
};
