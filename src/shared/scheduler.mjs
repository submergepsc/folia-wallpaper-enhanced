import { songMatchKeys, evaluateSmartCollection } from './schema.mjs';

const fnv1a = (text) => {
    let value = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        value ^= text.charCodeAt(i);
        value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value;
};

const SCOPE_RANK = { song: 1, album: 2, artist: 3 };

/**
 * Pure wallpaper selection scheduler:
 * - Priority: locked > manual selection > song > album > artist > active collection > all ready
 * - Filters out blacklisted / missing / invalid wallpapers
 * - Supports strategies: 'shuffle-bag' (no repeat per cycle), 'deterministic' (seed + turn), 'sequential'
 * - Maintains back/forward navigation history
 */
export const createWallpaperScheduler = ({ rng = Math.random } = {}) => {
    let shuffleBags = new Map(); // poolKey -> string[]
    let seqCursors = new Map();  // poolKey -> number
    let history = [];            // string[] wallpaper IDs
    let historyIndex = -1;
    let lastSelectedId = null;

    const pushHistory = (id) => {
        if (!id) return;
        if (history[historyIndex] === id) return;
        if (historyIndex < history.length - 1) {
            history = history.slice(0, historyIndex + 1);
        }
        history.push(id);
        if (history.length > 200) {
            history = history.slice(-200);
        }
        historyIndex = history.length - 1;
        lastSelectedId = id;
    };

const circularHueDist = (h1, h2) => {
    const d = Math.abs((((h1 - h2) % 360) + 360) % 360);
    return Math.min(d, 360 - d);
};

    const resolvePool = (items, blacklistSet, collectionMap, smartMap, favorites, wallpaperMeta, targetCollectionId) => {
        const ready = items.filter((it) => it && it.status !== 'missing' && it.status !== 'invalid' && !blacklistSet.has(it.id));
        if (!targetCollectionId) {
            const userMedia = ready.filter((it) => it.source !== 'builtin-shader');
            return { pool: userMedia.length ? userMedia : ready, usedFallback: false, isSmart: false };
        }
        const smart = smartMap.get(targetCollectionId);
        if (smart) {
            const matched = evaluateSmartCollection(smart, items, { favorites, blacklist: [...blacklistSet], wallpaperMeta });
            if (!matched.length) return { pool: ready, usedFallback: true, isSmart: true };
            return { pool: matched, usedFallback: false, isSmart: true };
        }
        const col = collectionMap.get(targetCollectionId);
        if (!col) return { pool: ready, usedFallback: true, isSmart: false };
        const allowed = new Set(col.wallpaperIds);
        const filtered = ready.filter((it) => allowed.has(it.id));
        if (!filtered.length) return { pool: ready, usedFallback: true, isSmart: false };
        return { pool: filtered, usedFallback: false, isSmart: false };
    };

    const pickFromPool = (pool, { strategy = 'shuffle-bag', poolKey = 'default', seed = '0', turn = 0, avoidId = lastSelectedId, targetHue = null, wallpaperMeta = {} } = {}) => {
        if (!pool.length) return null;
        if (pool.length === 1) return pool[0];

        if (strategy === 'color-match' && Number.isFinite(targetHue)) {
            const scored = pool
                .map((it) => {
                    const hue = wallpaperMeta[it.id]?.hue ?? it.hue;
                    return Number.isFinite(hue) ? { item: it, dist: circularHueDist(hue, targetHue) } : null;
                })
                .filter(Boolean)
                .sort((a, b) => a.dist - b.dist || a.item.id.localeCompare(b.item.id));
            if (scored.length) {
                const top = scored.slice(0, Math.min(3, scored.length)).map((s) => s.item);
                const nonRepeat = top.filter((it) => it.id !== avoidId);
                const candidates = nonRepeat.length ? nonRepeat : top;
                return candidates[fnv1a(`${seed}|color|${turn}`) % candidates.length];
            }
        }

        if (strategy === 'sequential') {
            const cursor = seqCursors.get(poolKey) ?? 0;
            const chosen = pool[cursor % pool.length];
            seqCursors.set(poolKey, (cursor + 1) % pool.length);
            return chosen;
        }

        if (strategy === 'deterministic') {
            const ordered = [...pool].sort((a, b) => a.id.localeCompare(b.id));
            let idx = fnv1a(`${seed}|${poolKey}|${turn}`) % ordered.length;
            if (avoidId && ordered[idx].id === avoidId && ordered.length > 1) {
                idx = (idx + 1) % ordered.length;
            }
            return ordered[idx];
        }

        // Default: shuffle-bag (no duplicates until all candidates have played)
        const idSet = new Set(pool.map((it) => it.id));
        let bag = (shuffleBags.get(poolKey) || []).filter((id) => idSet.has(id));
        if (!bag.length) {
            bag = pool.map((it) => it.id);
            for (let i = bag.length - 1; i > 0; i -= 1) {
                const j = Math.floor(rng() * (i + 1));
                [bag[i], bag[j]] = [bag[j], bag[i]];
            }
            if (avoidId && bag.length > 1 && bag[bag.length - 1] === avoidId) {
                [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
            }
        }
        const nextId = bag.pop();
        shuffleBags.set(poolKey, bag);
        return pool.find((it) => it.id === nextId) || pool[0];
    };

    const matchingBindings = (bindings, song) => {
        if (!Array.isArray(bindings) || !bindings.length || !song) return [];
        const { songKey, albumKey, artistKey } = songMatchKeys(song);
        const matches = bindings.filter((rule) => {
            if (!rule || rule.enabled === false) return false;
            if (rule.scope === 'song' && songKey && rule.matchKey === songKey) return true;
            if (rule.scope === 'album' && albumKey && rule.matchKey === albumKey) return true;
            if (rule.scope === 'artist' && artistKey && rule.matchKey === artistKey) return true;
            return false;
        });
        matches.sort((a, b) => {
            const rankDiff = (SCOPE_RANK[a.scope] || 99) - (SCOPE_RANK[b.scope] || 99);
            if (rankDiff !== 0) return rankDiff;
            const prioDiff = (b.priority || 0) - (a.priority || 0);
            if (prioDiff !== 0) return prioDiff;
            return String(a.id).localeCompare(String(b.id));
        });
        return matches;
    };

    const select = ({
        items = [],
        collections = [],
        smartCollections = [],
        favorites = [],
        wallpaperMeta = {},
        targetHue = null,
        bindings = [],
        blacklist = [],
        song = null,
        lockedId = null,
        fixedId = null,
        activeCollectionId = null,
        strategy = 'shuffle-bag',
        seed = '0',
        turn = 0,
        recordHistory = true,
        current = null,
    } = {}) => {
        const byId = new Map(items.map((it) => [it.id, it]));
        const collectionMap = new Map(collections.map((c) => [c.id, c]));
        const smartMap = new Map(smartCollections.map((c) => [c.id, c]));
        const blacklistSet = new Set(blacklist);

        const isUsable = (it) => Boolean(it && it.status !== 'missing' && it.status !== 'invalid');
        const choose = (pool, poolKey, ruleId = null) => {
            const retained = current?.ruleId === ruleId && pool.find((item) => item.id === current.wallpaperId);
            return retained || pickFromPool(pool, { strategy, poolKey, seed, turn, targetHue, wallpaperMeta });
        };

        // 1. Manual lock (even if blacklisted, explicit lock wins if file exists)
        if (lockedId) {
            const locked = byId.get(lockedId);
            if (isUsable(locked)) {
                if (recordHistory) pushHistory(locked.id);
                return { wallpaper: locked, wallpaperId: locked.id, reason: 'locked', ruleId: null };
            }
        }

        // A user-selected wallpaper takes effect immediately.
        if (fixedId) {
            const fixed = byId.get(fixedId);
            if (isUsable(fixed) && !blacklistSet.has(fixed.id)) {
                if (recordHistory) pushHistory(fixed.id);
                return { wallpaper: fixed, wallpaperId: fixed.id, reason: 'fixed', ruleId: null };
            }
        }

        for (const matchedRule of matchingBindings(bindings, song)) {
            if (matchedRule.target.type === 'wallpaper') {
                const targetWp = byId.get(matchedRule.target.id);
                if (isUsable(targetWp) && !blacklistSet.has(targetWp.id)) {
                    if (recordHistory) pushHistory(targetWp.id);
                    return {
                        wallpaper: targetWp,
                        wallpaperId: targetWp.id,
                        reason: `binding:${matchedRule.scope}`,
                        ruleId: matchedRule.id,
                    };
                }
            } else if (matchedRule.target.type === 'collection' || matchedRule.target.type === 'smart-collection') {
                const { pool, usedFallback, isSmart } = resolvePool(items, blacklistSet, collectionMap, smartMap, favorites, wallpaperMeta, matchedRule.target.id);
                if (!usedFallback && pool.length) {
                    const picked = choose(pool, `rule:${matchedRule.id}`, matchedRule.id);
                    if (picked) {
                        if (recordHistory) pushHistory(picked.id);
                        return {
                            wallpaper: picked,
                            wallpaperId: picked.id,
                            reason: `binding:${matchedRule.scope}:${isSmart ? 'smart-collection' : 'collection'}`,
                            ruleId: matchedRule.id,
                        };
                    }
                }
            }
        }

        // 4. Active collection (manual or smart) or default all-ready pool
        const { pool, usedFallback, isSmart } = resolvePool(items, blacklistSet, collectionMap, smartMap, favorites, wallpaperMeta, activeCollectionId);
        if (pool.length) {
            const picked = choose(pool, activeCollectionId && !usedFallback ? `col:${activeCollectionId}` : 'all');
            if (picked) {
                if (recordHistory) pushHistory(picked.id);
                return {
                    wallpaper: picked,
                    wallpaperId: picked.id,
                    reason: activeCollectionId && !usedFallback ? (isSmart ? 'smart-collection' : 'collection') : (usedFallback ? 'fallback:all' : 'default'),
                    ruleId: null,
                };
            }
        }

        // 5. Safe fallback (no valid candidates at all)
        return { wallpaper: null, wallpaperId: null, reason: 'empty', ruleId: null };
    };

    const previous = (items = []) => {
        const byId = new Map(items.map((it) => [it.id, it]));
        while (historyIndex > 0) {
            historyIndex -= 1;
            const id = history[historyIndex];
            const item = byId.get(id);
            if (item && item.status !== 'missing' && item.status !== 'invalid') {
                lastSelectedId = item.id;
                return { wallpaper: item, wallpaperId: item.id, reason: 'history:prev', ruleId: null };
            }
        }
        return null;
    };

    const nextFromHistory = (items = []) => {
        const byId = new Map(items.map((it) => [it.id, it]));
        while (historyIndex < history.length - 1) {
            historyIndex += 1;
            const id = history[historyIndex];
            const item = byId.get(id);
            if (item && item.status !== 'missing' && item.status !== 'invalid') {
                lastSelectedId = item.id;
                return { wallpaper: item, wallpaperId: item.id, reason: 'history:next', ruleId: null };
            }
        }
        return null;
    };

    const reset = () => {
        shuffleBags = new Map();
        seqCursors = new Map();
        history = [];
        historyIndex = -1;
        lastSelectedId = null;
    };

    return {
        select,
        previous,
        nextFromHistory,
        getHistory: () => [...history],
        getHistoryIndex: () => historyIndex,
        reset,
    };
};
