/**
 * Pure helpers for audio-video synchronization (T-08) and chorus detection.
 */

export const DEFAULT_DRIFT_THRESHOLD_SEC = 0.25;

/**
 * Compute target video playback position from song clock + offset.
 * Wraps cleanly on loop boundaries when `loop` is enabled.
 */
export const computeVideoTargetTime = ({
    songPosition = 0,
    offsetSec = 0,
    videoDuration = 0,
    loop = true,
} = {}) => {
    const pos = Number(songPosition);
    const off = Number(offsetSec) || 0;
    if (!Number.isFinite(pos)) return 0;
    const raw = Math.max(0, pos + off);
    const dur = Number(videoDuration);
    if (!Number.isFinite(dur) || dur <= 0) return raw;
    if (loop) {
        const mod = raw % dur;
        return mod < 0 ? mod + dur : mod;
    }
    return Math.min(dur, raw);
};

/**
 * Decide whether the video element should seek to avoid per-frame seek jitter.
 */
export const shouldSeekVideo = ({
    currentTime = 0,
    targetTime = 0,
    videoDuration = 0,
    driftThresholdSec = DEFAULT_DRIFT_THRESHOLD_SEC,
    force = false,
} = {}) => {
    if (!Number.isFinite(currentTime) || !Number.isFinite(targetTime)) return false;
    if (force) return Math.abs(currentTime - targetTime) > 0.02;
    let diff = Math.abs(currentTime - targetTime);
    const dur = Number(videoDuration);
    if (Number.isFinite(dur) && dur > 0) {
        // Account for circular distance near loop seam
        diff = Math.min(diff, Math.abs(dur - diff));
    }
    return diff > driftThresholdSec;
};

/**
 * Determine whether the current song position falls inside a chorus lyric line.
 */
export const isChorusAtPosition = (lines, positionSec) => {
    if (!Array.isArray(lines) || !lines.length || !Number.isFinite(positionSec)) return false;
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        const start = Number(line.startTime);
        const end = Number(line.renderHints?.renderEndTime ?? line.endTime);
        if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
        if (positionSec >= start && positionSec <= end) {
            if (line.isChorus === true) return true;
            if (typeof line.songPart === 'string' && /chorus/i.test(line.songPart)) return true;
            return false;
        }
    }
    return false;
};
