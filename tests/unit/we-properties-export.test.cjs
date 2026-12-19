'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseWePropertiesObject, toWeApplyPayload } = require('../../mod/src/main/we-properties.cjs');
const { createStateStore } = require('../../mod/src/main/storage.cjs');
const { createLibraryManager } = require('../../mod/src/main/library.cjs');

test('WE properties parser filters unsupported types, strips HTML, and preserves order', () => {
    const parsed = parseWePropertiesObject({
        b_slider: { type: 'slider', text: '<b>Speed</b>', value: 1.5, min: 0.5, max: 3, step: 0.1, order: 2 },
        a_bool: { type: 'bool', text: 'Show Clock', value: true, order: 1 },
        c_combo: { type: 'combo', text: 'Mode', value: '2', options: [{ label: 'One', value: 1 }, { label: 'Two', value: 2 }], order: 3 },
        unsafe_file: { type: 'file', text: 'Secret File', value: 'C:\\secret.png', order: 0 },
    });

    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].key, 'a_bool');
    assert.equal(parsed[1].label, 'Speed');
    assert.equal(parsed[2].type, 'combo');
    assert.deepEqual(toWeApplyPayload({ a_bool: false, b_slider: 2 }), { a_bool: { value: false }, b_slider: { value: 2 } });
});

test('Presets, WE property overrides, and portable config export/import round-trip safely', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fwe-v2-'));
    try {
        const storeA = createStateStore(null, { filePath: path.join(tmp, 'a.json') });
        const libA = createLibraryManager(storeA);

        await libA.savePreset({ name: 'Late Night', fit: 'blur-fill', dim: 45, kenBurns: true, parallaxStrength: 75, lyricBandDim: 30, lyricBandPos: 'center' });
        await libA.setWallpaperMeta('unsampled', { rating: 5 });
        await libA.setWallpaperMetaBatch(['tagged'], { addTags: ['night'] });
        await libA.setWallpaperMeta('red', { hue: 0 });
        await libA.setWeProperties('we-123', { show_clock: false, speed: 1.2 });
        const b = await libA.upsertBinding({
            scope: 'album',
            matchKey: 'album:netease:jay::fantasy',
            label: '范特西',
            target: { type: 'wallpaper', id: 'we-123' },
        });
        await libA.toggleBindingEnabled(b.id);

        const exported = await libA.exportConfig();
        assert.equal(exported.format, 'folia-wallpaper-enhanced-config');
        assert.equal(exported.presets.length, 1);
        assert.equal(exported.weProperties['we-123'].show_clock, false);
        assert.equal(exported.extraWeDirs, undefined);

        const storeB = createStateStore(null, { filePath: path.join(tmp, 'b.json') });
        const libB = createLibraryManager(storeB);
        await libB.importConfig(exported, false);
        const snapB = await libB.getState();
        assert.equal(snapB.presets.length, 1);
        assert.equal(snapB.presets[0].name, 'Late Night');
        assert.equal(snapB.presets[0].parallaxStrength, 75);
        assert.equal(snapB.wallpaperMeta.unsampled.hue, null);
        assert.equal(snapB.wallpaperMeta.tagged.hue, null);
        assert.equal(snapB.wallpaperMeta.red.hue, 0);
        assert.equal(snapB.weProperties['we-123'].speed, 1.2);
        assert.equal(snapB.bindings[0].enabled, false);

        await assert.rejects(() => libB.importConfig({ format: 'wrong' }), /无效的配置导出格式/);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('WE properties parser skips HTML blobs used as property keys', () => {
    const htmlKey = 'imgsrcfilecusersasusdesktope782abe5bda94gifwidth100height100';
    const longKey = 'enable_background_animation_on_startup';
    const parsed = parseWePropertiesObject({
        [htmlKey]: { type: 'bool', text: '<img src="http://example.com/x.gif">', value: true, order: 1 },
        speed: { type: 'slider', text: '<b>Speed</b>', value: 1, min: 0, max: 2, order: 2 },
        long_key_without_text: { type: 'bool', text: '', value: true, order: 3 },
        [longKey]: { type: 'bool', text: '', value: true, order: 4 },
        '<b>Custom</b>': { type: 'bool', text: '', value: true, order: 5 },
    });

    assert.equal(parsed.some((p) => p.key === htmlKey), false);
    assert.equal(parsed.some((p) => p.key === 'speed'), true);
    assert.equal(parsed.some((p) => p.key === 'long_key_without_text'), true);
    assert.equal(parsed.some((p) => p.key === longKey), true);
    assert.equal(parsed.find((p) => p.key === '<b>Custom</b>')?.label, 'Custom');
});
