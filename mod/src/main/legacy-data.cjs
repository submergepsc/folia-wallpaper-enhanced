'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const PREVIOUS_ID = 'folia-wallpaper-enhance';
const CURRENT_ID = 'folia-wallpaper-enhanced';
const MAX_JSON_BYTES = 16 * 1024 * 1024;

async function readLegacyValue(api, fileName, kvKey) {
    if (api?.manifest?.id !== CURRENT_ID) return null;
    let activeData;
    try { activeData = api.storage.paths.data; } catch { return null; }
    if (typeof activeData !== 'string' || path.basename(activeData) !== 'files') return null;
    const modRoot = path.dirname(activeData);
    const dataRoot = path.dirname(modRoot);
    if (path.basename(modRoot) !== CURRENT_ID || path.basename(dataRoot) !== 'mods-data') return null;
    const canonicalRoot = await fs.realpath(dataRoot).catch(() => null);
    if (!canonicalRoot) return null;

    const legacy = path.join(canonicalRoot, PREVIOUS_ID);
    const stateFile = path.join(legacy, 'files', fileName);
    const storageFile = path.join(legacy, 'mod-data.json');
    for (const file of [stateFile, stateFile + '.bak', storageFile]) {
        try {
            const canonicalFile = await fs.realpath(file);
            if (path.relative(file, canonicalFile) !== '') continue;
            const stat = await fs.stat(canonicalFile);
            if (!stat.isFile() || stat.size > MAX_JSON_BYTES) continue;
            const text = await fs.readFile(canonicalFile, 'utf8');
            const content = JSON.parse(text.replace(/^\uFEFF/, ''));
            const value = file === storageFile ? content?.[kvKey] : content;
            if (fileName === 'local-files.json' ? Array.isArray(value) : value && typeof value === 'object' && !Array.isArray(value)) {
                return value;
            }
        } catch {
            // The previous version may have used a different store or may have been removed.
        }
    }
    return null;
}

module.exports = { readLegacyValue };
