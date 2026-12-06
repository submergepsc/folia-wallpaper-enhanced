'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SAMPLE_BYTES = 32 * 1024;
const MAX_HASH_CACHE = 4096;
const CONTENT_KINDS = new Set(['video', 'we-video', 'image', 'animated-image']);

const hashCache = new Map();

const pathKey = (file) => (
    process.platform === 'win32'
        ? path.resolve(file).toLowerCase()
        : path.resolve(file)
);

const collectUserReferencedIds = (state = {}) => {
    const ids = new Set();
    for (const id of state.favorites || []) ids.add(id);
    for (const col of state.collections || []) {
        for (const id of col.wallpaperIds || []) ids.add(id);
    }
    for (const b of state.bindings || []) {
        if (b?.target?.type === 'wallpaper' && b.target.id) ids.add(b.target.id);
    }
    for (const tl of state.timelines || []) {
        for (const cue of tl.cues || []) {
            if (cue?.wallpaperId) ids.add(cue.wallpaperId);
        }
    }
    for (const [id, meta] of Object.entries(state.wallpaperMeta || {})) {
        if ((Number(meta?.rating) || 0) > 0 || (Array.isArray(meta?.customTags) && meta.customTags.length > 0)) {
            ids.add(id);
        }
    }
    return ids;
};

const scoreCandidate = (candidate, userRefs) => {
    const item = candidate.serialized;
    let score = 0;
    if (userRefs.has(item.id)) score += 100;
    if (item.previewUrl) score += 20;
    if (item.source === 'workshop') score += 10;
    if (item.origin === 'we') score += 5;
    if (item.status === 'ready') score += 2;
    return score;
};

const readStatInfo = async (absFile) => {
    try {
        const st = await fs.promises.stat(absFile);
        return st.isFile() ? st : null;
    } catch {
        return null;
    }
};

const fileVersion = ({ size, mtimeMs, ctimeMs, ino }) => `${size}|${mtimeMs}|${ctimeMs}|${ino}`;

const cacheHash = (key, digest) => {
    if (hashCache.size >= MAX_HASH_CACHE) hashCache.delete(hashCache.keys().next().value);
    hashCache.set(key, digest);
    return digest;
};

const fingerprintSample = async (absFile, stat) => {
    const { size } = stat;
    const cacheKey = `sample|${pathKey(absFile)}|${fileVersion(stat)}`;
    const cached = hashCache.get(cacheKey);
    if (cached) return cached;

    let fh = null;
    try {
        fh = await fs.promises.open(absFile, 'r');
        const hash = crypto.createHash('sha256');
        hash.update(String(size));
        hash.update(':');

        const headLen = Math.min(SAMPLE_BYTES, size);
        const headBuf = Buffer.allocUnsafe(headLen);
        const headRes = await fh.read(headBuf, 0, headLen, 0);
        if (headRes.bytesRead !== headLen) return null;
        hash.update(headBuf.subarray(0, headRes.bytesRead));

        if (size > SAMPLE_BYTES) {
            const tailOffset = Math.max(headLen, size - SAMPLE_BYTES);
            const tailLen = size - tailOffset;
            const tailBuf = Buffer.allocUnsafe(tailLen);
            const tailRes = await fh.read(tailBuf, 0, tailLen, tailOffset);
            if (tailRes.bytesRead !== tailLen) return null;
            hash.update(tailBuf.subarray(0, tailRes.bytesRead));
        }

        if (fileVersion(await fh.stat()) !== fileVersion(stat)) return null;
        return cacheHash(cacheKey, hash.digest('hex'));
    } catch {
        return null;
    } finally {
        if (fh) await fh.close().catch(() => {});
    }
};

const fingerprintContent = async (absFile, stat, sample) => {
    if (stat.size <= SAMPLE_BYTES * 2) return sample;
    const version = fileVersion(stat);
    const cacheKey = `full|${pathKey(absFile)}|${version}`;
    const cached = hashCache.get(cacheKey);
    if (cached) return cached;

    try {
        const hash = crypto.createHash('sha256');
        let bytesRead = 0;
        for await (const chunk of fs.createReadStream(absFile)) {
            hash.update(chunk);
            bytesRead += chunk.length;
        }
        if (bytesRead !== stat.size || fileVersion(await fs.promises.stat(absFile)) !== version) return null;
        return cacheHash(cacheKey, hash.digest('hex'));
    } catch {
        return null;
    }
};

const sameFileContent = async (left, right) => {
    const [a, b] = await Promise.all([readStatInfo(left), readStatInfo(right)]);
    if (!a || !b || a.size !== b.size) return false;
    const [sampleA, sampleB] = await Promise.all([fingerprintSample(left, a), fingerprintSample(right, b)]);
    if (!sampleA || sampleA !== sampleB) return false;
    const [fullA, fullB] = await Promise.all([fingerprintContent(left, a, sampleA), fingerprintContent(right, b, sampleB)]);
    return Boolean(fullA && fullA === fullB);
};

const pickWinner = (group, userRefs) => {
    let best = group[0];
    let bestScore = scoreCandidate(best, userRefs);
    for (let i = 1; i < group.length; i += 1) {
        const s = scoreCandidate(group[i], userRefs);
        if (s > bestScore) {
            best = group[i];
            bestScore = s;
        }
    }
    return best;
};

/**
 * Deduplicates merged WE + local wallpaper candidates without touching disk files:
 *  1. Exact normalized file path (removes WE <-> local overlaps).
 *  2. Full content fingerprints for candidates that match in size and sampled bytes.
 * Preserves items that carry user state (ratings/favorites/bindings/collections).
 *
 * @param {Array<{ raw: object, serialized: object }>} candidates
 * @param {object} [state]
 * @returns {Promise<{ items: object[], removedCount: number }>}
 */
const dedupeLibraryCandidates = async (candidates, state = {}) => {
    if (!Array.isArray(candidates) || candidates.length <= 1) {
        return {
            items: (candidates || []).map((c) => c.serialized),
            removedCount: 0,
        };
    }

    const userRefs = collectUserReferencedIds(state);
    const indexed = candidates.map((c, idx) => ({ ...c, idx }));

    // Pass 1: exact normalized path deduplication
    const byPath = new Map();
    const withoutPath = [];
    for (const c of indexed) {
        const absFile = typeof c.raw?.absFile === 'string' && c.raw.absFile ? c.raw.absFile : null;
        if (!absFile) {
            withoutPath.push(c);
            continue;
        }
        const key = pathKey(absFile);
        const list = byPath.get(key);
        if (list) list.push(c);
        else byPath.set(key, [c]);
    }

    const duplicateLocalByWinner = new Map();
    const recordDropped = (winner, dropped) => {
        if (dropped.serialized.origin !== 'local') return;
        const list = duplicateLocalByWinner.get(winner.serialized.id);
        if (list) list.push(dropped.serialized.id);
        else duplicateLocalByWinner.set(winner.serialized.id, [dropped.serialized.id]);
    };

    const afterPath = [...withoutPath];
    for (const group of byPath.values()) {
        if (group.length === 1) {
            afterPath.push(group[0]);
            continue;
        }
        const winner = pickWinner(group, userRefs);
        afterPath.push(winner);
        for (const item of group) {
            if (item.idx !== winner.idx) recordDropped(winner, item);
        }
    }

    // Pass 2: size-bucketed content fingerprint deduplication for media files
    const sizeCandidates = afterPath.filter((c) => (
        c.serialized.status === 'ready'
        && CONTENT_KINDS.has(c.serialized.kind)
        && typeof c.raw?.absFile === 'string'
        && c.raw.absFile
    ));

    const statResults = await Promise.all(sizeCandidates.map(async (c) => {
        const info = await readStatInfo(c.raw.absFile);
        return { c, info };
    }));

    const bySize = new Map();
    for (const entry of statResults) {
        const size = entry.info?.size || 0;
        if (size <= 0) continue;
        const bucket = bySize.get(size);
        if (bucket) bucket.push(entry);
        else bySize.set(size, [entry]);
    }

    const droppedIdx = new Set();
    for (const bucket of bySize.values()) {
        if (bucket.length < 2) continue;
        const samples = await Promise.all(bucket.map((entry) => fingerprintSample(entry.c.raw.absFile, entry.info)));
        const bySample = new Map();
        for (const [index, sample] of samples.entries()) {
            if (!sample) continue;
            const group = bySample.get(sample);
            if (group) group.push(bucket[index]);
            else bySample.set(sample, [bucket[index]]);
        }

        const byContent = new Map();
        for (const [sample, group] of bySample) {
            if (group.length < 2) continue;
            for (const entry of group) {
                const content = await fingerprintContent(entry.c.raw.absFile, entry.info, sample);
                if (!content) continue;
                const matches = byContent.get(content);
                if (matches) matches.push(entry.c);
                else byContent.set(content, [entry.c]);
            }
        }
        for (const group of byContent.values()) {
            if (group.length < 2) continue;
            const winner = pickWinner(group, userRefs);
            for (const item of group) {
                if (item.idx !== winner.idx) {
                    droppedIdx.add(item.idx);
                    recordDropped(winner, item);
                }
            }
        }
    }

    const surviving = afterPath
        .filter((c) => !droppedIdx.has(c.idx))
        .sort((a, b) => a.idx - b.idx)
        .map((c) => c.serialized);

    return {
        items: surviving,
        removedCount: candidates.length - surviving.length,
        duplicateLocalByWinner,
    };
};

module.exports = {
    dedupeLibraryCandidates,
    pathKey,
    sameFileContent,
};
