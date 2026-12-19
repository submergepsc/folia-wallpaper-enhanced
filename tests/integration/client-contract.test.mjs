import assert from 'node:assert/strict';
import test from 'node:test';
import activate from '../../mod/client.mjs';
import { createRendererHost } from '../../mod/src/client/renderer-host.mjs';
import { getCachedVideoThumb, requestVideoThumb } from '../../mod/src/client/video-thumb.mjs';

class Element {
    constructor(tag = 'div') {
        this.tag = tag;
        this.children = [];
        this.style = {};
        this.listeners = new Map();
        this.clientWidth = 640;
        this.complete = tag === 'img';
        this.naturalWidth = this.complete ? 8 : 0;
    }

    set innerHTML(value) {
        assert.equal(value, '');
        this.children.length = 0;
    }

    replaceChildren(...items) {
        this.children = [];
        for (const child of items) this.appendChild(child);
    }

    appendChild(child) {
        this.children.push(child);
        child.parent = this;
        return child;
    }

    remove() {
        if (this.parent) {
            this.parent.children = this.parent.children.filter((child) => child !== this);
        }
    }

    addEventListener(event, listener) {
        this.listeners.set(event, listener);
    }

    removeEventListener(event, listener) {
        if (this.listeners.get(event) === listener) this.listeners.delete(event);
    }

    setAttribute() {}

    getContext() { return null; }
}

function findElement(root, matches) {
    if (matches(root)) return root;
    for (const child of root.children) {
        const found = findElement(child, matches);
        if (found) return found;
    }
    return null;
}

test('Folium 1.10 registers, saves background settings and gallery rows, and unregisters', async (t) => {
    const doc = globalThis.document;
    const raf = globalThis.requestAnimationFrame;
    globalThis.document = { createElement: (tag) => new Element(tag) };
    globalThis.requestAnimationFrame = (listener) => listener();
    t.after(() => {
        globalThis.document = doc;
        globalThis.requestAnimationFrame = raf;
    });

    const container = new Element();
    const panel = new Element();
    const gallery = new Element();
    const wallpaper = { id: 'picture', title: 'Sample', origin: 'local', kind: 'image', fileUrl: 'test-image' };
    const definitions = [];
    const removed = [];
    const register = (def) => {
        definitions.push(def);
        return { id: `folia-wallpaper-enhanced:${def.id}`, unregister: () => removed.push(def.id) };
    };
    const calls = [];
    const rowsKey = 'fwe-gallery-rows';
    const storage = new Map([[rowsKey, 4]]);
    let finishInitialRowsRead;
    const folium = {
        env: { context: 'main' },
        registries: { backgrounds: { register }, commands: { register }, homeTabs: { register } },
        log: { warn: (message) => assert.fail(message) },
        storage: {
            async get(key) {
                assert.equal(key, rowsKey);
                if (!finishInitialRowsRead) {
                    return new Promise((resolve) => { finishInitialRowsRead = resolve; });
                }
                return storage.get(key);
            },
            async set(key, value) {
                assert.equal(key, rowsKey);
                storage.set(key, value);
            },
        },
        rpc: {
            async call(name) {
                calls.push(name);
                assert.equal(name, 'library.snapshot');
                return {
                    items: [wallpaper],
                    counts: { total: 1, we: 0, local: 1 },
                    state: { favorites: [], blacklist: [], collections: [], bindings: [], perWallpaper: {} },
                };
            },
        },
    };
    const stop = activate(folium);
    const [bg] = definitions;
    assert.equal(definitions.filter((definition) => definition.globalShortcut).length, 5);
    const settings = {};
    for (const field of bg.settings) {
        assert.equal(typeof field.key, 'string');
        assert.ok(['number', 'boolean', 'text', 'select'].includes(field.type));
        assert.ok(Object.hasOwn(field, 'defaultValue'));
        settings[field.key] = field.defaultValue;
    }
    const unmount = bg.mount(container, {
        staticMode: false,
        getSettings: () => settings,
        isPaused: () => false,
        getCoverUrl: () => null,
        audio: { getSpectrum: () => new Uint8Array(64) },
        onChange: () => () => {},
        onFrame: () => () => {},
        every: () => () => {},
    });
    const unmountPanel = bg.settingsPanel(panel, {
        settings: {
            get(...args) {
                assert.equal(args.length, 0);
                return settings;
            },
            set(patch) {
                assert.equal(typeof patch, 'object');
                Object.assign(settings, patch);
            },
        },
    });

    await new Promise(setImmediate);
    assert.deepEqual(calls, ['library.snapshot']);
    assert.ok(findElement(container, (node) => node.tag === 'img' && node.src === wallpaper.fileUrl));

    const rotationTab = findElement(panel, (node) => node.textContent === '轮换与预设');
    rotationTab.listeners.get('click')();
    const strategy = findElement(panel, (node) => node.tag === 'select');
    strategy.value = 'sequential';
    strategy.listeners.get('change')();
    assert.equal(settings.strategy, 'sequential');

    const galleryTab = definitions.find((definition) => definition.id === 'gallery');
    const rowsControl = () => findElement(gallery, (node) =>
        node.tag === 'select' && node.children.map((option) => option.value).join(',') === '4,6,8,10');
    const selectedRows = () => rowsControl().children.find((option) => option.selected).value;
    const unmountGallery = galleryTab.mount(gallery);
    assert.equal(selectedRows(), '6');
    const rows = rowsControl();
    rows.value = '10';
    await rows.listeners.get('change')();
    finishInitialRowsRead(4);
    await new Promise(setImmediate);
    assert.equal(storage.get(rowsKey), 10);
    assert.equal(selectedRows(), '10');
    unmountGallery();

    const unmountRestoredGallery = galleryTab.mount(gallery);
    await new Promise(setImmediate);
    assert.equal(selectedRows(), '10');
    unmountRestoredGallery();

    unmountPanel();
    unmount();
    stop();
    assert.equal(container.children.length, 0);
    assert.deepEqual(removed.sort(), definitions.map((def) => def.id).sort());
});

test('video thumbnails share captures and use a bounded cache without IndexedDB', async (t) => {
    const doc = globalThis.document;
    const databaseDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    let databaseOpens = 0;
    Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: {
            open() {
                databaseOpens += 1;
                throw new Error('The thumbnail cache must stay in memory');
            },
        },
    });
    t.after(() => {
        globalThis.document = doc;
        if (databaseDescriptor) Object.defineProperty(globalThis, 'indexedDB', databaseDescriptor);
        else delete globalThis.indexedDB;
    });

    const thumbnail = 'data:image/jpeg;base64,fixture';
    let videosCreated = 0;
    globalThis.document = {
        createElement(tag) {
            if (tag === 'canvas') {
                return {
                    getContext: () => ({ clearRect() {}, drawImage() {} }),
                    toDataURL: () => thumbnail,
                };
            }
            assert.equal(tag, 'video');
            videosCreated += 1;
            return {
                videoWidth: 320,
                videoHeight: 180,
                load() {
                    if (this.src) queueMicrotask(() => this.onloadeddata?.());
                },
                pause() {},
                removeAttribute() { this.src = ''; },
            };
        },
    };

    const url = (index) => `https://example.invalid/video-${index}.mp4`;
    const initial = await Promise.all([requestVideoThumb(url(0)), requestVideoThumb(url(0))]);
    assert.deepEqual(initial, [thumbnail, thumbnail]);
    assert.equal(videosCreated, 1);
    assert.equal(await requestVideoThumb(url(0)), thumbnail);
    assert.equal(videosCreated, 1);

    for (let index = 1; index <= 120; index += 1) {
        assert.equal(await requestVideoThumb(url(index)), thumbnail);
    }
    assert.equal(getCachedVideoThumb(url(0)), null);
    assert.equal(getCachedVideoThumb(url(1)), thumbnail);
    assert.equal(databaseOpens, 0);
});

test('a Scene runtime error releases its frame and shows the poster', async (t) => {
    const savedWindow = globalThis.window;
    const doc = globalThis.document;
    const raf = globalThis.requestAnimationFrame;
    const frameWindow = { postMessage() {} };
    globalThis.window = new Element();
    globalThis.document = {
        createElement(tag) {
            const node = new Element(tag);
            if (tag === 'iframe') node.contentWindow = frameWindow;
            return node;
        },
    };
    globalThis.requestAnimationFrame = (listener) => listener();
    t.after(() => {
        globalThis.window = savedWindow;
        globalThis.document = doc;
        globalThis.requestAnimationFrame = raf;
    });

    const origin = 'http://127.0.0.1:49152';
    const container = new Element();
    const released = [];
    const host = createRendererHost({
        container,
        rpc: {
            async call(name, args) {
                if (name === 'frame.scene') {
                    return { ok: true, origin, frameId: 'fixture', hostUrl: origin + '/host.html' };
                }
                assert.equal(name, 'frame.releaseScene');
                released.push(args.frameId);
                return { ok: true };
            },
        },
    });
    t.after(() => host.dispose());
    const rendered = host.mountWallpaper({ id: 'scene', kind: 'we-scene', previewUrl: 'poster-fixture' });
    await new Promise(setImmediate);
    window.listeners.get('message')({
        source: frameWindow,
        origin,
        data: { __foliaScene: 1, type: 'error', message: 'Scene load failed' },
    });
    assert.equal((await rendered).mounted, true);
    assert.equal(host.getLastStatus().state, 'fallback');
    assert.ok(findElement(container, (node) => node.tag === 'img' && node.src === 'poster-fixture'));
    assert.deepEqual(released, ['fixture']);
});

test('gallery and library expose R2 controls and hover only the preview, including when source counts change', async (t) => {
    const { mountGalleryView } = await import('../../mod/src/client/gallery-view.mjs');
    const { mountSettingsPanel } = await import('../../mod/src/client/settings-panel.mjs');
    const { filterWallpapers } = await import('../../mod/src/shared/schema.mjs');
    const doc = globalThis.document;
    globalThis.document = { createElement(tag) {
        const el = new Element(tag);
        el.play = async () => {};
        el.pause = el.load = el.removeAttribute = () => {};
        return el;
    } };
    t.after(() => { globalThis.document = doc; });
    const gallery = new Element(), panel = new Element();
    const item = { id: 'r2:x:42', kind: 'video', title: 'Sky', origin: 'remote',
        previewUrl: 'cover', fileUrl: 'original', hoverPreviewUrl: 'tiny', status: 'ready' };
    const snap = {
        items: [item], counts: { remote: 1 }, state: { favorites: [], collections: [], blacklist: [], bindings: [] },
        remote: { sources: [{ id: 'r2-default', name: '精选云端壁纸库', mediaMode: 'video-only', enabled: true }], providers: [{ id: 'r2-gallery', label: '云端壁纸' }] },
    };
    assert.deepEqual(filterWallpapers([item, { origin: 'local' }], { source: 'remote' }), [item]);
    const calls = [];
    let redraw;
    const controller = {
        getRuntimeState: () => snap, subscribe: (fn) => { redraw = fn; return () => {}; },
        remote: async (action, options) => { calls.push([action, options]); return { results: [] }; },
    };
    const stop = mountGalleryView(gallery, controller, { storage: { get: async () => 6 } });
    t.after(stop);
    const label = (root, value) => findElement(root, (el) => el.textContent === value);
    assert.ok(label(gallery, '云端动态'));
    assert.ok(label(gallery, '同步云端'));
    assert.ok(label(gallery, '导入云端画廊'));
    assert.ok(label(gallery, '云端壁纸'));
    await label(gallery, '云端库: 开').listeners.get('click')();
    assert.deepEqual(calls[0], ['setIncludeRemote', { enabled: false }]);
    const thumb = findElement(gallery, (node) => node.listeners.has('mouseenter'));
    thumb.listeners.get('mouseenter')();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(findElement(thumb, (node) => node.tag === 'video').src, 'tiny');
    thumb.listeners.get('mouseleave')();
    snap.counts.remote++;
    redraw();
    assert.ok(findElement(gallery, (node) => node.textContent?.includes('云端 2')));
    const stopPanel = mountSettingsPanel(panel, { settings: { get: () => ({}) } }, controller);
    t.after(stopPanel);
    label(panel, '壁纸库').listeners.get('click')();
    assert.ok(label(panel, '云端壁纸'));
    assert.ok(label(panel, '轻量预览'));
    assert.ok(label(panel, '删除来源'));
});

test('remote decode failure keeps the poster as fallback', async (t) => {
    const doc = globalThis.document, raf = globalThis.requestAnimationFrame;
    globalThis.document = { createElement: (tag) => new Element(tag) };
    globalThis.requestAnimationFrame = (fn) => fn();
    t.after(() => { globalThis.document = doc; globalThis.requestAnimationFrame = raf; });
    const container = new Element();
    const host = createRendererHost({ container, rpc: {} });
    t.after(() => host.dispose());
    const pending = host.mountWallpaper({ origin: 'remote', id: 'remote', kind: 'video', fileUrl: 'video', previewUrl: 'poster' });
    findElement(container, (el) => el.tag === 'video').listeners.get('error')();
    assert.equal((await pending).mounted, true);
    assert.equal(host.getLastStatus().state, 'fallback');
    assert.ok(findElement(container, (el) => el.src === 'poster'));
});

test('market client files avoid browser persistence APIs', async () => {
    const fs = await import('node:fs/promises');
    const dir = new URL('../../mod/src/client/', import.meta.url);
    const files = (await fs.readdir(dir, { recursive: true })).filter((name) => name.endsWith('.mjs'));
    for (const file of [...files.map((name) => new URL(name, dir)), new URL('../../mod/client.mjs', import.meta.url)]) {
        assert.doesNotMatch(await fs.readFile(file, 'utf8'), /localStorage|indexedDB/i, file.href);
    }
});
