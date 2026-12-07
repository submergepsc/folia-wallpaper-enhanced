import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { evaluateSmartCollection, resolveTimelineCue, songMatchKeys } from '../../mod/src/shared/schema.mjs';
import { createWallpaperScheduler } from '../../mod/src/shared/scheduler.mjs';
import { BUILTIN_SHADERS } from '../../mod/src/client/shader-renderer.mjs';

const require = createRequire(import.meta.url);
const { buildExportPayload, mergeImportPayload, defaultState } = require('../../mod/src/shared/schema.cjs');

test('M3: smart collection filters by origin/kind/tags/query/favorites and integrates with scheduler', () => {
    const items = [
        { id: 'w1', title: 'Cyber Night', kind: 'we-scene', origin: 'we', tags: ['cyber', 'dark'], status: 'ready' },
        { id: 'w2', title: 'Sunny Beach', kind: 'image', origin: 'local', tags: ['bright'], status: 'ready' },
        { id: 'w3', title: 'Cyber Rain', kind: 'video', origin: 'local', tags: ['cyber', 'rain'], status: 'ready' },
    ];
    const smart = {
        id: 'smart-cyber',
        name: 'Cyber Favorites',
        rules: { origin: 'all', kinds: [], tags: ['cyber'], query: '', onlyFavorites: true },
    };

    const matched = evaluateSmartCollection(smart, items, { favorites: ['w1', 'w2'], blacklist: [] });
    assert.deepEqual(matched.map((x) => x.id), ['w1']);

    const scheduler = createWallpaperScheduler();
    const decision = scheduler.select({
        items,
        smartCollections: [smart],
        favorites: ['w1', 'w2'],
        activeCollectionId: 'smart-cyber',
    });
    assert.equal(decision.wallpaperId, 'w1');
    assert.equal(decision.reason, 'smart-collection');
});

test('M3: song timeline resolves active cue by playback position and respects source isolation', () => {
    const song = { source: 'netease', id: '777', title: 'Night Drive', artist: 'Artist' };
    const otherSourceSong = { source: 'qq', id: '777', title: 'Night Drive', artist: 'Artist' };
    const { songKey } = songMatchKeys(song);
    const timelines = [{
        id: 'tl-1',
        songKey,
        label: 'Night Drive',
        enabled: true,
        cues: [
            { atSec: 0, wallpaperId: 'w1', presetId: null, atmosphere: 'dust' },
            { atSec: 45, wallpaperId: 'shader:aurora', presetId: null, atmosphere: 'rain' },
        ],
    }];

    const c1 = resolveTimelineCue(timelines, song, 12);
    assert.equal(c1.cue.wallpaperId, 'w1');
    const c2 = resolveTimelineCue(timelines, song, 60);
    assert.equal(c2.cue.wallpaperId, 'shader:aurora');
    assert.equal(resolveTimelineCue(timelines, otherSourceSong, 60), null);
});

test('M3: builtin GLSL shaders are well-formed and v3 export/import preserves smartCollections & timelines', () => {
    assert.ok(BUILTIN_SHADERS.length >= 3);
    for (const s of BUILTIN_SHADERS) {
        assert.equal(s.kind, 'shader');
        assert.match(s.fragmentSource, /void\s+main\s*\(/);
    }

    const base = defaultState();
    base.smartCollections.push({ id: 'sm1', name: 'Shaders', rules: { origin: 'shader', kinds: ['shader'], tags: [], query: '', onlyFavorites: false } });
    base.timelines.push({ id: 'tl1', songKey: 'song:netease:1', label: 'Demo', enabled: true, cues: [{ atSec: 10, wallpaperId: 'shader:aurora', presetId: null, atmosphere: null }] });
    base.customShaders.push({ id: 'shader:custom-1', title: 'My GLSL', fragmentSource: 'void main(){gl_FragColor=vec4(1.0);}', createdAt: 1 });

    const exported = buildExportPayload(base);
    assert.equal(exported.schemaVersion, 3);
    const imported = mergeImportPayload(defaultState(), exported, { replace: false });
    assert.equal(imported.smartCollections.length, 1);
    assert.equal(imported.timelines.length, 1);
    assert.equal(imported.customShaders.length, 1);
});
