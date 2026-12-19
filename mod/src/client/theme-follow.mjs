const SAMPLE_SIZE = 48;
const PALETTE_CACHE_SIZE = 32;
// Folium permits 20 theme writes per minute per mod.
const MIN_WRITE_INTERVAL = 3100;

export function paletteFromPixels(pixels) {
    const buckets = new Map();
    for (let i = 0; i + 3 < pixels.length; i += 4) {
        if (pixels[i + 3] < 128) continue;
        const red = pixels[i];
        const green = pixels[i + 1];
        const blue = pixels[i + 2];
        const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
        const bucket = buckets.get(key) || { red: 0, green: 0, blue: 0, weight: 0, count: 0 };
        bucket.red += red;
        bucket.green += green;
        bucket.blue += blue;
        bucket.count += 1;
        bucket.weight += 0.5 + (Math.max(red, green, blue) - Math.min(red, green, blue)) / 255;
        buckets.set(key, bucket);
    }
    return [...buckets.values()]
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 5)
        .map(({ red, green, blue, count }) => '#' + [red, green, blue]
            .map((value) => Math.round(value / count).toString(16).padStart(2, '0')).join(''));
}

function samplePalette(url, signal) {
    return new Promise((resolve) => {
        if (signal.aborted) { resolve([]); return; }
        const image = new Image();
        const finish = (palette) => {
            clearTimeout(timeout);
            signal.removeEventListener('abort', cancel);
            image.onload = null;
            image.onerror = null;
            image.removeAttribute('src');
            resolve(palette);
        };
        const cancel = () => finish([]);
        const timeout = setTimeout(cancel, 3500);
        signal.addEventListener('abort', cancel, { once: true });
        image.crossOrigin = 'anonymous';
        image.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = SAMPLE_SIZE;
                canvas.height = SAMPLE_SIZE;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
                finish(paletteFromPixels(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data));
            } catch {
                finish([]);
            }
        };
        image.onerror = cancel;
        image.src = url;
    });
}

export function createThemeFollower(folium, {
    readPalette = samplePalette,
    clock = () => performance.now(),
    onStatus = () => {},
} = {}) {
    const theme = folium.theme;
    const supported = folium.env.context === 'main'
        && typeof folium.events?.on === 'function'
        && typeof theme?.getOverride === 'function'
        && typeof theme?.fromColors === 'function'
        && typeof theme?.apply === 'function'
        && typeof theme?.release === 'function';
    const cache = new Map();
    let mode = 'off';
    let source = null;
    let status = 'off';
    let abort = null;
    let colors = null;
    let owned = false;
    let appliedColors = '';
    let lastWrite = -Infinity;
    let suspended = false;

    const report = (next) => {
        if (status === next) return;
        status = next;
        onStatus(next);
    };
    const release = () => {
        if (!owned) return;
        owned = false;
        appliedColors = '';
        try { theme.release(); } catch { /* The host releases it on disable. */ }
    };
    const detach = (state = 'off') => {
        abort?.abort();
        abort = null;
        source = null;
        colors = null;
        release();
        report(state);
    };
    const apply = () => {
        if (!source || !supported) return;
        if (suspended) { report('user'); return; }

        try {
            const override = theme.getOverride();
            if (!override.writable || (override.modId && override.modId !== folium.modId)) {
                report('host');
                return;
            }
            if (!colors) return;
            const key = colors.join(',');
            if (owned && appliedColors === key && override.modId === folium.modId) {
                report('applied');
                return;
            }
            const now = clock();
            if (now - lastWrite < MIN_WRITE_INTERVAL) return;
            lastWrite = now;
            const result = theme.apply(theme.fromColors(colors));
            if (result.ok) {
                owned = true;
                appliedColors = key;
                report('applied');
            } else if (result.reason === 'custom-preferred') {
                report('host');
            }
        } catch {
            report('unavailable');
        }
    };
    const stopWatching = supported ? folium.events.on('theme.overrideChanged', ({ origin }) => {
        if (origin.kind === 'mod' && origin.modId === folium.modId) return;
        if (origin.kind !== 'host') {
            suspended = mode !== 'off';
            owned = false;
            appliedColors = '';
        }
        apply();
    }) : null;

    const update = (requestedMode, url, visual) => {
        if (!url && visual?.palette?.length) url = visual.palette.join(',');
        if (requestedMode !== mode) {
            detach();
            suspended = false;
            mode = requestedMode;
        }
        if (mode === 'off') return;
        if (!supported) { report('unavailable'); return; }
        if (suspended) { report('user'); return; }
        if (!url) { detach('no-colors'); return; }
        if (source === url) { apply(); return; }

        abort?.abort();
        const next = new AbortController();
        abort = next;
        source = url;
        colors = null;
        report('loading');
        const load = async () => {
            let palette = visual?.palette?.length ? visual.palette : cache.get(url);
            if (!palette) {
                palette = await readPalette(url, next.signal);
                if (next.signal.aborted) return;
                if (palette.length) {
                    if (cache.size === PALETTE_CACHE_SIZE) cache.delete(cache.keys().next().value);
                    cache.set(url, palette);
                }
            }
            if (palette.length) {
                colors = palette;
                apply();
            } else {
                release();
                report('no-colors');
            }
        };
        void load().catch(() => {
            if (next.signal.aborted) return;
            release();
            report('no-colors');
        });
    };

    return {
        update,
        detach,
        dispose() {
            stopWatching?.();
            detach();
        },
    };
}
