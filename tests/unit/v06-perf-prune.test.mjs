import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { filterWallpapers, evaluateSmartCollection } from '../../mod/src/shared/schema.mjs';
import { createWallpaperScheduler } from '../../mod/src/shared/scheduler.mjs';

const require = createRequire(import.meta.url);
const { createLocalFiles } = require('../../mod/src/main/local-files.cjs');

test('T-16: 10,000 synthetic wallpaper query/smart-collection and 100 scheduler switches stay well under 200ms', () => {
    const items = Array.from({ length: 10_000 }, (_, i) => ({
        id: `wp-${i}`,
        title: `Cyber Night Scene #${i}`,
        kind: i % 3 === 0 ? 'we-scene' : i % 3 === 1 ? 'video' : 'image',
        origin: i % 2 === 0 ? 'we' : 'local',
        tags: i % 5 === 0 ? ['cyber', 'night'] : ['calm'],
        status: 'ready',
    }));

    const t0 = performance.now();
    const filtered = filterWallpapers(items, { query: 'cyber', source: 'we', kind: 'we-scene' });
    const filterMs = performance.now() - t0;
    assert.ok(filtered.length > 0);
    assert.ok(filterMs < 200, `filterWallpapers took ${filterMs.toFixed(1)}ms (>200ms)`);

    const t1 = performance.now();
    const smart = evaluateSmartCollection(
        { id: 'sm', name: 'Cyber', rules: { origin: 'all', kinds: [], tags: ['cyber'], query: 'night', onlyFavorites: false, minRating: 0 } },
        items,
    );
    const smartMs = performance.now() - t1;
    assert.equal(smart.length, 2000);
    assert.ok(smartMs < 200, `evaluateSmartCollection took ${smartMs.toFixed(1)}ms (>200ms)`);

    const scheduler = createWallpaperScheduler();
    const t2 = performance.now();
    for (let turn = 0; turn < 100; turn += 1) {
        const res = scheduler.select({ items: smart, strategy: 'shuffle-bag', turn });
        assert.ok(res.wallpaperId);
    }
    const switchMs = performance.now() - t2;
    assert.ok(switchMs < 200, `100 scheduler switches took ${switchMs.toFixed(1)}ms (>200ms)`);
});

test('v0.6: pruneMissing removes deleted local file references while preserving valid files', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-prune-'));
    try {
        const keepFile = path.join(tmp, 'keep.png');
        const goneFile = path.join(tmp, 'gone.png');
        await fs.promises.writeFile(keepFile, 'png');
        await fs.promises.writeFile(goneFile, 'png');

        const local = createLocalFiles(null, { filesPath: path.join(tmp, 'local.json') });
        await local.remember([keepFile, goneFile]);
        await fs.promises.unlink(goneFile);

        const res = await local.pruneMissing();
        assert.equal(res.removed, 1);
        assert.equal(res.remaining, 1);

        const remaining = await local.items();
        assert.equal(remaining.length, 1);
        assert.equal(remaining[0].status, 'ready');
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
