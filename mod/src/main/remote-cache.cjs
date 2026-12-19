'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const DEFAULT_LIMIT = 2 * 1024 ** 3;
const THUMB_LIMIT = 128 * 1024 ** 2;
const owned = /^[\w-]+-[a-f0-9]{64}\.bin$/;
const missing = (error) => { if (error.code !== 'ENOENT') throw error; };

function createRemoteCache(root, { limitBytes = DEFAULT_LIMIT, thumbLimit = THUMB_LIMIT } = {}) {
    const dirs = root && { thumb: path.join(root, 'remote-thumbs'), media: path.join(root, 'remote-media') };
    const active = new Map();
    // On a cold cache, count files once. New writes add an upper bound until
    // the next eviction, so a page of covers does not rescan the disk per tile.
    const totals = { thumb: null, media: null };
    const overBudget = new Set();
    let playing = null;
    let pending = Promise.resolve();

    const serialize = (task) => {
        const next = pending.then(task);
        pending = next.catch(() => {});
        return next;
    };
    function retryEviction() {
        for (const bucket of overBudget) {
            overBudget.delete(bucket);
            void serialize(() => trim(bucket));
        }
    }
    const hold = (key) => {
        active.set(key, (active.get(key) || 0) + 1);
        return () => {
            const count = active.get(key) - 1;
            if (count) active.set(key, count);
            else active.delete(key);
            retryEviction();
        };
    };
    async function directory(bucket) {
        const dir = dirs[bucket];
        if (await fs.mkdir(dir, { recursive: true })) totals[bucket] = 0;
        if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error('CACHE_ERROR 缓存目录无效');
        return dir;
    }
    async function hit(bucket, key) {
        if (!dirs || !owned.test(key)) return null;
        try {
            const file = path.join(await directory(bucket), key);
            const stat = await fs.lstat(file);
            if (!stat.isFile() || stat.nlink !== 1) return null;
            const now = new Date();
            await fs.utimes(file, now, now);
            return file;
        } catch { return null; }
    }
    async function list(bucket) {
        if (!dirs) return [];
        const dir = await directory(bucket);
        const names = await fs.readdir(dir).catch(missing) || [];
        const entries = [];
        for (const name of names) {
            if (!owned.test(name)) continue;
            const file = path.join(dir, name);
            const stat = await fs.lstat(file).catch(missing);
            if (stat?.isFile()) entries.push({ name, file, size: stat.size, time: stat.mtimeMs });
        }
        return entries;
    }
    async function trim(bucket, { clear = false, sourceId } = {}) {
        const files = await list(bucket);
        let total = files.reduce((sum, f) => sum + f.size, 0);
        let freedBytes = 0, removedFiles = 0;
        const budget = bucket === 'thumb' ? thumbLimit : limitBytes;
        for (const file of files.sort((a, b) => a.time - b.time)) {
            if (!clear && total <= budget) break;
            if (active.has(file.name) || playing === file.name) continue;
            if (sourceId && !file.name.startsWith(sourceId + '-')) continue;
            await fs.unlink(file.file).catch(missing);
            total -= file.size;
            freedBytes += file.size;
            removedFiles++;
        }
        totals[bucket] = total;
        if (total > budget) overBudget.add(bucket);
        else overBudget.delete(bucket);
        return { freedBytes, removedFiles };
    }
    async function put(bucket, key, chunks, signal) {
        if (!dirs || !owned.test(key)) return;
        const dir = await directory(bucket);
        const tmp = path.join(dir, key + '.' + randomUUID() + '.tmp');
        try {
            const handle = await fs.open(tmp, 'wx');
            await pipeline(chunks, handle.createWriteStream(), { signal });
            signal.throwIfAborted();
            await serialize(async () => {
                signal.throwIfAborted();
                const size = (await fs.stat(tmp)).size;
                const budget = bucket === 'thumb' ? thumbLimit : limitBytes;
                if (size > budget) return;
                await fs.rename(tmp, path.join(dir, key));
                if (totals[bucket] === null || totals[bucket] + size > budget) await trim(bucket);
                else totals[bucket] += size;
            });
        } finally {
            await fs.unlink(tmp).catch(missing);
        }
    }
    const stats = async () => {
        const [thumbs, media] = await Promise.all([list('thumb'), list('media')]);
        const bytes = (files) => files.reduce((sum, f) => sum + f.size, 0);
        return { thumbCount: thumbs.length, thumbBytes: bytes(thumbs), mediaCount: media.length, mediaBytes: bytes(media), limitBytes };
    };
    const clear = ({ scope, sourceId } = {}) => serialize(async () => {
        const result = await trim('media', { clear: true, sourceId });
        if (scope !== 'media') {
            const thumbs = await trim('thumb', { clear: true, sourceId });
            result.freedBytes += thumbs.freedBytes;
            result.removedFiles += thumbs.removedFiles;
        }
        return result;
    });
    const setLimit = (bytes) => serialize(async () => {
        if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('CACHE_ERROR 缓存上限无效');
        limitBytes = bytes;
        return { limitBytes, evictedBytes: (await trim('media')).freedBytes };
    });
    return {
        hit, put, stats, clear, setLimit, hold, enabled: Boolean(dirs),
        setPlaying(key) { playing = key; retryEviction(); },
        flush: () => pending,
        restoreLimit(bytes) { limitBytes = bytes; },
        get limit() { return limitBytes; },
    };
}

module.exports = { createRemoteCache, DEFAULT_LIMIT };
