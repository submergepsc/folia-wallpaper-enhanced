'use strict';

const { createProviderRegistry } = require('./providers/registry.cjs');
const { createR2Provider, DEFAULT_ID } = require('./providers/r2-gallery.cjs');
const { createNetGuard } = require('./net-guard.cjs');
const { createRemoteMedia } = require('./remote-media.cjs');
const { importProject, preview } = require('./gallery-importer.cjs');
const { FORMAT, importGalleryConfig, exportGalleryConfig } = require('./gallery-config.cjs');

function createRemoteLibrary(api, store, localFiles, libraryMgr, guard = createNetGuard()) {
    const registry = createProviderRegistry();
    const paths = api.storage?.paths;
    const media = createRemoteMedia({ cacheDir: paths?.cache, guard });
    const r2 = registry.register(createR2Provider({ dataDir: paths?.data, media, guard, getState: store.load }));

    const info = async () => ({
        providers: registry.listProviders(), sources: await registry.listSources(), revision: r2.revision,
    });
    const register = (name, handler) => api.rpc.handle('remote.' + name, async (input = {}) => {
        try { return await handler(input); }
        catch (err) {
            // Never expose a URL, local path or an excerpt of malformed JSON via RPC.
            if (/^(UNSAFE_URL|INVALID_PROJECT|INVALID_CATALOG|SIZE_LIMIT|NETWORK_ERROR|CACHE_ERROR) /.test(err.message)) throw err;
            throw new Error('云端壁纸来源操作失败，请检查项目目录、站点或缓存权限');
        }
    });
    register('listProviders', () => ({ providers: registry.listProviders() }));
    register('listSources', info);
    register('pickProject', async () => {
        const [dir] = await localFiles.chooseFiles({ title: '选择 wallpaper-gallery 项目目录', properties: ['openDirectory'] });
        if (!dir) return { canceled: true };
        return { canceled: false, preview: preview(await importProject(dir)) };
    });
    for (const method of ['probeUrl', 'addUrlSource', 'importProject', 'updateSource', 'removeSource']) {
        register(method, async (input) => {
            const provider = input.sourceId ? await registry.owner(input.sourceId) : registry.get(input.providerId || r2.id);
            if (!provider?.capabilities.includes(method)) throw new Error('不支持该操作');
            return provider[method](input);
        });
    }
    register('restoreDefault', () => r2.restoreDefault());
    register('syncSource', async ({ sourceId }) => {
        const results = [];
        for (const source of await registry.listSources()) {
            if (sourceId ? source.id !== sourceId : !source.enabled) continue;
            results.push(await registry.get(source.providerId).sync(source.id));
        }
        return { results };
    });
    register('setIncludeRemote', async ({ enabled }) => {
        const { state } = await store.update((draft) => { draft.includeRemote = enabled !== false; });
        return { includeRemote: state.includeRemote, state };
    });
    register('setPlaying', ({ id }) => r2.setPlaying(id));
    register('cacheStats', async () => { await r2.ready; return media.cache.stats(); });
    register('clearCache', (options) => media.cache.clear(options));
    register('setCacheLimit', ({ limitBytes }) => r2.setCacheLimit(limitBytes));

    async function target(id) {
        const sources = await r2.listSources();
        return sources.find((s) => s.id === (id || DEFAULT_ID))?.id || (!id && sources[0]?.id) || null;
    }
    api.rpc.handle('config.export', async ({ format, sourceId } = {}) => format === FORMAT
        ? exportGalleryConfig(await store.getSnapshot(), await target(sourceId)) : libraryMgr.exportConfig());
    api.rpc.handle('config.import', async ({ payload, sourceId, replace } = {}) => {
        if (payload?.format !== FORMAT) return libraryMgr.importConfig(payload, { replace: replace === true });
        const selected = await target(sourceId);
        const { state } = await store.update((draft) => Object.assign(draft, importGalleryConfig(draft, payload, selected)));
        return { state, warning: selected ? null : '已导入预设、着色器与智能合集。关联壁纸需先添加来源再导入。' };
    });
    return {
        info, listItems: registry.listItems, handleMediaRequest: registry.handleMediaRequest, dispose: registry.dispose,
        async diagnostics(state) {
            const { providers, sources } = await info();
            const cache = await media.cache.stats();
            return {
                remoteProviders: providers, remoteSourceCount: sources.length,
                remoteCount: (await registry.listItems({ base: '', state })).length,
                remoteCacheBytes: cache.thumbBytes + cache.mediaBytes, remoteCacheLimitBytes: cache.limitBytes,
                remoteSyncErrors: sources.filter((s) => s.lastSyncError).length,
            };
        },
    };
}

module.exports = { createRemoteLibrary };
