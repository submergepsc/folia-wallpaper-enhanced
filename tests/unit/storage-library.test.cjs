'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStateStore } = require('../../mod/src/main/storage.cjs');
const { createLibraryManager } = require('../../mod/src/main/library.cjs');

test('T-09: atomic JSON store persists collections/bindings and recovers from corrupted primary via .bak', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-store-'));
    try {
        const statePath = path.join(tmp, 'state.json');
        const store1 = createStateStore(null, { filePath: statePath });
        const lib1 = createLibraryManager(store1);

        await lib1.toggleFavorite('wp-1');
        const col = await lib1.saveCollection({ name: 'Night Vibes', wallpaperIds: ['wp-1', 'wp-2'] });
        await lib1.upsertBinding({
            scope: 'song',
            matchKey: 'song:netease:123',
            label: 'Test Song',
            target: { type: 'collection', id: col.id },
        });
        await lib1.setPerWallpaper('wp-1', { fit: 'blur-fill', focusX: 40, focusY: 20, dimOffset: 10, speed: 0.75 });

        const snap = await lib1.getState();
        assert.deepEqual(snap.favorites, ['wp-1']);
        assert.equal(snap.collections.length, 1);
        assert.equal(snap.bindings.length, 1);
        assert.equal(snap.perWallpaper['wp-1'].fit, 'blur-fill');

        // Corrupt primary file; store must recover from .bak
        await fs.promises.writeFile(statePath, '{corrupted json', 'utf8');
        const store2 = createStateStore(null, { filePath: statePath });
        const recovered = await store2.getSnapshot();
        assert.equal(recovered.collections.length, 1);
        assert.equal(recovered.bindings.length, 1);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
