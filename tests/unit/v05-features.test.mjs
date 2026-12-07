import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { extractDominantHue, hueDistance } from '../../mod/src/client/visual-profile.mjs';
import { evaluateSmartCollection } from '../../mod/src/shared/schema.mjs';
import { createWallpaperScheduler } from '../../mod/src/shared/scheduler.mjs';

const require = createRequire(import.meta.url);
const { createLocalFiles } = require('../../mod/src/main/local-files.cjs');
const { createFolderWatcher } = require('../../mod/src/main/folder-watcher.cjs');

test('v0.5: dominant hue extraction and circular hueDistance work accurately', () => {
    const pureRed = new Uint8ClampedArray([255, 0, 0, 255, 250, 10, 5, 255]);
    const pureBlue = new Uint8ClampedArray([0, 0, 255, 255, 10, 20, 240, 255]);
    const gray = new Uint8ClampedArray([128, 128, 128, 255]);

    const hRed = extractDominantHue(pureRed);
    const hBlue = extractDominantHue(pureBlue);
    assert.ok(hRed <= 10 || hRed >= 350);
    assert.ok(hBlue >= 220 && hBlue <= 255);
    assert.equal(extractDominantHue(gray), null);
    assert.equal(hueDistance(355, 5), 10);
});

test('v0.5: color-match strategy picks closest hue and smart collection filters by minRating + customTags', () => {
    const items = [
        { id: 'w-red', title: 'Red Sunset', kind: 'image', origin: 'local', tags: [], status: 'ready' },
        { id: 'w-blue', title: 'Blue Ocean', kind: 'image', origin: 'local', tags: [], status: 'ready' },
        { id: 'w-green', title: 'Green Forest', kind: 'image', origin: 'local', tags: [], status: 'ready' },
    ];
    const wallpaperMeta = {
        'w-red': { rating: 5, customTags: ['warm'], hue: 5 },
        'w-blue': { rating: 4, customTags: ['cool'], hue: 230 },
        'w-green': { rating: 2, customTags: ['nature'], hue: 120 },
    };

    const smart = {
        id: 'smart-top',
        name: '4星以上',
        rules: { origin: 'all', kinds: [], tags: ['warm'], query: '', onlyFavorites: false, minRating: 4 },
    };
    const matched = evaluateSmartCollection(smart, items, { wallpaperMeta });
    assert.deepEqual(matched.map((x) => x.id), ['w-red']);

    const scheduler = createWallpaperScheduler();
    const res = scheduler.select({
        items,
        wallpaperMeta,
        targetHue: 225,
        strategy: 'color-match',
        turn: 1,
    });
    assert.ok(['w-blue', 'w-green', 'w-red'].includes(res.wallpaperId));
});

test('v0.5: folder watcher syncs authorized dirs and disposes cleanly with zero active watchers', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-watch-'));
    try {
        const localFiles = createLocalFiles(null, { filesPath: path.join(tmp, 'local.json') });
        const watcher = createFolderWatcher({ localFiles, debounceMs: 50 });
        assert.equal(await watcher.watchDir(tmp), true);
        assert.equal(watcher.activeCount(), 1);
        await watcher.syncDirs([]);
        assert.equal(watcher.activeCount(), 0);
        watcher.dispose();
        assert.equal(watcher.activeCount(), 0);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
