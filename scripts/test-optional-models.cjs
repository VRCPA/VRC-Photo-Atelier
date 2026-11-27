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
  assert.equal(api.maskAvailable('eyebrows'), true);
  assert.equal(api.maskAvailable('sclera'), true);
  assert.equal(api.maskAvailable('iris'), true);
  assert.equal(api.maskAvailable('lips'), true);
  assert.equal(api.maskAvailable('teeth'), true);
  assert.equal(api.componentsAvailable([{ type: 'group', inverted: true, children: [{ type: 'ai', aiKind: 'sky' }] }]), false);
  let edits = 0;
  let currentParams = { masks: [] };
  const agent = api.createAgent(() => ({
    workspace: null, photos: [], currentPhoto: { id: 'test' }, hasPhoto: true, moduleMode: 'develop',
    engine: {}, loadedPhotoId: 'test', params: currentParams, aiStatus: {},
    commit(_label, next) { edits++; currentParams = next; },
  }), () => {});
  await assert.rejects(agent('set_adjustments', { adjustments: { bgBlur: 40 } }), /unavailable/);
  await assert.rejects(agent('add_mask', { kind: 'sky', adjustments: {} }), /optional model/);
  assert.equal(edits, 0);
  // 内置 MediaPipe 五官蒙版开箱即用，亮眼与美白牙齿不再因缺少可选 faceparse 被拦截
  const portraitRes = await agent('set_adjustments', { adjustments: { eyeBrighten: 20, teethWhiten: 40 }, return_preview: false });
  assert.equal(JSON.parse(portraitRes.content[0].text).ok, true);
  assert.equal(edits, 1);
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

test('slot metadata, scene tier matrix, and face install lifecycle', async t => {
  const { root, store } = await fixture(t, async () => new Response(bytes));
  const fallback = (await store.status())[0];
  assert.equal(fallback.slot, 'subject');
  assert.equal(fallback.tier, 'standard');
  assert.equal(fallback.preferGpu, true);
  const explicit = createModelStore(root, fetch, [{ ...catalog[0], slot: 'scene', tier: 'hq', licenseLabel: 'MIT', preferGpu: false }]);
  const metadata = (await explicit.status())[0];
  assert.deepEqual([metadata.slot, metadata.tier, metadata.licenseLabel, metadata.preferGpu], ['scene', 'hq', 'MIT', false]);
  const bundle = path.join(root, 'slots.cjs');
  await require('esbuild').build({ entryPoints: [path.resolve('src/ai/optionalModels.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' });
  global.window = new EventTarget();
  let rows = [];
  global.window.vrcpa = { modelStatus: async () => rows };
  t.after(() => { delete global.window; });
  const api = require(bundle);
  const row = id => ({ id, installed: true, preferGpu: false });
  for (const ids of [[], ['scene-lite'], ['scene-hq'], ['scene-lite', 'scene-hq'], ['scene']]) {
    rows = ids.map(row); await api.refreshModels();
    for (const pref of ['auto', 'scene-lite', 'scene-hq']) for (const tier of ['lite', 'hq']) {
      const expected = ids.includes(pref) ? pref : ids.includes(`scene-${tier}`) ? `scene-${tier}` : ids[0] ?? null;
      assert.equal(api.activeSceneModel(pref, tier)?.id ?? null, expected);
    }
    assert.equal(api.hasCapability('scene'), ids.length > 0);
    assert.equal(api.maskAvailable('sky'), ids.length > 0);
  }
  for (const installed of [true, false]) {
    rows = [{ ...row('faceparse-ep'), installed }]; await api.refreshModels();
    assert.equal(!!api.activeFaceParseModel(), installed);
    const caps = await api.modelCapabilities();
    assert.equal(caps.enhanced_face_parsing, installed);
    assert.equal(caps.built_in_face_masks, true);
    assert.equal(api.maskAvailable('teeth'), true);
  }
  rows = [{ ...row('censor'), preferGpu: true }]; await api.refreshModels();
  assert.equal(api.modelPrefersGpu('censor'), false);
});

test('scene selection and face lifecycle detach old caches and reset workers', async t => {
  const { root } = await fixture(t, fetch);
  const bundle = path.join(root, 'cache.cjs');
  const source = await fs.readFile(path.resolve('src/ai/segmentation.ts'), 'utf8');
  await require('esbuild').build({
    stdin: { contents: source + '\nexport {cache, slots, forgetRejected}; export {refreshModels} from "./optionalModels"; export {updateSettings, sanitizeSettings} from "../settings/settings";', resolveDir: path.resolve('src/ai'), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent',
  });
  global.window = new EventTarget();
  let rows = ['scene-lite', 'scene-hq'].map(id => ({id, installed: true}));
  global.window.vrcpa = {modelStatus: async () => rows, setSettings: async () => {}};
  t.after(() => { delete global.window; });
  const api = require(bundle);
  assert.equal(api.sanitizeSettings({sceneModel: 'invalid'}).sceneModel, 'auto');
  await api.refreshModels();
  const oldScene = Promise.resolve({}); const oldPeople = Promise.resolve({});
  const subject = Promise.resolve({}); let resets = 0;
  api.slots.cpu.worker = { postMessage(message) { assert.equal(message.action, 'reset'); resets++; } };
  api.cache.set('p', {scene: oldScene, people: oldPeople, subject});
  api.updateSettings({sceneModel: 'scene-hq'});
  assert.equal(api.cache.get('p').scene, undefined);
  assert.equal(api.cache.get('p').people, oldPeople);
  assert.equal(api.cache.get('p').subject, subject);
  for (const installed of [true, false]) {
    api.cache.get('p').people = oldPeople;
    rows = rows.filter(m => m.id !== 'faceparse-ep');
    if (installed) rows.push({id: 'faceparse-ep', installed: true});
    await api.refreshModels();
    assert.equal(api.cache.get('p').people, undefined);
  }
  assert.ok(resets >= 3);
  let reject;
  const failing = new Promise((_resolve, fail) => { reject = fail; });
  api.cache.get('p').people = failing;
  api.forgetRejected('p', 'people', failing);
  api.updateSettings({sceneModel: 'scene-lite'});
  reject(new Error('late failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.cache.get('p').people, undefined, 'preserved promises remain retryable after cache detachment');
  let rejectStale;
  const stale = new Promise((_resolve, fail) => { rejectStale = fail; });
  api.cache.get('p').scene = stale;
  api.forgetRejected('p', 'scene', stale);
  api.updateSettings({sceneModel: 'scene-hq'});
  const replacement = Promise.resolve({}); api.cache.get('p').scene = replacement;
  rejectStale(new Error('stale failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.cache.get('p').scene, replacement);
});

test('worker serializes reset after inference and releases old sessions', async t => {
  const { root } = await fixture(t, fetch);
  const bundle = path.join(root, 'worker.cjs');
  await require('esbuild').build({entryPoints: [path.resolve('src/ai/ortWorkerCore.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent'});
  const posts = [], events = [];
  global.self = {addEventListener() {}, postMessage(message) { posts.push(message); }};
  t.after(() => { delete global.self; });
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  let created = 0;
  const ort = {env: {wasm: {}}, Tensor: class {}, InferenceSession: {async create(url) {
    created++; events.push(url);
    return {inputNames:['input'], outputNames:['out'], async run() {
      events.push('run'); await gate; events.push('done');
      return {out: {type:'float32', data:new Float32Array([1]), dims:[1], dispose() {}}};
    }, async release() { events.push('release'); }};
  }}};
  require(bundle).startOrtWorker(ort, {executionProviders:['wasm'], wasmPaths:{}});
  const send = data => global.self.onmessage({data});
  send({id:1, model:'scene-lite', input:new Float32Array(1), dims:[1]});
  send({action:'reset'});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.includes('release'), false);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(posts[0].data[0], 1);
  assert.ok(events.indexOf('done') < events.indexOf('release'));
  send({id:2, model:'scene-lite', input:new Float32Array(1), dims:[1]});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(created, 2);
  assert.match(events[0], /pp-mobileseg-base\.onnx$/);
});
