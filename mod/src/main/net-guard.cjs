'use strict';

const { isIP, BlockList } = require('node:net');
const { lookup } = require('node:dns/promises');

const MiB = 1024 * 1024;
const LIMITS = { catalog: 5 * MiB, thumb: 2 * MiB, preview: 4 * MiB, image: 32 * MiB, video: 250 * MiB };
const blocked = new BlockList();
for (const [base, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
    ['224.0.0.0', 3], ['168.63.129.16', 32],
]) blocked.addSubnet(base, bits);
for (const [base, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) {
    blocked.addSubnet(base, bits, 'ipv6');
}

// Mihomo may resolve a validated domain to RFC 2544 space. Keep literals blocked
// and pass the original hostname to Chromium/Node so the proxy can route it.
const fakeIpProxy = new BlockList();
fakeIpProxy.addSubnet('198.18.0.0', 15);
const isFakeIpProxyAddress = (ip) => isIP(ip) === 4 && fakeIpProxy.check(ip);

const loopback = (host) => host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));
const publicAddress = (ip) => {
    if (isIP(ip) === 4) return !blocked.check(ip);
    // Only globally routable IPv6 unicast, excluding transition / embedded IPv4 networks.
    return isIP(ip) === 6 && /^[23][\da-f]{3}:/i.test(ip) && !blocked.check(ip, 'ipv6');
};
const hostname = (url) => url.hostname.replace(/^\[|\]$|\.$/g, '').toLowerCase();
const unsafe = () => new Error('UNSAFE_URL 仅支持公网 HTTPS 地址');

function validateUrl(input, allowLoopbackForTest = false) {
    let url;
    try { url = new URL(input); } catch { throw unsafe(); }
    const host = hostname(url);
    const test = allowLoopbackForTest === true && loopback(host);
    if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(test && url.protocol === 'http:'))) throw unsafe();
    if (isIP(host) ? !test && !publicAddress(host)
        : !host.includes('.') || /(^|\.)(localhost|local|internal|home|lan|localdomain)$/.test(host)) throw unsafe();
    return url;
}

function defaultFetch() {
    try {
        const net = require('electron').net;
        if (net?.fetch) return net.fetch.bind(net);
    } catch { /* Node test host */ }
    return globalThis.fetch;
}

function createNetGuard({ fetchImpl, lookupImpl = lookup, allowLoopbackForTest = false } = {}) {
    const validate = (input) => validateUrl(input, allowLoopbackForTest);
    async function open(input, { limit, range, signal, timeout = 15000 } = {}) {
        let url = validate(input);
        const deadline = AbortSignal.timeout(timeout);
        const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
        for (let hop = 0; ; hop++) {
            const host = hostname(url);
            if (!isIP(host)) {
                const answers = await lookupImpl(host, { all: true });
                if (!answers.length || answers.some(({ address }) =>
                    !publicAddress(address) && !isFakeIpProxyAddress(address))) throw unsafe();
            }
            stop.throwIfAborted();
            fetchImpl ||= defaultFetch();
            const res = await fetchImpl(url.href, {
                method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual',
                headers: range ? { Range: range } : {}, signal: stop,
            });
            if ([301, 302, 303, 307, 308].includes(res.status)) {
                await res.body?.cancel();
                const location = res.headers.get('location');
                if (!location || hop >= 3) throw new Error('UNSAFE_URL 重定向异常');
                url = validate(new URL(location, url));
                continue;
            }
            if (!res.ok || (res.status !== 200 && !(range && res.status === 206))) {
                await res.body?.cancel();
                throw Object.assign(new Error('NETWORK_ERROR HTTP ' + res.status), { status: res.status });
            }
            if (Number(res.headers.get('content-length')) > limit) {
                await res.body?.cancel();
                throw new Error('SIZE_LIMIT 响应过大');
            }
            return res;
        }
    }
    async function text(url, signal) {
        const res = await open(url, { limit: LIMITS.catalog, signal });
        return (await readLimited(res, LIMITS.catalog)).toString('utf8');
    }
    return { validate, open, text };
}

// A missing or dishonest Content-Length must never bypass the byte budget.
async function* boundedBody(res, limit) {
    let size = 0;
    for await (const chunk of res.body) {
        size += chunk.length;
        if (size > limit) throw new Error('SIZE_LIMIT 响应过大');
        yield Buffer.from(chunk);
    }
    const length = res.headers.get('content-length');
    if (length && !res.headers.has('content-encoding') && size !== Number(length)) throw new Error('NETWORK_ERROR 响应不完整');
}

async function readLimited(res, limit) {
    const chunks = [];
    for await (const chunk of boundedBody(res, limit)) chunks.push(chunk);
    return Buffer.concat(chunks);
}

function sniffMedia(bytes, kind) {
    if (/^\s*</.test(bytes.toString('latin1', 0, 12))) throw new Error('UNSUPPORTED_MEDIA 不支持标记文档');
    const tag = (i) => bytes.toString('latin1', i, i + 4);
    const ftyp = tag(4) === 'ftyp';
    const avif = ftyp && ['avif', 'avis'].includes(tag(8));
    if (kind === 'image') {
        if (tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'image/webp';
        if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
        if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
        if (avif) return 'image/avif';
        if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) return 'image/gif';
    } else if (kind === 'video') {
        if (ftyp && !avif && bytes.length >= 12) return 'video/mp4';
        if (bytes.subarray(0, 4).toString('hex') === '1a45dfa3') return 'video/webm';
    }
    throw new Error('UNSUPPORTED_MEDIA 文件头不匹配');
}

module.exports = { LIMITS, createNetGuard, validateUrl, boundedBody, readLimited, sniffMedia };
