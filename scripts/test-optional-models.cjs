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
    stdin: { contents: source + '\nexport {cache, slots, preparedMask}; export {refreshModels} from "./optionalModels"; export {updateSettings, sanitizeSettings} from "../settings/settings";', resolveDir: path.resolve('src/ai'), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent',
  });
  global.window = new EventTarget();
  let rows = ['scene-lite', 'scene-hq'].map(id => ({id, installed: true}));
  global.window.vrcpa = {modelStatus: async () => rows, setSettings: async () => {}};
  t.after(() => { delete global.window; });
  const api = require(bundle);
  assert.equal(api.sanitizeSettings({sceneModel: 'invalid'}).sceneModel, 'auto');
  await api.refreshModels();
  const mask = { data: new Uint8Array(4), width: 2, height: 2 };
  const oldScene = { sky: mask }; const oldPeople = { masks: { person: mask } };
  let resets = 0;
  api.slots.cpu.worker = { postMessage(message) { assert.equal(message.action, 'reset'); resets++; } };
  await api.cache.getOrCompute('p', 'scene', () => oldScene);
  const people = api.cache.getOrCompute('p', 'people', () => oldPeople);
  const subject = api.cache.getOrCompute('p', 'subject', () => mask);
  await Promise.all([people, subject]);
  api.updateSettings({sceneModel: 'scene-hq'});
  assert.equal(api.cache.has('p', 'scene'), false);
  assert.equal(api.cache.getOrCompute('p', 'people', () => { throw Error('must preserve'); }), people);
  assert.equal(api.cache.getOrCompute('p', 'subject', () => { throw Error('must preserve'); }), subject);
  for (const installed of [true, false]) {
    await api.cache.getOrCompute('p', 'people', () => oldPeople);
    rows = rows.filter(m => m.id !== 'faceparse-ep');
    if (installed) rows.push({id: 'faceparse-ep', installed: true});
    await api.refreshModels();
    assert.equal(api.cache.has('p', 'people'), false);
  }
  assert.ok(resets >= 3);
  let reject;
  const failing = new Promise((_resolve, fail) => { reject = fail; });
  const pending = api.cache.getOrCompute('p', 'people', () => failing);
  const failed = assert.rejects(pending, /late failure/);
  api.updateSettings({sceneModel: 'scene-lite'});
  reject(new Error('late failure'));
  await failed;
  assert.equal(api.cache.has('p', 'people'), false, 'preserved promises remain retryable after cache detachment');
  let rejectStale;
  const stale = new Promise((_resolve, fail) => { rejectStale = fail; });
  const stalePending = api.cache.getOrCompute('p', 'scene', () => stale);
  const staleFailed = assert.rejects(stalePending, /stale failure/);
  api.updateSettings({sceneModel: 'scene-hq'});
  const replacement = api.cache.getOrCompute('p', 'scene', () => oldScene);
  rejectStale(new Error('stale failure'));
  await Promise.all([staleFailed, replacement]);
  assert.equal(api.cache.getOrCompute('p', 'scene', () => { throw Error('must preserve'); }), replacement);

  // Replacing files for an installed model ID must invalidate just like install/remove.
  rows = rows.map(model => ({ ...model, revision: 'new-revision' }));
  await api.refreshModels();
  assert.equal(api.cache.has('p', 'scene'), false);
  rows.push({ id: 'subject', installed: true, revision: 'one' });
  await api.refreshModels();
  await api.cache.getOrCompute('p', 'subject', () => mask);
  await api.cache.getOrCompute('p', 'people', () => oldPeople);
  rows = rows.map(model => model.id === 'subject' ? { ...model, revision: 'two' } : model);
  await api.refreshModels();
  assert.equal(api.cache.has('p', 'subject'), false);
  assert.equal(api.cache.has('p', 'people'), false);
  assert.equal(api.getAiCacheStats().entries, 0, 'model invalidation removes empty entries');

  // Clear before model discovery finishes cannot recreate a deleted photo's cache entry.
  let finishPreparation;
  const gate = new Promise(resolve => { finishPreparation = resolve; });
  global.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) };
  t.after(() => { delete global.document; });
  let produced = false;
  const preparing = api.preparedMask('cleared@1:1', 'subject', { width: 2, height: 2 }, () => gate,
    async () => { produced = true; return mask; });
  const aborted = assert.rejects(preparing, error => error.name === 'AbortError');
  api.clearAiCache('cleared');
  finishPreparation();
  await aborted;
  assert.equal(produced, false);
  assert.equal(api.getAiCacheStats().entries, 0);

  // Related mask kinds share both preparation and its source snapshot.
  let snapshots = 0, prepareCalls = 0, producerCalls = 0, releaseShared;
  global.document.createElement = () => ({ getContext: () => ({ drawImage() { snapshots++; } }) });
  const sharedGate = new Promise(resolve => { releaseShared = resolve; });
  const sharedSource = { width: 2, height: 2 };
  const shared = Array.from({ length: 10 }, () => api.preparedMask('shared@1:1', 'people', sharedSource,
    async () => { prepareCalls++; await sharedGate; }, async () => { producerCalls++; return oldPeople; }));
  assert.equal(snapshots, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(prepareCalls, 1);
  releaseShared();
  const values = await Promise.all(shared);
  assert.equal(producerCalls, 1);
  assert.ok(values.every(value => value === oldPeople));

  // Clearing a shared preparation permits a fresh snapshot without reviving the old task.
  let releaseStale;
  const staleGate = new Promise(resolve => { releaseStale = resolve; });
  const stalePreparation = api.preparedMask('replace@1:1', 'scene', sharedSource, () => staleGate,
    async () => { throw Error('cleared preparation must not run'); });
  const staleAborted = assert.rejects(stalePreparation, error => error.name === 'AbortError');
  api.clearAiCacheGroup('replace@1:1', 'scene');
  const freshScene = { sky: { ...mask, data: new Uint8Array(2) } };
  const freshPreparation = api.preparedMask('replace@1:1', 'scene', sharedSource, async () => {}, async () => freshScene);
  releaseStale();
  await staleAborted;
  assert.equal(await freshPreparation, freshScene);
  assert.equal(snapshots, 3);
  assert.equal(api.getAiCacheStats().totalBytes, 6);

  // Once inference starts, model invalidation must supersede the shared preparation promise.
  let releaseInference;
  const inferenceGate = new Promise(resolve => { releaseInference = resolve; });
  const oldInference = api.preparedMask('detach@1:1', 'scene', sharedSource, async () => {}, async () => {
    await inferenceGate;
    return oldScene;
  });
  await new Promise(resolve => setImmediate(resolve));
  api.cache.invalidateGroups({ scene: true });
  const newInference = api.preparedMask('detach@1:1', 'scene', sharedSource, async () => {}, async () => freshScene);
  assert.equal(await newInference, freshScene);
  releaseInference();
  await oldInference;
  assert.equal(await api.cache.getOrCompute('detach@1:1', 'scene', () => { throw Error('must preserve'); }), freshScene);
  assert.equal(snapshots, 5);
  assert.equal(api.getAiCacheStats().totalBytes, 6);
});

test('GPU changes detach scene masks before asynchronous auto-tier advice completes', async t => {
  const { root } = await fixture(t, fetch);
  const bundle = path.join(root, 'auto-tier-cache.cjs');
  const source = await fs.readFile(path.resolve('src/ai/segmentation.ts'), 'utf8');
  await require('esbuild').build({
    stdin: { contents: source + '\nexport {cache, preparedMask, updateSceneAdvice}; export const sceneTier = () => recommendedSceneTier; export {refreshModels} from "./optionalModels"; export {updateSettings} from "../settings/settings";', resolveDir: path.resolve('src/ai'), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent',
  });
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(global, 'navigator');
  Object.defineProperty(global, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async () => ({}) } } });
  global.window = new EventTarget();
  global.window.vrcpa = {
    modelStatus: async () => ['scene-lite', 'scene-hq'].map(id => ({ id, installed: true })),
    hardwareInfo: async () => ({ platform: 'win32', arch: 'x64', totalMemoryMB: 16384, cpuCores: 8, gpus: [{ name: 'NVIDIA RTX', vendorId: 0x10de }] }),
    setSettings: async () => {},
  };
  global.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) };
  t.after(() => {
    delete global.window;
    delete global.document;
    if (navigatorDescriptor) Object.defineProperty(global, 'navigator', navigatorDescriptor);
    else delete global.navigator;
  });
  const api = require(bundle);
  await api.refreshModels();
  await api.updateSceneAdvice();
  assert.equal(api.sceneTier(), 'hq');
  const mask = value => ({ data: new Uint8Array(4).fill(value), width: 2, height: 2 });
  await api.cache.getOrCompute('p@1:4', 'scene', () => ({ sky: mask(2) }));
  const subject = api.cache.getOrCompute('p@1:4', 'subject', () => mask(1));
  await subject;
  api.updateSettings({ aiGpu: false });
  assert.equal(api.sceneTier(), 'hq', 'advice has not completed at the synchronous change boundary');
  assert.equal(api.isAiCached('p@1:4', 'sky'), false, 'old scene must already be detached');
  assert.equal(api.cache.getOrCompute('p@1:4', 'subject', () => { throw Error('must preserve'); }), subject);
  let producedTier;
  const result = await api.preparedMask('p@1:4', 'scene', { width: 2, height: 2 }, api.updateSceneAdvice,
    async () => { producedTier = api.sceneTier(); return { sky: mask(1) }; });
  assert.equal(producedTier, 'lite');
  assert.equal(result.sky.data[0], 1, 'the first request after toggling GPU must not return the cached HQ mask');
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
