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
