'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dedupeLibraryCandidates } = require('../../mod/src/main/dedupe.cjs');
const { createLocalFiles } = require('../../mod/src/main/local-files.cjs');

test('dedupe removes exact path duplicates across WE and local while preserving user-rated item', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-dedupe-'));
    try {
        const videoFile = path.join(tmp, 'clip.mp4');
        await fs.promises.writeFile(videoFile, Buffer.from('same-video-bytes-123456'));

        const candidates = [
            {
                raw: { absFile: videoFile, sizeBytes: 23 },
                serialized: { id: 'l-clip', title: 'clip', kind: 'we-video', origin: 'we', source: 'local', status: 'ready', previewUrl: null },
            },
            {
                raw: { absFile: videoFile, sizeBytes: 23 },
                serialized: { id: 'local-1234', title: 'clip', kind: 'video', origin: 'local', source: 'custom', status: 'ready', previewUrl: null },
            },
        ];

        // Without user state -> WE item wins
        const res1 = await dedupeLibraryCandidates(candidates, {});
        assert.equal(res1.items.length, 1);
        assert.equal(res1.removedCount, 1);
        assert.equal(res1.items[0].id, 'l-clip');

        // When user rated the local copy -> local item is preserved
        const res2 = await dedupeLibraryCandidates(candidates, {
            wallpaperMeta: { 'local-1234': { rating: 4, customTags: [] } },
        });
        assert.equal(res2.items.length, 1);
        assert.equal(res2.removedCount, 1);
        assert.equal(res2.items[0].id, 'local-1234');
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('dedupe removes byte-identical copies in different folders without collapsing different same-size files', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-dedupe-content-'));
    try {
        const dirA = path.join(tmp, 'a');
        const dirB = path.join(tmp, 'b');
        await fs.promises.mkdir(dirA);
        await fs.promises.mkdir(dirB);

        const payload1 = Buffer.alloc(96 * 1024, 0x41);
        const payload2 = Buffer.from(payload1);
        payload2[48 * 1024] = 0x42;
        const fileA = path.join(dirA, '17639881218182528.mp4');
        const fileB = path.join(dirB, '17639881218182528.mp4');
        const fileDifferent = path.join(dirB, 'different_same_size.mp4');

        await fs.promises.writeFile(fileA, payload1);
        await fs.promises.writeFile(fileB, payload1);
        await fs.promises.writeFile(fileDifferent, payload2);

        const candidates = [
            {
                raw: { absFile: fileA },
                serialized: { id: 'w-1', title: '17639881218182528', kind: 'we-video', origin: 'we', source: 'workshop', status: 'ready', previewUrl: 'http://127.0.0.1/p1' },
            },
            {
                raw: { absFile: fileB },
                serialized: { id: 'l-1', title: '17639881218182528', kind: 'we-video', origin: 'we', source: 'local', status: 'ready', previewUrl: null },
            },
            {
                raw: { absFile: fileDifferent },
                serialized: { id: 'local-diff', title: 'different_same_size', kind: 'video', origin: 'local', source: 'custom', status: 'ready', previewUrl: null },
            },
        ];

        const res = await dedupeLibraryCandidates(candidates, {});
        assert.equal(res.removedCount, 1);
        assert.deepEqual(res.items.map((x) => x.id), ['w-1', 'local-diff']);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('local-files remember detects same-name different-content conflicts: defaults to skip, supports replace and keep', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-conflict-'));
    try {
        const dirA = path.join(tmp, 'a');
        const dirB = path.join(tmp, 'b');
        await fs.promises.mkdir(dirA);
        await fs.promises.mkdir(dirB);

        const fileA = path.join(dirA, 'hero.jpg');
        const fileB = path.join(dirB, 'hero.jpg');
        const original = Buffer.alloc(96 * 1024, 0x41);
        const updated = Buffer.from(original);
        updated[48 * 1024] = 0x42;
        await fs.promises.writeFile(fileA, original);
        await fs.promises.writeFile(fileB, updated);

        const lf = createLocalFiles(null, { filesPath: path.join(tmp, 'local-files.json') });
        const first = await lf.remember([fileA]);
        assert.equal(first.added, 1);
        const origId = first.firstId;

        // Default: skip (do not replace)
        const skippedRes = await lf.remember([fileB]);
        assert.equal(skippedRes.added, 0);
        assert.equal(skippedRes.replaced, 0);
        assert.equal(skippedRes.skippedConflicts, 1);
        assert.equal((await lf.items())[0].absFile, await fs.promises.realpath(fileA));

        // User chooses replace -> updates path while preserving original ID
        let askedCount = 0;
        const replaceRes = await lf.remember([fileB], {
            onNameConflict: async (conflicts) => {
                askedCount = conflicts.length;
                return 'replace';
            },
        });
        assert.equal(askedCount, 1);
        assert.equal(replaceRes.replaced, 1);
        const afterReplace = await lf.items();
        assert.equal(afterReplace.length, 1);
        assert.equal(afterReplace[0].id, origId);
        assert.equal(afterReplace[0].absFile, await fs.promises.realpath(fileB));

        // User chooses keep -> keeps both files
        const keepRes = await lf.remember([fileA], { onNameConflict: async () => 'keep' });
        assert.equal(keepRes.added, 1);
        assert.equal((await lf.items()).length, 2);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('local-files recovers from corrupted primary via .bak and skips external WE paths on import', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-lf-bak-'));
    try {
        const filesPath = path.join(tmp, 'local-files.json');
        const img1 = path.join(tmp, 'one.jpg');
        const img2 = path.join(tmp, 'two.jpg');
        const weImg = path.join(tmp, 'in-we.jpg');
        await fs.promises.writeFile(img1, Buffer.from('img-one'));
        await fs.promises.writeFile(img2, Buffer.from('img-two'));
        await fs.promises.writeFile(weImg, Buffer.from('img-we'));

        const lf1 = createLocalFiles(null, { filesPath });
        await lf1.remember([img1]);
        // Second write creates .bak of img1 and saves [img1, img2]
        const weSet = new Set([(await fs.promises.realpath(weImg)).toLowerCase()]);
        const res = await lf1.remember([img2, weImg], { externalPaths: weSet });
        assert.equal(res.added, 1);
        assert.equal(res.duplicates, 1);

        // Corrupt primary JSON -> new instance should recover from .bak without throwing
        await fs.promises.writeFile(filesPath, '{corrupted json!!!', 'utf8');
        const lf2 = createLocalFiles(null, { filesPath });
        const recovered = await lf2.items();
        assert.equal(recovered.length, 1);
        assert.equal(recovered[0].title, 'one');
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('libraryManager prunes orphan local-* IDs and performs atomic batch tag & collection removal', async () => {
    const { createStateStore } = require('../../mod/src/main/storage.cjs');
    const { createLibraryManager } = require('../../mod/src/main/library.cjs');
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-orphans-'));
    try {
        const store = createStateStore(null, { filePath: path.join(tmp, 'state.json') });
        const mgr = createLibraryManager(store);

        await mgr.toggleFavorite('local-dead111111111111111111');
        await mgr.toggleFavorite('local-live111111111111111111');
        await mgr.toggleFavorite('w-999');
        const col = await mgr.saveCollection({ name: 'Mix', wallpaperIds: ['local-dead111111111111111111', 'local-live111111111111111111', 'w-999'] });
        const revBefore = (await mgr.getState()).revision;
        const batchRes = await mgr.setWallpaperMetaBatch(['local-dead111111111111111111', 'local-live111111111111111111'], { addTags: ['night', 'blue'] });
        assert.equal(batchRes.updated, 2);
        assert.equal(batchRes.state.revision, revBefore + 1); // single atomic write!

        const pruned = await mgr.pruneOrphanLocalIds(new Set(['local-live111111111111111111']));
        assert.ok(pruned.removedRefs >= 3);
        assert.deepEqual(pruned.state.favorites, ['local-live111111111111111111', 'w-999']);
        assert.equal(pruned.state.wallpaperMeta['local-dead111111111111111111'], undefined);
        assert.deepEqual(pruned.state.wallpaperMeta['local-live111111111111111111'].customTags, ['night', 'blue']);
        assert.deepEqual(pruned.state.collections[0].wallpaperIds, ['local-live111111111111111111', 'w-999']);

        const rmCol = await mgr.removeFromCollectionBatch(col.id, ['local-live111111111111111111']);
        assert.equal(rmCol.removed, 1);
        assert.deepEqual(rmCol.state.collections[0].wallpaperIds, ['w-999']);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
