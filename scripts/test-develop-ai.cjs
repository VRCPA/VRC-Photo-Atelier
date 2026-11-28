// Run the real Develop hook with controlled inference promises and hook effects.
// No WebGL, Worker, browser, or VRChat client is launched by these regressions.
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { aiCacheKey, createAiMaskCache } = require('../src/ai/maskCache.ts');
const { createDefaultParams } = require('../src/constants/defaults.ts');
const { createPhotoStore } = require('../src/state/photoStore.ts');
const { getMemoryProfile } = require('../src/settings/memoryProfile.ts');

const filename = path.resolve(__dirname, '../src/app/hooks/useDevelopEngine.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: filename,
}).outputText;
const PEOPLE_KINDS = ['person', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'eyebrows', 'sclera', 'iris', 'lips', 'teeth'];
const SCENE_KINDS = ['sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground'];
const aiGroupOf = kind => kind === 'subject' || kind === 'background' ? 'subject' : SCENE_KINDS.includes(kind) ? 'scene' : 'people';
const rawMask = marker => ({ width: 2, height: 2, data: new Uint8Array(4).fill(marker) });
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

/** Minimal state/ref/memo/effect lifecycle; production AI decisions stay in the hook. */
class HookHarness {
  constructor() {
    this.slots = [];
    this.mounted = true;
    this.dirty = true;
    this.react = {
      useState: initial => {
        const slot = this.slot(() => ({ value: typeof initial === 'function' ? initial() : initial }));
        slot.set ??= next => {
          if (!this.mounted) return;
          const value = typeof next === 'function' ? next(slot.value) : next;
          if (!Object.is(value, slot.value)) { slot.value = value; this.dirty = true; }
        };
        return [slot.value, slot.set];
      },
      useRef: initial => this.slot(() => ({ current: initial })),
      useMemo: (compute, deps) => {
        const slot = this.slot(() => ({}));
        if (!this.same(slot.deps, deps)) { slot.value = compute(); slot.deps = deps; }
        return slot.value;
      },
      useEffect: (effect, deps) => this.effect('passive', effect, deps),
      useLayoutEffect: (effect, deps) => this.effect('layout', effect, deps),
    };
    this.react.useCallback = (callback, deps) => this.react.useMemo(() => callback, deps);
  }
  slot(create) {
    const index = this.cursor++;
    return this.slots[index] ??= create();
  }
  same(previous, next) {
    return previous !== undefined && next !== undefined && previous.length === next.length
      && next.every((value, index) => Object.is(value, previous[index]));
  }
  effect(kind, effect, deps) {
    const slot = this.slot(() => ({ kind }));
    if (!this.same(slot.deps, deps)) {
      slot.deps = deps;
      slot.nextEffect = effect;
      this.pending[kind].push(slot);
    }
  }
  flush() {
    for (let count = 0; this.dirty; count++) {
      assert.ok(count < 50, 'hook render loop settled');
      this.dirty = false;
      this.cursor = 0;
      this.pending = { layout: [], passive: [] };
      this.output = this.render();
      this.attachRefs(this.output);
      for (const kind of ['layout', 'passive']) {
        for (const slot of this.pending[kind]) slot.cleanup?.();
        for (const slot of this.pending[kind]) slot.cleanup = slot.nextEffect();
      }
    }
    return this.output;
  }
  async settle() {
    // A task boundary drains inference .then/.catch/.finally before the next render.
    for (let count = 0; count < 3; count++) {
      await new Promise(resolve => setImmediate(resolve));
      this.flush();
    }
  }
  unmount() {
    if (!this.mounted) return;
    this.mounted = false;
    for (const kind of ['layout', 'passive']) {
      for (const slot of this.slots) if (slot.kind === kind) slot.cleanup?.();
    }
  }
}

function fixture(t, { needed = [], temporary = false, lowMemoryMode = false, width = 20, height = 10, deferImage = false } = {}) {
  const harness = new HookHarness();
  t.after(() => harness.unmount());
  const cache = createAiMaskCache({ measureSubject: value => value?.mask?.data?.byteLength ?? 0, measureScene: () => 0, measurePeople: () => 0 });
  const masks = [], tones = [], clears = [], uploads = [], faceUploads = [], updates = [], commits = [], logs = [];
  const timers = new Map();
  let timerId = 0;
  const params = createDefaultParams();
  params.testNeeded = needed;
  const photo = {
    id: 'photo', url: 'photo-v1', name: 'photo.png', width, height,
    mtime: temporary ? undefined : 1, fileSize: temporary ? undefined : 100,
    sidecarState: 'full', params,
  };
  const photoStore = createPhotoStore([photo]);
  const canvas = { width: 20, height: 10, getBoundingClientRect: () => ({}) };
  const images = [];
  let workSize;
  class Engine {
    constructor(target, options) {
      this.canvas = target; this.masks = new Map(); this.disposed = false;
      this.maxWorkDim = options.maxWorkDim; this.imageLoads = 0; this.renders = 0;
    }
    getCanvas() { return this.canvas; }
    setMaxWorkDim(dim) { this.maxWorkDim = dim; }
    getWorkSize() {
      const scale = Math.min(1, this.maxWorkDim / Math.max(width, height));
      return { w: Math.round(width * scale), h: Math.round(height * scale) };
    }
    getSourceCanvas() { return { image: this.image }; }
    setImage(image) { this.image = image; this.masks.clear(); this.imageLoads++; }
    hasAiMask(kind) { return this.masks.has(kind); }
    setAiMask(kind, raw) {
      uploads.push({ kind, raw });
      if (raw) this.masks.set(kind, raw); else this.masks.delete(kind);
    }
    setFaces(faces) { faceUploads.push(faces); }
    render() { this.renders++; }
    dispose() { this.disposed = true; }
  }
  const modules = {
    react: harness.react,
    '../../ai/optionalModels': { maskAvailable: () => true, modelInstalled: () => true },
    '../../ai/developMasks': {
      developMaskKinds: p => [...p.testNeeded],
      loadDevelopMask: (key, source, kind) => {
        const job = { ...deferred(), key, source, kind };
        masks.push(job);
        return job.promise;
      },
    },
    '../../ai/segmentation': {
      aiCacheKey, aiGroupOf, PEOPLE_KINDS, SCENE_KINDS,
      pinAiCache: key => cache.pin(key),
      clearAiCacheGroup: (key, group) => clears.push({ key, group }),
      isAiCached: () => false,
      getAiMask: (key, source, kind) => {
        const job = { ...deferred(), key, source, kind };
        tones.push(job);
        return job.promise;
      },
    },
    '../../constants/defaults': { sanitizeParams: value => value },
    '../../engine/autoTone': { computeAutoTone: () => ({ exposure: 1 }), computeVrcAuto: () => ({ params: { exposure: 2 }, night: false }) },
    '../../engine/geometry': { computeViewportView: () => undefined },
    '../../engine/imageLoader': { loadPhotoSource: url => {
      const image = { url, naturalWidth: width, naturalHeight: height };
      const job = { ...deferred(), image };
      images.push(job);
      return deferImage ? job.promise : Promise.resolve(image);
    } },
    '../../engine/WebGLEngine': { WebGLPhotoEngine: Engine },
    '../../i18n': { getLocale: () => 'en', t: key => key },
    '../../lut/lutStore': { ensureLutAssets() {} },
    '../../mcp/agent': { toJpeg() {} },
    '../../settings/settings': { getSettings: () => ({ autoStyle: 'vrc' }), MCP_TERMS_VERSION: 1 },
    '../../settings/memoryProfile': { getMemoryProfile },
    '../../platform/bridge': { vrcpa: null },
    '../../workspace/workspace': { isPhotoDirty: () => false },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, Map, Set, Uint32Array,
    require: name => { assert.ok(name in modules, `unexpected hook dependency: ${name}`); return modules[name]; },
    console: { error: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
    window: { devicePixelRatio: 1, setTimeout: callback => { timers.set(++timerId, callback); return timerId; }, clearTimeout: id => timers.delete(id) },
    requestAnimationFrame: () => ++timerId, cancelAnimationFrame() {},
  }, { filename });
  const options = {
    engineRef: { current: null }, loadedPhotoIdRef: { current: null },
    moduleMode: 'develop', workspace: 'workspace-a', currentPhoto: photo, hasPhoto: true, params, photoStore,
    optionalModels: [{ id: 'subject', revision: 1, installed: true }], showToast() {},
    setWorkSize(next) { workSize = typeof next === 'function' ? next(workSize ?? { w: 0, h: 0 }) : next; },
    stageRef: { current: null }, zoom: 1, pan: { x: 0, y: 0 }, cssW: 20, cssH: 10, viewportSize: { w: 20, h: 10 },
    lutPresets: [], bypassPreview: false, splitCompare: false, splitPos: 0.5, showClipping: false,
    showMaskOverlay: false, activeTool: 'develop', activeMaskId: null, cropMode: false,
    settings: { shadowban: { enabled: false }, mcp: { consentVersion: 0 }, sceneModel: 'auto', aiGpu: false, lowMemoryMode },
    agentCtxRef: { current: { params } }, handleUpdateParams: patch => updates.push(patch), handleCommitHistory: label => commits.push(label),
  };
  harness.render = () => module.exports.useDevelopEngine(options);
  harness.attachRefs = output => { output.glCanvasRef.current = output.keepEngineMounted ? canvas : null; };
  harness.flush();
  return {
    harness, options, photoStore, cache, masks, tones, clears, uploads, faceUploads, updates, commits, logs,
    images,
    get workSize() { return workSize; },
    get output() { return harness.output; },
    change(patch) { Object.assign(options, patch); harness.dirty = true; harness.flush(); },
    select(next) {
      photoStore.set(previous => previous.some(p => p.id === next.id)
        ? previous.map(p => p.id === next.id ? next : p) : [...previous, next]);
      this.change({ currentPhoto: next, params: next.params });
    },
    async request(kind, raw) {
      this.output.requestAi(kind);
      harness.flush();
      masks.at(-1).resolve({ raw, faces: null });
      await harness.settle();
    },
  };
}

for (const previousStatus of ['empty', 'error', 'loading']) {
  for (const version of ['mtime', 'fileSize', 'temporary-url']) {
    test(`same photo ID with new ${version} resets ${previousStatus} and computes the new source`, async t => {
      const f = fixture(t, { needed: ['sky'], temporary: version === 'temporary-url' });
      await f.harness.settle();
      const old = f.masks[0];
      assert.equal(old.key, aiCacheKey(f.options.currentPhoto));
      if (previousStatus === 'empty') old.resolve({ raw: null, faces: null });
      if (previousStatus === 'error') old.reject(new Error('old model error'));
      await f.harness.settle();
      assert.equal(f.output.aiStatus.photo.sky, previousStatus);
      const patch = version === 'mtime' ? { mtime: 2 } : version === 'fileSize' ? { fileSize: 200 } : { url: 'photo-v2' };
      const next = { ...f.options.currentPhoto, ...patch };
      f.select(next);
      await f.harness.settle();
      assert.equal(f.masks.length, 2, 'replacement is scheduled despite old empty/error/loading status');
      assert.equal(f.masks[1].key, aiCacheKey(next));
      assert.notEqual(f.masks[1].key, old.key);
      assert.equal(f.output.aiStatus.photo.sky, 'loading');
      const engine = f.output.engineRef.current;
      if (previousStatus === 'loading') {
        old.resolve({ raw: rawMask(1), faces: [{ stale: true }] });
        await f.harness.settle();
        assert.equal(engine.hasAiMask('sky'), false, 'late old pixels are not uploaded');
        assert.equal(f.output.aiStatus.photo.sky, 'loading');
      }
      const fresh = rawMask(2);
      f.masks[1].resolve({ raw: fresh, faces: null });
      await f.harness.settle();
      assert.equal(engine.masks.get('sky'), fresh);
      assert.equal(f.output.aiStatus.photo.sky, 'ready');
    });
  }
}

test('late rejected inference cannot overwrite a replacement source result', async t => {
  const f = fixture(t);
  await f.harness.settle();
  f.output.requestAi('sky');
  const old = f.masks.at(-1);
  f.select({ ...f.options.currentPhoto, mtime: 2, url: 'photo-v2' });
  await f.harness.settle();
  await f.request('sky', rawMask(2));
  old.reject(new Error('late old source failure'));
  await f.harness.settle();
  assert.equal(f.output.aiStatus.photo.sky, 'ready');
  assert.equal(f.logs.length, 0, 'stale failures do not produce current-photo error notifications');
});

test('people recompute clears only its group and ignores a replaced in-flight request', async t => {
  const f = fixture(t);
  await f.harness.settle();
  const subject = rawMask(1), sky = rawMask(2), person = rawMask(3);
  await f.request('subject', subject);
  await f.request('sky', sky);
  await f.request('vegetation', null);
  await f.request('person', person);
  f.output.requestAi('hair');
  f.harness.flush();
  const staleHair = f.masks.at(-1);
  const startUploads = f.uploads.length;
  f.output.recomputeAi('person');
  f.harness.flush();
  assert.deepEqual(f.clears, [{ key: aiCacheKey(f.options.currentPhoto), group: 'people' }]);
  assert.deepEqual(f.uploads.slice(startUploads).map(call => call.kind).sort(), [...PEOPLE_KINDS].sort());
  assert.ok(f.uploads.slice(startUploads).every(call => call.raw === null));
  assert.deepEqual(plain(f.output.aiStatus.photo), { subject: 'ready', sky: 'ready', vegetation: 'empty', person: 'loading' });
  assert.equal(f.output.engineRef.current.masks.get('subject'), subject);
  assert.equal(f.output.engineRef.current.masks.get('sky'), sky);
  assert.equal(f.faceUploads.at(-1).length, 0);
  staleHair.resolve({ raw: rawMask(4), faces: [{ stale: true }] });
  await f.harness.settle();
  assert.equal(f.output.engineRef.current.hasAiMask('hair'), false);
  assert.equal(f.output.aiStatus.photo.hair, undefined);
  const fresh = rawMask(5);
  f.masks.at(-1).resolve({ raw: fresh, faces: [] });
  await f.harness.settle();
  assert.equal(f.output.engineRef.current.masks.get('person'), fresh);
  assert.equal(f.output.aiStatus.photo.person, 'ready');
});

test('workspace transition clears statuses and detaches pending old-workspace jobs', async t => {
  const f = fixture(t);
  await f.harness.settle();
  await f.request('subject', rawMask(1));
  f.output.requestAi('sky');
  const old = f.masks.at(-1);
  f.change({ workspace: 'workspace-b' });
  await f.harness.settle();
  assert.deepEqual(plain(f.output.aiStatus), {});
  old.resolve({ raw: rawMask(2), faces: null });
  await f.harness.settle();
  assert.deepEqual(plain(f.output.aiStatus), {});
  assert.equal(f.output.engineRef.current.hasAiMask('sky'), false);
});

test('deleted photos lose status and pending results cannot recreate their entries', async t => {
  const f = fixture(t);
  await f.harness.settle();
  await f.request('subject', rawMask(1));
  f.output.requestAi('sky');
  const old = f.masks.at(-1);
  f.photoStore.set([]);
  f.harness.flush();
  assert.deepEqual(plain(f.output.aiStatus), {});
  const submitted = f.masks.length;
  f.output.requestAi('subject');
  f.output.recomputeAi('subject');
  await f.output.handleAutoTone();
  assert.equal(f.masks.length, submitted, 'deleted photos cannot start new inference before selection updates');
  assert.equal(f.tones.length, 0);
  old.resolve({ raw: rawMask(2), faces: null });
  await f.harness.settle();
  assert.deepEqual(plain(f.output.aiStatus), {});
  f.change({ hasPhoto: false });
  assert.equal(f.cache.stats().pinnedKeys, 0);
});

test('changing model revision clears status and textures and rejects the old job', async t => {
  const f = fixture(t);
  await f.harness.settle();
  await f.request('subject', rawMask(1));
  f.output.requestAi('sky');
  const old = f.masks.at(-1);
  f.change({ optionalModels: [{ id: 'subject', installed: true, revision: 2 }] });
  await f.harness.settle();
  assert.deepEqual(plain(f.output.aiStatus), {});
  assert.equal(f.output.engineRef.current.masks.size, 0);
  old.resolve({ raw: rawMask(2), faces: null });
  await f.harness.settle();
  assert.deepEqual(plain(f.output.aiStatus), {});
  assert.equal(f.output.engineRef.current.masks.size, 0);
});

for (const setting of ['aiGpu', 'sceneModel', 'lowMemoryMode']) {
  test(`changing ${setting} reschedules scene masks and detaches old inference`, async t => {
    const f = fixture(t, { needed: ['sky', 'vegetation'] });
    await f.harness.settle();
    const stale = f.masks.find(job => job.kind === 'vegetation');
    f.masks.find(job => job.kind === 'sky').resolve({ raw: rawMask(1), faces: null });
    await f.harness.settle();
    const value = setting === 'sceneModel' ? 'scene-hq' : true;
    f.change({ settings: { ...f.options.settings, [setting]: value } });
    await f.harness.settle();
    assert.equal(f.output.engineRef.current.hasAiMask('sky'), false);
    assert.equal(f.output.aiStatus.photo.sky, 'loading');
    assert.equal(f.masks.length, 4);
    stale.resolve({ raw: rawMask(2), faces: null });
    await f.harness.settle();
    assert.equal(f.output.engineRef.current.hasAiMask('vegetation'), false);
    assert.equal(f.output.aiStatus.photo.vegetation, 'loading');
  });
}

test('selection and unmount release only the Develop pin while preserving another consumer', async t => {
  const f = fixture(t);
  await f.harness.settle();
  assert.equal(f.cache.stats().pinnedKeys, 1);
  const releaseExport = f.cache.pin(aiCacheKey(f.options.currentPhoto));
  f.select({ ...f.options.currentPhoto, id: 'other', url: 'other-v1' });
  await f.harness.settle();
  assert.equal(f.cache.stats().pinnedKeys, 2, 'old export and new Develop pins both remain');
  releaseExport();
  assert.equal(f.cache.stats().pinnedKeys, 1);
  const engine = f.output.engineRef.current;
  f.harness.unmount();
  assert.equal(f.cache.stats().pinnedKeys, 0);
  assert.equal(engine.disposed, true);
  f.harness.unmount();
  assert.equal(f.cache.stats().pinnedKeys, 0);
});

for (const transition of ['source', 'workspace', 'model', 'recompute', 'delete', 'aiGpu', 'lowMemoryMode']) {
  test(`late auto-tone mask cannot change params after ${transition} changes`, async t => {
    const f = fixture(t);
    await f.harness.settle();
    const tone = f.output.handleAutoTone();
    const old = f.tones.at(-1);
    assert.equal(old.key, aiCacheKey(f.options.currentPhoto));
    if (transition === 'source') f.select({ ...f.options.currentPhoto, mtime: 2, url: 'photo-v2' });
    if (transition === 'workspace') f.change({ workspace: 'workspace-b' });
    if (transition === 'model') f.change({ optionalModels: [{ id: 'subject', installed: true, revision: 2 }] });
    if (transition === 'recompute') f.output.recomputeAi('subject');
    if (transition === 'delete') f.photoStore.set([]);
    if (transition === 'aiGpu') f.change({ settings: { ...f.options.settings, aiGpu: true } });
    if (transition === 'lowMemoryMode') f.change({ settings: { ...f.options.settings, lowMemoryMode: true } });
    await f.harness.settle();
    old.resolve(rawMask(1));
    await tone;
    await f.harness.settle();
    assert.deepEqual(f.updates, []);
    assert.deepEqual(f.commits, []);
    assert.equal(f.output.engineRef.current.hasAiMask('subject'), false);
  });
}

test('auto-tone for the current version applies params and installs the matching subject', async t => {
  const f = fixture(t);
  await f.harness.settle();
  const tone = f.output.handleAutoTone();
  const subject = rawMask(1);
  f.tones[0].resolve(subject);
  await tone;
  await f.harness.settle();
  assert.deepEqual(f.updates, [{ exposure: 2 }]);
  assert.deepEqual(f.commits, ['hist.autoVrc']);
  assert.equal(f.output.engineRef.current.masks.get('subject'), subject);
  assert.equal(f.output.aiStatus.photo.subject, 'ready');
});

test('live memory toggles re-upload the same decoded image at the new work size and redraw', async t => {
  const f = fixture(t, { width: 6000, height: 4000, deferImage: true });
  const image = f.images[0].image;
  f.images[0].resolve(image);
  await f.harness.settle();
  const engine = f.output.engineRef.current;
  assert.equal(engine.maxWorkDim, 10240);
  assert.deepEqual(f.workSize, { w: 6000, h: 4000 });
  for (const lowMemoryMode of [true, false]) {
    const loads = engine.imageLoads, renders = engine.renders;
    f.change({ settings: { ...f.options.settings, lowMemoryMode } });
    f.images.at(-1).resolve(image);
    await f.harness.settle();
    assert.equal(f.output.engineRef.current, engine);
    assert.equal(engine.maxWorkDim, lowMemoryMode ? 2560 : 10240);
    assert.equal(engine.imageLoads, loads + 1, 'same image object must still be uploaded at the new size');
    assert.ok(engine.renders > renders);
    assert.deepEqual(f.workSize, lowMemoryMode ? { w: 2560, h: 1707 } : { w: 6000, h: 4000 });
    assert.equal(f.options.currentPhoto.width, 6000, 'original dimensions remain available for export');
  }
});

for (const moduleMode of ['library', 'more', 'livecam']) {
  test(`low memory releases the engine and pin on entering ${moduleMode}, then rebuilds and resumes AI`, async t => {
    const f = fixture(t, { needed: ['sky'], lowMemoryMode: true });
    await f.harness.settle();
    const engine = f.output.engineRef.current;
    const stale = f.masks[0];
    const releaseExport = f.cache.pin(aiCacheKey(f.options.currentPhoto));
    f.change({ moduleMode });
    assert.equal(engine.disposed, true);
    assert.equal(f.output.engineRef.current, null);
    assert.equal(f.output.glCanvasRef.current, null);
    assert.equal(f.output.loadedPhotoId, null);
    assert.equal(f.output.aiStatus.photo, undefined);
    assert.equal(f.cache.stats().pinnedKeys, 1, 'export pin remains independent');
    releaseExport();
    assert.equal(f.cache.stats().pinnedKeys, 0);
    stale.resolve({ raw: rawMask(1), faces: null });
    await f.harness.settle();
    f.change({ moduleMode: 'develop' });
    await f.harness.settle();
    const rebuilt = f.output.engineRef.current;
    assert.ok(rebuilt && rebuilt !== engine);
    assert.equal(rebuilt.disposed, false);
    assert.equal(rebuilt.maxWorkDim, 2560);
    assert.equal(f.output.loadedPhotoId, 'photo');
    assert.equal(f.output.aiStatus.photo.sky, 'loading');
    assert.equal(f.masks.length, 2);
    f.masks[1].resolve({ raw: rawMask(2), faces: null });
    await f.harness.settle();
    assert.equal(f.output.aiStatus.photo.sky, 'ready');
    assert.ok(rebuilt.renders > 0);
  });
}

test('normal mode retains the engine across modules; toggling low memory outside Develop releases it', async t => {
  const f = fixture(t);
  await f.harness.settle();
  const engine = f.output.engineRef.current;
  f.change({ moduleMode: 'library' });
  assert.equal(f.output.engineRef.current, engine);
  assert.equal(engine.disposed, false);
  assert.equal(f.cache.stats().pinnedKeys, 1);
  f.change({ settings: { ...f.options.settings, lowMemoryMode: true } });
  assert.equal(engine.disposed, true);
  assert.equal(f.output.keepEngineMounted, false);
  f.change({ settings: { ...f.options.settings, lowMemoryMode: false } });
  f.change({ moduleMode: 'develop' });
  await f.harness.settle();
  assert.equal(f.output.engineRef.current.maxWorkDim, 10240);
  assert.equal(f.output.loadedPhotoId, 'photo');
});

test('leaving Develop during decoding cannot recreate the low-memory engine in the background', async t => {
  const f = fixture(t, { lowMemoryMode: true, deferImage: true });
  f.change({ moduleMode: 'library' });
  f.images[0].resolve(f.images[0].image);
  await f.harness.settle();
  assert.equal(f.output.engineRef.current, null);
  f.change({ moduleMode: 'develop' });
  f.images.at(-1).resolve(f.images.at(-1).image);
  await f.harness.settle();
  assert.equal(f.output.loadedPhotoId, 'photo');
});

for (const outcome of ['done', 'canceled', 'failed']) {
  test(`export suspension releases Develop only, ignores stale AI, then restores preview after ${outcome}`, async t => {
    const f = fixture(t, { needed: ['sky'], lowMemoryMode: true });
    await f.harness.settle();
    const engine = f.output.engineRef.current, stale = f.masks[0];
    const key = aiCacheKey(f.options.currentPhoto);
    const releaseExport = f.cache.pin(key);
    await f.cache.getOrCompute(key, 'subject', () => ({ mask: rawMask(3) }));
    f.cache.setMaxBytes(0);
    f.change({ suspendEngine: true });
    await f.harness.settle();
    assert.equal(engine.disposed, true);
    assert.equal(f.output.engineRef.current, null);
    assert.equal(f.output.glCanvasRef.current, null);
    assert.equal(f.output.loadedPhotoId, null);
    assert.equal(f.cache.stats().pinnedKeys, 1);
    assert.ok(f.cache.has(key, 'subject'), 'export pin protects cached AI through preview release');
    const imageLoads = f.images.length;
    f.change({ currentPhoto: { ...f.options.currentPhoto, url: 'changed-during-export' } });
    stale.resolve({ raw: rawMask(1), faces: null });
    await f.harness.settle();
    assert.equal(f.images.length, imageLoads, 'suspended selection cannot decode a new preview');
    assert.equal(f.output.engineRef.current, null);
    assert.equal(f.output.aiStatus.photo, undefined);
    releaseExport();
    f.change({ suspendEngine: false });
    await f.harness.settle();
    const rebuilt = f.output.engineRef.current;
    assert.ok(rebuilt && rebuilt !== engine && !rebuilt.disposed);
    assert.equal(f.output.loadedPhotoId, 'photo');
    assert.equal(rebuilt.image.url, 'changed-during-export');
    f.masks.at(-1).resolve({ raw: rawMask(2), faces: null });
    await f.harness.settle();
    assert.ok(rebuilt.renders > 0);
    assert.equal(f.output.aiStatus.photo.sky, 'ready');
  });
}

test('suspending during decode cancels stale loads; finishing outside Develop keeps the engine released', async t => {
  const f = fixture(t, { lowMemoryMode: true, deferImage: true });
  f.change({ suspendEngine: true });
  f.images[0].resolve(f.images[0].image);
  await f.harness.settle();
  assert.equal(f.output.engineRef.current, null);
  f.change({ moduleMode: 'library', suspendEngine: false });
  await f.harness.settle();
  assert.equal(f.output.engineRef.current, null);
  f.change({ moduleMode: 'develop' });
  f.images.at(-1).resolve(f.images.at(-1).image);
  await f.harness.settle();
  assert.equal(f.output.loadedPhotoId, 'photo');
});
