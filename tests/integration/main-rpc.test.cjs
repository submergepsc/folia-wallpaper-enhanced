'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const activate = require('../../main.cjs');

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
