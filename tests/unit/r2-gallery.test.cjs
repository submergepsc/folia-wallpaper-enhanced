'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const seed = require('../../mod/src/main/data/r2-gallery-seed.json');
const { createProviderRegistry } = require('../../mod/src/main/providers/registry.cjs');
const { importProject, fetchGallery, normalizeCatalog, parseCaptions } = require('../../mod/src/main/gallery-importer.cjs');
const { FORMAT, importGalleryConfig, exportGalleryConfig } = require('../../mod/src/main/gallery-config.cjs');
const { defaultState } = require('../../mod/src/shared/schema.cjs');

test('bundled catalog contains exactly 247 unique videos, 245 originals, no still assets', () => {
    assert.equal(seed.mediaOrigin, 'https://r2.submergepsc.asia/');
    assert.equal(seed.entries.length, 247);
    assert.equal(new Set(seed.entries.map((it) => it.id)).size, 247);
    assert.equal(seed.entries.filter((it) => it.video).length, 245);
    assert.equal(seed.entries.find((it) => it.id === '18867243407887744').title, '蓝色星环');
    assert.doesNotMatch(JSON.stringify(seed), /"image"|preview-image|\/images\/|\.(png|jpe?g)"/);
    for (const e of seed.entries) {
        assert.match(e.previewVideo.path, /\/previews\/.+\.mp4$/);
        assert.ok(e.previewVideo.bytes > 0 && e.previewVideo.bytes < 4 * 1024 ** 2);
        if (e.video) {
            assert.match(e.video.path, /\/wallpapers\/.+\.mp4$/);
            assert.ok(e.video.bytes > 0 && e.video.bytes <= 250 * 1024 ** 2);
        }
        assert.match(e.cover, /^assets\/thumbs\/.+\.webp$/);
        assert.ok(e.title && e.themes.length && e.themeLabels.length === e.themes.length);
        const { w, h, luma, hue, palette } = e.visual;
        assert.ok(w > 0 && h > 0 && luma >= 0 && luma <= 1 && (hue === null || hue <= 360));
        assert.ok(palette.length && palette.every((c) => /^#[a-f0-9]{6}$/.test(c)));
    }
});

test('registry rejects duplicate IDs and routes items, media and disposal across providers', async () => {
    const registry = createProviderRegistry();
    const disposed = [];
    const fake = (id) => ({
        id, label: id, origin: 'remote', capabilities: [],
        listSources: async () => [{ id: 'src-' + id }], listItems: async () => [id],
        handleMediaRequest: async () => id, dispose: async () => disposed.push(id),
    });
    registry.register(fake('one'));
    registry.register(fake('two'));
    assert.throws(() => registry.register(fake('one')));
    assert.throws(() => registry.register({ id: 'bad' }));
    assert.deepEqual(await registry.listItems({}), ['one', 'two']);
    assert.equal(await registry.handleMediaRequest(null, null, { sourceId: 'src-two' }), 'two');
    await registry.dispose();
    assert.deepEqual(disposed, ['one', 'two']);
    assert.equal(registry.listProviders().length, 0);
});

const catalog = {
    mediaOrigin: 'https://media.example.org/files', collections: { a: '蓝色', b: '夜晚' },
    entries: [
        { id: '42', collection: 'a', assets: [{ kind: 'preview-video', path: 'previews/42.mp4', bytes: 160 }] },
        { id: '42', collection: 'b', assets: [{ kind: 'wallpaper', path: 'full/42.mp4' }] },
        { id: '43', collection: 'a', assets: [{ kind: 'image', path: 'img/43.png' }] },
    ],
};

test('project import reads JSONC, captions, local thumbs and static catalog.js without evaluating code', async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-project-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const write = (file, value) => fs.writeFile(path.join(root, file), value);
    await fs.mkdir(path.join(root, 'dist/assets/thumbs'), { recursive: true });
    await write('wrangler.jsonc', '{ // project\n "name":"fixture", /* public */ "routes":[{"pattern":"https://site.example.org/*"},], "unrelated":"discard-me",}');
    await write('dist/catalog.js', 'window.WALLPAPER_CATALOG = ' + JSON.stringify(catalog) + ';');
    await write('dist/gallery-order.mjs', 'export const featuredId="42"; export const captions = new Map([[featuredId,"星环"]]); throw Error("never run");');
    const local = await importProject(root);
    assert.equal(local.name, 'fixture');
    assert.equal(local.siteOrigin, 'https://site.example.org');
    assert.ok(local.localThumbsDir);
    assert.doesNotMatch(JSON.stringify(local), /discard-me/);
    assert.equal(local.entries.length, 2);
    assert.deepEqual(local.entries[0].themes, ['a', 'b']);
    assert.equal(local.entries[0].title, '星环');
    assert.equal(local.entries[0].video.path, 'full/42.mp4');
    assert.equal(local.entries[0].previewVideo.bytes, 160);
    assert.ok(local.entries[1].image);
    await write('dist/catalog.js', 'window.WALLPAPER_CATALOG = {}; process.exit(1);');
    await assert.rejects(importProject(root), /INVALID_CATALOG/);
    await fs.mkdir(path.join(root, 'worker'));
    await write('worker/catalog.json', JSON.stringify(catalog));
    assert.equal((await importProject(root)).entries.length, 2);
    assert.equal(parseCaptions('captions = new Map([["42", call()]])').size, 0);
});

test('catalog normalization rejects traversal, URL injection, too many rows and private media origins', () => {
    for (const path of ['../x.mp4', 'https://example.org/x.mp4', '%2e%2e/x.mp4', 'x\\y.mp4', '//x/y.mp4', 'x.mp4?x']) {
        const unsafe = structuredClone(catalog);
        unsafe.entries[0].assets[0].path = path;
        assert.throws(() => normalizeCatalog(unsafe));
    }
    assert.throws(() => normalizeCatalog({ ...catalog, entries: Array(4097).fill(catalog.entries[0]) }));
    assert.throws(() => normalizeCatalog({ ...catalog, mediaOrigin: 'https://[::1]' }));
});

test('site fallback probes 404s, supports direct URL, merges public order, tags and tuning', async () => {
    const calls = [];
    const guard = {
        validate: (url) => new URL(url),
        text: async (url) => {
            calls.push(new URL(url).pathname);
            if (url.endsWith('.js')) return 'window.WALLPAPER_CATALOG = ' + JSON.stringify(catalog) + ';';
            if (url.endsWith('gallery-state')) return JSON.stringify({
                revision: 9, order: ['43', '42'], meta: { 42: { title: '站点标题', customTags: ['夜'], tuning: { speed: 2 } } },
            });
            throw Object.assign(new Error('missing'), { status: 404 });
        },
    };
    const site = await fetchGallery('https://site.example.org', guard);
    assert.deepEqual(calls, ['/api/catalog', '/catalog.json', '/catalog.js', '/api/gallery-state']);
    assert.equal(site.revision, 9);
    assert.equal(site.entries[0].id, '43');
    assert.equal(site.entries[1].title, '站点标题');
    assert.deepEqual(site.entries[1].tags, ['夜']);
    assert.equal(site.entries[1].tuning.speed, 2);
    const only = await fetchGallery(site.catalogUrl, guard, { dynamicOnly: true });
    assert.equal(only.entries.length, 1);
    assert.equal(only.entries[0].image, undefined);
});

test('gallery v1 import/export preserves namespaced metadata, curation, presets, smart rules and shaders', () => {
    const payload = {
        format: FORMAT, schemaVersion: 1,
        local: {
            favorites: ['42', '42'], localBlacklist: ['7'],
            localCollections: [{ id: 'blue', name: '蓝', wallpaperIds: ['42'] }],
            localSmartCollections: [{ id: 's', name: '夜', rules: { themes: ['night'], mediaTypes: ['video'] } }, { id: 'x', builtin: true, name: 'skip' }],
            localShaders: [{ id: 'h', title: '波', fragmentSource: 'x'.repeat(17000) }],
            localMeta: { 42: { title: '本地', customTags: ['sky'] } },
            localPerWallpaper: { 42: { fit: 'contain', speed: 1.2 } },
        },
        site: {
            blacklist: ['9'], meta: [{ wallpaperId: '42', customTags: ['night'], tuning: { focusX: 25 } }],
            presets: [{ id: 'p', name: '电影', config: { textBandDim: 55, textBandPos: 'left' } }],
        },
    };
    const state = importGalleryConfig(defaultState(), payload, 'r2-default');
    const id = 'r2:r2-default:42';
    assert.deepEqual(state.favorites, [id]);
    assert.equal(state.blacklist.length, 2);
    assert.deepEqual(state.collections[0].wallpaperIds, [id]);
    assert.equal(state.smartCollections.length, 1);
    assert.equal(state.smartCollections[0].rules.origin, 'remote');
    assert.deepEqual(state.smartCollections[0].rules.kinds, ['video']);
    assert.equal(state.perWallpaper[id].focusX, 25);
    assert.equal(state.perWallpaper[id].speed, 1.2);
    assert.equal(state.wallpaperMeta[id].title, '本地');
    assert.deepEqual(state.wallpaperMeta[id].customTags, ['night', 'sky']);
    assert.equal(state.presets[0].lyricBandDim, 55);
    assert.equal(state.presets[0].lyricBandPos, 'top');
    assert.equal(state.customShaders[0].id, 'shader:wg-h');
    assert.equal(state.customShaders[0].fragmentSource.length, 16384);
    const exported = exportGalleryConfig(state, 'r2-default');
    assert.deepEqual(exported.local.favorites, ['42']);
    assert.deepEqual(importGalleryConfig(defaultState(), exported, 'r2-default'), state);
    assert.equal(importGalleryConfig(defaultState(), payload, null).favorites.length, 0);
    assert.throws(() => importGalleryConfig(state, { ...payload, schemaVersion: 2 }));
});

test('manual refresh of the built-in source never exposes image assets, even in auto mode', async () => {
    const { createR2Provider } = require('../../mod/src/main/providers/r2-gallery.cjs');
    const sourceId = 'r2-default';
    const media = { dispose: async () => {} };
    const provider = createR2Provider({ media, guard: {
        validate: (input) => new URL(input),
        text: async (url) => url.endsWith('/api/catalog') ? JSON.stringify(catalog) : '{}',
    } });
    const context = { state: defaultState(), base: 'http://127.0.0.1' };
    assert.equal((await provider.sync(sourceId)).itemCount, 1);
    await provider.updateSource({ sourceId, patch: { mediaMode: 'auto' } });
    const items = await provider.listItems(context);
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'video');
    await provider.updateSource({ sourceId, patch: { mediaMode: 'image-only' } });
    assert.deepEqual(await provider.listItems(context), []);
    await provider.dispose();
});
