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
