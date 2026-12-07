'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectFolder, createLocalFiles, safeResolveInside, mediaKind } = require('../../mod/src/main/local-files.cjs');

test('T-01: batch remember deduplicates identical files and persists across reload', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-local-'));
    try {
        const img1 = path.join(tmp, 'a.png');
        const vid1 = path.join(tmp, 'b.mp4');
        const gif1 = path.join(tmp, 'c.gif');
        await fs.promises.writeFile(img1, 'png');
        await fs.promises.writeFile(vid1, 'mp4');
        await fs.promises.writeFile(gif1, 'gif');

        assert.equal(mediaKind(img1), 'image');
        assert.equal(mediaKind(vid1), 'video');
        assert.equal(mediaKind(gif1), 'animated-image');

        const dataDir = path.join(tmp, 'mod-data');
        const api = {
            storage: {
                paths: { data: dataDir },
                async get(key) {
                    assert.equal(key, 'batch-files-v1');
                    return [{ path: gif1 }];
                },
            },
        };
        const mgr1 = createLocalFiles(api);
        const r1 = await mgr1.remember([img1, vid1, img1, path.join(tmp, 'missing.jpg')]);
        assert.equal(r1.added, 2);
        assert.equal(r1.duplicates, 1);
        assert.equal(r1.skipped, 1);

        const mgr2 = createLocalFiles({ storage: { paths: { data: dataDir } } });
        const loaded = await mgr2.items();
        assert.deepEqual(loaded.map((item) => item.kind).sort(), ['animated-image', 'image', 'video']);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('T-10: collectFolder scans nested dirs and safeResolveInside blocks traversal', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-sec-'));
    try {
        const root = path.join(tmp, 'root');
        const sub = path.join(root, 'nested');
        const outside = path.join(tmp, 'secret.txt');
        await fs.promises.mkdir(sub, { recursive: true });
        await fs.promises.writeFile(path.join(sub, 'ok.webp'), 'webp');
        await fs.promises.writeFile(outside, 'secret');

        const scan = await collectFolder(root);
        assert.equal(scan.files.length, 1);

        const ok = await safeResolveInside(root, 'nested/ok.webp');
        assert.ok(ok && ok.endsWith('ok.webp'));

        assert.equal(await safeResolveInside(root, '../secret.txt'), null);
        assert.equal(await safeResolveInside(root, '..\\secret.txt'), null);
        assert.equal(await safeResolveInside(root, outside), null);
        assert.equal(await safeResolveInside(root, 'nested/ok.webp\0.png'), null);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
