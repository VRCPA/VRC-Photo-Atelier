const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { registerLutIpc } = require('../electron/luts.cjs');
require('./test-ts-loader.cjs');
const { createDefaultParams, sanitizeParams } = require('../src/constants/defaults.ts');
const { identityLut, encodeLutPayload, lutId } = require('../src/lut/codec.ts');
const { serializeCube } = require('../src/lut/cube.ts');
const { getSettings, updateSettings } = require('../src/settings/settings.ts');

const id = 'lut-0123456789abcdef';
const payload = { name: 'Warm look', size: 2, encoding: 'u16le-base64', data: Buffer.alloc(2 ** 3 * 6, 35).toString('base64') };

async function testDesktopStore() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vrcpa-lut-store-'));
  try {
    const handlers = new Map();
    registerLutIpc({ handle: (channel, handler) => handlers.set(channel, handler) }, {
      getPath: key => { assert.equal(key, 'userData'); return profile; },
    });
    const call = (channel, ...args) => handlers.get(`luts:${channel}`)(null, ...args);
    assert.deepEqual(await call('list'), []);
    assert.equal(await call('read', id), null);
    for (const badId of ['../../x', 'lut-ABC', '', id + '\n']) {
      await assert.rejects(call('read', badId), /Invalid LUT ID/);
      await assert.rejects(call('remove', badId), /Invalid LUT ID/);
      await assert.rejects(call('save', { id: badId, payload }), /Invalid LUT ID/);
    }
    for (const invalid of [{ ...payload, data: 'AAAA' }, { ...payload, data: '!' + payload.data.slice(1) }, { ...payload, size: 66 }]) {
      await assert.rejects(call('save', { id, payload: invalid }), /Invalid LUT/);
    }
    await call('save', { id, payload });
    const stored = await call('read', id);
    assert.ok(Number.isFinite(stored.importedAt));
    assert.deepEqual(stored, { ...payload, importedAt: stored.importedAt });
    assert.deepEqual(await call('list'), [{ id, name: payload.name, size: payload.size, importedAt: stored.importedAt }]);

    await Promise.all([
      call('save', { id, payload: { ...payload, name: 'First writer' } }),
      call('save', { id, payload: { ...payload, name: 'Second writer' } }),
    ]);
    assert.ok(['First writer', 'Second writer'].includes((await call('read', id)).name));
    assert.deepEqual(await fs.readdir(path.join(profile, 'luts')), [id + '.json']);
    await call('remove', id);
    await call('remove', id);
    assert.equal(await call('read', id), null);
    assert.deepEqual(await call('list'), []);
    await testRendererStore(call);
  } finally {
    await fs.rmdir(path.join(profile, 'luts')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await fs.rmdir(profile);
  }
}

async function testRendererStore(call) {
  const bridge = require('../src/workspace/bridge.ts');
  const writes = [];
  let canceled = false;
  bridge.vrcpa = {
    lutList: () => call('list'), lutRead: lutId => call('read', lutId),
    lutSave: request => call('save', request), lutRemove: lutId => call('remove', lutId),
    setSettings: async () => {},
    writeExport: async request => {
      writes.push(request);
      return canceled ? { status: 'canceled' } : { status: 'written' };
    },
  };
  const restart = () => {
    delete require.cache[require.resolve('../src/lut/lutStore.ts')];
    delete require.cache[require.resolve('../src/workspace/workspace.ts')];
    return { store: require('../src/lut/lutStore.ts'), workspace: require('../src/workspace/workspace.ts') };
  };
  const oldHistoryLimit = getSettings().historyLimit;
  try {
    let { store, workspace } = restart();
    const identity = identityLut(2);
    const cube = serializeCube(identity, { title: 'Neutral' });
    const file = (name, text) => new File([text], name);
    const results = await store.importLutFiles([
      file('first.cube', cube),
      file('duplicate.cube', cube.replace('Neutral', 'Also neutral')),
      file('partial.cube', 'LUT_3D_SIZE 2\n0 0 0'),
    ]);
    assert.equal(results.imported.length, 1);
    const [neutral] = results.imported;
    assert.equal(neutral.name, 'Neutral');
    assert.deepEqual(results.duplicates, [neutral]);
    assert.deepEqual(results.failed, [{ fileName: 'partial.cube', code: 'countMismatch', expected: 8, got: 1 }]);

    let openedTooLarge = false;
    const oversized = { name: 'oversized.cube', size: 64 * 1024 * 1024 + 1, text: async () => { openedTooLarge = true; return cube; } };
    const unreadable = { name: 'unreadable.cube', size: 5, text: async () => { throw new Error('fixture read error'); } };
    const secondLut = { ...identity, data: identity.data.map(value => value * 0.8) };
    const secondCube = serializeCube(secondLut, { title: 'Will be removed' }).replace(/^TITLE .*\n/m, '');
    const mixed = await store.importLutFiles([oversized, unreadable, file('From-file.CUBE', secondCube)]);
    assert.equal(openedTooLarge, false);
    assert.deepEqual(mixed.failed.map(item => item.code), ['tooLarge', 'readFailed']);
    const [second] = mixed.imported;
    assert.equal(second.name, 'From-file');
    assert.deepEqual(await store.listLuts(), [second, neutral]);
    assert.deepEqual((await call('list')).map(item => item.id).sort(), [neutral.id, second.id].sort());

    ({ store, workspace } = restart());
    assert.equal(store.getLut(neutral.id), null);
    assert.deepEqual(await store.listLuts(), [second, neutral]);
    const engine = {
      textures: new Map(),
      hasLut(id) { return this.textures.has(id); },
      setLut(id, data) { assert.equal(this.textures.has(id), false); this.textures.set(id, data); },
    };
    const current = { ...createDefaultParams(), lut: neutral };
    assert.equal(store.ensureLutAssets(current, engine), true);
    assert.equal(store.ensureLutAssets(current, engine), true);
    assert.deepEqual(engine.textures.get(neutral.id).data, identity.data);

    const embedded = async (fraction, name) => {
      const lut = { ...identity, data: identity.data.map(value => value * fraction) };
      const id = await lutId(lut);
      return [{ id, name, size: 2 }, encodeLutPayload(lut, name)];
    };
    const [historyRef, historyPayload] = await embedded(0.64, 'Undo LUT');
    const [snapshotRef, snapshotPayload] = await embedded(0.26, 'Snapshot LUT');
    const badId = 'lut-eeeeeeeeeeeeeeee';
    const badPayload = { ...payload, data: 'bad data', vendorField: 'preserve this' };
    const originalAssets = { [historyRef.id]: historyPayload, [snapshotRef.id]: snapshotPayload, [badId]: badPayload };
    store.registerLutAssets(originalAssets);
    assert.equal(store.getLut(badId), null);
    assert.deepEqual(await store.listLuts(), [second, neutral]);
    const badParams = { ...createDefaultParams(), lut: { id: badId, size: 2, name: 'Broken payload' } };
    assert.equal(store.ensureLutAssets(badParams, engine), false);
    assert.deepEqual(store.collectLutAssets([badParams]), { [badId]: badPayload });

    const entry = { rel: 'photo.png', name: 'photo.png', size: 1, mtime: 1, hasSidecar: true };
    const photo = workspace.photoFromDiscovery({ ...entry, hasSidecar: false }, 'test');
    const withRef = lut => ({ ...createDefaultParams(), lut });
    photo.params = current;
    photo.history = [withRef(second), withRef(historyRef), current].map((params, i) => ({ id: `h${i}`, label: 'edit', timestamp: '', params }));
    photo.historyIndex = 2;
    photo.snapshots = [{ id: 's1', name: 'snapshot', timestamp: '', params: withRef(snapshotRef) },
      { id: 's2', name: 'damaged', timestamp: '', params: badParams }];
    updateSettings({ historyLimit: 2 });
    const sidecar = workspace.buildSidecar(photo);
    assert.deepEqual(Object.keys(sidecar.lutAssets).sort(), [neutral.id, historyRef.id, snapshotRef.id, badId].sort());
    assert.deepEqual(sidecar.history.map(entry => entry.id), ['h1', 'h2']);
    assert.equal('lutAssets' in workspace.buildSidecar(workspace.photoFromDiscovery({ ...entry, hasSidecar: false }, 'test')), false);
    await store.deleteLut(neutral.id);
    await store.deleteLut(second.id);
    assert.deepEqual(await call('list'), []);
    assert.ok(store.getLut(neutral.id));

    const preset = store.serializePresetParams(current);
    ({ store, workspace } = restart());
    assert.equal(store.getLut(neutral.id), null);
    const summary = workspace.photoFromDiscovery(entry, 'test');
    assert.equal(summary.sidecarState, 'summary');
    const restored = workspace.hydratePhoto(summary, JSON.parse(JSON.stringify(sidecar)));
    assert.deepEqual(workspace.buildSidecar(restored).lutAssets, sidecar.lutAssets);
    assert.deepEqual(restored.params.lut, neutral);
    assert.deepEqual(restored.history[0].params.lut, historyRef);
    assert.deepEqual(restored.snapshots[0].params.lut, snapshotRef);
    assert.deepEqual(store.getLut(neutral.id).data, identity.data);
    assert.deepEqual(await store.listLuts(), []);
    assert.equal(store.getLut(badId), null);

    ({ store } = restart());
    assert.equal(store.getLut(neutral.id), null);
    const loadedPreset = store.parsePresetParams(preset);
    assert.deepEqual(loadedPreset.lut, neutral);
    assert.equal('lutAssets' in loadedPreset, false);
    assert.deepEqual(JSON.parse(store.serializePresetParams(loadedPreset)).lutAssets, JSON.parse(preset).lutAssets);
    assert.equal(store.parsePresetParams('{"exposure":1}').lut, null);
    assert.deepEqual(await store.listLuts(), []);

    const bytes = new Uint8Array([0, 11, 19, 0]).subarray(1, 3);
    assert.equal(await store.saveLutExportFile('Neutral.cube', bytes, 'text/plain'), 'written');
    canceled = true;
    assert.equal(await store.saveLutExportFile('Neutral.cube', bytes, 'text/plain'), 'canceled');
    assert.ok(writes.every(request => request.name === 'Neutral.cube' && request.location === 'ask' && request.reveal));
    assert.deepEqual([...new Uint8Array(writes[0].data)], [11, 19]);
  } finally {
    for (const { id } of await call('list')) await call('remove', id);
    updateSettings({ historyLimit: oldHistoryLimit });
    bridge.vrcpa = null;
  }
}

async function main() {
  const valid = { id, size: 33, name: 'X'.repeat(129) };
  assert.equal(createDefaultParams().lut, null);
  assert.deepEqual(sanitizeParams({ lut: valid }).lut, { ...valid, name: 'X'.repeat(120) });
  for (const lut of [undefined, null, 'identity', {}, { ...valid, id: '../../x' }, { ...valid, size: 1 }, { ...valid, size: 64.5 }, { ...valid, name: 3 }]) {
    assert.equal(sanitizeParams({ lut }).lut, null);
  }
  console.log('PASS LUT reference validation');
  await testDesktopStore();
  console.log('PASS desktop LUT IPC, import batches, restart, portable sidecars and preset JSON');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
