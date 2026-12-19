export const SCHEMA_VERSION = 4;

export const normalizePart = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Build stable namespaced keys for a FoliumSong so tracks with identical titles
 * from different sources or artists never collide (T-03).
 */
export const songMatchKeys = (song) => {
    if (!song || typeof song !== 'object') {
        return { songKey: null, albumKey: null, artistKey: null, label: '' };
    }
    const source = normalizePart(song.source) || 'unknown';
    const id = normalizePart(song.id);
    const title = normalizePart(song.title);
    const artist = normalizePart(song.artist);
    const album = normalizePart(song.album);

    const songKey = id
        ? `song:${source}:${id}`
        : (title && artist ? `song-meta:${source}:${title.toLowerCase()}::${artist.toLowerCase()}` : null);
    const albumKey = album
        ? `album:${source}:${(artist || '*').toLowerCase()}::${album.toLowerCase()}`
        : null;
    const artistKey = artist
        ? `artist:${source}:${artist.toLowerCase()}`
        : null;
    const label = title ? (artist ? `${title} - ${artist}` : title) : (id || '');
    return { songKey, albumKey, artistKey, label };
};

export const filterWallpapers = (items, {
    query = '', source = 'all', kind = 'all', status = 'ready',
    favorites = null, collectionIds = null, excludeBlacklist = null,
    wallpaperMeta = {},
} = {}) => {
    const q = normalizePart(query).toLowerCase();
    const favSet = favorites ? new Set(favorites) : null;
    const colSet = collectionIds ? new Set(collectionIds) : null;
    const blackSet = excludeBlacklist ? new Set(excludeBlacklist) : null;

    return items.filter((item) => {
        if (!item || item.status === 'invalid') return false;
        if (status !== 'all' && (item.status === 'missing') !== (status === 'missing')) return false;
        if (blackSet && blackSet.has(item.id)) return false;
        if (favSet && !favSet.has(item.id)) return false;
        if (colSet && !colSet.has(item.id)) return false;
        if (source !== 'all') {
            if (source === 'we' && item.origin !== 'we') return false;
            if (source === 'local' && item.origin !== 'local') return false;
            if (source === 'remote' && item.origin !== 'remote') return false;
            if (source === 'shader' && item.origin !== 'shader') return false;
        }
        if (kind !== 'all') {
            if (kind === 'image' && item.kind !== 'image' && item.kind !== 'animated-image') return false;
            else if (kind === 'video' && item.kind !== 'video' && item.kind !== 'we-video') return false;
            else if (kind !== 'image' && kind !== 'video' && item.kind !== kind) return false;
        }
        if (q) {
            const tags = [...(item.tags || []), ...(wallpaperMeta[item.id]?.customTags || [])];
            const hay = `${item.title || ''} ${tags.join(' ')} ${item.workshopId || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
};

/**
 * Evaluate a smart collection's dynamic filter rules against the unified library.
 */
export const evaluateSmartCollection = (smartCollection, items, { favorites = [], blacklist = [], wallpaperMeta = {} } = {}) => {
    if (!smartCollection || !smartCollection.rules) return [];
    const rules = smartCollection.rules;
    const favSet = rules.onlyFavorites ? new Set(favorites) : null;
    const blackSet = new Set(blacklist);
    const kindSet = Array.isArray(rules.kinds) && rules.kinds.length ? new Set(rules.kinds) : null;
    const reqTags = Array.isArray(rules.tags) && rules.tags.length ? rules.tags.map((t) => t.toLowerCase()) : null;
    const minRating = Number(rules.minRating) || 0;
    const q = normalizePart(rules.query).toLowerCase();

    return items.filter((item) => {
        if (!item || item.status === 'missing' || item.status === 'invalid') return false;
        if (blackSet.has(item.id)) return false;
        if (favSet && !favSet.has(item.id)) return false;
        const meta = wallpaperMeta[item.id];
        if (minRating > 0 && (Number(meta?.rating ?? item.rating) || 0) < minRating) return false;
        if (rules.origin && rules.origin !== 'all' && item.origin !== rules.origin) return false;
        if (kindSet && !kindSet.has(item.kind)) return false;
        const mergedTags = [...(item.tags || []), ...(meta?.customTags || [])];
        if (reqTags) {
            const itemTags = new Set(mergedTags.map((t) => String(t).toLowerCase()));
            if (!reqTags.every((t) => itemTags.has(t))) return false;
        }
        if (q) {
            const hay = `${item.title || ''} ${mergedTags.join(' ')} ${item.workshopId || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
};

/**
 * Resolve the active cue in a song's background timeline at `positionSec`.
 */
export const resolveTimelineCue = (timelines, song, positionSec) => {
    if (!Array.isArray(timelines) || !timelines.length || !song || !Number.isFinite(positionSec)) return null;
    const { songKey } = songMatchKeys(song);
    if (!songKey) return null;
    const timeline = timelines.find((t) => t && t.enabled !== false && t.songKey === songKey);
    if (!timeline || !Array.isArray(timeline.cues) || !timeline.cues.length) return null;
    let active = null;
    for (let i = 0; i < timeline.cues.length; i += 1) {
        const cue = timeline.cues[i];
        if (positionSec >= cue.atSec) active = cue;
        else break;
    }
    return active ? { timelineId: timeline.id, cue: active } : null;
};
