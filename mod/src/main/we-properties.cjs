'use strict';

const fs = require('fs');
const path = require('path');
const { isObject, normalizeString, clampNumber } = require('../shared/schema.cjs');

const SUPPORTED_TYPES = new Set(['bool', 'slider', 'combo', 'color', 'text']);

const stripHtml = (text) => normalizeString(String(text || '').replace(/<[^>]*>/g, ''), 120);

/**
 * Parse Wallpaper Engine `project.json` general.properties into a validated UI schema.
 * Ignores unsupported/internal/file-picker types for safety.
 */
const parseWePropertiesObject = (rawProps) => {
    if (!isObject(rawProps)) return [];
    const list = [];
    for (const [key, def] of Object.entries(rawProps)) {
        if (!isObject(def)) continue;
        const type = normalizeString(def.type, 24).toLowerCase();
        if (!SUPPORTED_TYPES.has(type)) continue;
        const text = stripHtml(def.text || '');
        // Some authors use HTML blobs (image/link markup) as property keys; after
        // stripping the markup the label is empty and the key is a 50+ character
        // noise string. They are not user-editable controls, so skip them instead
        // of rendering a nonsense row.
        if (!text && key.length > 32) continue;
        const label = text || key;
        const order = clampNumber(def.order, 9999, -10000, 100000);

        if (type === 'bool') {
            list.push({ key, type, label, order, defaultValue: Boolean(def.value) });
        } else if (type === 'slider') {
            const min = clampNumber(def.min, 0, -100000, 100000);
            const max = clampNumber(def.max, 100, min, 100000);
            const step = clampNumber(def.step, def.fraction ? 0.01 : 1, 0.001, Math.max(1, max - min));
            const defaultValue = clampNumber(def.value, min, min, max);
            list.push({ key, type, label, order, min, max, step, defaultValue });
        } else if (type === 'combo') {
            const options = (Array.isArray(def.options) ? def.options : [])
                .filter((o) => isObject(o) && o.value !== undefined)
                .map((o) => ({ label: stripHtml(o.label ?? o.value), value: String(o.value) }));
            if (!options.length) continue;
            const defaultValue = def.value !== undefined ? String(def.value) : options[0].value;
            list.push({ key, type, label, order, options, defaultValue });
        } else if (type === 'color') {
            const defaultValue = normalizeString(String(def.value ?? '1 1 1'), 40);
            list.push({ key, type, label, order, defaultValue });
        } else if (type === 'text') {
            const defaultValue = normalizeString(String(def.value ?? ''), 256);
            list.push({ key, type, label, order, defaultValue });
        }
    }
    list.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
    return list;
};

const readWeProjectProperties = async (projectDir) => {
    if (typeof projectDir !== 'string' || !projectDir) return [];
    const file = path.join(projectDir, 'project.json');
    try {
        const text = await fs.promises.readFile(file, 'utf8');
        const json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
        return parseWePropertiesObject(json?.general?.properties);
    } catch {
        return [];
    }
};

/**
 * Convert stored overrides into WE `applyUserProperties` format (`{ key: { value } }`).
 */
const toWeApplyPayload = (overrides) => {
    if (!isObject(overrides)) return {};
    const out = {};
    for (const [k, v] of Object.entries(overrides)) {
        out[k] = { value: v };
    }
    return out;
};

module.exports = {
    parseWePropertiesObject,
    readWeProjectProperties,
    toWeApplyPayload,
};
