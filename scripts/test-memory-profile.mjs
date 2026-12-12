import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
require('./test-ts-loader.cjs');
delete globalThis.window;
const { NORMAL_MEMORY_PROFILE: normal, LOW_MEMORY_PROFILE: low, getMemoryProfile } = require('../src/settings/memoryProfile.ts');
const { createAiMaskCache } = require('../src/ai/maskCache.ts');
const root = fileURLToPath(new URL('..', import.meta.url));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const drain = () => new Promise(resolve => setImmediate(resolve));
const mask = bytes => ({ data: { byteLength: bytes }, width: 2, height: 2 });

// Run the real settings and segmentation modules with controlled external APIs.
// No model download, real timers, browser, WebGL, or VRChat client is needed.
const source = readFileSync(path.join(root, 'src/ai/segmentation.ts'), 'utf8')
  .replace("visionMod = import('@mediapipe/tasks-vision')", 'visionMod = Promise.resolve(__testVision)');
const bundle = await build({
  stdin: { contents: source + `
    export { cache, slots, send, segmentMulticlass, detectFaces, snapshot, preparedMask, updateSceneAdvice, releaseMediapipeIfIdle };
    export const selectedScene = () => activeSceneModel(getSettings().sceneModel, recommendedSceneTier)?.id;
    export { refreshModels } from './optionalModels';
    export * from '../settings/settings';
  `, resolveDir: path.join(root, 'src/ai'), loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
  define: { 'import.meta.url': JSON.stringify(new URL('../src/ai/segmentation.ts', import.meta.url).href) },
});

function fixture() {
  const workers = [], segments = [], landmarks = [], segmentGates = [], landmarkGates = [], saved = [];
  const failures = { create: false, post: false };
  const timers = new Map();
  let now = 0, timerId = 0;
  class Worker {
    constructor() {
      if (failures.create) { failures.create = false; throw new Error('worker construction failed'); }
      this.requests = []; this.terminated = false; workers.push(this);
    }
    postMessage(message) {
      if (failures.post) { failures.post = false; throw new Error('worker transfer failed'); }
      this.requests.push(message);
    }
    terminate() { this.terminated = true; }
    reply(request = this.requests.find(message => message.id), data = new Float32Array([1]), dims = [1]) {
      this.onmessage({ data: { id: request.id, data, dims } });
    }
  }
  const createInstance = (instances, gates, method, result) => async () => {
    if (gates.length) await gates.shift().promise;
    const instance = { closed: 0, [method]: () => result(), close() { this.closed++; } };
    instances.push(instance);
    return instance;
  };
  const window = new EventTarget();
  window.vrcpa = {
    modelStatus: async () => ['subject', 'scene-lite', 'scene-hq'].map(id => ({ id, installed: true, revision: '1' })),
    hardwareInfo: async () => ({ platform: 'win32', arch: 'x64', totalMemoryMB: 32768, cpuCores: 8, gpus: [{ name: 'NVIDIA RTX', vendorId: 0x10de }] }),
    setSettings: async settings => { saved.push(settings); },
    getSettings: async () => saved.at(-1),
  };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, require, window, Worker, URL, Event, CustomEvent, EventTarget, DOMException,
    process: { env: { NODE_ENV: 'production' } },
    console: { info() {}, warn() {}, error() {} },
    navigator: { gpu: { requestAdapter: async () => ({}) } },
    setTimeout: (callback, delay) => { timers.set(++timerId, { callback, due: now + delay }); return timerId; },
    clearTimeout: id => timers.delete(id),
    document: { createElement: () => ({ getContext: () => ({
      drawImage() {}, putImageData() {},
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    }) }) },
    __testVision: {
      FilesetResolver: { forVisionTasks: async () => ({}) },
      ImageSegmenter: { createFromOptions: createInstance(segments, segmentGates, 'segment', () => ({ confidenceMasks: [], close() {} })) },
      FaceLandmarker: { createFromOptions: createInstance(landmarks, landmarkGates, 'detect', () => ({ faceLandmarks: [[{ x: 0.5, y: 0.5 }]] })) },
    },
  }, { filename: 'memory-profile-test.cjs' });
  return {
    api: module.exports, workers, segments, landmarks, segmentGates, landmarkGates, saved, window, failures,
    advance(ms) {
      const target = now + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        const [id, timer] = next;
        timers.delete(id); now = timer.due; timer.callback();
      }
      now = target;
    },
  };
}

test('all frozen memory budgets exactly match the architecture contract without browser dependencies', () => {
  const contract = {
    lowMemory: [false, true], developMaxWorkDim: [10240, 2560],
    aiCacheMaxBytes: [256 * 1024 ** 2, 64 * 1024 ** 2], aiMaskEdge: [2048, 1024],
    aiWorkerIdleMs: [60_000, 15_000], aiForceSingleThread: [false, true], aiPreferLiteScene: [false, true],
    mediapipeIdleMs: [120_000, 15_000], keepDevelopEngineAlive: [true, false], suspendDevelopDuringExport: [false, true],
    hydrateNeighbors: [true, false], borderPreviewCacheMax: [3, 1], borderEngineIdleMs: [30_000, 5_000],
    thumbnailConcurrency: [2, 1], thumbnailCacheBytes: [32 * 1024 ** 2, 8 * 1024 ** 2],
    thumbnailWorkerIdleMs: [60_000, 10_000], thumbnailDestroyAllOnIdle: [false, true],
  };
  for (const [index, profile] of [normal, low].entries()) {
    assert.ok(Object.isFrozen(profile));
    assert.deepEqual(profile, Object.fromEntries(Object.entries(contract).map(([key, values]) => [key, values[index]])));
  }
  assert.equal(getMemoryProfile(false), normal);
  assert.equal(getMemoryProfile(true), low);
  assert.equal(globalThis.window, undefined);
});

test('lowMemoryMode sanitizes legacy and invalid input, persists, and resets while retaining language', async () => {
  const { api, saved } = fixture();
  assert.equal(api.DEFAULT_SETTINGS.lowMemoryMode, false);
  for (const input of [undefined, null, {}, [], { lowMemoryMode: null }, { lowMemoryMode: 1 }, { lowMemoryMode: 'true' }]) {
    assert.equal(api.sanitizeSettings(input).lowMemoryMode, false);
  }
  for (const value of [true, false]) assert.equal(api.sanitizeSettings({ lowMemoryMode: value }).lowMemoryMode, value);
  api.updateSettings({ lowMemoryMode: true, language: 'ja' });
  assert.equal(saved.at(-1).lowMemoryMode, true);
  await api.loadSettings();
  assert.equal(api.getSettings().lowMemoryMode, true);
  api.resetSettings();
  assert.equal(api.getSettings().lowMemoryMode, false);
  assert.equal(api.getSettings().language, 'ja');
});

test('shrinking the cache immediately evicts old unpinned entries and protects active consumers', async () => {
  const cache = createAiMaskCache({ maxBytes: normal.aiCacheMaxBytes, measureSubject: value => value.data.byteLength, measureScene: () => 0, measurePeople: () => 0 });
  const release = cache.pin('active');
  for (const key of ['old', 'active', 'recent']) await cache.getOrCompute(key, 'subject', () => mask(32 * 1024 ** 2));
  cache.setMaxBytes(low.aiCacheMaxBytes);
  assert.equal(cache.has('old', 'subject'), false);
  assert.equal(cache.has('active', 'subject'), true);
  assert.equal(cache.has('recent', 'subject'), true);
  assert.equal(cache.stats().totalBytes, low.aiCacheMaxBytes);
  release();
});

for (const lowMemoryMode of [false, true]) {
  test(`MediaPipe ${lowMemoryMode ? 'low' : 'normal'} idle deadline closes both instances and lazily recreates them`, async () => {
    const f = fixture(), { api } = f;
    api.updateSettings({ lowMemoryMode });
    await Promise.all([api.segmentMulticlass({ width: 8, height: 8 }), api.detectFaces({})]);
    const delay = getMemoryProfile(lowMemoryMode).mediapipeIdleMs;
    f.advance(delay - 1); await drain();
    assert.equal(f.segments[0].closed, 0);
    assert.equal(f.landmarks[0].closed, 0);
    f.advance(1); await drain();
    assert.equal(f.segments[0].closed, 1);
    assert.equal(f.landmarks[0].closed, 1);
    await Promise.all([api.segmentMulticlass({}), api.detectFaces({})]);
    assert.equal(f.segments.length, 2);
    assert.equal(f.landmarks.length, 2);
  });
}

test('MediaPipe reference count protects concurrent loading and inference through toggles and cache clears', async () => {
  const f = fixture(), { api } = f;
  const segmentGate = deferred(), landmarkGate = deferred();
  f.segmentGates.push(segmentGate); f.landmarkGates.push(landmarkGate);
  const segment = api.segmentMulticlass({}), face = api.detectFaces({});
  await drain();
  api.updateSettings({ lowMemoryMode: true });
  api.clearAiCache();
  f.advance(120_000);
  segmentGate.resolve(); await segment;
  f.advance(120_000); await drain();
  assert.equal(f.segments[0].closed, 0, 'the other pending caller still protects both instances');
  landmarkGate.resolve(); await face;
  f.segments[0].segment = () => {
    api.releaseMediapipeIfIdle();
    assert.equal(f.segments[0].closed, 0, 'segment() runs inside the active lease');
    return { confidenceMasks: [], close() {} };
  };
  f.landmarks[0].detect = () => {
    api.clearAiCache();
    assert.equal(f.landmarks[0].closed, 0, 'detect() runs inside the active lease');
    return {};
  };
  await api.segmentMulticlass({}); await api.detectFaces({});
  f.advance(14_999); await drain();
  assert.equal(f.segments[0].closed, 0);
  f.advance(1); await drain();
  assert.equal(f.segments[0].closed, 1);
  assert.equal(f.landmarks[0].closed, 1);
});

test('MediaPipe failures release their lease and result; idle close errors do not prevent reload', async () => {
  const f = fixture(), { api } = f;
  const gate = deferred(); f.segmentGates.push(gate);
  const failed = assert.rejects(api.segmentMulticlass({}), /load failed/);
  await drain(); gate.reject(new Error('load failed')); await failed;
  await api.segmentMulticlass({}); await api.detectFaces({});
  let resultClosed = false;
  f.segments[0].segment = () => ({ confidenceMasks: [{ getAsFloat32Array() { throw new Error('read failed'); } }], close() { resultClosed = true; } });
  await assert.rejects(api.segmentMulticlass({}), /read failed/);
  assert.equal(resultClosed, true);
  f.landmarks[0].detect = () => { throw new Error('detect failed'); };
  await assert.rejects(api.detectFaces({}), /detect failed/);
  f.segments[0].close = () => { throw new Error('close failed'); };
  api.clearAiCache(); await drain();
  await api.segmentMulticlass({}); await api.detectFaces({});
  assert.equal(f.segments.length, 2);
  assert.equal(f.landmarks.length, 2);
});

test('entering low memory immediately releases idle MediaPipe and workers; worker deadlines use both budgets', async () => {
  const f = fixture(), { api } = f;
  await api.segmentMulticlass({});
  let request = api.send('subject', new Float32Array([0]), [1], 0, 'cpu');
  f.workers[0].reply(); await request;
  assert.equal(f.workers[0].requests[0].threads, true);
  f.advance(59_999);
  assert.equal(f.workers[0].terminated, false);
  api.updateSettings({ lowMemoryMode: true }); await drain();
  assert.equal(f.workers[0].terminated, true);
  assert.equal(f.segments[0].closed, 1);
  request = api.send('subject', new Float32Array([0]), [1], 0, 'cpu');
  assert.equal(f.workers[1].requests[0].threads, false);
  f.workers[1].reply(); await request;
  f.advance(14_999); assert.equal(f.workers[1].terminated, false);
  f.advance(1); assert.equal(f.workers[1].terminated, true);
  api.updateSettings({ lowMemoryMode: false });
  request = api.send('subject', new Float32Array([0]), [1], 0, 'cpu');
  f.workers[2].reply(); await request;
  f.advance(60_000); assert.equal(f.workers[2].terminated, true);
});

test('an active CPU worker drains before the next inference uses the new WASM thread policy', async () => {
  const f = fixture(), { api } = f;
  for (const lowMemoryMode of [true, false]) {
    const first = api.send('subject', new Float32Array([0]), [1], 0, 'cpu');
    const old = f.workers.at(-1);
    api.updateSettings({ lowMemoryMode });
    const next = api.send('subject', new Float32Array([0]), [1], 0, 'cpu');
    assert.equal(old.terminated, false, 'active inference must finish');
    assert.equal(old.requests.filter(message => message.id).length, 1, 'new policy cannot run on the old heap');
    old.reply(); await first; await drain();
    assert.equal(old.terminated, true);
    const fresh = f.workers.at(-1);
    assert.notEqual(fresh, old);
    assert.equal(fresh.requests[0].threads, !lowMemoryMode);
    fresh.reply(); await next;
    f.advance(getMemoryProfile(lowMemoryMode).aiWorkerIdleMs);
  }
});

test('failed worker creation or transfer cannot strand a request across memory switches', async () => {
  const f = fixture(), { api } = f;
  for (const failure of ['create', 'post']) {
    f.failures[failure] = true;
    await assert.rejects(api.send('subject', new Float32Array([0]), [1], 0, 'cpu'), /worker .* failed/);
    assert.equal(api.slots.cpu.pending.size, 0);
    api.updateSettings({ lowMemoryMode: !api.getSettings().lowMemoryMode });
    const request = api.send('subject', new Float32Array([0]), [1], 0, 'cpu');
    f.workers.at(-1).reply(); await request;
    api.slots.cpu.worker.terminate(); api.slots.cpu.worker = null;
  }
});

test('memory toggles invalidate all mask sizes and old preparations, and update the cache byte budget', async () => {
  const f = fixture(), { api } = f;
  await api.refreshModels();
  const gate = deferred(); let produced = false;
  const old = api.preparedMask('p', 'subject', { width: 4096, height: 2048 }, () => gate.promise,
    async () => { produced = true; return mask(1); });
  const aborted = assert.rejects(old, error => error.name === 'AbortError');
  await api.cache.getOrCompute('cached', 'subject', () => mask(10));
  await api.cache.getOrCompute('cached', 'scene', () => ({ sky: mask(10) }));
  await api.cache.getOrCompute('cached', 'people', () => ({ masks: { person: mask(10) } }));
  api.updateSettings({ lowMemoryMode: true });
  assert.equal(api.getAiCacheStats().entries, 0);
  gate.resolve(); await aborted;
  assert.equal(produced, false);
  for (const lowMemoryMode of [true, false]) {
    api.updateSettings({ lowMemoryMode });
    const snapshot = api.snapshot({ width: 4096, height: 2048 });
    assert.deepEqual([snapshot.width, snapshot.height], lowMemoryMode ? [1024, 512] : [2048, 1024]);
    await api.cache.getOrCompute('large', 'subject', () => mask(80 * 1024 ** 2));
    assert.equal(api.cache.has('large', 'subject'), !lowMemoryMode);
  }
  api.updateSettings({ lowMemoryMode: true });
  assert.equal(api.getAiCacheStats().totalBytes, 0);
});

test('an old in-flight mask cannot reinsert its pixels after a resolution switch', async () => {
  const f = fixture(), { api } = f;
  await api.refreshModels();
  for (const lowMemoryMode of [true, false]) {
    const gate = deferred();
    const stale = api.preparedMask('in-flight', 'subject', { width: 4096, height: 2048 }, async () => {}, async snap => {
      await gate.promise;
      return { ...mask(1), width: snap.width, height: snap.height };
    });
    await drain();
    api.updateSettings({ lowMemoryMode });
    const fresh = await api.preparedMask('in-flight', 'subject', { width: 4096, height: 2048 }, async () => {},
      async snap => ({ ...mask(1), width: snap.width, height: snap.height }));
    assert.equal(fresh.width, lowMemoryMode ? 1024 : 2048);
    gate.resolve(); await stale;
    assert.equal(await api.cache.getOrCompute('in-flight', 'subject', () => { throw new Error('must retain fresh mask'); }), fresh);
    api.clearAiCache();
  }
});

test('subject masks use 1024 then restore 2048 output after toggling, without reusing old pixels', async () => {
  const f = fixture(), { api } = f;
  for (const lowMemoryMode of [true, false]) {
    api.updateSettings({ lowMemoryMode, aiGpu: false });
    const request = api.getAiMask('same-photo', { width: 4096, height: 2048 }, 'subject');
    await drain();
    const worker = f.workers.at(-1);
    worker.reply(worker.requests.find(message => message.id), new Float32Array(1024 * 1024), [1, 1, 1024, 1024]);
    const result = await request;
    assert.deepEqual([result.width, result.height], lowMemoryMode ? [1024, 512] : [2048, 1024]);
    assert.equal(result.data.length, result.width * result.height);
  }
});

test('low memory overrides automatic scene advice, preserves explicit HQ, and defeats a pending hardware probe', async () => {
  const f = fixture(), { api } = f;
  await api.refreshModels();
  await api.updateSceneAdvice();
  assert.equal(api.selectedScene(), 'scene-hq');
  const pendingAdvice = api.updateSceneAdvice();
  api.updateSettings({ lowMemoryMode: true });
  await pendingAdvice;
  assert.equal(api.selectedScene(), 'scene-lite');
  api.updateSettings({ sceneModel: 'scene-hq' });
  assert.equal(api.selectedScene(), 'scene-hq');
  api.updateSettings({ lowMemoryMode: false, sceneModel: 'auto' });
  await api.updateSceneAdvice();
  assert.equal(api.selectedScene(), 'scene-hq');
});

test('all locales provide quiet performance copy and App mounts the canvas with the hook policy', () => {
  const localeMeta = JSON.parse(readFileSync(path.join(root, 'locales/meta.json'), 'utf8'));
  for (const { code: locale } of localeMeta.locales) {
    const dict = JSON.parse(readFileSync(path.join(root, `locales/${locale}.json`), 'utf8')).ui;
    for (const key of ['groupPerformance', 'lowMemoryMode', 'lowMemoryModeDesc', 'lowMemoryModeHint']) {
      const text = dict[`settings.${key}`];
      assert.ok(text?.trim());
      assert.doesNotMatch(text, /[!！]|\p{Extended_Pictographic}|新手|小白|高级用户|高級用戶|beginner|newbie|simply|easily/iu);
    }
  }
  const app = readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(app, /\{keepEngineMounted && \(/);
  const settings = readFileSync(path.join(root, 'src/components/SettingsModal.tsx'), 'utf8');
  assert.match(settings, /memoryGB > 0 && memoryGB <= 16 && !s.lowMemoryMode/);
});
