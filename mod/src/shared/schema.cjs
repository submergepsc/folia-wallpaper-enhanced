'use strict';

const SCHEMA_VERSION = 4;
const MAX_LOCAL_FILES = 4096;
const MAX_HISTORY = 200;
const VALID_KINDS = new Set(['image', 'animated-image', 'video', 'we-scene', 'we-web', 'we-video', 'shader']);
const VALID_SCOPES = new Set(['song', 'album', 'artist']);
const VALID_TARGET_TYPES = new Set(['wallpaper', 'collection', 'smart-collection']);
const VALID_TRANSITIONS = new Set(['none', 'fade', 'zoom-fade', 'blur-fade', 'slide-up']);
const VALID_ATMOSPHERES = new Set(['none', 'snow', 'rain', 'dust']);

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const normalizeString = (value, maxLen = 256) => (typeof value === 'string' ? value.trim().slice(0, maxLen) : '');

const clampNumber = (value, fallback, min, max) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

const defaultState = () => ({
    schemaVersion: SCHEMA_VERSION,
    revision: 1,
    includeWe: true,
    includeRemote: true,
    favorites: [],
    blacklist: [],
    hiddenIds: [],
    collections: [],
    smartCollections: [],
    bindings: [],
    timelines: [],
    customShaders: [],
    perWallpaper: {},
    wallpaperMeta: {},
    watchedFolders: [],
    presets: [],
    weProperties: {},
    extraWeDirs: [],
    history: [],
});

const sanitizeCollection = (entry) => {
    if (!isObject(entry)) return null;
    const id = normalizeString(entry.id, 80);
    const name = normalizeString(entry.name, 80);
    if (!id || !name) return null;
    const seen = new Set();
    const wallpaperIds = [];
    for (const raw of Array.isArray(entry.wallpaperIds) ? entry.wallpaperIds : []) {
        const wid = normalizeString(raw, 128);
        if (wid && !seen.has(wid)) {
            seen.add(wid);
            wallpaperIds.push(wid);
        }
    }
    return { id, name, wallpaperIds };
};

const sanitizeSmartCollection = (entry) => {
    if (!isObject(entry)) return null;
    const id = normalizeString(entry.id, 80);
    const name = normalizeString(entry.name, 80);
    if (!id || !name) return null;
    const rules = isObject(entry.rules) ? entry.rules : {};
    const origin = ['all', 'we', 'local', 'remote', 'shader'].includes(rules.origin) ? rules.origin : 'all';
    const kinds = (Array.isArray(rules.kinds) ? rules.kinds : [])
        .filter((k) => VALID_KINDS.has(k));
    const tags = [...new Set((Array.isArray(rules.tags) ? rules.tags : [])
        .map((t) => normalizeString(t, 64).toLowerCase())
        .filter(Boolean))];
    return {
        id,
        name,
        rules: {
            origin,
            kinds,
            tags,
            query: normalizeString(rules.query, 120),
            onlyFavorites: rules.onlyFavorites === true,
            minRating: Math.round(clampNumber(rules.minRating, 0, 0, 5)),
        },
    };
};

const sanitizeWallpaperMeta = (entry) => {
    if (!isObject(entry)) return null;
    const rating = Math.round(clampNumber(entry.rating, 0, 0, 5));
    const customTags = [...new Set((Array.isArray(entry.customTags) ? entry.customTags : [])
        .map((t) => normalizeString(t, 48).toLowerCase())
        .filter(Boolean))].slice(0, 24);
    const rawHue = entry.hue;
    const degrees = typeof rawHue === 'number' || (typeof rawHue === 'string' && rawHue.trim())
        ? Number(rawHue) : NaN;
    const hue = Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : null;
    const title = normalizeString(entry.title, 120);
    if (rating === 0 && !customTags.length && hue === null && !title) return null;
    return { rating, customTags, hue, ...(title ? { title } : {}) };
};

const sanitizeBinding = (entry) => {
    if (!isObject(entry)) return null;
    const id = normalizeString(entry.id, 80);
    const scope = VALID_SCOPES.has(entry.scope) ? entry.scope : null;
    const matchKey = normalizeString(entry.matchKey, 300);
    const target = isObject(entry.target) ? entry.target : null;
    const targetType = target && VALID_TARGET_TYPES.has(target.type) ? target.type : null;
    const targetId = target ? normalizeString(target.id, 128) : '';
    if (!id || !scope || !matchKey || !targetType || !targetId) return null;
    return {
        id,
        scope,
        matchKey,
        label: normalizeString(entry.label, 160),
        target: { type: targetType, id: targetId },
        enabled: entry.enabled !== false,
        priority: Math.round(clampNumber(entry.priority, 100, 0, 10000)),
        createdAt: clampNumber(entry.createdAt, Date.now(), 0, Number.MAX_SAFE_INTEGER),
    };
};

const sanitizeTimelineCue = (cue) => {
    if (!isObject(cue)) return null;
    const atSec = clampNumber(cue.atSec, -1, 0, 86400);
    if (atSec < 0) return null;
    const wallpaperId = normalizeString(cue.wallpaperId, 128) || null;
    const presetId = normalizeString(cue.presetId, 80) || null;
    const atmosphere = VALID_ATMOSPHERES.has(cue.atmosphere) ? cue.atmosphere : null;
    if (!wallpaperId && !presetId && !atmosphere) return null;
    return { atSec, wallpaperId, presetId, atmosphere };
};

const sanitizeTimeline = (entry) => {
    if (!isObject(entry)) return null;
    const id = normalizeString(entry.id, 80);
    const songKey = normalizeString(entry.songKey, 300);
    if (!id || !songKey) return null;
    const cues = (Array.isArray(entry.cues) ? entry.cues : [])
        .map(sanitizeTimelineCue)
        .filter(Boolean)
        .sort((a, b) => a.atSec - b.atSec)
        .slice(0, 64);
    if (!cues.length) return null;
    return {
        id,
        songKey,
        label: normalizeString(entry.label, 160),
        enabled: entry.enabled !== false,
        cues,
    };
};

const sanitizeCustomShader = (entry) => {
    if (!isObject(entry)) return null;
    const id = normalizeString(entry.id, 80);
    const title = normalizeString(entry.title, 80);
    const fragmentSource = typeof entry.fragmentSource === 'string' ? entry.fragmentSource.slice(0, 16384) : '';
    if (!id || !title || !fragmentSource.trim()) return null;
    return {
        id,
        title,
        fragmentSource,
        createdAt: clampNumber(entry.createdAt, Date.now(), 0, Number.MAX_SAFE_INTEGER),
    };
};

const sanitizePerWallpaper = (entry) => {
    if (!isObject(entry)) return null;
    return {
        fit: entry.fit === 'contain' || entry.fit === 'blur-fill' ? entry.fit : 'cover',
        focusX: clampNumber(entry.focusX, 50, 0, 100),
        focusY: clampNumber(entry.focusY, 50, 0, 100),
        dimOffset: clampNumber(entry.dimOffset, 0, -50, 60),
        speed: clampNumber(entry.speed, 1, 0.25, 2),
        videoSync: entry.videoSync === true,
        videoOffsetSec: clampNumber(entry.videoOffsetSec, 0, -300, 300),
    };
};

const sanitizePreset = (entry) => {
    if (!isObject(entry)) return null;
    const id = normalizeString(entry.id, 80);
    const name = normalizeString(entry.name, 80);
    if (!id || !name) return null;
    return {
        id,
        name,
        fit: entry.fit === 'contain' || entry.fit === 'blur-fill' ? entry.fit : 'cover',
        blurPx: clampNumber(entry.blurPx, 0, 0, 40),
        dim: clampNumber(entry.dim, 25, 0, 90),
        vignette: clampNumber(entry.vignette, 30, 0, 100),
        saturation: clampNumber(entry.saturation, 100, 0, 200),
        contrast: clampNumber(entry.contrast, 100, 50, 180),
        temperature: clampNumber(entry.temperature, 0, -100, 100),
        filmGrain: clampNumber(entry.filmGrain, 0, 0, 100),
        pulseStrength: clampNumber(entry.pulseStrength, 20, 0, 100),
        ...(entry.parallaxStrength === undefined ? {} : { parallaxStrength: clampNumber(entry.parallaxStrength, 0, 0, 100) }),
        kenBurns: entry.kenBurns === true,
        chorusBoost: entry.chorusBoost !== false,
        lyricBandDim: clampNumber(entry.lyricBandDim, 0, 0, 80),
        lyricBandPos: entry.lyricBandPos === 'top' || entry.lyricBandPos === 'bottom' ? entry.lyricBandPos : 'center',
        transition: VALID_TRANSITIONS.has(entry.transition) ? entry.transition : 'fade',
        atmosphere: VALID_ATMOSPHERES.has(entry.atmosphere) ? entry.atmosphere : 'none',
    };
};

const sanitizeWePropValue = (value) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') return value.slice(0, 256);
    return undefined;
};

const sanitizeWePropMap = (raw) => {
    if (!isObject(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
        const key = normalizeString(k, 80);
        const clean = sanitizeWePropValue(v);
        if (key && clean !== undefined) out[key] = clean;
    }
    return out;
};

const sanitizeState = (raw) => {
    const base = defaultState();
    if (!isObject(raw)) return base;
    base.revision = Math.max(1, Math.round(clampNumber(raw.revision, 1, 1, Number.MAX_SAFE_INTEGER)));
    base.includeWe = raw.includeWe !== false;
    base.includeRemote = raw.includeRemote !== false;
    base.favorites = [...new Set((Array.isArray(raw.favorites) ? raw.favorites : []).map((v) => normalizeString(v, 128)).filter(Boolean))];
    base.blacklist = [...new Set((Array.isArray(raw.blacklist) ? raw.blacklist : []).map((v) => normalizeString(v, 128)).filter(Boolean))];
    base.hiddenIds = [...new Set((Array.isArray(raw.hiddenIds) ? raw.hiddenIds : []).map((v) => normalizeString(v, 128)).filter(Boolean))];

    const dedupPush = (arr, sanitizer, target) => {
        const seen = new Set();
        for (const item of Array.isArray(arr) ? arr : []) {
            const clean = sanitizer(item);
            if (clean && !seen.has(clean.id)) {
                seen.add(clean.id);
                target.push(clean);
            }
        }
    };

    dedupPush(raw.collections, sanitizeCollection, base.collections);
    dedupPush(raw.smartCollections, sanitizeSmartCollection, base.smartCollections);
    dedupPush(raw.bindings, sanitizeBinding, base.bindings);
    dedupPush(raw.timelines, sanitizeTimeline, base.timelines);
    dedupPush(raw.customShaders, sanitizeCustomShader, base.customShaders);
    dedupPush(raw.presets, sanitizePreset, base.presets);

    if (isObject(raw.perWallpaper)) {
        for (const [wid, cfg] of Object.entries(raw.perWallpaper)) {
            const key = normalizeString(wid, 128);
            const clean = key ? sanitizePerWallpaper(cfg) : null;
            if (clean) base.perWallpaper[key] = clean;
        }
    }
    if (isObject(raw.wallpaperMeta)) {
        for (const [wid, meta] of Object.entries(raw.wallpaperMeta)) {
            const key = normalizeString(wid, 128);
            const clean = key ? sanitizeWallpaperMeta(meta) : null;
            if (clean) base.wallpaperMeta[key] = clean;
        }
    }
    base.watchedFolders = [...new Set((Array.isArray(raw.watchedFolders) ? raw.watchedFolders : [])
        .map((v) => normalizeString(v, 512))
        .filter(Boolean))].slice(0, 32);
    if (isObject(raw.weProperties)) {
        for (const [wid, map] of Object.entries(raw.weProperties)) {
            const key = normalizeString(wid, 128);
            const clean = key ? sanitizeWePropMap(map) : null;
            if (clean && Object.keys(clean).length) base.weProperties[key] = clean;
        }
    }
    base.extraWeDirs = [...new Set((Array.isArray(raw.extraWeDirs) ? raw.extraWeDirs : []).map((v) => normalizeString(v, 512)).filter(Boolean))];
    base.history = (Array.isArray(raw.history) ? raw.history : [])
        .map((v) => normalizeString(v, 128))
        .filter(Boolean)
        .slice(-MAX_HISTORY);
    return base;
};

const buildExportPayload = (state) => {
    const clean = sanitizeState(state);
    return {
        format: 'folia-wallpaper-enhanced-config',
        // Portable v3 excludes machine-local sources and library toggles.
        schemaVersion: 3,
        exportedAt: new Date().toISOString(),
        favorites: clean.favorites,
        blacklist: clean.blacklist,
        collections: clean.collections,
        smartCollections: clean.smartCollections,
        bindings: clean.bindings,
        timelines: clean.timelines,
        customShaders: clean.customShaders,
        perWallpaper: clean.perWallpaper,
        wallpaperMeta: clean.wallpaperMeta,
        presets: clean.presets,
        weProperties: clean.weProperties,
    };
};

const mergeImportPayload = (currentState, payload, { replace = false } = {}) => {
    if (!isObject(payload) || (payload.format !== 'folia-wallpaper-enhanced-config' && payload.format !== 'folia-wallpaper-enhance-config')) {
        throw new Error('无效的配置导出格式');
    }
    const incoming = sanitizeState(payload);
    if (replace) {
        return {
            ...incoming,
            extraWeDirs: currentState.extraWeDirs || [],
            history: currentState.history || [],
        };
    }
    const next = sanitizeState(currentState);
    next.favorites = [...new Set([...next.favorites, ...incoming.favorites])];
    next.blacklist = [...new Set([...next.blacklist, ...incoming.blacklist])];

    const mergeBy = (existing, added, keyFn) => {
        const map = new Map(existing.map((x) => [keyFn(x), x]));
        for (const x of added) map.set(keyFn(x), x);
        return [...map.values()];
    };

    next.collections = mergeBy(next.collections, incoming.collections, (c) => c.id);
    next.smartCollections = mergeBy(next.smartCollections, incoming.smartCollections, (c) => c.id);
    next.bindings = mergeBy(next.bindings, incoming.bindings, (b) => `${b.scope}:${b.matchKey}`);
    next.timelines = mergeBy(next.timelines, incoming.timelines, (t) => t.songKey);
    next.customShaders = mergeBy(next.customShaders, incoming.customShaders, (s) => s.id);
    next.presets = mergeBy(next.presets, incoming.presets, (p) => p.id);
    next.perWallpaper = { ...next.perWallpaper, ...incoming.perWallpaper };
    next.wallpaperMeta = { ...next.wallpaperMeta, ...incoming.wallpaperMeta };

    for (const [wid, props] of Object.entries(incoming.weProperties)) {
        next.weProperties[wid] = { ...(next.weProperties[wid] || {}), ...props };
    }
    return next;
};

module.exports = {
    SCHEMA_VERSION,
    MAX_LOCAL_FILES,
    MAX_HISTORY,
    VALID_KINDS,
    VALID_SCOPES,
    VALID_TARGET_TYPES,
    VALID_TRANSITIONS,
    VALID_ATMOSPHERES,
    isObject,
    normalizeString,
    clampNumber,
    defaultState,
    sanitizeCollection,
    sanitizeSmartCollection,
    sanitizeBinding,
    sanitizeTimeline,
    sanitizeCustomShader,
    sanitizePerWallpaper,
    sanitizeWallpaperMeta,
    sanitizePreset,
    sanitizeWePropValue,
    sanitizeWePropMap,
    sanitizeState,
    buildExportPayload,
    mergeImportPayload,
};
