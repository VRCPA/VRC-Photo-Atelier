require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');
const { getMemoryProfile } = require('../src/settings/memoryProfile.ts');

function loadTs(file, modules, globals = {}) {
  const filename = path.resolve(file);
  const module = { exports: {} };
  const { outputText } = ts.transpileModule(
    fs.readFileSync(filename, 'utf8').replace(/\bimport\.meta\.url\b/g, JSON.stringify('file:///mock/segmentation.ts')),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: filename,
    },
  );
  vm.runInNewContext(
    outputText,
    {
      module,
      exports: module.exports,
      require: (name) => {
        if (name in modules) return modules[name];
        throw new Error(`Unexpected dependency in test: ${name}`);
      },
      console: { info() {}, warn() {}, error() {} },
      ...globals,
    },
    { filename },
  );
  return module.exports;
}

function createFixture({ runImpl, lowMemoryMode = false, aiGpu = true } = {}) {
  const settings = { lowMemoryMode, aiGpu, sceneModel: 'auto' };
  const listeners = [];
  const calls = [];
  const resets = [];
  const aiOrt = {
    async run(req) {
      calls.push({ ...req });
      return runImpl(req);
    },
    async reset(slot) {
      resets.push(slot ?? 'all');
    },
  };

  const gpuSupport = loadTs(
    'src/ai/gpuSupport.ts',
    {
      react: {},
      '../platform/bridge': { vrcpa: { aiOrt } },
      './hardwareAdvisor': { adviseSceneModel: () => ({ recommendedSceneTier: 'hq' }) },
    },
    { navigator: {} },
  );

  const segmentation = loadTs('src/ai/segmentation.ts', {
    './optionalModels': {
      ensureModels: async () => {},
      modelInstalled: () => true,
      requireMask: async () => {},
      activeSceneModel: () => null,
      activeFaceParseModel: () => null,
      modelPrefersGpu: (id) => id === 'subject' || id === 'scene-hq',
      modelsInSlot: () => [],
    },
    '../platform/bridge': { vrcpa: { isDesktop: true, aiOrt } },
    './faceGeometryMasks': {
      buildFaceGeometryMasks: () => ({}),
      measureFaceBox: () => null,
    },
    '../i18n': { t: (k, vars) => (vars ? `${k}:${JSON.stringify(vars)}` : k) },
    '../settings/settings': {
      getSettings: () => settings,
      subscribeSettings: (fn) => listeners.push(fn),
    },
    '../settings/memoryProfile': { getMemoryProfile },
    './hardwareAdvisor': { adviseSceneModel: () => ({ recommendedSceneTier: 'hq' }) },
    './gpuSupport': gpuSupport,
    './maskCache': {
      aiCacheKey: (p) => p,
      createAiMaskCache: () => ({
        pin() {},
        stats() { return {}; },
        has: () => false,
        getOrCompute: (_k, _g, fn) => fn(),
        clear() {},
        clearGroup() {},
        invalidateGroups() {},
        setMaxBytes() {},
      }),
    },
  }, {
    document: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext() {
          return {
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
            drawImage() {},
            createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
            putImageData() {},
            getImageData(_x, _y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
          };
        },
      }),
    },
  });

  return {
    gpuSupport,
    segmentation,
    calls,
    resets,
    updateSettings(patch) {
      Object.assign(settings, patch);
      for (const fn of listeners) fn();
    },
  };
}

test('webGpuAvailable returns true when native vrcpa.aiOrt bridge is present even without navigator.gpu', async () => {
  const f = createFixture({
    runImpl: async () => ({ data: new Float32Array([1, 2, 3]), dims: [1, 3], ms: { load: 5, run: 2 } }),
  });
  assert.equal(await f.gpuSupport.webGpuAvailable(), true);
});

test('runModel routes censor/rating through native aiOrt on CPU and retries single-threaded once after worker crash', async () => {
  let attempt = 0;
  const f = createFixture({
    runImpl: async (req) => {
      attempt++;
      if (attempt === 1) throw new Error('worker-crash: worker closed stdout unexpectedly');
      return { data: new Float32Array([0.9, 0.05, 0.05]), dims: [1, 3], ms: { load: 12, run: 4 } };
    },
  });

  const input = new Float32Array(3 * 4 * 4);
  const res = await f.segmentation.runModel('rating', 'aicheck', input, [1, 3, 4, 4]);
  assert.deepEqual(res.dims, [1, 3]);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].preferGpu, false);
  assert.equal(f.calls[0].threads, true);
  assert.equal(f.calls[1].preferGpu, false);
  assert.equal(f.calls[1].threads, false, 'CPU crash retry must force single-threaded mode');
});

test('disabling aiGpu and clearing AI cache trigger native aiOrt.reset', () => {
  const f = createFixture({
    runImpl: async () => ({ data: new Float32Array([1]), dims: [1], ms: { load: 0, run: 1 } }),
  });
  f.updateSettings({ aiGpu: false });
  assert.ok(f.resets.includes('gpu'));
  f.segmentation.clearAiCache();
  assert.ok(f.resets.includes('all'));
});

test('lowMemoryMode forces single-threaded CPU execution over native aiOrt', async () => {
  const f = createFixture({
    lowMemoryMode: true,
    runImpl: async () => ({ data: new Float32Array([0.1, 0.2, 0.7]), dims: [1, 3], ms: { load: 1, run: 2 } }),
  });
  await f.segmentation.runModel('rating', 'aicheck', new Float32Array(12), [1, 3, 2, 2]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].preferGpu, false);
  assert.equal(f.calls[0].threads, false);
});

test('subject GPU failure falls back to CPU immediately and remembers gpuFailed until aiGpu re-enabled', async () => {
  const f = createFixture({
    runImpl: async (req) => {
      if (req.preferGpu) throw new Error('DirectML model load failed: mock OOM');
      return { data: new Float32Array(1024 * 1024).fill(0.5), dims: [1, 1, 1024, 1024], ms: { load: 20, run: 15 } };
    },
  });
  const canvas = { width: 64, height: 64 };
  const mask1 = await f.segmentation.getAiMask('photo-1', canvas, 'subject');
  assert.equal(mask1.width, 64);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].preferGpu, true);
  assert.equal(f.calls[1].preferGpu, false);

  // Subsequent call skips GPU directly because subject is in gpuFailed
  await f.segmentation.getAiMask('photo-2', canvas, 'subject');
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].preferGpu, false);

  // Toggling aiGpu off then on gives GPU another chance
  f.updateSettings({ aiGpu: false });
  f.updateSettings({ aiGpu: true });
  await f.segmentation.getAiMask('photo-3', canvas, 'subject');
  assert.equal(f.calls[3].preferGpu, true);
  assert.equal(f.calls[4].preferGpu, false);
});
