import test from 'node:test';
import assert from 'node:assert/strict';
import { averageLuminanceFromRgba, recommendedAutoDim, nightModeDimOffset } from '../../mod/src/client/visual-profile.mjs';

test('averageLuminanceFromRgba computes perceived brightness accurately', () => {
    const black = new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 255]);
    const white = new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255]);
    assert.equal(averageLuminanceFromRgba(black), 0);
    assert.equal(Math.round(averageLuminanceFromRgba(white) * 100), 100);
});

test('recommendedAutoDim protects dark-theme readability and avoids darkening daylight themes', () => {
    assert.equal(recommendedAutoDim(0.2, { isDaylight: false }), 0);
    assert.ok(recommendedAutoDim(0.9, { isDaylight: false }) >= 40);
    assert.equal(recommendedAutoDim(0.9, { isDaylight: true }), 0);
});

test('nightModeDimOffset applies soft dimming during evening/late-night hours only when enabled', () => {
    assert.equal(nightModeDimOffset(23, false), 0);
    assert.equal(nightModeDimOffset(14, true), 0);
    assert.equal(nightModeDimOffset(20, true), 8);
    assert.equal(nightModeDimOffset(23, true), 18);
    assert.equal(nightModeDimOffset(3, true), 18);
});
