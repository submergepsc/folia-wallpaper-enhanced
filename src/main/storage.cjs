'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { defaultState, sanitizeState, isObject } = require('../shared/schema.cjs');
const { readLegacyValue } = require('./legacy-data.cjs');

/**
 * Single-writer serialized atomic JSON store.
 * Stores large state in the mod's data directory. The previous build's
 * key-value state remains readable until the first file-backed write.
 */
const createStateStore = (api, { filePath: explicitFilePath = null, kvKey = 'fwe-state-v1' } = {}) => {
    let resolvedFile = explicitFilePath;
    if (!resolvedFile && api && api.storage && api.storage.paths) {
        try {
            const filesDir = api.storage.paths.data;
            if (typeof filesDir === 'string' && filesDir) {
                resolvedFile = path.join(filesDir, 'state.json');
            }
        } catch {
            resolvedFile = null;
        }
    }

    let cached = null;
    let loading = null;
    let writeQueue = Promise.resolve();

    const readJsonSafe = async (target) => {
        try {
            const text = await fs.promises.readFile(target, 'utf8');
            return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
        } catch {
            return null;
        }
    };

    const readInitial = async () => {
        if (resolvedFile) {
            const primary = await readJsonSafe(resolvedFile);
            if (isObject(primary)) return sanitizeState(primary);
            const backup = await readJsonSafe(`${resolvedFile}.bak`);
            if (isObject(backup)) return sanitizeState(backup);
        }
        if (api && api.storage && typeof api.storage.get === 'function') {
            try {
                const raw = await api.storage.get(kvKey);
                if (isObject(raw)) return sanitizeState(raw);
            } catch {
                // A host may report a missing key as an error.
            }
        }
        const legacy = await readLegacyValue(api, 'state.json', kvKey);
        if (legacy) {
            const imported = sanitizeState(legacy);
            await persistNow(imported);
            return imported;
        }
        return defaultState();
    };
    const load = async () => {
        if (cached) return cached;
        loading ||= readInitial().then((state) => { cached = state; return state; })
            .finally(() => { loading = null; });
        return loading;
    };

    const persistNow = async (nextState) => {
        if (resolvedFile) {
            const dir = path.dirname(resolvedFile);
            await fs.promises.mkdir(dir, { recursive: true });
            const tmp = `${resolvedFile}.${randomUUID()}.tmp`;
            const bak = `${resolvedFile}.bak`;
            const payload = JSON.stringify(nextState, null, 2);
            try {
                await fs.promises.writeFile(tmp, payload, 'utf8');
                if (isObject(await readJsonSafe(resolvedFile))) {
                    await fs.promises.copyFile(resolvedFile, bak);
                }
                await fs.promises.rename(tmp, resolvedFile);
            } finally {
                await fs.promises.unlink(tmp).catch(() => {});
            }
            return;
        }
        if (api && api.storage && typeof api.storage.set === 'function') {
            await api.storage.set(kvKey, nextState);
        }
    };

    const update = (mutator) => {
        const task = writeQueue.then(async () => {
            const current = await load();
            const draft = structuredClone(current);
            const result = await mutator(draft);
            const sanitized = sanitizeState(draft);
            sanitized.revision = current.revision + 1;
            await persistNow(sanitized);
            cached = sanitized;
            return { state: structuredClone(cached), result };
        });
        writeQueue = task.then(() => {}, () => {});
        return task;
    };

    const getSnapshot = async () => structuredClone(await load());

    return {
        load,
        getSnapshot,
        update,
        getFilePath: () => resolvedFile,
    };
};

module.exports = { createStateStore };
