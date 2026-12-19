'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const activate = require('../../mod/main.cjs');

test('T-12: main.cjs activates, serves RPCs, and disposes cleanly across reload cycles', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-rpc-'));
    try {
        for (let cycle = 0; cycle < 2; cycle += 1) {
            const handlers = new Map();
            const disposers = [];
            const dataDir = path.join(tmp, 'files');
            const api = {
                manifest: { version: '0.1.0' },
                log: { warn() {}, error() {}, info() {} },
                storage: {
                    paths: { data: dataDir, cache: path.join(tmp, 'cache') },
                    get: async () => ({ favorites: ['legacy-wallpaper'] }),
                },
                rpc: {
                    handle(name, fn) { handlers.set(name, fn); },
                },
                onDispose(fn) { disposers.push(fn); },
            };

            const cleanup = activate(api);
            const [ping, simultaneous] = await Promise.all([handlers.get('ping')(), handlers.get('ping')()]);
            assert.equal(ping.ok, true);
            assert.deepEqual(simultaneous, ping);
            assert.match(ping.base, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+$/);

            const fav = await handlers.get('state.toggleFavorite')({ id: 'wp-demo' });
            assert.equal(fav.favorite, cycle === 0);
            const persisted = JSON.parse(await fs.promises.readFile(path.join(dataDir, 'state.json'), 'utf8'));
            assert.ok(persisted.favorites.includes('legacy-wallpaper'));
            assert.equal(persisted.favorites.includes('wp-demo'), cycle === 0);

            const diag = await handlers.get('diagnostics.get')();
            assert.equal(diag.serverRunning, true);
            assert.equal(diag.stateFile, 'mods-data/files/state.json');
            assert.equal(diag.activeSceneFrames, 0);

            await cleanup();
            for (const d of disposers) d();
            // Idempotent second cleanup must not throw
            await cleanup();
        }
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('cleaning missing references preserves healthy copies and their metadata', async (t) => {
    const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-rpc-prune-'));
    const root = await fs.promises.realpath(temp);
    t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
    const rows = ['a', 'b', 'c'].map((letter) => ({
        id: `local-${letter.repeat(24)}`, path: path.join(root, `${letter}.bmp`),
    }));
    const image = Buffer.alloc(96 * 1024, 0x41);
    await Promise.all(rows.slice(0, 2).map((row) => fs.promises.writeFile(row.path, image)));
    await fs.promises.writeFile(path.join(root, 'local-files.json'), JSON.stringify(rows));
    await fs.promises.writeFile(path.join(root, 'state.json'), JSON.stringify({
        includeWe: false,
        favorites: rows.map((row) => row.id),
        collections: [{ id: 'group', name: 'Group', wallpaperIds: rows.map((row) => row.id) }],
    }));

    const handlers = new Map();
    const cleanup = activate({
        storage: { paths: { data: root } },
        rpc: { handle: (name, handler) => handlers.set(name, handler) },
        onDispose() {},
    });
    try {
        const before = await handlers.get('library.snapshot')();
        assert.equal(before.counts.deduped, 1);
        const pruned = await handlers.get('local.pruneMissing')();
        assert.equal(pruned.removedMissing, 1);
        assert.equal(pruned.remaining, 2);
        const { state } = await handlers.get('library.snapshot')();
        const healthyIds = rows.slice(0, 2).map((row) => row.id);
        assert.deepEqual(state.favorites, healthyIds);
        assert.deepEqual(state.collections[0].wallpaperIds, healthyIds);
    } finally {
        await cleanup();
    }
});

test('v0.8 main RPC loads the offline 247-video source, toggles, hides, imports and persists settings', async (t) => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-r2-rpc-'));
    const paths = { data: path.join(root, 'data'), cache: path.join(root, 'cache') };
    const handlers = {};
    const original = global.fetch;
    let calls = 0;
    global.fetch = async () => { calls++; throw new Error('network forbidden'); };
    const start = () => activate({
        storage: { paths, get: async () => ({ includeWe: false }) },
        rpc: { handle(name, fn) { handlers[name] = fn; } }, onDispose() {},
    });
    const time = performance.now();
    let cleanup = start();
    t.after(async () => {
        global.fetch = original;
        await cleanup();
        await fs.promises.rm(root, { recursive: true, force: true });
    });
    const snapshot = () => handlers['library.snapshot']();
    const first = await snapshot();
    const elapsed = performance.now() - time;
    t.diagnostic('R2 first snapshot, WE disabled: ' + elapsed.toFixed(1) + ' ms');
    assert.ok(elapsed < 1500);
    assert.equal(calls, 0);
    assert.equal(first.state.includeRemote, true);
    assert.equal(first.counts.remote, 247);
    assert.deepEqual(first.remote.providers.map((p) => p.id), ['r2-gallery']);
    const [source] = first.remote.sources;
    assert.equal(source.name, '精选云端壁纸库');
    assert.equal(first.remote.providers[0].label, '云端壁纸');
    const sourceId = source.id;
    assert.equal(sourceId, 'r2-default');
    assert.equal(source.mediaMode, 'video-only');
    assert.equal(source.videoQuality, 'hd');
    assert.equal(source.siteOrigin, 'https://wallpaper.submergepsc.asia');
    assert.equal(source.mediaOrigin, 'https://r2.submergepsc.asia/');
    assert.equal(first.items.filter((item) => item.fileUrl.includes('/media/preview-video/')).length, 2);
    assert.ok(first.items.every((item) => item.kind === 'video' && item.visual && item.origin === 'remote'
        && item.previewUrl.startsWith(first.base + '/r/r2-default/thumb/') && item.hoverPreviewUrl.includes('/preview/')));
    const { id, previewUrl } = first.items[0];
    await handlers['state.toggleFavorite']({ id });
    await handlers['state.setPerWallpaper']({ id, config: { speed: 1.25 } });
    await handlers['state.hideWallpapersBatch']({ ids: [id] });
    assert.equal((await snapshot()).counts.remote, 246);
    assert.equal((await original(previewUrl)).status, 404);
    const restored = await handlers['state.clearHiddenWallpapers']();
    assert.ok(restored.state.favorites.includes(id));
    assert.equal(restored.state.perWallpaper[id].speed, 1.25);
    await handlers['remote.setIncludeRemote']({ enabled: false });
    assert.equal((await snapshot()).counts.remote, 0);
    assert.equal((await original(previewUrl)).status, 404);
    await handlers['remote.setIncludeRemote']({ enabled: true });
    const update = (patch) => handlers['remote.updateSource']({ sourceId, patch });
    await update({ mediaMode: 'image-only' });
    assert.equal((await snapshot()).counts.remote, 0);
    await update({ mediaMode: 'auto', videoQuality: 'lite', projectDir: 'ignored' });
    await handlers['remote.setCacheLimit']({ limitBytes: 1024 ** 3 });
    await assert.rejects(handlers['remote.probeUrl']({ url: 'http://127.0.0.1', allowLoopbackForTest: true }), /UNSAFE_URL/);
    const format = 'wallpaper-gallery-config';
    const rawId = id.split(':').at(-1);
    await handlers['config.import']({ payload: { format, schemaVersion: 1, local: { favorites: [rawId] } } });
    assert.deepEqual((await handlers['config.export']({ format })).local.favorites, [rawId]);
    assert.deepEqual((await handlers['config.export']()).favorites, [id]);
    await cleanup();
    cleanup = start();
    const second = await snapshot();
    assert.ok(second.items.every((item) => item.fileUrl.includes('/media/preview-video/')));
    const diag = await handlers['diagnostics.get']();
    assert.equal(diag.remoteCount, 247);
    assert.equal(diag.remoteCacheLimitBytes, 1024 ** 3);
    await handlers['remote.removeSource']({ sourceId });
    assert.equal((await snapshot()).counts.remote, 0);
    await handlers['remote.restoreDefault']();
    assert.equal((await snapshot()).counts.remote, 247);
    assert.equal(calls, 0);
});

test('project RPC serves a local WebP only from the selected project and omits paths from exports', async (t) => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-r2-project-'));
    const file = 'assets/thumbs/test/1.webp';
    const bytes = Buffer.from('RIFF0000WEBP');
    await fs.promises.mkdir(path.join(root, 'dist/assets/thumbs/test'), { recursive: true });
    await fs.promises.mkdir(path.join(root, 'worker'));
    await fs.promises.writeFile(path.join(root, 'dist', file), bytes);
    await fs.promises.writeFile(path.join(root, 'worker/catalog.json'), JSON.stringify({
        mediaOrigin: 'https://example.org', collections: { test: 'test' },
        entries: [{ id: '1', collection: 'test', cover: file, assets: [{ kind: 'wallpaper', path: 'test/1.mp4' }] }],
    }));
    const rpc = {};
    const cleanup = activate({
        storage: { paths: { data: path.join(root, 'data'), cache: path.join(root, 'cache') }, get: async () => ({ includeWe: false }) },
        rpc: { handle(k, fn) { rpc[k] = fn; } }, onDispose() {},
    });
    t.after(async () => { await cleanup(); await fs.promises.rm(root, { recursive: true, force: true }); });
    const { source } = await rpc['remote.importProject']({ projectDir: root });
    assert.equal(source.mediaMode, 'video-only');
    assert.equal(source.projectDir, undefined);
    assert.equal(source.localThumbsDir, undefined);
    const snap = await rpc['library.snapshot']();
    const item = snap.items.find((it) => it.sourceId === source.id);
    assert.equal(snap.counts.remote, 248);
    assert.deepEqual(Buffer.from(await (await fetch(item.previewUrl)).arrayBuffer()), bytes);
    assert.doesNotMatch(JSON.stringify(await rpc['config.export']()), /projectDir|localThumbsDir|fwe-r2-project/);
    assert.equal((await rpc['remote.syncSource']({ sourceId: source.id })).results[0].ok, true);
});
