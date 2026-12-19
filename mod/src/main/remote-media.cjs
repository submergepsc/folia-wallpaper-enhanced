'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const { createRemoteCache } = require('./remote-cache.cjs');
const { createNetGuard, LIMITS, boundedBody, readLimited, sniffMedia } = require('./net-guard.cjs');
const { projectPath, validPath } = require('./gallery-importer.cjs');

const cacheKey = ({ sourceId, url, path, bytes }) => sourceId + '-' +
    createHash('sha256').update((url || path) + '|' + bytes).digest('hex') + '.bin';

function parseRange(header, size) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!m || !(m[1] || m[2])) return null;
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    return start <= end && start < size ? { start, end } : null;
}

function sendBuffer(req, res, bytes, type) {
    const range = parseRange(req.headers.range, bytes.length);
    if (req.headers.range && !range) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + bytes.length }).end();
        return;
    }
    const body = range ? bytes.subarray(range.start, range.end + 1) : bytes;
    if (range) res.setHeader('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + bytes.length);
    res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
}

async function readSmallFile(file, limit, kind) {
    if (!file) return null;
    try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size > limit || stat.nlink !== 1) return null;
        const bytes = await fs.readFile(file);
        if (bytes.length <= limit) return { bytes, type: sniffMedia(bytes, kind) };
    } catch { /* Missing or corrupt local cover. Try the public copy. */ }
    return null;
}

async function serveCachedVideo(file, req, res) {
    const handle = await fs.open(file, 'r');
    try {
        const { size } = await handle.stat();
        const head = Buffer.alloc(12);
        await handle.read(head, 0, head.length, 0);
        const type = sniffMedia(head, 'video');
        const range = parseRange(req.headers.range, size);
        if (req.headers.range && !range) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
        if (range) res.setHeader('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size);
        res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Content-Length': range ? range.end - range.start + 1 : size });
        if (req.method === 'HEAD') return res.end();
        await pipeline(handle.createReadStream(range || {}), res);
    } finally {
        await handle.close();
    }
}

// Buffer only the initial signature, even when the transport splits it across chunks.
async function* verifiedVideo(response, limit, start, expected) {
    let header = Buffer.alloc(0), total = 0;
    for await (const chunk of boundedBody(response, limit)) {
        total += chunk.length;
        if (total > expected) throw new Error('SIZE_LIMIT 视频长度异常');
        if (header.length < 12) {
            header = Buffer.concat([header, chunk]);
            if (header.length < 12) continue;
            start(sniffMedia(header, 'video'));
            yield header;
        } else yield chunk;
    }
    if (header.length < 12 || (Number.isFinite(expected) && total !== expected)) throw new Error('NETWORK_ERROR 视频不完整');
}

function createRemoteMedia({ cacheDir, fetchImpl, allowLoopbackForTest = false,
    guard = createNetGuard({ fetchImpl, allowLoopbackForTest }), cache = createRemoteCache(cacheDir) } = {}) {
    const tasks = new Set();
    const controllers = new Set();
    const downloads = new Map();
    // Limit simultaneous decoded buffers even if the renderer requests many covers.
    const waiting = [];
    let smallActive = 0;
    let background = Promise.resolve();
    let disposed = false;

    function track(task) {
        tasks.add(task);
        const done = () => tasks.delete(task);
        task.then(done, done);
        return task;
    }
    function single(key, operation) {
        if (downloads.has(key)) return downloads.get(key);
        const controller = new AbortController();
        controllers.add(controller);
        const task = operation(controller.signal).finally(() => {
            controller.abort();
            controllers.delete(controller);
            downloads.delete(key);
        });
        downloads.set(key, track(task));
        return task;
    }

    function small(asset, key, bucket, limit, kind) {
        return single(key, async (signal) => {
            if (smallActive >= 6) await new Promise((resolve) => waiting.push(resolve));
            smallActive++;
            try {
                signal.throwIfAborted();
                return await loadSmall(asset, key, bucket, limit, kind, signal);
            } finally {
                smallActive--;
                waiting.shift()?.();
            }
        });
    }

    async function loadSmall(asset, key, bucket, limit, kind, signal) {
        const cached = await readSmallFile(await cache.hit(bucket, key), limit, kind);
        if (cached) return cached;
        if (asset.localRoot) {
            const file = await projectPath(asset.localRoot, 'dist/' + asset.path).catch(() => null);
            const local = await readSmallFile(file, limit, kind);
            if (local) return local;
        }
        if (!asset.url) throw new Error('UNSUPPORTED_MEDIA 无可用封面');
        const bytes = await readLimited(await guard.open(asset.url, { limit, signal }), limit);
        const type = sniffMedia(bytes, kind);
        if (bucket === 'thumb' || asset.autoCache) {
            await cache.put(bucket, key, [bytes], signal).catch(() => {});
        }
        return { bytes, type };
    }

    // The independent full download survives Chromium's short-lived range probes.
    function enqueueVideo(asset, key) {
        if (!asset.autoCache || !cache.enabled || downloads.has(key) || asset.bytes > Math.min(cache.limit, LIMITS.video)) return;
        const task = single(key, async (signal) => {
            await background;
            if (disposed || signal.aborted || await cache.hit('media', key)) return;
            const limit = Math.min(cache.limit, LIMITS.video);
            const full = await guard.open(asset.url, { signal, limit, timeout: 180000 });
            await cache.put('media', key, verifiedVideo(full, limit, () => {}, asset.bytes || Infinity), signal);
        });
        background = task.catch(() => {});
    }

    async function probeHeader(url, signal) {
        const response = await guard.open(url, { range: 'bytes=0-31', limit: LIMITS.video, signal });
        if (response.status === 206 && !/^bytes 0-/.test(response.headers.get('content-range'))) {
            await response.body.cancel();
            throw new Error('NETWORK_ERROR 视频起始范围异常');
        }
        let head = Buffer.alloc(0);
        for await (const chunk of boundedBody(response, LIMITS.video)) {
            head = Buffer.concat([head, chunk]);
            if (head.length >= 12) break;
        }
        return sniffMedia(head, 'video');
    }

    async function streamVideo(req, res, asset, key, signal) {
        const range = req.headers.range;
        if (range && (!/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(range))) return res.writeHead(416).end();
        const upstream = await guard.open(asset.url, { signal, range, limit: LIMITS.video, timeout: 180000 });
        const partial = upstream.status === 206;
        let expected = Infinity, offset = 0;
        if (partial) {
            const value = upstream.headers.get('content-range');
            const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value);
            const total = Number(match?.[3]);
            const wanted = parseRange(range, total);
            if (!wanted || !match || wanted.start !== Number(match[1]) || wanted.end !== Number(match[2]) || total > LIMITS.video) {
                await upstream.body.cancel();
                return res.writeHead(416).end();
            }
            expected = wanted.end - wanted.start + 1;
            offset = wanted.start;
            res.setHeader('Content-Range', value);
        }
        const start = (type) => {
            const length = partial ? expected : upstream.headers.get('content-length');
            if (length && !upstream.headers.has('content-encoding')) res.setHeader('Content-Length', length);
            res.writeHead(upstream.status, { 'Content-Type': type });
            if (req.method !== 'HEAD') enqueueVideo(asset, key);
        };
        if (req.method === 'HEAD') {
            await upstream.body.cancel();
            start(asset.path.endsWith('.webm') ? 'video/webm' : 'video/mp4');
            return res.end();
        }
        if (offset || expected < 12) {
            start(await probeHeader(asset.url, signal));
            await pipeline(boundedBody(upstream, expected), res, { signal });
        } else {
            // Validate before attaching the response to pipeline. Otherwise a
            // bad signature destroys the socket instead of returning a clean 502.
            const stream = verifiedVideo(upstream, LIMITS.video, start, expected);
            const first = await stream.next();
            async function* body() {
                yield first.value;
                yield* stream;
            }
            await pipeline(body(), res, { signal });
        }
    }

    async function serve(req, res, asset) {
        if (!asset || !validPath(asset.path) || disposed) return res.writeHead(404).end();
        const key = cacheKey(asset);
        const release = cache.hold(key);
        const controller = new AbortController();
        controllers.add(controller);
        const abort = () => controller.abort();
        res.once('close', abort);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, max-age=300');
        try {
            const limit = LIMITS[asset.role];
            if (asset.bytes > limit) return res.writeHead(413).end();
            if (asset.role !== 'video') {
                const kind = asset.role === 'preview' ? 'video' : 'image';
                const { bytes, type } = await small(asset, key, asset.role === 'thumb' ? 'thumb' : 'media', limit, kind);
                return sendBuffer(req, res, bytes, type);
            }
            const file = await cache.hit('media', key);
            if (file) {
                try { return await serveCachedVideo(file, req, res); }
                catch (error) { if (res.headersSent) throw error; }
            }
            await streamVideo(req, res, asset, key, controller.signal);
        } catch (error) {
            if (!res.headersSent && !res.destroyed) {
                res.removeHeader('Content-Range');
                res.writeHead(error.status === 416 ? 416 : 502).end();
            } else res.destroy();
        } finally {
            abort();
            controllers.delete(controller);
            release();
        }
    }
    return {
        handle: (req, res, asset) => track(serve(req, res, asset)),
        setPlaying: (asset) => cache.setPlaying(asset ? cacheKey(asset) : null),
        cache,
        async dispose() {
            disposed = true;
            for (const c of controllers) c.abort();
            await Promise.allSettled([...tasks]);
            await cache.flush();
        },
    };
}

module.exports = { createRemoteMedia };
