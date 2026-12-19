'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNetGuard, validateUrl, sniffMedia, readLimited, LIMITS } = require('../../mod/src/main/net-guard.cjs');

test('HTTPS policy rejects local names, private IPv4/IPv6, mapped addresses, metadata and credentials', async () => {
    for (const host of ['localhost', 'localhost.', 'x.local.', 'host.lan', 'metadata.google.internal',
        '127.1', '2130706433', '0x7f000001', '10.1.1.1', '100.100.100.200', '169.254.169.254',
        '172.31.5.5', '192.168.1.3', '[::1]', '[::ffff:127.0.0.1]', '[fe80::1]', '[fc00::1]', '[fd00:ec2::254]', '[2002:7f00:1::]']) {
        assert.throws(() => validateUrl('https://' + host), /UNSAFE_URL/, host);
    }
    for (const input of ['http://example.org', 'file:///etc', 'https://user@example.org/', 'data:,x']) {
        assert.throws(() => validateUrl(input), /UNSAFE_URL/);
    }
    assert.doesNotThrow(() => validateUrl('https://[2606:4700:4700::1111]/'));
    const guard = createNetGuard({
        lookupImpl: async () => [{ address: '1.1.1.1' }, { address: '::1' }],
        fetchImpl: () => assert.fail('unexpected request'),
    });
    await assert.rejects(guard.text('https://mixed.example.org'), /UNSAFE_URL/);
    assert.throws(() => guard.validate('http://127.0.0.1'));
    const local = createNetGuard({ allowLoopbackForTest: true });
    assert.doesNotThrow(() => local.validate('http://127.0.0.1'));
    assert.throws(() => local.validate('http://example.org'));
});

test('RFC 2544 is allowed only in DNS answers for validated domains', async () => {
    const literal = 'https://198.18.0.1/';
    const site = 'https://wallpaper.example.org/';
    assert.throws(() => validateUrl(literal), /UNSAFE_URL/);
    let addresses = ['198.18.0.222'];
    const guard = createNetGuard({
        lookupImpl: async () => addresses.map((address) => ({ address })),
        fetchImpl: async (url) => {
            assert.equal(url, site);
            return new Response(null);
        },
    });
    assert.equal((await guard.open(site)).status, 200);
    addresses = ['198.19.255.255', '1.1.1.1'];
    assert.equal((await guard.open(site)).status, 200);
    for (const other of ['127.0.0.1', '169.254.169.254', '10.0.0.1', '::1', '::ffff:198.18.0.1']) {
        addresses = ['198.18.0.222', other];
        await assert.rejects(guard.open(site), /UNSAFE_URL/, other);
    }
    const redirect = createNetGuard({
        lookupImpl: async () => [{ address: '198.18.0.222' }],
        fetchImpl: async (url) => {
            assert.equal(url, site);
            return Response.redirect(literal);
        },
    });
    await assert.rejects(redirect.open(site), /UNSAFE_URL/);
});

test('manual redirects recheck DNS and protocol on every hop, never send credentials, stop at three', async () => {
    let requested = 0, resolved = 0;
    const guard = createNetGuard({
        lookupImpl: async () => { resolved++; return [{ address: '1.1.1.1' }]; },
        fetchImpl: async (url, opts) => {
            requested++;
            assert.equal(opts.redirect, 'manual');
            assert.equal(opts.credentials, 'omit');
            assert.equal(opts.method, 'GET');
            assert.deepEqual(opts.headers, {});
            return new Response(null, { status: 302, headers: { location: url.endsWith('/unsafe') ? 'https://[::1]/' : '/again' } });
        },
    });
    await assert.rejects(guard.text('https://example.org/unsafe'), /UNSAFE_URL/);
    assert.equal(requested, 1);
    await assert.rejects(guard.text('https://example.org/again'), /重定向/);
    assert.equal(requested, 5);
    assert.equal(resolved, 5);
});

test('limits apply to both declared and streamed sizes', async () => {
    assert.deepEqual(Object.values(LIMITS).map((n) => n / 1024 ** 2), [5, 2, 4, 32, 250]);
    const guard = createNetGuard({ fetchImpl: async () => new Response('a', { headers: { 'Content-Length': LIMITS.catalog + 1 } }) });
    await assert.rejects(guard.text('https://1.1.1.1'), /SIZE_LIMIT/);
    await assert.rejects(readLimited(new Response('123456'), 5), /SIZE_LIMIT/);
    await assert.rejects(readLimited(new Response('12', { headers: { 'Content-Length': 4 } }), 5), /不完整/);
});

test('media detection requires signatures, not file names or content type', () => {
    for (const [head, type] of [
        ['RIFF0000WEBP', 'image/webp'], ['\xff\xd8\xff', 'image/jpeg'], ['\x89PNG\r\n\x1a\n', 'image/png'],
        ['GIF89a', 'image/gif'], ['0000ftypavif', 'image/avif'], ['0000ftypisom', 'video/mp4'], ['\x1a\x45\xdf\xa3', 'video/webm'],
    ]) assert.equal(sniffMedia(Buffer.from(head, 'latin1'), type.split('/')[0]), type);
    for (const bad of ['<html>', '<?xml?><svg>', '<svg>', 'RIFF0000WAVE', '']) {
        for (const kind of ['image', 'video']) assert.throws(() => sniffMedia(Buffer.from(bad), kind), /UNSUPPORTED_MEDIA/);
    }
    assert.throws(() => sniffMedia(Buffer.from('0000ftypavif'), 'video'));
});
