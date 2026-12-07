'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createLocalFiles } = require('../../mod/src/main/local-files.cjs');
const { createStateStore } = require('../../mod/src/main/storage.cjs');
const { startServer, startWebServer, startSceneServer } = require('../../mod/src/main/we-engine-core.cjs');

async function temp(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fwe-lifecycle-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}

test('a missing file can be relinked with its original ID while concurrent imports are serialized', async (t) => {
    const root = await temp(t);
    const original = path.join(root, 'old.png');
    const relocated = path.join(root, 'new.png');
    const other = path.join(root, 'other.png');
    const filesPath = path.join(root, 'local-files.json');
    await fs.writeFile(original, 'original');
    await fs.writeFile(other, 'other');
    const manager = createLocalFiles(null, { filesPath });
    const [first, second] = await Promise.all([manager.remember([original]), manager.remember([other])]);
    assert.equal(first.added, 1);
    assert.equal(second.total, 2);
    await fs.rename(original, relocated);
    const missing = (await manager.items()).find((item) => item.id === first.firstId);
    assert.equal(missing.status, 'missing');
    assert.equal(missing.absFile, undefined);

    await assert.rejects(manager.relink(first.firstId, other), /已作为另一项/);
    assert.equal(await manager.relink(first.firstId, relocated), true);
    const restarted = createLocalFiles(null, { filesPath });
    const repaired = (await restarted.items()).find((item) => item.id === first.firstId);
    assert.equal(repaired.status, 'ready');
    assert.equal(repaired.absFile, await fs.realpath(relocated));
    assert.equal(await restarted.remove(first.firstId), true);
    assert.equal(await fs.readFile(relocated, 'utf8'), 'original');
});

test('upgraded mod ID hydrates state and file references once from the previous profile', async (t) => {
    const root = await temp(t);
    const oldData = path.join(root, 'mods-data', 'folia-wallpaper-enhance');
    const newData = path.join(root, 'mods-data', 'folia-wallpaper-enhanced', 'files');
    const original = path.join(root, 'saved.webp');
    await fs.mkdir(oldData, { recursive: true });
    await fs.writeFile(original, 'fixture');
    const legacy = createLocalFiles(null, { filesPath: path.join(oldData, 'files', 'local-files.json') });
    const id = (await legacy.remember([original])).firstId;
    const oldConfig = JSON.stringify({ 'fwe-state-v1': { favorites: [id], revision: 4 } });
    await fs.writeFile(path.join(oldData, 'mod-data.json'), oldConfig);
    const api = { manifest: { id: 'folia-wallpaper-enhanced' }, storage: { paths: { data: newData } } };
    const store = createStateStore(api);
    const files = createLocalFiles(api);
    const [state, records] = await Promise.all([store.getSnapshot(), files.items()]);
    assert.deepEqual(state.favorites, [id]);
    assert.equal(records[0].id, id);
    assert.ok(await fs.readFile(path.join(newData, 'state.json')));
    assert.ok(await fs.readFile(path.join(newData, 'local-files.json')));
    await store.update((draft) => { draft.favorites = []; });
    assert.deepEqual((await createStateStore(api).getSnapshot()).favorites, []);
    assert.equal(await fs.readFile(path.join(oldData, 'mod-data.json'), 'utf8'), oldConfig);
});

test('loopback servers serve a registered project while denying out-of-scope file references', async (t) => {
    const root = await temp(t);
    const project = path.join(root, 'project');
    const sibling = path.join(root, 'sibling');
    await fs.mkdir(project);
    await fs.mkdir(sibling);
    await fs.writeFile(path.join(project, 'clip.mp4'), '0123456789');
    await fs.writeFile(path.join(sibling, 'clip.mp4'), 'fixture outside project');
    await fs.symlink(sibling, path.join(project, 'external'), process.platform === 'win32' ? 'junction' : 'dir');
    const projectInfo = { id: 'fixture', kind: 'web', dir: project };
    const servers = await Promise.all([
        startWebServer(projectInfo),
        startSceneServer(projectInfo),
        startServer(() => ({ items: [projectInfo] })),
    ]);
    for (const { server } of servers) {
        t.after(() => {
            server.closeAllConnections();
            return new Promise((resolve) => server.close(resolve));
        });
    }
    for (const [i, prefix] of ['/', '/pkg/', '/i/fixture/r/'].entries()) {
        const url = servers[i].base + prefix;
        const reply = await fetch(url + 'clip.mp4', { headers: { Range: 'bytes=-3' } });
        assert.equal(reply.status, 206);
        assert.equal(await reply.text(), '789');
        assert.equal((await fetch(url + 'external/clip.mp4')).status, 404);
    }
    const web = servers[0];
    const asset = `${web.origin}/clip.mp4`;
    assert.equal((await fetch(asset)).status, 404);
    const fromProject = await fetch(asset, { headers: { Referer: `${web.base}/index.html` } });
    assert.equal(fromProject.status, 200);
    assert.equal(await fromProject.text(), '0123456789');
});
