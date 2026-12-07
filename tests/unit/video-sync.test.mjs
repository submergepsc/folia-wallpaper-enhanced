import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVideoTargetTime, shouldSeekVideo, isChorusAtPosition } from '../../mod/src/client/video-sync.mjs';

test('T-08: computeVideoTargetTime handles positive/negative offsets and loop wrap', () => {
    assert.equal(computeVideoTargetTime({ songPosition: 10, offsetSec: 2, videoDuration: 30, loop: true }), 12);
    assert.equal(computeVideoTargetTime({ songPosition: 35, offsetSec: 0, videoDuration: 30, loop: true }), 5);
    assert.equal(computeVideoTargetTime({ songPosition: 2, offsetSec: -5, videoDuration: 30, loop: true }), 0);
    assert.equal(computeVideoTargetTime({ songPosition: 45, offsetSec: 0, videoDuration: 30, loop: false }), 30);
});

test('T-08: shouldSeekVideo avoids jitter within 250ms and respects loop seam', () => {
    assert.equal(shouldSeekVideo({ currentTime: 10.1, targetTime: 10.2, videoDuration: 30 }), false);
    assert.equal(shouldSeekVideo({ currentTime: 10.0, targetTime: 10.6, videoDuration: 30 }), true);
    // Near loop seam (29.95s vs 0.05s is only 0.1s apart on a 30s loop)
    assert.equal(shouldSeekVideo({ currentTime: 29.95, targetTime: 0.05, videoDuration: 30 }), false);
    // Forced sync corrects smaller drift
    assert.equal(shouldSeekVideo({ currentTime: 10.0, targetTime: 10.1, videoDuration: 30, force: true }), true);
});

test('isChorusAtPosition detects chorus lines by flag or songPart', () => {
    const lines = [
        { startTime: 0, endTime: 10, isChorus: false, songPart: 'Verse' },
        { startTime: 10, endTime: 20, isChorus: true, songPart: 'Chorus' },
        { startTime: 20, endTime: 30, songPart: 'Pre-Chorus' },
    ];
    assert.equal(isChorusAtPosition(lines, 5), false);
    assert.equal(isChorusAtPosition(lines, 15), true);
    assert.equal(isChorusAtPosition(lines, 25), true);
    assert.equal(isChorusAtPosition(lines, 35), false);
});
