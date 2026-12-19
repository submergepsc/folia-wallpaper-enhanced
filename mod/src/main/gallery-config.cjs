'use strict';

const { isObject, mergeImportPayload } = require('../shared/schema.cjs');
const { validId } = require('./gallery-importer.cjs');

const FORMAT = 'wallpaper-gallery-config';
const array = (value) => Array.isArray(value) ? value : [];
const records = (value) => Array.isArray(value) ? value.filter(isObject)
    : isObject(value) ? Object.entries(value).map(([id, row]) => ({ id, ...row })) : [];
const pairs = (value) => Array.isArray(value) ? records(value).map((m) => [m.wallpaperId || m.id, m]) : Object.entries(value || {});
const localId = (id, prefix) => String(id).startsWith(prefix) ? id : prefix + id;
const strip = (id, prefix) => id.startsWith(prefix) ? id.slice(prefix.length) : id;

function importGalleryConfig(current, payload, sourceId) {
    if (payload?.format !== FORMAT || payload.schemaVersion !== 1 || !isObject(payload.local)) {
        throw new Error('无效的 wallpaper-gallery-config v1 配置');
    }
    const { local, site = {} } = payload;
    const group = (key, other) => [...records(site?.[other]), ...records(local[key] ?? local[other])].reverse();
    const mapId = (id) => sourceId && validId(id) ? 'r2:' + sourceId + ':' + id : null;
    const ids = (list) => array(list).map(mapId).filter(Boolean);
    const incoming = {
        format: 'folia-wallpaper-enhanced-config',
        favorites: ids(local.favorites),
        blacklist: [...ids(local.localBlacklist ?? local.blacklist), ...ids(site?.blacklist)],
        collections: sourceId ? group('localCollections', 'collections').filter((c) => c.id).map((c) => ({
            id: localId(c.id, 'wg-col:' + sourceId + ':'), name: c.name || c.title,
            wallpaperIds: ids(c.wallpaperIds ?? c.ids),
        })) : [],
        smartCollections: group('localSmartCollections', 'smartCollections').filter((c) => c.id && !c.builtin).map((c) => {
            const rules = c.rules || c;
            const kinds = array(rules.mediaTypes ?? rules.kinds);
            return { id: localId(c.id, 'wg-smart:'), name: c.name || c.title, rules: {
                ...rules, kinds, origin: kinds.includes('shader') ? 'all' : 'remote',
                tags: [...array(rules.themes), ...array(rules.tags)],
            } };
        }),
        customShaders: group('localShaders', 'shaders').concat(records(local.customShaders)).filter((s) => s.id).map((s) => ({
            ...s, id: localId(s.id, 'shader:wg-'), title: s.title || s.name, fragmentSource: s.fragmentSource || s.code,
        })),
        presets: group('localPresets', 'presets').filter((p) => p.id).map((p) => {
            const cfg = p.config || p;
            return {
                ...cfg, id: localId(p.id, 'wg-preset:'), name: p.name || p.title,
                lyricBandDim: cfg.textBandDim ?? cfg.lyricBandDim,
                lyricBandPos: cfg.textBandPos === 'left' ? 'top' : cfg.textBandPos ?? cfg.lyricBandPos,
            };
        }),
        perWallpaper: {}, wallpaperMeta: {},
    };
    for (const [rawId, meta] of [...pairs(site?.meta), ...pairs(local.localMeta ?? local.meta)]) {
        const id = mapId(rawId);
        if (!id || !isObject(meta)) continue;
        const old = incoming.wallpaperMeta[id] || current.wallpaperMeta[id] || {};
        incoming.wallpaperMeta[id] = {
            ...old, ...meta, customTags: [...array(old.customTags), ...array(meta.customTags ?? meta.tags)],
        };
        if (isObject(meta.tuning)) incoming.perWallpaper[id] = meta.tuning;
    }
    for (const [rawId, cfg] of pairs(local.localPerWallpaper ?? local.perWallpaper)) {
        const id = mapId(rawId);
        if (id && isObject(cfg)) incoming.perWallpaper[id] = { ...incoming.perWallpaper[id], ...cfg };
    }
    return mergeImportPayload(current, incoming);
}

function exportGalleryConfig(state, sourceId) {
    const prefix = 'r2:' + sourceId + ':';
    const ids = (list) => list.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
    const mapped = (obj) => Object.fromEntries(Object.entries(obj)
        .filter(([id]) => id.startsWith(prefix)).map(([id, value]) => [id.slice(prefix.length), value]));
    return {
        format: FORMAT, schemaVersion: 1, exportedAt: new Date().toISOString(),
        local: {
            favorites: ids(state.favorites), localBlacklist: ids(state.blacklist),
            localMeta: mapped(state.wallpaperMeta), localPerWallpaper: mapped(state.perWallpaper),
            localCollections: state.collections.map((c) => ({
                ...c, id: strip(c.id, 'wg-col:' + sourceId + ':'), wallpaperIds: ids(c.wallpaperIds),
            })).filter((c) => c.wallpaperIds.length),
            localSmartCollections: state.smartCollections.filter((c) => ['remote', 'all', 'shader'].includes(c.rules.origin))
                .map(({ id, name, rules: { kinds, tags, ...rules } }) => ({
                    id: strip(id, 'wg-smart:'), name, rules: { ...rules, mediaTypes: kinds, themes: tags },
                })),
            localShaders: state.customShaders.map((s) => ({ ...s, id: strip(s.id, 'shader:wg-') })),
            localPresets: state.presets.map(({ id, name, lyricBandPos, lyricBandDim, ...config }) => ({
                id: strip(id, 'wg-preset:'), name, config: {
                    ...config, textBandDim: lyricBandDim, textBandPos: lyricBandPos === 'top' ? 'left' : lyricBandPos,
                },
            })),
        },
    };
}

module.exports = { FORMAT, importGalleryConfig, exportGalleryConfig };
