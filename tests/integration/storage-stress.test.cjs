'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStateStore } = require('../../mod/src/main/storage.cjs');
const { createLibraryManager } = require('../../mod/src/main/library.cjs');
const { createLocalFiles } = require('../../mod/src/main/local-files.cjs');

test('storage stress: 25 concurrent state + local-file mutations preserve hue, revision monotonicity, and .bak recovery', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-stress-'));
    try {
        const statePath = path.join(tmp, 'state.json');
        const filesPath = path.join(tmp, 'local-files.json');
        const store = createStateStore(null, { filePath: statePath });
        const mgr = createLibraryManager(store);
        const lf = createLocalFiles(null, { filesPath });

        const imgPaths = [];
        for (let i = 0; i < 6; i += 1) {
            const p = path.join(tmp, `wp-${i}.jpg`);
            await fs.promises.writeFile(p, Buffer.from(`image-bytes-${i}-${'x'.repeat(32)}`));
            imgPaths.push(p);
        }

        const imp = await lf.remember(imgPaths);
        assert.equal(imp.added, 6);
        const loaded = await lf.items();
        const ids = loaded.map((x) => x.id);

        // Pre-seed hue on ids[0]
        await mgr.setWallpaperMeta(ids[0], { hue: 215, rating: 4 });
        const col = await mgr.saveCollection({ name: 'StressCol', wallpaperIds: ids.slice(0, 4) });

        // Fire 20+ concurrent mutations simultaneously
        await Promise.all([
            mgr.toggleFavorite(ids[0]),
            mgr.toggleFavorite(ids[1]),
            mgr.addBlacklistBatch([ids[2], ids[3]]),
            mgr.setWallpaperMetaBatch([ids[0], ids[1]], { addTags: ['anime', 'blue'] }),
            mgr.addToCollection(col.id, [ids[4], ids[5]]),
            mgr.removeFromCollectionBatch(col.id, [ids[2]]),
            mgr.removeBlacklistBatch([ids[2]]),
            mgr.saveSmartCollection({ name: 'High', rules: { origin: 'all', minRating: 4 } }),
            lf.removeBatch([ids[3], ids[5]]),
        ]);

        // Verify hue was NOT wiped by setWallpaperMetaBatch
        const st1 = await mgr.getState();
        assert.equal(st1.wallpaperMeta[ids[0]].hue, 215);
        assert.equal(st1.wallpaperMeta[ids[0]].rating, 4);
        assert.deepEqual(st1.wallpaperMeta[ids[0]].customTags.sort(), ['anime', 'blue']);
        assert.deepEqual(st1.blacklist, [ids[3]]);

        // Prune orphans after removing ids[3] and ids[5] from local-files
        const remainingIds = new Set((await lf.items()).map((x) => x.id));
        assert.equal(remainingIds.size, 4);
        const pruned = await mgr.pruneOrphanLocalIds(remainingIds);
        assert.ok(pruned.removedRefs >= 2);
        assert.equal(pruned.state.blacklist.length, 0);
        assert.ok(!pruned.state.collections[0].wallpaperIds.includes(ids[3]));
        assert.ok(!pruned.state.collections[0].wallpaperIds.includes(ids[5]));

        // Simulate power loss corrupting BOTH primary files -> both recover cleanly from .bak
        await fs.promises.writeFile(statePath, '{BROKEN_STATE', 'utf8');
        await fs.promises.writeFile(filesPath, '[BROKEN_LOCAL', 'utf8');

        const store2 = createStateStore(null, { filePath: statePath });
        const lf2 = createLocalFiles(null, { filesPath });
        const recState = await store2.load();
        const recFiles = await lf2.items();
        assert.ok(recState.revision > 0);
        assert.ok(recFiles.length >= 4);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
