import test from 'node:test';
import assert from 'node:assert/strict';
import { createWallpaperScheduler } from '../../mod/src/shared/scheduler.mjs';
import { songMatchKeys } from '../../mod/src/shared/schema.mjs';

const makeItems = (n) => Array.from({ length: n }, (_, i) => ({
    id: `wp-${i + 1}`,
    title: `Wallpaper ${i + 1}`,
    kind: 'image',
    origin: 'local',
    status: 'ready',
}));

test('T-02: empty collection and full blacklist fall back safely without infinite loop', () => {
    const scheduler = createWallpaperScheduler();
    const items = makeItems(3);
    const col = [{ id: 'c1', name: 'Empty', wallpaperIds: [] }];

    const res1 = scheduler.select({ items, collections: col, activeCollectionId: 'c1' });
    assert.ok(res1.wallpaper);
    assert.equal(res1.reason, 'fallback:all');

    const res2 = scheduler.select({ items, blacklist: items.map((i) => i.id) });
    assert.equal(res2.wallpaper, null);
    assert.equal(res2.reason, 'empty');
});

test('T-03: same song title from different sources never collides in binding match', () => {
    const s1 = { source: 'netease', id: '100', title: '晴天', artist: '周杰伦', album: '叶惠美' };
    const s2 = { source: 'qq', id: '100', title: '晴天', artist: '周杰伦', album: '叶惠美' };
    const k1 = songMatchKeys(s1);
    const k2 = songMatchKeys(s2);
    assert.notEqual(k1.songKey, k2.songKey);

    const scheduler = createWallpaperScheduler();
    const items = makeItems(3);
    const bindings = [{
        id: 'b1',
        scope: 'song',
        matchKey: k1.songKey,
        target: { type: 'wallpaper', id: 'wp-2' },
        enabled: true,
        priority: 100,
    }];

    const hit = scheduler.select({ items, bindings, song: s1 });
    assert.equal(hit.wallpaperId, 'wp-2');
    assert.equal(hit.reason, 'binding:song');

    const miss = scheduler.select({ items, bindings, song: s2 });
    assert.notEqual(miss.reason, 'binding:song');
});

test('T-04: shuffle-bag visits all items without repeating in one cycle, deterministic is reproducible', () => {
    const items = makeItems(4);
    const scheduler = createWallpaperScheduler({ rng: () => 0.37 });
    const seen = new Set();
    for (let i = 0; i < 4; i += 1) {
        const res = scheduler.select({ items, strategy: 'shuffle-bag', turn: i });
        seen.add(res.wallpaperId);
    }
    assert.equal(seen.size, 4);

    const d1 = createWallpaperScheduler();
    const d2 = createWallpaperScheduler();
    const a = d1.select({ items, strategy: 'deterministic', seed: 'abc', turn: 7 });
    const b = d2.select({ items, strategy: 'deterministic', seed: 'abc', turn: 7 });
    assert.equal(a.wallpaperId, b.wallpaperId);
});

test('Priority order: locked > song > album > artist > collection, plus history prev/next', () => {
    const items = makeItems(5);
    const song = { source: 'netease', id: '42', title: 'Song', artist: 'ArtistA', album: 'AlbumA' };
    const keys = songMatchKeys(song);
    const bindings = [
        { id: 'ba', scope: 'artist', matchKey: keys.artistKey, target: { type: 'wallpaper', id: 'wp-3' }, enabled: true, priority: 100 },
        { id: 'bs', scope: 'song', matchKey: keys.songKey, target: { type: 'wallpaper', id: 'wp-2' }, enabled: true, priority: 50 },
    ];
    const scheduler = createWallpaperScheduler();

    const r1 = scheduler.select({ items, bindings, song });
    assert.equal(r1.wallpaperId, 'wp-2');
    assert.equal(r1.reason, 'binding:song');

    const r2 = scheduler.select({ items, bindings, song, lockedId: 'wp-5' });
    assert.equal(r2.wallpaperId, 'wp-5');
    assert.equal(r2.reason, 'locked');

    const prev = scheduler.previous(items);
    assert.equal(prev.wallpaperId, 'wp-2');
    const next = scheduler.nextFromHistory(items);
    assert.equal(next.wallpaperId, 'wp-5');
});

test('history skips blacklisted wallpapers in either direction', () => {
    const items = makeItems(3);
    const scheduler = createWallpaperScheduler();
    for (const { id } of items) scheduler.select({ items, fixedId: id });

    const blacklist = [items[1].id];
    assert.equal(scheduler.previous(items, blacklist).wallpaperId, items[0].id);
    assert.equal(scheduler.previous(items, blacklist), null);
    assert.equal(scheduler.nextFromHistory(items, blacklist).wallpaperId, items[2].id);
});

test('missing bindings are skipped and an active lower-priority collection keeps its current wallpaper', () => {
    const items = [
        { id: 'missing', status: 'missing' },
        { id: 'a', status: 'ready' },
        { id: 'b', status: 'ready' },
    ];
    const song = { source: 'fixture', id: '01', title: 'Track', artist: 'Artist', album: 'Album' };
    const keys = songMatchKeys(song);
    const collection = { id: 'album-pool', wallpaperIds: ['a', 'b'] };
    const bindings = [
        { id: 'first', scope: 'song', matchKey: keys.songKey, target: { type: 'wallpaper', id: 'missing' } },
        { id: 'next', scope: 'album', matchKey: keys.albumKey, target: { type: 'collection', id: 'album-pool' } },
    ];
    const scheduler = createWallpaperScheduler();
    const args = { items, collections: [collection], bindings, song, strategy: 'sequential' };
    const selected = scheduler.select({ ...args, current: { wallpaperId: 'b', ruleId: 'next' } });
    assert.equal(selected.wallpaperId, 'b');
    assert.equal(selected.reason, 'binding:album:collection');
    const manual = scheduler.select({ ...args, fixedId: 'a' });
    assert.equal(manual.wallpaperId, 'a');
    assert.equal(manual.reason, 'fixed');
});
