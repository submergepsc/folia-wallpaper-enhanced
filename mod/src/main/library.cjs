'use strict';

const crypto = require('crypto');
const {
    normalizeString,
    sanitizeSmartCollection,
    sanitizeBinding,
    sanitizeTimeline,
    sanitizeCustomShader,
    sanitizePerWallpaper,
    sanitizeWallpaperMeta,
    sanitizePreset,
    sanitizeWePropMap,
    buildExportPayload,
    mergeImportPayload,
} = require('../shared/schema.cjs');

/**
 * Unified library manager: manages favorites, blacklist, manual collections,
 * song/album/artist binding rules, per-wallpaper overrides, scene presets,
 * WE user property overrides, and portable config import/export.
 */
const createLibraryManager = (store) => {
    const getState = () => store.getSnapshot();

    const setIncludeWe = async (enabled) => {
        const flag = enabled !== false;
        const { state } = await store.update((draft) => {
            draft.includeWe = flag;
        });
        return { includeWe: flag, state };
    };

    const toggleFavorite = async (wallpaperId) => {
        const id = normalizeString(wallpaperId, 128);
        if (!id) throw new Error('无效的壁纸 ID');
        const { state, result } = await store.update((draft) => {
            const set = new Set(draft.favorites);
            const active = !set.has(id);
            if (active) set.add(id);
            else set.delete(id);
            draft.favorites = [...set];
            return { favorite: active };
        });
        return { ...result, state };
    };

    const toggleBlacklist = async (wallpaperId) => {
        const id = normalizeString(wallpaperId, 128);
        if (!id) throw new Error('无效的壁纸 ID');
        const { state, result } = await store.update((draft) => {
            const set = new Set(draft.blacklist);
            const active = !set.has(id);
            if (active) set.add(id);
            else set.delete(id);
            draft.blacklist = [...set];
            return { blacklisted: active };
        });
        return { ...result, state };
    };

    const addBlacklistBatch = async (wallpaperIds) => {
        const clean = [...new Set((Array.isArray(wallpaperIds) ? wallpaperIds : []).map((v) => normalizeString(v, 128)).filter(Boolean))];
        if (!clean.length) return { added: 0, state: await getState() };
        const { state, result } = await store.update((draft) => {
            const set = new Set(draft.blacklist);
            let added = 0;
            for (const id of clean) {
                if (!set.has(id)) {
                    set.add(id);
                    added += 1;
                }
            }
            draft.blacklist = [...set];
            return { added };
        });
        return { ...result, state };
    };

    const removeBlacklistBatch = async (wallpaperIds) => {
        const clean = new Set((Array.isArray(wallpaperIds) ? wallpaperIds : []).map((v) => normalizeString(v, 128)).filter(Boolean));
        if (!clean.size) return { removed: 0, state: await getState() };
        const { state, result } = await store.update((draft) => {
            const before = draft.blacklist.length;
            draft.blacklist = draft.blacklist.filter((id) => !clean.has(id));
            return { removed: before - draft.blacklist.length };
        });
        return { ...result, state };
    };

    const hideWallpapersBatch = async (wallpaperIds) => {
        const clean = [...new Set((Array.isArray(wallpaperIds) ? wallpaperIds : []).map((v) => normalizeString(v, 128)).filter(Boolean))];
        if (!clean.length) return { hidden: 0, state: await getState() };
        // Hiding a remote item is reversible, including its collection membership and tuning.
        const dropSet = new Set(clean.filter((id) => !id.startsWith('r2:')));
        const { state, result } = await store.update((draft) => {
            const hiddenSet = new Set(draft.hiddenIds || []);
            let hidden = 0;
            for (const id of clean) {
                if (!hiddenSet.has(id)) {
                    hiddenSet.add(id);
                    hidden += 1;
                }
            }
            draft.hiddenIds = [...hiddenSet];
            draft.blacklist = (draft.blacklist || []).filter((id) => !dropSet.has(id));
            draft.favorites = (draft.favorites || []).filter((id) => !dropSet.has(id));
            for (const col of draft.collections || []) {
                col.wallpaperIds = (col.wallpaperIds || []).filter((id) => !dropSet.has(id));
            }
            for (const id of dropSet) {
                if (draft.wallpaperMeta) delete draft.wallpaperMeta[id];
                if (draft.perWallpaper) delete draft.perWallpaper[id];
            }
            draft.bindings = (draft.bindings || []).filter((b) => !(b?.target?.type === 'wallpaper' && dropSet.has(b.target.id)));
            draft.timelines = (draft.timelines || []).map((tl) => ({
                ...tl,
                cues: (tl.cues || []).map((cue) => (dropSet.has(cue?.wallpaperId) ? { ...cue, wallpaperId: null } : cue))
                    .filter((cue) => cue.wallpaperId || cue.presetId || cue.atmosphere),
            })).filter((tl) => tl.cues.length > 0);
            return { hidden };
        });
        return { ...result, state };
    };

    const clearHiddenWallpapers = async () => {
        const { state, result } = await store.update((draft) => {
            const restored = (draft.hiddenIds || []).length;
            draft.hiddenIds = [];
            return { restored };
        });
        return { ...result, state };
    };

    const saveCollection = async ({ id = null, name, wallpaperIds = [] }) => {
        const cleanName = normalizeString(name, 80);
        if (!cleanName) throw new Error('合集名称不能为空');
        const colId = normalizeString(id, 80) || `col-${crypto.randomBytes(6).toString('hex')}`;
        const cleanIds = [...new Set((Array.isArray(wallpaperIds) ? wallpaperIds : []).map((v) => normalizeString(v, 128)).filter(Boolean))];
        const { state } = await store.update((draft) => {
            const idx = draft.collections.findIndex((c) => c.id === colId);
            const record = { id: colId, name: cleanName, wallpaperIds: cleanIds };
            if (idx >= 0) draft.collections[idx] = record;
            else draft.collections.push(record);
        });
        return { id: colId, state };
    };

    const addToCollection = async (collectionId, wallpaperIds) => {
        const colId = normalizeString(collectionId, 80);
        const toAdd = (Array.isArray(wallpaperIds) ? wallpaperIds : [wallpaperIds])
            .map((v) => normalizeString(v, 128))
            .filter(Boolean);
        if (!colId || !toAdd.length) throw new Error('缺少合集或壁纸 ID');
        const { state } = await store.update((draft) => {
            const col = draft.collections.find((c) => c.id === colId);
            if (!col) throw new Error('合集不存在');
            const set = new Set(col.wallpaperIds);
            for (const wid of toAdd) set.add(wid);
            col.wallpaperIds = [...set];
        });
        return { state };
    };

    const removeFromCollection = async (collectionId, wallpaperId) => {
        const colId = normalizeString(collectionId, 80);
        const wid = normalizeString(wallpaperId, 128);
        const { state } = await store.update((draft) => {
            const col = draft.collections.find((c) => c.id === colId);
            if (!col) return;
            col.wallpaperIds = col.wallpaperIds.filter((id) => id !== wid);
        });
        return { state };
    };

    const removeFromCollectionBatch = async (collectionId, wallpaperIds) => {
        const colId = normalizeString(collectionId, 80);
        const dropSet = new Set((Array.isArray(wallpaperIds) ? wallpaperIds : [wallpaperIds]).map((v) => normalizeString(v, 128)).filter(Boolean));
        if (!colId || !dropSet.size) return { removed: 0, state: await getState() };
        const { state, result } = await store.update((draft) => {
            const col = draft.collections.find((c) => c.id === colId);
            if (!col) return { removed: 0 };
            const before = col.wallpaperIds.length;
            col.wallpaperIds = col.wallpaperIds.filter((id) => !dropSet.has(id));
            return { removed: before - col.wallpaperIds.length };
        });
        return { ...result, state };
    };

    const deleteCollection = async (collectionId) => {
        const colId = normalizeString(collectionId, 80);
        const { state } = await store.update((draft) => {
            draft.collections = draft.collections.filter((c) => c.id !== colId);
            draft.bindings = draft.bindings.filter((b) => !(b.target.type === 'collection' && b.target.id === colId));
        });
        return { state };
    };

    const upsertBinding = async (input) => {
        const id = normalizeString(input?.id, 80) || `bind-${crypto.randomBytes(6).toString('hex')}`;
        const clean = sanitizeBinding({ ...input, id });
        if (!clean) throw new Error('绑定规则格式无效');
        const { state } = await store.update((draft) => {
            const idx = draft.bindings.findIndex((b) => b.id === clean.id || (b.scope === clean.scope && b.matchKey === clean.matchKey));
            if (idx >= 0) draft.bindings[idx] = { ...clean, id: draft.bindings[idx].id };
            else draft.bindings.push(clean);
        });
        return { id: clean.id, state };
    };

    const toggleBindingEnabled = async (bindingId) => {
        const id = normalizeString(bindingId, 80);
        const { state } = await store.update((draft) => {
            const rule = draft.bindings.find((b) => b.id === id);
            if (rule) rule.enabled = rule.enabled === false;
        });
        return { state };
    };

    const deleteBinding = async (bindingId) => {
        const id = normalizeString(bindingId, 80);
        const { state } = await store.update((draft) => {
            draft.bindings = draft.bindings.filter((b) => b.id !== id);
        });
        return { state };
    };

    const setPerWallpaper = async (wallpaperId, config) => {
        const id = normalizeString(wallpaperId, 128);
        if (!id) throw new Error('无效的壁纸 ID');
        const { state } = await store.update((draft) => {
            if (!config) {
                delete draft.perWallpaper[id];
                return;
            }
            const clean = sanitizePerWallpaper(config);
            if (clean) draft.perWallpaper[id] = clean;
        });
        return { state };
    };

    const setWallpaperMeta = async (wallpaperId, patch) => {
        const id = normalizeString(wallpaperId, 128);
        if (!id) throw new Error('无效的壁纸 ID');
        const { state } = await store.update((draft) => {
            const prev = draft.wallpaperMeta[id] || { rating: 0, customTags: [], hue: null };
            const clean = sanitizeWallpaperMeta({ ...prev, ...patch });
            if (clean) draft.wallpaperMeta[id] = clean;
            else delete draft.wallpaperMeta[id];
        });
        return { state };
    };

    const addWatchedFolder = async (folderPath) => {
        const dir = normalizeString(folderPath, 512);
        if (!dir) throw new Error('无效的目录路径');
        const { state } = await store.update((draft) => {
            const set = new Set(draft.watchedFolders || []);
            set.add(dir);
            draft.watchedFolders = [...set].slice(0, 32);
        });
        return { state };
    };

    const removeWatchedFolder = async (folderPath) => {
        const dir = normalizeString(folderPath, 512);
        const { state } = await store.update((draft) => {
            draft.watchedFolders = (draft.watchedFolders || []).filter((d) => d !== dir);
        });
        return { state };
    };

    const savePreset = async (input) => {
        const id = normalizeString(input?.id, 80) || `preset-${crypto.randomBytes(6).toString('hex')}`;
        const clean = sanitizePreset({ ...input, id });
        if (!clean) throw new Error('预设名称或参数无效');
        const { state } = await store.update((draft) => {
            const idx = draft.presets.findIndex((p) => p.id === clean.id);
            if (idx >= 0) draft.presets[idx] = clean;
            else draft.presets.push(clean);
        });
        return { id: clean.id, state };
    };

    const deletePreset = async (presetId) => {
        const id = normalizeString(presetId, 80);
        const { state } = await store.update((draft) => {
            draft.presets = draft.presets.filter((p) => p.id !== id);
        });
        return { state };
    };

    const setWeProperties = async (wallpaperId, patch) => {
        const id = normalizeString(wallpaperId, 128);
        if (!id) throw new Error('无效的壁纸 ID');
        const cleanPatch = sanitizeWePropMap(patch);
        const { state } = await store.update((draft) => {
            const merged = { ...(draft.weProperties[id] || {}), ...cleanPatch };
            if (Object.keys(merged).length) draft.weProperties[id] = merged;
            else delete draft.weProperties[id];
        });
        return { state };
    };

    const resetWeProperties = async (wallpaperId) => {
        const id = normalizeString(wallpaperId, 128);
        const { state } = await store.update((draft) => {
            delete draft.weProperties[id];
        });
        return { state };
    };

    const saveSmartCollection = async (input) => {
        const id = normalizeString(input?.id, 80) || `smart-${crypto.randomBytes(6).toString('hex')}`;
        const clean = sanitizeSmartCollection({ ...input, id });
        if (!clean) throw new Error('智能合集名称或规则无效');
        const { state } = await store.update((draft) => {
            const idx = draft.smartCollections.findIndex((c) => c.id === clean.id);
            if (idx >= 0) draft.smartCollections[idx] = clean;
            else draft.smartCollections.push(clean);
        });
        return { id: clean.id, state };
    };

    const deleteSmartCollection = async (smartId) => {
        const id = normalizeString(smartId, 80);
        const { state } = await store.update((draft) => {
            draft.smartCollections = draft.smartCollections.filter((c) => c.id !== id);
            draft.bindings = draft.bindings.filter((b) => !(b.target.type === 'smart-collection' && b.target.id === id));
        });
        return { state };
    };

    const saveTimeline = async (input) => {
        const id = normalizeString(input?.id, 80) || `tl-${crypto.randomBytes(6).toString('hex')}`;
        const clean = sanitizeTimeline({ ...input, id });
        if (!clean) throw new Error('时间轴至少需要一个有效时间点');
        const { state } = await store.update((draft) => {
            const idx = draft.timelines.findIndex((t) => t.id === clean.id || t.songKey === clean.songKey);
            if (idx >= 0) draft.timelines[idx] = { ...clean, id: draft.timelines[idx].id };
            else draft.timelines.push(clean);
        });
        return { id: clean.id, state };
    };

    const deleteTimeline = async (timelineId) => {
        const id = normalizeString(timelineId, 80);
        const { state } = await store.update((draft) => {
            draft.timelines = draft.timelines.filter((t) => t.id !== id);
        });
        return { state };
    };

    const saveCustomShader = async (input) => {
        const id = normalizeString(input?.id, 80) || `shader:custom-${crypto.randomBytes(4).toString('hex')}`;
        const clean = sanitizeCustomShader({ ...input, id });
        if (!clean) throw new Error('着色器标题与 GLSL 代码不能为空');
        const { state } = await store.update((draft) => {
            const idx = draft.customShaders.findIndex((s) => s.id === clean.id);
            if (idx >= 0) draft.customShaders[idx] = clean;
            else draft.customShaders.push(clean);
        });
        return { id: clean.id, state };
    };

    const deleteCustomShader = async (shaderId) => {
        const id = normalizeString(shaderId, 80);
        const { state } = await store.update((draft) => {
            draft.customShaders = draft.customShaders.filter((s) => s.id !== id);
        });
        return { state };
    };

    const exportConfig = async () => buildExportPayload(await getState());

    const setWallpaperMetaBatch = async (wallpaperIds, { addTags = [], rating = null } = {}) => {
        const cleanIds = [...new Set((Array.isArray(wallpaperIds) ? wallpaperIds : []).map((v) => normalizeString(v, 128)).filter(Boolean))];
        const cleanTags = (Array.isArray(addTags) ? addTags : []).map((t) => normalizeString(t, 40)).filter(Boolean);
        if (!cleanIds.length) return { updated: 0, state: await getState() };
        const { state, result } = await store.update((draft) => {
            draft.wallpaperMeta = draft.wallpaperMeta || {};
            let updated = 0;
            for (const wid of cleanIds) {
                const prev = draft.wallpaperMeta[wid] || { rating: 0, customTags: [], hue: null };
                const nextRating = typeof rating === 'number' ? Math.max(0, Math.min(5, Math.round(rating))) : (prev.rating || 0);
                const nextTags = cleanTags.length
                    ? [...new Set([...(prev.customTags || []), ...cleanTags])].slice(0, 12)
                    : (prev.customTags || []);
                const clean = sanitizeWallpaperMeta({ ...prev, rating: nextRating, customTags: nextTags });
                if (clean) draft.wallpaperMeta[wid] = clean;
                else delete draft.wallpaperMeta[wid];
                updated += 1;
            }
            return { updated };
        });
        return { ...result, state };
    };

    const pruneOrphanLocalIds = async (validLocalIds, { onlyIds = null } = {}) => {
        const valid = validLocalIds instanceof Set ? validLocalIds : new Set(Array.isArray(validLocalIds) ? validLocalIds : []);
        const isDeadLocal = (id) => typeof id === 'string' && id.startsWith('local-')
            && !valid.has(id) && (!onlyIds || onlyIds.has(id));
        const current = await getState();
        let hasOrphans = current.favorites.some(isDeadLocal)
            || current.blacklist.some(isDeadLocal)
            || current.collections.some((c) => (c.wallpaperIds || []).some(isDeadLocal))
            || Object.keys(current.wallpaperMeta || {}).some(isDeadLocal)
            || Object.keys(current.perWallpaper || {}).some(isDeadLocal)
            || current.bindings.some((b) => b?.target?.type === 'wallpaper' && isDeadLocal(b.target.id))
            || (current.timelines || []).some((tl) => (tl.cues || []).some((cue) => isDeadLocal(cue?.wallpaperId)));
        if (!hasOrphans) return { removedRefs: 0, state: current };

        const { state, result } = await store.update((draft) => {
            let removedRefs = 0;
            const filterIds = (arr) => {
                const next = arr.filter((id) => !isDeadLocal(id));
                removedRefs += arr.length - next.length;
                return next;
            };
            draft.favorites = filterIds(draft.favorites || []);
            draft.blacklist = filterIds(draft.blacklist || []);
            for (const col of draft.collections || []) {
                col.wallpaperIds = filterIds(col.wallpaperIds || []);
            }
            for (const key of Object.keys(draft.wallpaperMeta || {})) {
                if (isDeadLocal(key)) { delete draft.wallpaperMeta[key]; removedRefs += 1; }
            }
            for (const key of Object.keys(draft.perWallpaper || {})) {
                if (isDeadLocal(key)) { delete draft.perWallpaper[key]; removedRefs += 1; }
            }
            const beforeBind = (draft.bindings || []).length;
            draft.bindings = (draft.bindings || []).filter((b) => !(b?.target?.type === 'wallpaper' && isDeadLocal(b.target.id)));
            removedRefs += beforeBind - draft.bindings.length;
            draft.timelines = (draft.timelines || []).map((tl) => {
                const nextCues = [];
                for (const cue of tl.cues || []) {
                    if (isDeadLocal(cue?.wallpaperId)) {
                        removedRefs += 1;
                        if (cue.presetId || cue.atmosphere) nextCues.push({ ...cue, wallpaperId: null });
                    } else {
                        nextCues.push(cue);
                    }
                }
                return { ...tl, cues: nextCues };
            }).filter((tl) => tl.cues.length > 0);
            return { removedRefs };
        });
        return { ...result, state };
    };

    const importConfig = async (payload, { replace = false } = {}) => {
        const { state } = await store.update((draft) => {
            const merged = mergeImportPayload(draft, payload, { replace });
            Object.assign(draft, merged);
        });
        return { state };
    };

    return {
        getState,
        setIncludeWe,
        toggleFavorite,
        toggleBlacklist,
        addBlacklistBatch,
        removeBlacklistBatch,
        hideWallpapersBatch,
        clearHiddenWallpapers,
        saveCollection,
        addToCollection,
        removeFromCollection,
        removeFromCollectionBatch,
        deleteCollection,
        upsertBinding,
        toggleBindingEnabled,
        deleteBinding,
        setPerWallpaper,
        setWallpaperMeta,
        setWallpaperMetaBatch,
        pruneOrphanLocalIds,
        addWatchedFolder,
        removeWatchedFolder,
        savePreset,
        deletePreset,
        setWeProperties,
        resetWeProperties,
        saveSmartCollection,
        deleteSmartCollection,
        saveTimeline,
        deleteTimeline,
        saveCustomShader,
        deleteCustomShader,
        exportConfig,
        importConfig,
    };
};

module.exports = { createLibraryManager };
