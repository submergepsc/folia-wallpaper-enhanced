/**
 * Lightweight local visual analysis & adaptive readability helpers (M4-lite, zero ML dependencies).
 */

/**
 * Compute perceived luminance (0..1) from an RGBA pixel buffer.
 */
export const averageLuminanceFromRgba = (data) => {
    if (!data || data.length < 4) return 0.3;
    let sum = 0;
    const pixels = Math.floor(data.length / 4);
    for (let i = 0; i < pixels * 4; i += 4) {
        sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    }
    return pixels > 0 ? sum / pixels : 0.3;
};

/**
 * Compute recommended extra dim percentage (0..55) for lyric readability
 * when a wallpaper poster is overly bright.
 */
export const recommendedAutoDim = (luminance, { isDaylight = false } = {}) => {
    const luma = Math.max(0, Math.min(1, Number(luminance) || 0));
    if (isDaylight) {
        // Light themes already use dark lyric text; avoid over-darkening.
        return 0;
    }
    if (luma <= 0.32) return 0;
    return Math.round(Math.min(55, (luma - 0.32) * 80));
};

/**
 * Compute extra dim offset during late-night hours (22:00 - 06:00) so bright
 * wallpapers stay comfortable on the eyes.
 */
export const nightModeDimOffset = (hour, enabled = false) => {
    if (!enabled || !Number.isFinite(hour)) return 0;
    const h = ((Math.floor(hour) % 24) + 24) % 24;
    if (h >= 22 || h < 6) return 18;
    if (h >= 19 || h < 7) return 8;
    return 0;
};

/**
 * Extract dominant hue (0..360) from an RGBA pixel buffer by weighting saturated pixels.
 * Returns null if the image is nearly achromatic (grayscale).
 */
export const extractDominantHue = (data) => {
    if (!data || data.length < 4) return null;
    let sinSum = 0;
    let cosSum = 0;
    let weightSum = 0;
    const pixels = Math.floor(data.length / 4);
    for (let i = 0; i < pixels * 4; i += 4) {
        const a = data[i + 3];
        if (a < 128) continue;
        const r = data[i] / 255;
        const g = data[i + 1] / 255;
        const b = data[i + 2] / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const delta = max - min;
        if (delta < 0.12) continue;
        let hue = 0;
        if (max === r) hue = ((g - b) / delta) % 6;
        else if (max === g) hue = (b - r) / delta + 2;
        else hue = (r - g) / delta + 4;
        const deg = ((hue * 60) + 360) % 360;
        const rad = (deg * Math.PI) / 180;
        const weight = delta * (max > 0.15 ? 1 : 0.3);
        sinSum += Math.sin(rad) * weight;
        cosSum += Math.cos(rad) * weight;
        weightSum += weight;
    }
    if (weightSum < 0.01) return null;
    const angle = (Math.atan2(sinSum / weightSum, cosSum / weightSum) * 180) / Math.PI;
    return Math.round(((angle % 360) + 360) % 360);
};

/**
 * Circular hue distance in degrees (0..180).
 */
export const hueDistance = (h1, h2) => {
    if (!Number.isFinite(h1) || !Number.isFinite(h2)) return 180;
    const diff = Math.abs((((h1 - h2) % 360) + 360) % 360);
    return Math.min(diff, 360 - diff);
};

/**
 * Sample an image URL via a tiny 32x32 offscreen canvas.
 * Returns { luminance, hue } or null if unavailable.
 */
export const samplePosterProfile = (url) => new Promise((resolve) => {
    if (!url || typeof document === 'undefined' || typeof Image === 'undefined') {
        resolve(null);
        return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
        try {
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
            if (!ctx) { resolve(null); return; }
            ctx.drawImage(img, 0, 0, 32, 32);
            const data = ctx.getImageData(0, 0, 32, 32).data;
            resolve({
                luminance: averageLuminanceFromRgba(data),
                hue: extractDominantHue(data),
            });
        } catch {
            resolve(null);
        }
    };
    img.onerror = () => resolve(null);
    img.src = url;
});

/**
 * Sample an image URL via a tiny 32x32 offscreen canvas.
 * Falls back gracefully to null if cross-origin or canvas is unavailable.
 */
export const samplePosterLuminance = async (url) => {
    const profile = await samplePosterProfile(url);
    return profile ? profile.luminance : null;
};
