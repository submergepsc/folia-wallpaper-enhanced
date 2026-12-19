import { createWallpaperScheduler } from './src/shared/scheduler.mjs';
import { songMatchKeys, resolveTimelineCue } from './src/shared/schema.mjs';
import { createWallpaperRotation, trackIdentity } from './src/client/rotation.mjs';
import { isChorusAtPosition } from './src/client/video-sync.mjs';
import { BUILTIN_SHADERS } from './src/client/shader-renderer.mjs';
import { samplePosterProfile, recommendedAutoDim, nightModeDimOffset } from './src/client/visual-profile.mjs';
import { createRendererHost } from './src/client/renderer-host.mjs';
import { mountSettingsPanel } from './src/client/settings-panel.mjs';
import { mountGalleryView } from './src/client/gallery-view.mjs';
import { createThemeFollower } from './src/client/theme-follow.mjs';

const BACKGROUND_SETTINGS = [
    { key: 'mode', type: 'select', label: { 'zh-CN': '播放模式', en: 'Mode' }, defaultValue: 'random', options: [
        { value: 'random', label: { 'zh-CN': '自动轮换', en: 'Rotate' } },
        { value: 'fixed', label: { 'zh-CN': '指定壁纸', en: 'Fixed' } },
    ] },
    { key: 'fixedWallpaperId', type: 'text', label: { 'zh-CN': '指定壁纸 ID', en: 'Fixed Wallpaper ID' }, defaultValue: '' },
    { key: 'strategy', type: 'select', label: { 'zh-CN': '随机策略', en: 'Strategy' }, defaultValue: 'shuffle-bag', options: [
        { value: 'shuffle-bag', label: { 'zh-CN': '洗牌袋（不重复）', en: 'Shuffle Bag' } },
        { value: 'color-match', label: { 'zh-CN': '封面色系匹配', en: 'Cover Color Match' } },
        { value: 'deterministic', label: { 'zh-CN': '确定性随机', en: 'Deterministic' } },
        { value: 'sequential', label: { 'zh-CN': '顺序', en: 'Sequential' } },
    ] },
    { key: 'reshuffle', type: 'select', label: { 'zh-CN': '轮换触发', en: 'Trigger' }, defaultValue: 'song', options: [
        { value: 'song', label: { 'zh-CN': '切歌', en: 'On Song Change' } },
        { value: 'media', label: { 'zh-CN': '媒体次数/停留时间', en: 'Media Cycles / Duration' } },
        { value: 'interval', label: { 'zh-CN': '固定间隔', en: 'Fixed Interval' } },
        { value: 'hour', label: { 'zh-CN': '每小时', en: 'Hourly' } },
    ] },
    { key: 'videoPlayCount', type: 'number', label: { 'zh-CN': '视频播放次数', en: 'Video Plays' }, defaultValue: 1, min: 1, max: 100 },
    { key: 'imageDurationValue', type: 'number', label: { 'zh-CN': '图片停留时间', en: 'Still Duration' }, defaultValue: 3, min: 1, max: 1440 },
    { key: 'imageDurationUnit', type: 'select', label: { 'zh-CN': '图片时间单位', en: 'Still Unit' }, defaultValue: 'minutes', options: [
        { value: 'seconds', label: { 'zh-CN': '秒', en: 'Seconds' } },
        { value: 'minutes', label: { 'zh-CN': '分钟', en: 'Minutes' } },
    ] },
    { key: 'intervalValue', type: 'number', label: { 'zh-CN': '固定间隔', en: 'Interval' }, defaultValue: 5, min: 1, max: 1440 },
    { key: 'intervalUnit', type: 'select', label: { 'zh-CN': '间隔单位', en: 'Interval Unit' }, defaultValue: 'minutes', options: [
        { value: 'seconds', label: { 'zh-CN': '秒', en: 'Seconds' } },
        { value: 'minutes', label: { 'zh-CN': '分钟', en: 'Minutes' } },
    ] },
    { key: 'syncPause', type: 'boolean', label: { 'zh-CN': '暂停时同步暂停', en: 'Sync Pause' }, defaultValue: true },
    { key: 'videoSync', type: 'boolean', label: { 'zh-CN': '视频跟随歌曲进度', en: 'Sync Video to Song' }, defaultValue: false },
    { key: 'activeCollectionId', type: 'text', label: { 'zh-CN': '轮换合集', en: 'Active Collection' }, defaultValue: '' },
    { key: 'fit', type: 'select', label: { 'zh-CN': '画面适配', en: 'Fit' }, defaultValue: 'cover', options: [
        { value: 'cover', label: { 'zh-CN': '铺满裁剪', en: 'Cover' } },
        { value: 'contain', label: { 'zh-CN': '完整显示', en: 'Contain' } },
        { value: 'blur-fill', label: { 'zh-CN': '竖图模糊填充', en: 'Blur Fill' } },
    ] },
    { key: 'blurPx', type: 'number', label: { 'zh-CN': '模糊度', en: 'Blur' }, defaultValue: 0, min: 0, max: 40 },
    { key: 'dim', type: 'number', label: { 'zh-CN': '压暗遮罩', en: 'Dim' }, defaultValue: 25, min: 0, max: 90 },
    { key: 'vignette', type: 'number', label: { 'zh-CN': '暗角', en: 'Vignette' }, defaultValue: 30, min: 0, max: 100 },
    { key: 'saturation', type: 'number', label: { 'zh-CN': '饱和度', en: 'Saturation' }, defaultValue: 100, min: 0, max: 200 },
    { key: 'contrast', type: 'number', label: { 'zh-CN': '对比度', en: 'Contrast' }, defaultValue: 100, min: 50, max: 180 },
    { key: 'temperature', type: 'number', label: { 'zh-CN': '色温偏移', en: 'Temperature' }, defaultValue: 0, min: -100, max: 100 },
    { key: 'filmGrain', type: 'number', label: { 'zh-CN': '胶片颗粒', en: 'Film Grain' }, defaultValue: 0, min: 0, max: 100 },
    { key: 'transition', type: 'select', label: { 'zh-CN': '切图转场', en: 'Transition' }, defaultValue: 'fade', options: [
        { value: 'fade', label: { 'zh-CN': '柔和淡入', en: 'Fade' } },
        { value: 'zoom-fade', label: { 'zh-CN': '缩放溶解', en: 'Zoom Fade' } },
        { value: 'blur-fade', label: { 'zh-CN': '模糊溶解', en: 'Blur Fade' } },
        { value: 'slide-up', label: { 'zh-CN': '轻推切换', en: 'Slide Up' } },
        { value: 'none', label: { 'zh-CN': '无转场', en: 'None' } },
    ] },
    { key: 'atmosphere', type: 'select', label: { 'zh-CN': '氛围粒子', en: 'Atmosphere' }, defaultValue: 'none', options: [
        { value: 'none', label: { 'zh-CN': '关闭', en: 'None' } },
        { value: 'snow', label: { 'zh-CN': '微雪缓落', en: 'Snow' } },
        { value: 'rain', label: { 'zh-CN': '细雨斜织', en: 'Rain' } },
        { value: 'dust', label: { 'zh-CN': '浮尘星光', en: 'Stardust' } },
    ] },
    { key: 'fpsLimit', type: 'select', label: { 'zh-CN': '渲染帧率上限', en: 'FPS Limit' }, defaultValue: '30', options: [
        { value: '15', label: { 'zh-CN': '15 FPS（省电）', en: '15 FPS' } },
        { value: '30', label: { 'zh-CN': '30 FPS（推荐）', en: '30 FPS' } },
        { value: '60', label: { 'zh-CN': '60 FPS（流畅）', en: '60 FPS' } },
    ] },
    { key: 'autoReadability', type: 'boolean', label: { 'zh-CN': '自动亮度可读性补偿', en: 'Auto Readability Dim' }, defaultValue: true },
    { key: 'nightSoftDim', type: 'boolean', label: { 'zh-CN': '深夜时段柔和压暗', en: 'Night Soft Dim' }, defaultValue: false },
    { key: 'showProgressButton', type: 'boolean', label: { 'zh-CN': '播放页快捷换图按钮', en: 'Show Progress Quick Button' }, defaultValue: true },
    { key: 'pulseStrength', type: 'number', label: { 'zh-CN': '鼓点推拉', en: 'Beat Pulse' }, defaultValue: 20, min: 0, max: 100 },
    { key: 'parallaxStrength', type: 'number', label: { 'zh-CN': '鼠标微视差', en: 'Mouse Parallax' }, defaultValue: 0, min: 0, max: 100 },
    { key: 'kenBurns', type: 'boolean', label: { 'zh-CN': '静态图微运镜 (Ken Burns)', en: 'Ken Burns Motion' }, defaultValue: false },
    { key: 'chorusBoost', type: 'boolean', label: { 'zh-CN': '副歌高潮增强', en: 'Chorus Boost' }, defaultValue: true },
    { key: 'lyricBandDim', type: 'number', label: { 'zh-CN': '歌词区局部压暗', en: 'Lyric Band Dim' }, defaultValue: 0, min: 0, max: 80 },
    { key: 'lyricBandPos', type: 'select', label: { 'zh-CN': '歌词区位置', en: 'Lyric Band Position' }, defaultValue: 'center', options: [
        { value: 'top', label: { 'zh-CN': '顶部', en: 'Top' } },
        { value: 'center', label: { 'zh-CN': '居中', en: 'Center' } },
        { value: 'bottom', label: { 'zh-CN': '底部', en: 'Bottom' } },
    ] },
    { key: 'videoSpeed', type: 'number', label: { 'zh-CN': '视频倍速', en: 'Video Speed' }, defaultValue: 1, min: 0.25, max: 2 },
    { key: 'themeSource', type: 'select', label: { 'zh-CN': '主题取色', en: 'Theme Colors' }, defaultValue: 'off', options: [
        { value: 'off', label: { 'zh-CN': '关闭', en: 'Off' } },
        { value: 'wallpaper', label: { 'zh-CN': '跟随壁纸', en: 'Wallpaper' } },
        { value: 'cover', label: { 'zh-CN': '跟随专辑封面', en: 'Album Cover' } },
    ] },
];

/**
 * Client entry for folia-wallpaper-enhanced v0.2.
 * @param {import('../folia-major/mods/folium').FoliumClientApi} folium
 */
export default function activate(folium) {
    const scheduler = createWallpaperScheduler();
    const listeners = new Set();

    let snapshot = {
        items: [],
        counts: { total: 0, we: 0, local: 0, remote: 0 },
        desktopId: null,
        state: { favorites: [], blacklist: [], collections: [], bindings: [], perWallpaper: {}, presets: [], weProperties: {} },
    };
    let currentWallpaper = null;
    let currentReason = 'empty';
    let currentRuleId = null;
    let currentSong = null;
    let lockedId = null;
    let explicitId = null;
    let turn = 0;
    let lastRenderStatus = { state: 'idle', wallpaperId: null, error: null };
    let libraryRefresh = null;
    let stopped = false;
    let themeStatus = 'off';
    let manualAtmosphereOverride = null;
    let currentCoverHue = null;
    let sampledCoverUrl = null;
    const liveMounts = new Set();
    const activeMount = () => [...liveMounts].find((mount) => !mount.staticMode);

    const notify = () => {
        for (const fn of listeners) {
            try { fn(); } catch {}
        }
    };
    const themeFollower = createThemeFollower(folium, {
        onStatus(status) {
            themeStatus = status;
            notify();
        },
    });

    const readPlayback = () => {
        try {
            return folium.playback?.getState?.() || { song: null, position: 0, duration: 0, state: 'stopped' };
        } catch {
            return { song: null, position: 0, duration: 0, state: 'stopped' };
        }
    };

    const readLyrics = () => {
        try {
            return folium.lyrics?.getLines?.() || [];
        } catch {
            return [];
        }
    };

    const buildShaderItems = (customShaders = []) => [
        ...BUILTIN_SHADERS,
        ...(Array.isArray(customShaders) ? customShaders : []).map((s) => ({
            id: s.id,
            title: s.title,
            kind: 'shader',
            origin: 'shader',
            source: 'custom-shader',
            tags: ['shader', 'custom'],
            status: 'ready',
            fragmentSource: s.fragmentSource,
        })),
    ];

    const mergeShadersIntoSnapshot = (rawSnap) => {
        const hiddenSet = new Set(rawSnap.state?.hiddenIds || []);
        const shaderItems = buildShaderItems(rawSnap.state?.customShaders).filter((it) => !hiddenSet.has(it.id));
        const baseItems = (rawSnap.items || []).filter((it) => (
            it.origin !== 'shader' && (it.origin === 'local' || !hiddenSet.has(it.id))
        ));
        const items = [...baseItems, ...shaderItems];
        return {
            ...rawSnap,
            items,
            counts: {
                ...(rawSnap.counts || {}),
                we: baseItems.filter((it) => it.origin === 'we').length,
                local: baseItems.filter((it) => it.origin === 'local').length,
                remote: baseItems.filter((it) => it.origin === 'remote').length,
                shader: shaderItems.length,
                total: items.length,
            },
        };
    };

    const refreshLibrary = async ({ rescan = false, changed = false } = {}) => {
        if (!rescan && !changed && libraryRefresh) return libraryRefresh;
        const pending = folium.rpc.call('library.snapshot', { refresh: rescan }).then((result) => {
            if (!stopped && libraryRefresh === pending && Array.isArray(result?.items)) {
                const state = snapshot.state.revision > result.state.revision ? snapshot.state : result.state;
                snapshot = mergeShadersIntoSnapshot({ ...result, state });
                if (currentWallpaper) {
                    const id = currentWallpaper.id;
                    currentWallpaper = snapshot.items.find((item) => item.id === id && item.status !== 'missing') || null;
                    if (!currentWallpaper) {
                        if (lockedId === id) lockedId = null;
                        if (explicitId === id) explicitId = null;
                        currentReason = 'empty';
                        currentRuleId = null;
                    }
                }
                notify();
                for (const mount of liveMounts) mount.sync();
            }
            return snapshot;
        });
        libraryRefresh = pending;
        try {
            return await pending;
        } finally {
            if (libraryRefresh === pending) libraryRefresh = null;
        }
    };

    const reportLibraryError = (error) => {
        if (stopped) return;
        lastRenderStatus = { state: 'error', wallpaperId: null, error: String(error?.message || error) };
        folium.log.warn('Wallpaper library unavailable', lastRenderStatus.error);
        notify();
    };

    const showDecision = (decision) => {
        currentWallpaper = decision.wallpaper;
        currentReason = decision.reason;
        currentRuleId = decision.ruleId;
        notify();
        for (const mount of liveMounts) mount.applyCurrent(turn);
        return decision;
    };

    const pickAndApply = ({
        advanceTurn = false, recordHistory = true, keepCurrent = false, manualNext = false,
    } = {}) => {
        if (advanceTurn) {
            turn += 1;
            explicitId = null;
        }
        currentSong = readPlayback().song || null;
        const activeSettings = activeMount()?.getSettings() || {};
        const fixedId = activeSettings.mode === 'fixed' ? activeSettings.fixedWallpaperId : null;
        // Never start an unsolicited remote download on the first automatic draw.
        const coldStart = !currentWallpaper && !turn && !explicitId && !fixedId && !activeSettings.activeCollectionId;
        const decision = scheduler.select({
            items: coldStart ? snapshot.items.filter((it) => it.origin !== 'remote') : snapshot.items,
            collections: snapshot.state.collections,
            smartCollections: snapshot.state.smartCollections || [],
            favorites: snapshot.state.favorites || [],
            wallpaperMeta: snapshot.state.wallpaperMeta || {},
            targetHue: currentCoverHue,
            bindings: manualNext ? [] : snapshot.state.bindings,
            blacklist: snapshot.state.blacklist,
            song: currentSong,
            lockedId,
            fixedId: manualNext ? null : explicitId || fixedId,
            activeCollectionId: activeSettings.activeCollectionId || null,
            strategy: activeSettings.strategy || 'shuffle-bag',
            seed: 'fwe',
            turn,
            recordHistory,
            current: keepCurrent && currentWallpaper ? { wallpaperId: currentWallpaper.id, ruleId: currentRuleId } : null,
        });
        return showDecision(decision);
    };

    const controller = {
        subscribe(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        getRuntimeState() {
            return {
                ...snapshot,
                currentWallpaper,
                reason: currentReason,
                currentSong: readPlayback().song || currentSong,
                lockedId,
                renderStatus: lastRenderStatus,
                themeStatus,
            };
        },
        refreshLibrary: (rescan) => refreshLibrary({ rescan }),
        async nextWallpaper() {
            lockedId = null;
            const fromHist = scheduler.nextFromHistory(snapshot.items, snapshot.state.blacklist);
            if (fromHist) {
                explicitId = fromHist.wallpaperId;
                return showDecision(fromHist);
            }
            const next = pickAndApply({ advanceTurn: true, manualNext: true });
            explicitId = next.wallpaperId;
            return next;
        },
        async prevWallpaper() {
            const prev = scheduler.previous(snapshot.items, snapshot.state.blacklist);
            if (!prev) return null;
            lockedId = null;
            explicitId = prev.wallpaperId;
            return showDecision(prev);
        },
        async toggleLock() {
            lockedId = lockedId ? null : (currentWallpaper?.id || null);
            pickAndApply({ keepCurrent: true, recordHistory: false });
            return Boolean(lockedId);
        },
        async selectExplicit(id) {
            explicitId = id;
            lockedId = null;
            return pickAndApply({ advanceTurn: false, recordHistory: true });
        },
        async pickLocal(options) {
            const res = await folium.rpc.call('local.pick', options);
            if (!res?.canceled) await refreshLibrary({ changed: true });
            return res;
        },
        async importWeLocal() {
            const res = await folium.rpc.call('local.importWe', {});
            await refreshLibrary({ changed: true });
            return res;
        },
        async removeLocal(id) {
            const res = await folium.rpc.call('local.remove', { id });
            await refreshLibrary({ changed: true });
            return res;
        },
        async pruneMissingLocal() {
            const res = await folium.rpc.call('local.pruneMissing', {});
            if (res?.removed > 0) await refreshLibrary({ changed: true });
            return res;
        },
        async relinkLocal(id) {
            const res = await folium.rpc.call('local.relink', { id });
            if (res?.relinked) await refreshLibrary({ changed: true });
            return res;
        },
        async remote(action, payload = {}) {
            const result = await folium.rpc.call('remote.' + action, payload);
            if (['setIncludeRemote', 'syncSource', 'updateSource', 'removeSource', 'restoreDefault', 'addUrlSource', 'importProject'].includes(action)) {
                await refreshLibrary({ changed: true });
            }
            return result;
        },
        async setIncludeWe(enabled) {
            const res = await folium.rpc.call('state.setIncludeWe', { enabled: enabled !== false });
            if (res?.state) snapshot.state = res.state;
            await refreshLibrary({ changed: true });
            pickAndApply({ keepCurrent: true });
            return res;
        },
        async toggleFavorite(id) {
            const res = await folium.rpc.call('state.toggleFavorite', { id });
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async toggleBlacklist(id) {
            const res = await folium.rpc.call('state.toggleBlacklist', { id });
            if (res?.state) {
                snapshot.state = res.state;
                if (snapshot.state.blacklist.includes(id)) {
                    if (lockedId === id) lockedId = null;
                    if (explicitId === id) explicitId = null;
                }
                pickAndApply({ keepCurrent: true });
            }
            return res;
        },
        async addBlacklistBatch(ids) {
            const clean = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))];
            if (!clean.length) return { added: 0 };
            const res = await folium.rpc.call('state.addBlacklistBatch', { ids: clean });
            if (res?.state) {
                snapshot.state = res.state;
                const set = new Set(clean);
                if (lockedId && set.has(lockedId)) lockedId = null;
                if (explicitId && set.has(explicitId)) explicitId = null;
                pickAndApply({ keepCurrent: true });
            }
            return res;
        },
        async removeBlacklistBatch(ids) {
            const clean = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))];
            if (!clean.length) return { removed: 0 };
            const res = await folium.rpc.call('state.removeBlacklistBatch', { ids: clean });
            if (res?.state) {
                snapshot.state = res.state;
                pickAndApply({ keepCurrent: true });
            }
            return res;
        },
        async removeWallpapersBatch(ids) {
            const clean = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))];
            if (!clean.length) return { removedLocal: 0, hiddenWe: 0, deletedShaders: 0 };
            const byId = new Map(snapshot.items.map((it) => [it.id, it]));
            const localIds = [];
            const hideIds = [];
            const customShaderIds = [];
            for (const id of clean) {
                const it = byId.get(id);
                if (!it) continue;
                if (it.origin === 'local') localIds.push(id);
                else if (it.origin === 'shader' && it.source === 'custom-shader') customShaderIds.push(id);
                else hideIds.push(id);
            }
            let removedLocal = 0;
            let hiddenWe = 0;
            let deletedShaders = 0;
            // Always pass all selected IDs to local.removeBatch so any hidden duplicate
            // local entries merged under selected WE items are also removed from local-files.json.
            const localTargets = clean.filter((id) => byId.get(id)?.origin !== 'remote');
            const localRes = localTargets.length && await folium.rpc.call('local.removeBatch', { ids: localTargets });
            removedLocal = Number(localRes?.removed) || 0;
            if (localIds.length) {
                const unbl = await folium.rpc.call('state.removeBlacklistBatch', { ids: localIds });
                if (unbl?.state) snapshot.state = unbl.state;
            }
            if (hideIds.length) {
                const r = await folium.rpc.call('state.hideWallpapersBatch', { ids: hideIds });
                if (r?.state) snapshot.state = r.state;
                hiddenWe = Number(r?.hidden) || 0;
            }
            for (const sid of customShaderIds) {
                const r = await folium.rpc.call('state.deleteCustomShader', { id: sid });
                if (r?.state) snapshot.state = r.state;
                deletedShaders += 1;
            }
            const idSet = new Set(clean);
            if (lockedId && idSet.has(lockedId)) lockedId = null;
            if (explicitId && idSet.has(explicitId)) explicitId = null;
            await refreshLibrary({ changed: true });
            pickAndApply({ keepCurrent: true });
            return { removedLocal, hiddenWe, deletedShaders };
        },
        async saveCollection(payload) {
            const res = await folium.rpc.call('state.saveCollection', payload);
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async addToCollection(collectionId, wallpaperIds) {
            const res = await folium.rpc.call('state.addToCollection', { collectionId, wallpaperIds });
            if (res?.state) { snapshot.state = res.state; pickAndApply({ keepCurrent: true }); }
            return res;
        },
        async removeFromCollectionBatch(collectionId, wallpaperIds) {
            const res = await folium.rpc.call('state.removeFromCollectionBatch', { collectionId, wallpaperIds });
            if (res?.state) { snapshot.state = res.state; pickAndApply({ keepCurrent: true }); }
            return res;
        },
        async deleteCollection(collectionId) {
            const res = await folium.rpc.call('state.deleteCollection', { collectionId });
            if (res?.state) { snapshot.state = res.state; pickAndApply({ keepCurrent: true }); }
            return res;
        },
        async upsertBinding(payload) {
            const res = await folium.rpc.call('state.upsertBinding', payload);
            if (res?.state) {
                snapshot.state = res.state;
                pickAndApply({ advanceTurn: false, recordHistory: false });
            }
            return res;
        },
        async toggleBinding(id) {
            const res = await folium.rpc.call('state.toggleBinding', { id });
            if (res?.state) {
                snapshot.state = res.state;
                pickAndApply({ advanceTurn: false, recordHistory: false });
            }
            return res;
        },
        async deleteBinding(id) {
            const res = await folium.rpc.call('state.deleteBinding', { id });
            if (res?.state) {
                snapshot.state = res.state;
                pickAndApply({ advanceTurn: false, recordHistory: false });
            }
            return res;
        },
        async setPerWallpaper(id, config) {
            const res = await folium.rpc.call('state.setPerWallpaper', { id, config });
            if (res?.state) {
                snapshot.state = res.state;
                notify();
                for (const m of liveMounts) m.applyCurrent(turn, true);
            }
            return res;
        },
        async setWallpaperMeta(id, patch) {
            const res = await folium.rpc.call('state.setWallpaperMeta', { id, patch });
            if (res?.state) {
                snapshot.state = res.state;
                notify();
            }
            return res;
        },
        async setWallpaperMetaBatch(ids, patch) {
            const res = await folium.rpc.call('state.setWallpaperMetaBatch', { ids, patch });
            if (res?.state) {
                snapshot.state = res.state;
                notify();
            }
            return res;
        },
        async removeWatchedFolder(folderPath) {
            const res = await folium.rpc.call('state.removeWatchedFolder', { path: folderPath });
            if (res?.state) {
                snapshot.state = res.state;
                notify();
            }
            return res;
        },
        async savePreset(payload) {
            const res = await folium.rpc.call('state.savePreset', payload);
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async deletePreset(id) {
            const res = await folium.rpc.call('state.deletePreset', { id });
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async getWeProperties(id) {
            return folium.rpc.call('we.getProperties', { id });
        },
        async setWeProperties(id, patch) {
            const res = await folium.rpc.call('state.setWeProperties', { id, patch });
            if (res?.state) {
                snapshot.state = res.state;
                notify();
                if (currentWallpaper?.id === id) {
                    const overrides = snapshot.state.weProperties?.[id] || {};
                    for (const m of liveMounts) m.pushWeProperties(overrides);
                }
            }
            return res;
        },
        async resetWeProperties(id) {
            const res = await folium.rpc.call('state.resetWeProperties', { id });
            if (res?.state) {
                snapshot.state = res.state;
                notify();
                if (currentWallpaper?.id === id) {
                    for (const m of liveMounts) m.applyCurrent(turn, true);
                }
            }
            return res;
        },
        async exportConfig(options = {}) {
            return folium.rpc.call('config.export', options);
        },
        async saveSmartCollection(payload) {
            const res = await folium.rpc.call('state.saveSmartCollection', payload);
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async deleteSmartCollection(id) {
            const res = await folium.rpc.call('state.deleteSmartCollection', { id });
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async saveTimeline(payload) {
            const res = await folium.rpc.call('state.saveTimeline', payload);
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async deleteTimeline(id) {
            const res = await folium.rpc.call('state.deleteTimeline', { id });
            if (res?.state) { snapshot.state = res.state; notify(); }
            return res;
        },
        async saveCustomShader(payload) {
            const res = await folium.rpc.call('state.saveCustomShader', payload);
            if (res?.state) {
                snapshot = mergeShadersIntoSnapshot({ ...snapshot, state: res.state });
                notify();
            }
            return res;
        },
        async deleteCustomShader(id) {
            const res = await folium.rpc.call('state.deleteCustomShader', { id });
            if (res?.state) {
                snapshot = mergeShadersIntoSnapshot({ ...snapshot, state: res.state });
                notify();
            }
            return res;
        },
        async importConfig(payload, replace = false, sourceId) {
            const res = await folium.rpc.call('config.import', { payload, replace, sourceId });
            if (res?.state) {
                snapshot = mergeShadersIntoSnapshot({ ...snapshot, state: res.state });
                if (replace || payload.format === 'wallpaper-gallery-config') await refreshLibrary({ changed: true });
                pickAndApply({ advanceTurn: false, recordHistory: false });
            }
            return res;
        },
        async clearHiddenWallpapers() {
            const res = await folium.rpc.call('state.clearHiddenWallpapers', {});
            if (res?.state) snapshot.state = res.state;
            await refreshLibrary({ changed: true });
            pickAndApply({ keepCurrent: true });
            return res;
        },
        async getDiagnostics() {
            return folium.rpc.call('diagnostics.get', {});
        },
        openGallery() {
            try { folium.ui?.openHomeTab?.('gallery'); } catch {}
        },
    };

    const background = folium.registries.backgrounds.register({
        id: 'unified',
        label: { 'zh-CN': '壁纸引擎（增强版）', en: 'Wallpaper Engine (Enhanced)' },
        order: 420,
        settings: BACKGROUND_SETTINGS,
        settingsPanel(container, panelCtx) {
            void refreshLibrary().catch(reportLibraryError);
            return mountSettingsPanel(container, panelCtx, controller);
        },
        mount(container, ctx) {
            const host = createRendererHost({
                container,
                rpc: folium.rpc,
                staticMode: ctx.staticMode,
                onStatus(st) {
                    if (ctx.staticMode || folium.env.context !== 'main' || activeMount() !== mountHandle) return;
                    lastRenderStatus = st;
                    notify();
                },
            });
            if (folium.env.context === 'export') {
                const coverUrl = ctx.getCoverUrl();
                if (coverUrl) {
                    void host.mountWallpaper(
                        { id: 'cover', kind: 'image', fileUrl: coverUrl, previewUrl: coverUrl },
                        { settings: ctx.getSettings(), paused: true },
                    );
                }
                return () => host.dispose();
            }
            const rotation = createWallpaperRotation({
                onAdvance: () => pickAndApply({ advanceTurn: true }),
            });

            let mountedKey = null;
            let renderRequest = 0;
            let posterRequest = 0;
            let posterUrl = null;
            let posterProfile = null;
            let presentedWallpaper = null;
            let lastTrackKey = null;
            let lastPolicy = null;
            let lyrics = [];
            let lastFrameTime = performance.now();
            const bands = new Float32Array(64);

            const syncTheme = (settings) => {
                if (activeMount() !== mountHandle) return;
                const mode = settings.themeSource || 'off';
                const art = mode === 'cover' ? ctx.getCoverUrl()
                    : presentedWallpaper?.previewUrl || presentedWallpaper?.artUrl;
                themeFollower.update(mode, art, mode === 'cover' ? null : presentedWallpaper?.visual);
            };

            const syncAdaptiveDim = (settings) => {
                const auto = posterProfile && settings.autoReadability !== false
                    ? recommendedAutoDim(posterProfile.luminance, { isDaylight: Boolean(ctx.getTheme?.()?.isDaylight) })
                    : 0;
                host.setAdaptiveDim?.({ auto, night: nightModeDimOffset(new Date().getHours(), settings.nightSoftDim === true) });
            };

            const shouldSyncVideo = (settings, override) => (!ctx.isPaused() || settings.syncPause !== false)
                && (settings.videoSync === true || override?.videoSync === true);

            const applyCurrent = (epoch, forceRemount = false) => {
                const settings = ctx.getSettings();
                const wp = currentWallpaper || (ctx.staticMode
                    ? snapshot.items.find((item) => item.origin !== 'remote' && item.status !== 'missing' && item.previewUrl) : null);
                const override = wp ? snapshot.state.perWallpaper?.[wp.id] || wp.remoteTuning || null : null;
                const weProps = wp ? snapshot.state.weProperties?.[wp.id] || null : null;
                const nextPoster = wp?.previewUrl || wp?.artUrl || (wp?.kind === 'image' ? wp.fileUrl : null) || null;
                if (posterUrl !== nextPoster || (wp?.visual && posterProfile?.luminance !== wp.visual.luma)) {
                    posterUrl = nextPoster;
                    posterProfile = null;
                    const sample = ++posterRequest;
                    if (Number.isFinite(wp?.visual?.luma)) {
                        posterProfile = { luminance: wp.visual.luma, hue: wp.visual.hue };
                    } else if (posterUrl) {
                        void samplePosterProfile(posterUrl).then((profile) => {
                            if (sample !== posterRequest || !profile) return;
                            posterProfile = profile;
                            syncAdaptiveDim(ctx.getSettings());
                            const savedHue = snapshot.state.wallpaperMeta?.[wp.id]?.hue ?? null;
                            // A stored 0 may come from an older build coercing an unknown hue.
                            if (activeMount() === mountHandle && (savedHue === null || savedHue === 0) && profile.hue !== savedHue) {
                                void controller.setWallpaperMeta(wp.id, { hue: profile.hue }).catch(() => {});
                            }
                        });
                    }
                }
                host.applyFilters(settings, override);
                syncAdaptiveDim(settings);
                const key = JSON.stringify([wp?.id, wp?.fileUrl, wp?.previewUrl, wp?.artUrl, wp?.fragmentSource, epoch, settings.fit, settings.videoSpeed]);
                if (!forceRemount && key === mountedKey) return;
                mountedKey = key;
                const request = ++renderRequest;
                rotation.detach();
                const paused = ctx.isPaused() && settings.syncPause !== false;
                void host.mountWallpaper(wp, { settings, override, weProps, paused }).then(({ mounted, video }) => {
                    if (request !== renderRequest || ctx.staticMode) return;
                    if (activeMount() === mountHandle && (mounted || !wp)
                        && (wp?.origin === 'remote' || presentedWallpaper?.origin === 'remote')) {
                        void folium.rpc.call('remote.setPlaying', { id: wp?.origin === 'remote' ? wp.id : null }).catch(() => {});
                    }
                    if (wp) rotation.attach({ id: wp.id, kind: wp.kind, video: mounted ? video : null, epoch });
                    if (wp && mounted) {
                        presentedWallpaper = wp;
                        if (video && shouldSyncVideo(ctx.getSettings(), override)) {
                            const pb = readPlayback();
                            host.syncVideoPosition({ songPosition: pb.position, offsetSec: override?.videoOffsetSec || 0, force: true });
                        }
                    } else if (!wp) {
                        presentedWallpaper = null;
                    }
                    syncTheme(ctx.getSettings());
                });
            };

            const updateMedia = (playback) => {
                const song = playback.song;
                host.pushMedia({
                    title: song?.title || '',
                    artist: song?.artist || '',
                    album: song?.album || '',
                    albumArtist: song?.artist || '',
                    state: playback.state === 'playing' ? 1 : playback.state === 'paused' ? 2 : 0,
                    position: playback.position || 0,
                    duration: playback.duration || 0,
                });
            };

            const sync = ({ seeked = false } = {}) => {
                const settings = ctx.getSettings();
                const paused = ctx.isPaused();
                host.setPaused(paused && settings.syncPause !== false);
                if (ctx.staticMode) {
                    applyCurrent(turn);
                    return;
                }
                const pb = readPlayback();
                const coverUrl = ctx.getCoverUrl() || '';
                if (coverUrl && coverUrl !== sampledCoverUrl) {
                    sampledCoverUrl = coverUrl;
                    void samplePosterProfile(coverUrl).then((profile) => {
                        if (sampledCoverUrl === coverUrl) currentCoverHue = profile?.hue ?? null;
                    });
                }
                const trackKey = trackIdentity(pb.song, coverUrl);
                const policy = JSON.stringify([settings.mode, settings.activeCollectionId, settings.fixedWallpaperId]);
                const trackChanged = lastTrackKey !== null && trackKey !== lastTrackKey;
                const policyChanged = lastPolicy !== null && policy !== lastPolicy;
                lastTrackKey = trackKey;
                lastPolicy = policy;
                const primary = activeMount() === mountHandle;
                const auto = settings.mode !== 'fixed';
                if (primary && (policyChanged || (trackChanged && auto))) explicitId = null;
                const cue = primary && auto && !lockedId && !explicitId
                    ? resolveTimelineCue(snapshot.state.timelines || [], pb.song, pb.position) : null;
                const cueWallpaper = cue?.cue?.wallpaperId && snapshot.items.find((item) => (
                    item.id === cue.cue.wallpaperId
                    && item.status !== 'missing' && !snapshot.state.blacklist.includes(item.id)
                ));
                if (cueWallpaper) {
                    if (currentWallpaper?.id !== cueWallpaper.id || currentReason !== 'timeline' || currentRuleId !== cue.timelineId) {
                        showDecision({ wallpaper: cueWallpaper, wallpaperId: cueWallpaper.id, reason: 'timeline', ruleId: cue.timelineId });
                    } else {
                        applyCurrent(turn);
                    }
                } else if (primary && snapshot.items.length && (!currentWallpaper || trackChanged || policyChanged || currentReason === 'timeline')) {
                    const advance = trackChanged && auto && !lockedId && (settings.reshuffle || 'song') === 'song'
                        && (!paused || settings.syncPause === false);
                    pickAndApply({ advanceTurn: advance, keepCurrent: !advance });
                } else {
                    applyCurrent(turn);
                }
                host.setAtmosphereOverride?.(cue?.cue?.atmosphere || manualAtmosphereOverride || null);
                updateMedia(pb);
                lyrics = settings.chorusBoost !== false ? readLyrics() : [];
                const override = presentedWallpaper ? snapshot.state.perWallpaper?.[presentedWallpaper.id] : null;
                if (shouldSyncVideo(settings, override)) {
                    host.syncVideoPosition({ songPosition: pb.position, offsetSec: override?.videoOffsetSec || 0, force: seeked });
                }
                syncTheme(settings);
                rotation.update({
                    settings,
                    paused,
                    active: primary && !lockedId && !cueWallpaper,
                });
            };

            const mountHandle = {
                staticMode: ctx.staticMode,
                getSettings: () => ctx.getSettings(),
                applyCurrent,
                sync,
                pushWeProperties: (props) => host.setWeProperties(props),
            };
            liveMounts.add(mountHandle);

            const unChange = ctx.onChange(() => sync());
            const unFrame = ctx.staticMode ? null : ctx.onFrame((now) => {
                const settings = ctx.getSettings();
                const fpsLimit = Math.max(15, Math.min(60, Number(settings.fpsLimit) || 30));
                const minIntervalMs = 1000 / fpsLimit;
                if (now - lastFrameTime < minIntervalMs * 0.9) return;
                const dtSec = Math.min(0.1, Math.max(0.001, (now - lastFrameTime) / 1000));
                lastFrameTime = now;
                const paused = ctx.isPaused();
                const spectrum = paused ? null : ctx.audio.getSpectrum();
                for (let index = 0; index < bands.length; index += 1) {
                    const value = spectrum ? (spectrum[index] || 0) / 255 : bands[index] * 0.82;
                    bands[index] = value < 0.002 ? 0 : value;
                }
                const pb = readPlayback();
                const isChorus = !paused && isChorusAtPosition(lyrics, pb.position);
                host.pushFrame({ bands, paused: paused && settings.syncPause !== false, isChorus, dtSec });
            });
            const unPoll = ctx.staticMode ? null : ctx.every(1000, () => sync());
            const onPointerMove = (ev) => {
                const w = window.innerWidth || 1;
                const h = window.innerHeight || 1;
                host.setPointer?.((ev.clientX / w) * 2 - 1, (ev.clientY / h) * 2 - 1);
            };
            const onPointerLeave = () => host.setPointer?.(0, 0);
            if (!ctx.staticMode && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('pointermove', onPointerMove, { passive: true });
                window.addEventListener('pointerleave', onPointerLeave, { passive: true });
            }

            sync();
            void refreshLibrary().catch(reportLibraryError);

            return () => {
                renderRequest += 1;
                posterRequest += 1;
                const wasPrimary = activeMount() === mountHandle;
                liveMounts.delete(mountHandle);
                if (!ctx.staticMode && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                    window.removeEventListener('pointermove', onPointerMove);
                    window.removeEventListener('pointerleave', onPointerLeave);
                }
                if (unChange) unChange();
                if (unFrame) unFrame();
                if (unPoll) unPoll();
                rotation.dispose();
                host.dispose();
                if (wasPrimary) {
                    if (presentedWallpaper?.origin === 'remote' && !activeMount()) {
                        void folium.rpc.call('remote.setPlaying', { id: null }).catch(() => {});
                    }
                    themeFollower.detach();
                    if (!stopped) activeMount()?.sync();
                }
            };
        },
    });

    const cmdNext = folium.registries.commands.register({
        id: 'next-wallpaper',
        label: { 'zh-CN': '下一张壁纸', en: 'Next Wallpaper' },
        globalShortcut: true,
        async run() {
            const res = await controller.nextWallpaper();
            const msg = res?.wallpaper ? `已切换：${res.wallpaper.title}` : '暂无可用壁纸';
            folium.ui?.toast?.(msg);
            return msg;
        },
    });

    const cmdPrev = folium.registries.commands.register({
        id: 'prev-wallpaper',
        label: { 'zh-CN': '上一张壁纸', en: 'Previous Wallpaper' },
        globalShortcut: true,
        async run() {
            const res = await controller.prevWallpaper();
            const msg = res?.wallpaper ? `已回到：${res.wallpaper.title}` : '没有更早的壁纸记录';
            folium.ui?.toast?.(msg);
            return msg;
        },
    });

    const cmdLock = folium.registries.commands.register({
        id: 'toggle-lock',
        label: { 'zh-CN': '锁定 / 解锁当前壁纸', en: 'Lock / Unlock Wallpaper' },
        globalShortcut: true,
        async run() {
            const locked = await controller.toggleLock();
            const msg = locked ? '已锁定当前壁纸' : '已解除壁纸锁定';
            folium.ui?.toast?.(msg);
            return msg;
        },
    });

    const cmdBind = folium.registries.commands.register({
        id: 'bind-current-song',
        label: { 'zh-CN': '将当前壁纸绑定到正在播放的歌曲', en: 'Bind Wallpaper to Current Song' },
        globalShortcut: true,
        async run() {
            const song = readPlayback().song;
            const { songKey, label } = songMatchKeys(song);
            if (!songKey || !currentWallpaper) {
                const msg = '需要正在播放歌曲且已选中壁纸';
                folium.ui?.toast?.(msg);
                return msg;
            }
            await controller.upsertBinding({
                scope: 'song',
                matchKey: songKey,
                label,
                target: { type: 'wallpaper', id: currentWallpaper.id },
            });
            const msg = `已绑定「${currentWallpaper.title}」到「${label}」`;
            folium.ui?.toast?.(msg);
            return msg;
        },
    });

    const ATMOS_CYCLE = ['none', 'snow', 'rain', 'dust'];
    const ATMOS_LABEL = { none: '关闭', snow: '微雪缓落', rain: '细雨斜织', dust: '浮尘星光' };
    const cmdAtmos = folium.registries.commands.register({
        id: 'toggle-atmosphere',
        label: { 'zh-CN': '切换前景氛围粒子', en: 'Cycle Atmosphere Particles' },
        globalShortcut: true,
        async run() {
            const cur = manualAtmosphereOverride || activeMount()?.getSettings()?.atmosphere || 'none';
            const next = ATMOS_CYCLE[(ATMOS_CYCLE.indexOf(cur) + 1) % ATMOS_CYCLE.length];
            manualAtmosphereOverride = next;
            for (const mount of liveMounts) mount.sync();
            const msg = `前景氛围：${ATMOS_LABEL[next]}`;
            folium.ui?.toast?.(msg);
            return msg;
        },
    });

    const playbackSubscriptions = folium.env.context === 'main' && folium.events
        ? ['playback.songChanged', 'playback.stateChanged', 'playback.seeked'].map((event) => (
            folium.events.on(event, () => activeMount()?.sync({ seeked: event === 'playback.seeked' }))
        )) : [];

    const homeTab = folium.registries.homeTabs?.register?.({
        id: 'gallery',
        label: { 'zh-CN': '壁纸画廊', en: 'Wallpaper Gallery' },
        order: 520,
        mount(container) {
            if (!snapshot.items.length) {
                void refreshLibrary().catch(reportLibraryError);
            }
            return mountGalleryView(container, controller, folium);
        },
    });

    const progressBtn = folium.registries.progressButtons?.register?.({
        id: 'quick-wallpaper',
        slot: 'progress.trailing',
        order: 520,
        hideWhenCollapsed: true,
        mount(container, ctx) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:6px;border:0;background:transparent;cursor:pointer;font-size:13px;opacity:0.85;transition:opacity 120ms ease,background 120ms ease;';

            const syncBtn = () => {
                const enabled = activeMount()?.getSettings()?.showProgressButton !== false;
                btn.style.display = enabled ? 'inline-flex' : 'none';
                const colors = ctx.getColors?.();
                btn.style.color = colors?.text || 'inherit';
                const isLocked = Boolean(lockedId);
                btn.textContent = isLocked ? '🔒' : '🖼';
                btn.title = isLocked
                    ? '壁纸已锁定（左键切换下一张，右键解锁）'
                    : '左键切换下一张壁纸 · 右键锁定当前壁纸';
                btn.style.background = isLocked ? 'color-mix(in srgb,currentColor 16%,transparent)' : 'transparent';
            };

            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                void controller.nextWallpaper().then((res) => {
                    if (res?.wallpaper) folium.ui?.toast?.(`已切换：${res.wallpaper.title}`);
                });
            });
            btn.addEventListener('contextmenu', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                void controller.toggleLock().then((locked) => {
                    folium.ui?.toast?.(locked ? '已锁定当前壁纸' : '已解除壁纸锁定');
                });
            });

            container.appendChild(btn);
            const unSub = controller.subscribe(syncBtn);
            const unCtx = ctx.onChange?.(syncBtn);
            syncBtn();
            return () => {
                unSub();
                if (unCtx) unCtx();
                btn.remove();
            };
        },
    });

    const unLibraryUpdated = typeof folium.rpc?.on === 'function'
        ? folium.rpc.on('library.updated', (payload) => {
            if (stopped) return;
            void refreshLibrary({ changed: true }).catch(() => {});
            if (payload?.added > 0) folium.ui?.toast?.(`监听文件夹自动新增 ${payload.added} 张壁纸`);
        }) : null;

    return () => {
        stopped = true;
        if (unLibraryUpdated) unLibraryUpdated();
        for (const unsubscribe of playbackSubscriptions) unsubscribe();
        themeFollower.dispose();
        homeTab?.unregister?.();
        progressBtn?.unregister?.();
        background.unregister();
        cmdNext.unregister();
        cmdPrev.unregister();
        cmdLock.unregister();
        cmdBind.unregister();
        cmdAtmos.unregister();
        listeners.clear();
        liveMounts.clear();
    };
}
