import assert from 'node:assert/strict';
import test from 'node:test';
import { createThemeFollower, paletteFromPixels } from '../../mod/src/client/theme-follow.mjs';

const nextTask = () => new Promise(setImmediate);

function makeHost() {
    const writes = [];
    const handlers = new Map();
    const override = { writable: true, modId: null };
    let time = 0;
    return {
        writes, override, handlers,
        clock: () => time,
        advance: () => { time += 4000; },
        emit(origin) { handlers.get('theme.overrideChanged')?.({ override, origin }); },
        folium: {
            modId: 'folia-wallpaper-enhanced',
            env: { context: 'main' },
            events: { on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event); } },
            theme: {
                getOverride: () => override,
                fromColors: (palette) => ({ palette }),
                apply(theme) {
                    override.modId = 'folia-wallpaper-enhanced';
                    writes.push(theme.palette);
                    return { ok: true, override };
                },
                release() {
                    assert.equal(override.modId, 'folia-wallpaper-enhanced');
                    override.modId = null;
                    writes.push('release');
                    return true;
                },
            },
        },
    };
}

test('palette ignores transparent pixels and finds the dominant colors', () => {
    const rgba = Uint8ClampedArray.from([
        0, 200, 0, 0,
        200, 40, 32, 255,
        203, 45, 36, 255,
        24, 120, 215, 255,
    ]);
    assert.deepEqual(paletteFromPixels(rgba), ['#ca2b22', '#1878d7']);
});

test('theme follow yields to a user choice and releases only its own overlay', async () => {
    const host = makeHost();
    const follower = createThemeFollower(host.folium, { readPalette: async (url) => [url], clock: host.clock });
    follower.update('wallpaper', '#ffaa00');
    await nextTask();
    assert.deepEqual(host.writes, [['#ffaa00']]);
    follower.update('wallpaper', '#ffaa00');
    assert.equal(host.writes.length, 1);

    host.override.modId = null;
    host.emit({ kind: 'user', modId: null });
    host.advance();
    follower.update('wallpaper', '#112233');
    await nextTask();
    assert.equal(host.writes.length, 1);

    follower.update('off');
    follower.update('cover', '#112233');
    await nextTask();
    assert.deepEqual(host.writes.at(-1), ['#112233']);
    follower.detach();
    follower.dispose();
    assert.equal(host.writes.at(-1), 'release');
    assert.equal(host.writes.filter((entry) => entry === 'release').length, 1);
    assert.equal(host.handlers.size, 0);
});

test('stale samples cannot replace a newer theme and host preference is respected', async () => {
    const host = makeHost();
    let finishSlow;
    let initialSignal;
    const follower = createThemeFollower(host.folium, {
        clock: host.clock,
        readPalette: (url, signal) => {
            if (url !== 'slow') return Promise.resolve(['#224466']);
            initialSignal = signal;
            return new Promise((resolve) => { finishSlow = resolve; });
        },
    });
    follower.update('wallpaper', 'slow');
    follower.update('wallpaper', 'new');
    assert.equal(initialSignal.aborted, true);
    await nextTask();
    finishSlow(['#ff0000']);
    await nextTask();
    assert.deepEqual(host.writes, [['#224466']]);

    host.override.modId = 'other-mod';
    host.emit({ kind: 'mod', modId: 'other-mod' });
    host.advance();
    follower.update('wallpaper', 'again');
    follower.dispose();
    assert.deepEqual(host.writes, [['#224466']]);
    assert.equal(host.override.modId, 'other-mod');
});

test('R2 precomputed palette and hue bypass sampling and drive color matching', async () => {
    const { createWallpaperScheduler } = await import('../../mod/src/shared/scheduler.mjs');
    const host = makeHost();
    const visual = { palette: ['#abcd12', '#aaaaff'], hue: 200 };
    const follower = createThemeFollower(host.folium, { readPalette: async () => assert.fail('unexpected sampling'), clock: host.clock });
    follower.update('wallpaper', 'cover', visual);
    await nextTask();
    assert.deepEqual(host.writes, [visual.palette]);
    follower.dispose();
    const match = createWallpaperScheduler().select({
        strategy: 'color-match', targetHue: 201,
        items: [{ id: 'other', hue: 100 }, { id: 'remote', visual }],
    });
    assert.equal(match.wallpaperId, 'remote');
});
