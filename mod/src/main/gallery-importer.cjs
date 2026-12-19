'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { safeResolveInside } = require('./local-files.cjs');
const { isObject, normalizeString, sanitizePerWallpaper } = require('../shared/schema.cjs');
const { LIMITS, validateUrl } = require('./net-guard.cjs');

const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
const validPath = (value) => typeof value === 'string' && value.length <= 512
    && value.split('/').every((segment) => /^[\w-][\w.-]*$/.test(segment) && !segment.endsWith('.'));
const invalid = () => new Error('INVALID_CATALOG 画廊目录格式无效');
const parseJson = (text) => {
    try { return JSON.parse(text.trim()); } catch { throw invalid(); }
};

function parseCatalog(text) {
    const script = /^window\.WALLPAPER_CATALOG\s*=\s*([\s\S]+);$/.exec(text.trim());
    return parseJson(script ? script[1] : text);
}

// Read only string literals and the featuredId reference. Never load the project as a module.
function parseCaptions(text = '') {
    const featured = /\bfeaturedId\s*=\s*["']([\w-]{1,80})["']/.exec(text)?.[1];
    const body = /\bcaptions\s*=\s*new Map\(\s*\[([\s\S]*?)\]\s*\)/.exec(text)?.[1] || '';
    const captions = new Map();
    for (const [, id, title] of body.matchAll(/\[\s*(?:["']([\w-]{1,80})["']|featuredId)\s*,\s*["']([^'"\r\n]{1,120})["']\s*\]/g)) {
        if (id || featured) captions.set(id || featured, title.trim());
    }
    return captions;
}

function visualProfile(raw) {
    if (!raw || !Number.isFinite(raw.luma)) return null;
    const { w, h, luma, hue, palette } = raw;
    return {
        w: Number.isSafeInteger(w) ? w : 0, h: Number.isSafeInteger(h) ? h : 0,
        luma: Math.max(0, Math.min(1, luma)), hue: Number.isFinite(hue) ? hue : null,
        palette: Array.isArray(palette) ? palette.filter((c) => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)).slice(0, 5) : [],
    };
}

function normalizeCatalog(raw, { captions = new Map(), dynamicOnly = false, state = {}, validate = validateUrl } = {}) {
    if (!isObject(raw?.collections) || !Array.isArray(raw.entries) || !raw.entries.length || raw.entries.length > 4096) throw invalid();
    const media = validate(raw.mediaOrigin);
    if (media.search) throw invalid();
    if (!media.pathname.endsWith('/')) media.pathname += '/';
    const groups = new Map();
    for (const row of raw.entries) {
        if (!validId(row?.id) || !validId(row.collection) || !Array.isArray(row.assets)) throw invalid();
        const entry = groups.get(row.id) || {
            id: row.id, themes: [], themeLabels: [], cover: null, visual: null,
        };
        if (!entry.themes.includes(row.collection)) {
            entry.themes.push(row.collection);
            entry.themeLabels.push(normalizeString(raw.collections[row.collection], 64) || row.collection);
        }
        if (row.cover && (!validPath(row.cover) || !/^assets\/thumbs\/.+\.webp$/i.test(row.cover))) throw invalid();
        entry.cover ||= row.cover || null;
        entry.visual ||= visualProfile(row.visual);
        for (const asset of row.assets) {
            const video = asset?.kind === 'wallpaper' || asset?.kind === 'preview-video';
            if (!video && (dynamicOnly || !['image', 'preview-image'].includes(asset?.kind))) continue;
            if (!validPath(asset.path) || !(video ? /\.(mp4|webm)$/i : /\.(png|jpe?g|gif|webp|avif)$/i).test(asset.path)) throw invalid();
            const key = video ? (asset.kind === 'wallpaper' ? 'video' : 'previewVideo') : 'image';
            if (!entry[key] || asset.kind === 'image') {
                entry[key] = { path: asset.path, bytes: Number.isSafeInteger(asset.bytes) && asset.bytes > 0 ? asset.bytes : 0 };
            }
        }
        groups.set(row.id, entry);
    }

    const order = new Map((Array.isArray(state.order) ? state.order : [...captions.keys()]).map((id, i) => [id, i]));
    const hidden = new Set(Array.isArray(state.blacklist) ? state.blacklist : []);
    const meta = Array.isArray(state.meta)
        ? Object.fromEntries(state.meta.filter(Boolean).map((m) => [m.wallpaperId || m.id, m])) : state.meta;
    const entries = [];
    for (const entry of groups.values()) {
        if (hidden.has(entry.id) || !(entry.video || entry.previewVideo || entry.image)) continue;
        const info = meta?.[entry.id];
        entry.title = normalizeString(info?.title, 120) || captions.get(entry.id) || entry.themeLabels[0] + ' #' + entry.id.slice(-6);
        if (Array.isArray(info?.customTags)) entry.tags = info.customTags.map((t) => normalizeString(t, 48)).filter(Boolean).slice(0, 24);
        if (isObject(info?.tuning)) entry.tuning = sanitizePerWallpaper(info.tuning);
        entries.push(entry);
    }
    if (!entries.length) throw invalid();
    entries.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
    return { mediaOrigin: media.href, entries };
}

function preview({ entries, ...source }) {
    const videoCount = entries.filter((it) => it.video || it.previewVideo).length;
    return { ...source, totalUnique: entries.length, videoCount, imageOnlyCount: entries.length - videoCount,
        themes: [...new Set(entries.flatMap((it) => it.themeLabels))] };
}

async function projectPath(root, relative) {
    const real = await safeResolveInside(root, relative);
    if (!real) return null;
    // Even a link pointing inside the tree must not alias another (possibly private) file.
    if (real !== path.resolve(root, relative)) throw new Error('INVALID_PROJECT 文件路径异常');
    return real;
}

async function readProjectFile(root, relative) {
    const file = await projectPath(root, relative);
    if (!file) return '';
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > LIMITS.catalog) throw invalid();
    return fs.readFile(file, 'utf8');
}

function parseProjectSettings(text) {
    if (!text) return {};
    const json = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (s) => s.startsWith('"') ? s : '')
        .replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (s) => s === ',' ? '' : s);
    const { name, routes } = parseJson(json);
    const first = Array.isArray(routes) && routes[0];
    const pattern = typeof first === 'string' ? first : first?.pattern;
    const host = pattern?.replace(/^https:\/\//, '').split('/')[0];
    return { name: normalizeString(name, 80), siteOrigin: host && !host.includes('*') ? validateUrl('https://' + host).origin : null };
}

async function importProject(dir) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir) || /^[/\\]{2}/.test(dir)) throw new Error('INVALID_PROJECT 请选择本机项目目录');
    const projectDir = await fs.realpath(dir);
    const text = await readProjectFile(projectDir, 'worker/catalog.json') || await readProjectFile(projectDir, 'dist/catalog.js');
    if (!text) throw new Error('INVALID_PROJECT 缺少画廊目录');
    const captions = parseCaptions(await readProjectFile(projectDir, 'dist/gallery-order.mjs'));
    const settings = parseProjectSettings(await readProjectFile(projectDir, 'wrangler.jsonc'));
    const thumbs = await projectPath(projectDir, 'dist/assets/thumbs');
    return {
        projectDir, name: settings.name || path.basename(projectDir), siteOrigin: settings.siteOrigin || null,
        localThumbsDir: thumbs && (await fs.stat(thumbs)).isDirectory() ? thumbs : null,
        ...normalizeCatalog(parseCatalog(text), { captions }),
    };
}

async function fetchGallery(input, guard, { signal, dynamicOnly, captions } = {}) {
    const url = guard.validate(input);
    if (url.search) throw invalid();
    const siteOrigin = url.origin;
    const paths = url.pathname === '/' ? ['/api/catalog', '/catalog.json', '/catalog.js'] : [url.pathname];
    if (!/^\/(?:api\/catalog|[\w./-]+\.(?:json|js))$/.test(paths[0])) throw invalid();
    let raw, catalogUrl;
    for (const suffix of paths) {
        catalogUrl = siteOrigin + suffix;
        try {
            raw = parseCatalog(await guard.text(catalogUrl, signal));
            break;
        } catch (err) {
            if (err.status !== 404 || suffix === paths.at(-1)) throw err;
        }
    }
    let state = {};
    try {
        state = parseJson(await guard.text(siteOrigin + '/api/gallery-state', signal));
        if (!isObject(state)) throw invalid();
    } catch (err) {
        if (err.status !== 404) throw err;
    }
    return {
        name: url.hostname, siteOrigin, catalogUrl,
        revision: Number.isSafeInteger(state.revision) ? state.revision : null,
        ...normalizeCatalog(raw, { state, dynamicOnly, captions, validate: guard.validate }),
    };
}

module.exports = { importProject, fetchGallery, normalizeCatalog, parseCaptions, preview, validPath, validId, projectPath };
