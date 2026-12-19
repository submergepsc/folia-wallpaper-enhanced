'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createNetGuard } = require('../../mod/src/main/net-guard.cjs');
const { createRemoteCache } = require('../../mod/src/main/remote-cache.cjs');
const { createRemoteLibrary } = require('../../mod/src/main/remote-library.cjs');
const { startServer } = require('../../mod/src/main/we-engine-core.cjs');
const { defaultState } = require('../../mod/src/shared/schema.cjs');

async function until(check) {
    for (let i = 0; i < 100; i++) {
        if (await check()) return;
        await delay(20);
    }
    assert.fail('condition not met');
}

const video = Buffer.from('0000ftypisom' + 'a'.repeat(4096));
const webp = Buffer.from('RIFF0000WEBP');
const close = (server) => new Promise((done) => { server.closeAllConnections(); server.close(done); });

async function fixture(t, { stall = false, forged = false } = {}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'r2-media-'));
    const requests = [];
    let broken = false;
    const upstream = http.createServer((req, res) => {
        requests.push([req.url, req.headers.range]);
        if (req.url === '/api/catalog') {
            if (broken) return res.writeHead(500).end();
            return res.end(JSON.stringify({
                mediaOrigin: origin, collections: { blue: '蓝' },
                entries: [
                    { id: '7', collection: 'blue', cover: 'assets/thumbs/7.webp', assets: [
                        { kind: 'wallpaper', path: 'full.mp4', bytes: video.length },
                        { kind: 'preview-video', path: 'lite.mp4', bytes: video.length },
                    ] },
                    { id: '8', collection: 'blue', assets: [{ kind: 'image', path: '8.webp' }] },
                ],
            }));
        }
        if (req.url === '/api/gallery-state') return res.end(JSON.stringify({ revision: 8, meta: { 7: { title: '海' } } }));
        if (forged) return res.end('<html>not an asset</html>');
        if (req.url.endsWith('.webp')) return res.end(webp);
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        if (range) {
            const start = Number(range[1]), end = range[2] ? Number(range[2]) : video.length - 1;
            res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + video.length });
            res.write(video.subarray(start, Math.min(start + 4, end + 1)));
            return res.end(video.subarray(start + 4, end + 1));
        }
        if (stall) {
            res.writeHead(200, { 'Content-Length': video.length });
            return res.write(video.subarray(0, 64));
        }
        res.end(video);
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + upstream.address().port;
    const guard = createNetGuard({ allowLoopbackForTest: true });
    const rpc = {};
    const state = defaultState();
    const remote = createRemoteLibrary({
        storage: { paths: { data: path.join(root, 'data'), cache: root } },
        rpc: { handle(key, fn) { rpc[key] = fn; } },
    }, { load: async () => state }, {}, {}, guard);
    const { server, base } = await startServer(() => null, () => [], remote.handleMediaRequest);
    t.after(async () => {
        await remote.dispose();
        await Promise.all([close(server), close(upstream)]);
        await fs.rm(root, { recursive: true, force: true });
    });
    const result = await rpc['remote.addUrlSource']({ url: origin });
    const sourceId = result.source.id;
    const items = async () => (await remote.listItems({ state, base })).filter((i) => i.sourceId === sourceId);
    const [item] = await items();
    return { root, requests, remote, rpc, base, sourceId, items, item, breakSync() { broken = true; } };
}

test('loopback proxies valid 206 ranges, limits route and CORS, caches media and self-heals missing directories', async (t) => {
    const { item, base, sourceId, rpc, requests, root } = await fixture(t);
    assert.equal(item.title, '海');
    for (const bad of [item.fileUrl + '&url=https://example.org', item.fileUrl.replace('/7?', '/9?'),
        base + '/r/' + sourceId + '/media/image/8', base + '/r/unknown/thumb/7', base.replace(/\/[a-f0-9]{32}$/, '') + '/r/x/thumb/7']) {
        assert.equal((await fetch(bad)).status, 404);
    }
    assert.equal(requests.length, 2);
    for (const origin of ['null', 'http://localhost:3000', 'http://127.0.0.1:3001', 'https://example.org', 'http://localhost.evil.org']) {
        const response = await fetch(item.previewUrl, { headers: { Origin: origin } });
        assert.equal(response.headers.get('vary'), 'Origin');
        assert.equal(response.headers.get('access-control-allow-origin'), origin.includes('org') ? null : origin);
        assert.equal(response.headers.get('content-type'), 'image/webp');
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), webp);
    }
    assert.equal(requests.filter(([url]) => url.endsWith('.webp')).length, 1);
    await fs.rm(path.join(root, 'remote-thumbs'), { recursive: true });
    assert.equal((await fetch(item.previewUrl)).status, 200);
    assert.equal(requests.filter(([url]) => url.endsWith('.webp')).length, 2);

    const preview = await fetch(item.hoverPreviewUrl, { headers: { Range: 'bytes=4-15' } });
    assert.equal(preview.status, 206);
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), video.subarray(4, 16));
    assert.ok(!requests.some(([url]) => url === '/full.mp4'));
    const play = await fetch(item.fileUrl, { headers: { Range: 'bytes=25-89' } });
    assert.equal(play.status, 206);
    assert.equal(play.headers.get('content-range'), 'bytes 25-89/' + video.length);
    assert.deepEqual(Buffer.from(await play.arrayBuffer()), video.subarray(25, 90));
    assert.ok(requests.some(([url, range]) => url === '/full.mp4' && range === 'bytes=25-89'));
    await until(async () => (await rpc['remote.cacheStats']()).mediaCount === 2);
    const before = requests.length;
    const cached = await fetch(item.fileUrl, { headers: { Range: 'bytes=-17' } });
    assert.equal(cached.status, 206);
    assert.deepEqual(Buffer.from(await cached.arrayBuffer()), video.subarray(-17));
    assert.equal(requests.length, before);
    await rpc['remote.setPlaying']({ id: item.id });
    assert.equal((await rpc['remote.clearCache']()).removedFiles, 2);
    assert.equal((await rpc['remote.cacheStats']()).mediaCount, 1);
    await rpc['remote.setPlaying']({ id: null });
    assert.equal((await rpc['remote.clearCache']()).removedFiles, 1);
    await fs.rm(path.join(root, 'remote-media'), { recursive: true });
    const first = await fetch(item.fileUrl, { headers: { Range: 'bytes=0-31' } });
    assert.equal(first.status, 206);
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), video.subarray(0, 32));
    await until(async () => (await rpc['remote.cacheStats']()).mediaCount === 1);
});

test('URL sync keeps last good catalog, supports modes, and disables stale URLs', async (t) => {
    const { item, sourceId, rpc, items, breakSync } = await fixture(t);
    const update = (patch) => rpc['remote.updateSource']({ sourceId, patch });
    await update({ mediaMode: 'auto', videoQuality: 'lite', mediaOrigin: 'https://bad.invalid' });
    assert.equal((await items()).length, 2);
    assert.match((await items())[0].fileUrl, /media\/preview-video/);
    assert.equal((await fetch(item.fileUrl)).status, 404);
    await update({ mediaMode: 'image-only' });
    const [image] = await items();
    assert.equal(image.kind, 'image');
    assert.equal((await fetch(image.fileUrl)).status, 200);
    await update({ mediaMode: 'video-only' });
    assert.equal((await rpc['remote.syncSource']({ sourceId })).results[0].ok, true);
    breakSync();
    assert.equal((await rpc['remote.syncSource']({ sourceId })).results[0].ok, false);
    assert.equal((await items())[0].title, '海');
    await update({ enabled: false });
    assert.equal((await items()).length, 0);
    assert.equal((await fetch(item.previewUrl)).status, 404);
    await rpc['remote.removeSource']({ sourceId });
    assert.equal((await rpc['remote.listSources']()).sources.length, 1);
});

test('dispose aborts a stalled single-flight background download and removes its temporary file', async (t) => {
    const { item, root, remote, requests } = await fixture(t, { stall: true });
    const dir = path.join(root, 'remote-media');
    for (let i = 0; i < 2; i++) {
        const response = await fetch(item.fileUrl, { headers: { Range: 'bytes=0-63' } });
        assert.equal(response.status, 206);
        await response.arrayBuffer();
    }
    await until(async () => (await fs.readdir(dir)).some((name) => name.endsWith('.tmp')));
    assert.equal(requests.filter(([url, range]) => url === '/full.mp4' && !range).length, 1);
    await remote.dispose();
    assert.deepEqual(await fs.readdir(dir), []);
});

test('loopback rejects forged media with a clean error and writes nothing', async (t) => {
    const { item, rpc } = await fixture(t, { forged: true });
    for (const url of [item.previewUrl, item.hoverPreviewUrl, item.fileUrl]) {
        assert.equal((await fetch(url)).status, 502);
    }
    const stats = await rpc['remote.cacheStats']();
    assert.equal(stats.thumbBytes + stats.mediaBytes, 0);
});

test('LRU uses access time, skips protected entries, and honors a reduced budget', async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lru-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const cache = createRemoteCache(root, { limitBytes: 8 });
    const key = (c) => 'test-' + c.repeat(64) + '.bin';
    const write = (c) => cache.put('media', key(c), [Buffer.alloc(4)], new AbortController().signal);
    await write('a');
    await write('b');
    await delay(20);
    await cache.hit('media', key('a'));
    await write('c');
    assert.equal(await cache.hit('media', key('b')), null);
    cache.setPlaying(key('a'));
    assert.equal((await cache.setLimit(4)).evictedBytes, 4);
    assert.equal((await cache.stats()).mediaBytes, 4);
    assert.ok(await cache.hit('media', key('a')));
});
