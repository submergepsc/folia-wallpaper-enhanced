import assert from 'node:assert/strict';
import test from 'node:test';
import activate from '../../mod/client.mjs';
import { createRendererHost } from '../../mod/src/client/renderer-host.mjs';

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

test('Folium 1.10 registers, loads a wallpaper, writes settings and unregisters', async (t) => {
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
    const wallpaper = { id: 'picture', title: 'Sample', origin: 'local', kind: 'image', fileUrl: 'test-image' };
    const definitions = [];
    const removed = [];
    const register = (def) => {
        definitions.push(def);
        return { id: `folia-wallpaper-enhanced:${def.id}`, unregister: () => removed.push(def.id) };
    };
    const calls = [];
    const folium = {
        env: { context: 'main' },
        registries: { backgrounds: { register }, commands: { register } },
        log: { warn: (message) => assert.fail(message) },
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

    unmountPanel();
    unmount();
    stop();
    assert.equal(container.children.length, 0);
    assert.deepEqual(removed, definitions.map((def) => def.id));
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
