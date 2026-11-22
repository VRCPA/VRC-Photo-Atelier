const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createModelStore } = require('../electron/optional-models.cjs');

const bytes = Buffer.from('test model bytes');
const catalog = [{ id: 'subject', name: 'Test', revision: '1', licenseUrl: 'https://example.invalid/license', files: [
  { name: 'test.onnx', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), url: 'https://example.invalid/model' },
] }];
async function fixture(t, fetcher) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vrcpa-model-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, store: createModelStore(root, fetcher, catalog) };
}
test('consent and version required; unknown model/path rejected without network', async t => {
  let calls = 0;
  const { store } = await fixture(t, async () => { calls++; return new Response(bytes); });
  await assert.rejects(store.download('subject', '1', false), /acknowledge/);
  await assert.rejects(store.download('subject', 'old', true), /acknowledge/);
  await assert.rejects(store.download('../escape', '1', true), /Unknown/);
  assert.equal(calls, 0);
  assert.equal(await store.resolve('test.onnx'), null);
  assert.equal(await store.resolve('../test.onnx'), undefined);
});
test('verified install activates, persists across restart, and does not redownload', async t => {
  let calls = 0;
  const fetcher = async () => { calls++; return new Response(bytes); };
  const { root, store } = await fixture(t, fetcher);
  await store.download('subject', '1', true);
  assert.equal((await store.status())[0].installed, true);
  assert.equal(await store.resolve('test.onnx'), path.join(root, 'subject', 'test.onnx'));
  await store.download('subject', '1', true);
  assert.equal(calls, 1);
  const reopened = createModelStore(root, fetcher, catalog);
  assert.equal((await reopened.status())[0].installed, true);
  assert.deepEqual(await reopened.verify(), { checked: 1, failed: [] });
  const receipt = JSON.parse(await fs.readFile(path.join(root, 'subject', 'receipt.json')));
  assert.equal(receipt.accepted, true);
  assert.ok(receipt.acceptedAt);
  // Startup status uses fast receipt + size check; manual verify() runs SHA-256 and disables corrupted files.
  await fs.writeFile(path.join(root, 'subject', 'test.onnx'), Buffer.alloc(bytes.length));
  const afterCorrupt = createModelStore(root, fetcher, catalog);
  assert.equal((await afterCorrupt.status())[0].installed, true);
  assert.deepEqual(await afterCorrupt.verify(), { checked: 1, failed: ['subject'] });
  const corruptStatus = (await afterCorrupt.status())[0];
  assert.equal(corruptStatus.installed, false);
  assert.match(corruptStatus.error, /checksum/);
});
test('corrupt and failed downloads stay disabled, partial files removed, retry works', async t => {
  let mode = 'corrupt';
  const { root, store } = await fixture(t, async () => {
    if (mode === 'offline') throw new Error('Offline');
    return new Response(mode === 'corrupt' ? Buffer.alloc(bytes.length) : bytes);
  });
  await assert.rejects(store.download('subject', '1', true), /checksum/);
  assert.equal((await store.status())[0].installed, false);
  await assert.rejects(fs.stat(path.join(root, 'subject', 'test.onnx.part')), /ENOENT/);
  mode = 'offline';
  await assert.rejects(store.download('subject', '1', true), /Offline/);
  assert.equal((await store.status())[0].downloading, false);
  mode = 'ok';
  await store.download('subject', '1', true);
  assert.equal((await store.status())[0].installed, true);
});
test('a concurrent request cannot bypass the active download', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { store } = await fixture(t, async () => { await gate; return new Response(bytes); });
  const first = store.download('subject', '1', true);
  while (!(await store.status())[0].downloading) await new Promise(r => setTimeout(r, 5));
  await assert.rejects(store.download('subject', '1', true), /already running/);
  assert.equal((await store.status())[0].installed, false);
  release(); await first;
});

test('simultaneous requests start only one transfer', async t => {
  let calls = 0;
  const { store } = await fixture(t, async () => { calls++; return new Response(bytes); });
  const results = await Promise.allSettled([store.download('subject', '1', true), store.download('subject', '1', true)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(calls, 1);
});

test('renderer capabilities and MCP reject unavailable edits before changing a photo', async t => {
  const { root } = await fixture(t, fetch);
  const bundle = path.join(root, 'renderer.cjs');
  await require('esbuild').build({
    stdin: { contents: "export * from './src/ai/optionalModels'; export { createAgent } from './src/mcp/agent';", resolveDir: path.resolve(__dirname, '..'), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent',
  });
  let installed = false;
  global.window = new EventTarget();
  global.window.vrcpa = { modelStatus: async () => [{ id: 'subject', installed, downloading: false }] };
  t.after(() => { delete global.window; });
  const api = require(bundle);
  await api.refreshModels();
  assert.equal(api.maskAvailable('subject'), false);
  assert.equal(api.maskAvailable('person'), true);
  assert.equal(api.maskAvailable('teeth'), false);
  assert.equal(api.componentsAvailable([{ type: 'group', inverted: true, children: [{ type: 'ai', aiKind: 'sky' }] }]), false);
  let edits = 0;
  const agent = api.createAgent(() => ({
    workspace: null, photos: [], currentPhoto: { id: 'test' }, hasPhoto: true, moduleMode: 'develop',
    engine: {}, loadedPhotoId: 'test', params: { masks: [] }, commit() { edits++; },
  }), () => {});
  await assert.rejects(agent('set_adjustments', { adjustments: { bgBlur: 40 } }), /unavailable/);
  await assert.rejects(agent('set_adjustments', { adjustments: { teethWhiten: 40 } }), /unavailable/);
  await assert.rejects(agent('add_mask', { kind: 'sky', adjustments: {} }), /optional model/);
  assert.equal(edits, 0);
  installed = true;
  await api.refreshModels();
  assert.equal(api.maskAvailable('subject'), true);
  assert.equal((await api.modelCapabilities()).background_blur, true);
  assert.equal(api.maskAvailable('sky'), false);
  installed = false;
  await api.refreshModels();
  assert.equal(api.maskAvailable('subject'), false);
  assert.equal((await api.modelCapabilities()).background_blur, false);
});

test('each model downloads independently and remove deletes files and disables the model', async t => {
  const multiCatalog = [
    { id: 'subject', name: 'RMBG', revision: '1', licenseUrl: 'https://example.invalid/1', files: [{ name: 'rmbg.onnx', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), url: 'https://example.invalid/1' }] },
    { id: 'scene', name: 'Scene', revision: '1', licenseUrl: 'https://example.invalid/2', files: [{ name: 'scene.onnx', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), url: 'https://example.invalid/2' }] },
    { id: 'faceparse', name: 'Face', revision: '1', licenseUrl: 'https://example.invalid/3', files: [{ name: 'face.onnx', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), url: 'https://example.invalid/3' }] },
  ];
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vrcpa-model-multi-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = createModelStore(root, async () => new Response(bytes), multiCatalog);

  await store.download('scene', '1', true);
  let st = await store.status();
  assert.deepEqual(st.map(m => [m.id, m.installed]), [['subject', false], ['scene', true], ['faceparse', false]]);
  assert.equal(await store.resolve('scene.onnx'), path.join(root, 'scene', 'scene.onnx'));
  assert.equal(await store.resolve('rmbg.onnx'), null);

  await assert.rejects(store.remove('../escape'), /Unknown/);
  await store.remove('scene');
  st = await store.status();
  assert.deepEqual(st.map(m => [m.id, m.installed]), [['subject', false], ['scene', false], ['faceparse', false]]);
  assert.equal(await store.resolve('scene.onnx'), null);
  await assert.rejects(fs.stat(path.join(root, 'scene')), /ENOENT/);

  await store.download('scene', '1', true);
  assert.equal((await store.status())[1].installed, true);
});
