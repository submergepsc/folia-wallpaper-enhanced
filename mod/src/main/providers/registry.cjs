'use strict';

/**
 * @typedef {object} WallpaperSourceProvider
 * @property {string} id Stable provider key, distinct from a user's source ID.
 * @property {string} label Display name.
 * @property {string} origin Library filter, e.g. "remote".
 * @property {string[]} capabilities Supported optional operations.
 * @property {() => Promise<object[]>} listSources Public source descriptors, without local paths.
 * @property {(context: {base:string, state:object}) => Promise<object[]>} listItems Offline snapshot.
 * @property {(request:object, response:object, route:object) => Promise<void>} handleMediaRequest Resolve a catalog ID only.
 * @property {(sourceId:string) => Promise<object>} [sync] Refresh one source, retaining last good state.
 * @property {(options:object) => Promise<object>} [importProject] Import a selected local project.
 * @property {(options:object) => Promise<object>} [probeUrl] Inspect a public URL without saving it.
 * @property {(options:object) => Promise<object>} [addUrlSource] Save a verified URL source.
 * @property {(options:object) => Promise<object>} [updateSource] Apply a whitelisted settings patch.
 * @property {(options:object) => Promise<object>} [removeSource] Remove local registration only.
 * @property {() => Promise<void>} dispose Abort requests and release resources.
 */

function createProviderRegistry() {
    const providers = new Map();
    const all = () => [...providers.values()];
    /** @param {WallpaperSourceProvider} provider */
    function register(provider) {
        if (!provider?.id || providers.has(provider.id)) throw new Error('Provider ID 缺失或重复');
        if (!provider.label || !provider.origin || !Array.isArray(provider.capabilities)
            || ['listSources', 'listItems', 'handleMediaRequest', 'dispose'].some((key) => typeof provider[key] !== 'function')) {
            throw new Error('Provider 接口不完整');
        }
        providers.set(provider.id, provider);
        return provider;
    }
    function get(id) {
        const provider = providers.get(id);
        if (!provider) throw new Error('未知 Provider');
        return provider;
    }
    async function listSources() {
        return (await Promise.all(all().map(async (p) => (await p.listSources()).map((s) => ({ ...s, providerId: p.id }))))).flat();
    }
    async function owner(sourceId) {
        const source = (await listSources()).find((s) => s.id === sourceId);
        return source && get(source.providerId);
    }
    return {
        register, get, listSources, owner,
        listProviders: () => all().map(({ id, label, origin, capabilities }) => ({ id, label, origin, capabilities })),
        listItems: async (context) => (await Promise.all(all().map((p) => p.listItems(context)))).flat(),
        async handleMediaRequest(req, res, route) {
            const provider = await owner(route.sourceId);
            if (!provider) return res.writeHead(404).end();
            return provider.handleMediaRequest(req, res, route);
        },
        async dispose() {
            await Promise.allSettled(all().map((p) => p.dispose()));
            providers.clear();
        },
    };
}

module.exports = { createProviderRegistry };
