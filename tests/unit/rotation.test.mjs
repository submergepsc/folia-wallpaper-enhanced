import test from 'node:test';
import assert from 'node:assert/strict';
import { createWallpaperRotation, durationMs, trackIdentity } from '../../mod/src/client/rotation.mjs';

const fakeVideo = () => {
    const listeners = new Map();
    return {
        loop: true,
        currentTime: 5,
        ended: false,
        playCount: 0,
        addEventListener(type, fn) { listeners.set(type, fn); },
        removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
        play() { this.playCount += 1; return Promise.resolve(); },
        emitEnded() { this.ended = true; listeners.get('ended')?.(); },
    };
};

test('durationMs clamps invalid and fractional values safely', () => {
    assert.equal(durationMs(0.5, 'seconds', 3), 1000);
    assert.equal(durationMs(2, 'minutes', 3), 120_000);
    assert.equal(durationMs('bad', 'minutes', 5), 300_000);
});

test('trackIdentity distinguishes different songs with same cover', () => {
    const k1 = trackIdentity({ source: 'netease', id: '1', title: 'A', artist: 'X' }, 'cover.jpg');
    const k2 = trackIdentity({ source: 'netease', id: '2', title: 'B', artist: 'X' }, 'cover.jpg');
    assert.notEqual(k1, k2);
});

test('video plays N complete times in media mode and pauses cleanly with music', () => {
    let clock = 0;
    const advances = [];
    const rot = createWallpaperRotation({ onAdvance: (r) => advances.push(r), now: () => clock });
    const video = fakeVideo();
    const settings = { mode: 'random', reshuffle: 'media', videoPlayCount: 2, syncPause: true };

    rot.update({ settings, trackKey: 't1', paused: false, active: true });
    rot.attach({ id: 'v1', kind: 'video', video, epoch: 1 });
    assert.equal(video.loop, false);

    video.emitEnded();
    assert.equal(advances.length, 0);
    assert.equal(video.playCount, 1);

    // Pause before second end -> deferred until resume
    rot.update({ settings, trackKey: 't1', paused: true, active: true });
    video.emitEnded();
    assert.equal(advances.length, 0);

    rot.update({ settings, trackKey: 't1', paused: false, active: true });
    assert.deepEqual(advances, ['video-ended']);
    rot.dispose();
});

test('T-07: preview/inactive mode never rotates and restores video loop on dispose', () => {
    let clock = 0;
    const advances = [];
    const rot = createWallpaperRotation({ onAdvance: (r) => advances.push(r), now: () => clock });
    const video = fakeVideo();
    const settings = { mode: 'random', reshuffle: 'interval', intervalValue: 1, intervalUnit: 'seconds' };

    rot.update({ settings, trackKey: 't1', paused: false, active: false });
    rot.attach({ id: 'v1', kind: 'video', video, epoch: 1 });
    clock += 5000;
    rot.update({ settings, trackKey: 't1', paused: false, active: false });
    assert.equal(advances.length, 0);
    assert.equal(video.loop, true);
    rot.dispose();
});
