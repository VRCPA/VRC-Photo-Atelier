// Exercise real runtime consumers with offline photos, controlled hooks and timers.
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');
const { getMemoryProfile } = require('../src/settings/memoryProfile.ts');
const { createDefaultParams } = require('../src/constants/defaults.ts');

function loadTs(file, modules, globals = {}) {
  const filename = path.resolve(file), module = { exports: {} };
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: filename,
  });
  vm.runInNewContext(outputText, { module, exports: module.exports,
    require: name => { assert.ok(name in modules, `unexpected dependency: ${name}`); return modules[name]; },
    ...globals,
  }, { filename });
  return module.exports;
}
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const drain = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };

function hydrationFixture(lowMemoryMode, gate) {
  const settings = { lowMemoryMode }, calls = [], effects = [], idle = new Map();
  const photos = ['left', 'selected', 'right'].map(id => ({ id }));
  const api = loadTs('src/app/hooks/useWorkspaceSession.ts', {
    react: { useRef: current => ({ current }), useState: initial => [initial, () => {}],
      useCallback: fn => fn, useEffect: effect => effects.push(effect) },
    '../../guide/store': {}, '../../ai/segmentation': {}, '../../i18n': {},
    '../../settings/settings': { getSettings: () => settings },
    '../../settings/memoryProfile': { getMemoryProfile }, '../../state/photoStore': {},
    '../../platform/bridge': { vrcpa: null }, '../../workspace/metaPatches': {},
    '../../workspace/lastPhoto': {},
    '../../workspace/workspace': { createPhotoHydrator: () => ({ ensureHydrated: async (id, background) => {
      calls.push({ id, background: Boolean(background) });
      if (id === 'selected' && gate) await gate.promise;
      return photos.find(photo => photo.id === id);
    } }) },
  }, { window: { requestIdleCallback: fn => { idle.set(1, fn); return 1; }, cancelIdleCallback: id => idle.delete(id) } });
  api.useWorkspaceHydration({ currentPhoto: photos[1], hasPhoto: true, showToast() {}, photoStore: { get: () => photos } });
  const cleanups = effects.map(effect => effect());
  return { settings, calls, idle, cleanup: () => cleanups.forEach(fn => fn?.()) };
}

test('low-memory hydration reads only the selected photo; normal mode hydrates both neighbors at idle', async () => {
  for (const low of [true, false]) {
    const f = hydrationFixture(low);
    await drain();
    assert.deepEqual(f.calls, [{ id: 'selected', background: false }]);
    assert.equal(f.idle.size, low ? 0 : 1);
    for (const fn of f.idle.values()) fn();
    await drain();
    assert.deepEqual(f.calls.map(call => call.id), low ? ['selected'] : ['selected', 'left', 'right']);
    assert.ok(f.calls.slice(1).every(call => call.background));
    f.cleanup();
  }
});

test('switching while current hydration or an idle callback is pending suppresses neighbor reads', async () => {
  const gate = deferred(), loading = hydrationFixture(false, gate);
  loading.settings.lowMemoryMode = true;
  gate.resolve(); await drain();
  assert.equal(loading.idle.size, 0);
  assert.equal(loading.calls.length, 1);
  loading.cleanup();
  const queued = hydrationFixture(false);
  await drain();
  queued.settings.lowMemoryMode = true;
  for (const fn of queued.idle.values()) fn();
  assert.equal(queued.calls.length, 1);
  queued.cleanup();
  const canceled = hydrationFixture(false);
  await drain(); canceled.cleanup();
  assert.equal(canceled.idle.size, 0);
});

function borderFixture(lowMemoryMode = false) {
  const settings = { lowMemoryMode }, listeners = [], timers = new Map(), engines = [], renders = [];
  const controls = {};
  let timerId = 0;
  class Canvas {
    constructor() { this.width = 1600; this.height = 800; }
    getContext() { return { drawImage() {} }; }
  }
  class Image { constructor() { this.naturalWidth = 8000; this.naturalHeight = 4000; } }
  class Engine {
    constructor(canvas, options) { this.canvas = canvas; this.options = options; this.disposed = 0; engines.push(this); }
    dispose() { this.disposed++; }
  }
  const api = loadTs('src/borders/photoSource.ts', {
    '../ai/developMasks': { rawDevelopMaskKinds: p => p.testAi ? ['subject'] : [] },
    '../ai/optionalModels': { ensureModels: async () => {}, maskAvailable: () => true },
    '../ai/segmentation': { aiCacheKey: p => p.id, isAiCached: () => false },
    '../pipeline/editedPhoto': {
      loadEditedPhoto: async photo => ({ photo, original: new Image(), edited: photo.edited !== false,
        size: { w: 8000, h: 4000 }, paramsJson: JSON.stringify(photo.params) }),
      renderEditedPhoto: async (engine, input, maxSide, signal, opts) => {
        const call = { engine, input, maxSide, signal, opts }; renders.push(call);
        if (input.photo.params.testAi && !opts?.skipAiMasks) await controls.upgrade?.(call);
        signal?.throwIfAborted();
        const canvas = new Canvas();
        if (!maxSide) { canvas.width = 8000; canvas.height = 4000; }
        return { canvas, size: input.size };
      },
    },
    '../engine/WebGLEngine': { WebGLPhotoEngine: Engine }, '../export/canvasEncode': {},
    '../settings/settings': { getSettings: () => settings, subscribeSettings: fn => listeners.push(fn) },
    '../settings/memoryProfile': { getMemoryProfile }, '../workspace/workspace': { isPhotoDirty: () => false },
    './batch': {}, './draw/shapes': { hashSeed: value => value }, './render': {},
  }, {
    HTMLCanvasElement: Canvas, HTMLImageElement: Image, document: { createElement: () => new Canvas() },
    window: { addEventListener() {} },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: id => timers.delete(id),
  });
  return { api, engines, renders, timers, controls,
    photo: (id, testAi = false) => ({ id, url: id, mtime: 1, params: { ...createDefaultParams(), testAi } }),
    toggle: low => { settings.lowMemoryMode = low; listeners.forEach(fn => fn()); },
  };
}
const released = handle => {
  assert.equal(handle.preview.width, 0);
  assert.equal(handle.preview.height, 0);
  assert.equal(handle.thumb.width, 0);
  assert.equal(handle.thumb.height, 0);
};

test('border cache obeys LRU 3→1 immediately, releases evicted canvases and idle engines, and restores normal budgets', async () => {
  const f = borderFixture(), handles = [];
  for (const id of ['a', 'b', 'c']) handles.push(await f.api.loadBorderPreview(f.photo(id)));
  assert.equal(f.engines.length, 1, 'preview engine is reused');
  assert.equal([...f.timers.values()][0].ms, 30000);
  assert.equal(await f.api.loadBorderPreview(f.photo('a')), handles[0], 'touch a to make it most recent');
  f.toggle(true);
  released(handles[1]); released(handles[2]);
  assert.ok(handles[0].thumb.width > 0);
  assert.equal(f.engines[0].disposed, 1);
  assert.equal(f.timers.size, 0);
  const next = await f.api.loadBorderPreview(f.photo('next'));
  released(handles[0]);
  assert.equal(await f.api.loadBorderPreview(f.photo('next')), next);
  assert.equal([...f.timers.values()][0].ms, 5000);
  const timeout = [...f.timers.values()][0]; f.timers.clear(); timeout.fn();
  assert.equal(f.engines.at(-1).disposed, 1);
  await f.api.loadBorderPreview(f.photo('rebuilt'));
  assert.equal(f.engines.length, 3);
  f.toggle(false);
  const restored = [];
  for (const id of ['normal-a', 'normal-b', 'normal-c']) restored.push(await f.api.loadBorderPreview(f.photo(id)));
  assert.ok(restored.every(handle => handle.thumb.width > 0));
  assert.equal([...f.timers.values()][0].ms, 30000);
  f.api.releaseBorderPreviewEngine();
});

test('border shrink protects an active AI upgrade until settlement, then trims without delivering released handles', async () => {
  for (const fails of [false, true]) {
    const f = borderFixture(), gate = deferred(), updates = [];
    f.controls.upgrade = () => gate.promise;
    const upgrading = await f.api.loadBorderPreview(f.photo('ai', true), undefined, { onUpgrade: next => updates.push(next) });
    await drain();
    const busyEngine = f.engines[0];
    const current = await f.api.loadBorderPreview(f.photo('current'));
    f.toggle(true);
    assert.ok(upgrading.preview.width > 0, 'busy entry must survive the initial shrink');
    assert.equal(busyEngine.disposed, 0, 'active engine cannot be disposed mid-render');
    if (fails) gate.reject(new Error('fixture upgrade failure')); else gate.resolve();
    await drain();
    released(upgrading);
    assert.ok(current.thumb.width > 0);
    assert.equal(await f.api.loadBorderPreview(f.photo('current')), current);
    assert.deepEqual(updates, [null]);
    assert.equal([...f.timers.values()][0].ms, 5000, 'returning busy engine uses the latest budget');
    f.api.releaseBorderPreviewEngine();
  }
});

test('low-memory border full export still uses an uncapped engine and original dimensions', async () => {
  const f = borderFixture(true);
  const full = await f.api.loadBorderFull(f.photo('full'));
  assert.equal(f.engines[0].options, undefined);
  assert.equal(f.renders[0].maxSide, undefined);
  assert.deepEqual([full.w, full.h, full.image.width, full.image.height], [8000, 4000, 8000, 4000]);
  assert.equal(f.engines[0].disposed, 1);
  full.release();
  assert.equal(full.image.width, 0);
});

test('main-process budgets match MemoryProfile and settings IPC synchronizes accepted changes', () => {
  const main = fs.readFileSync('electron/main.cjs', 'utf8');
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync('electron/thumbnails.cjs', 'utf8'), {
    module, require: name => name === 'electron' ? {} : name === './thumb-disk-cache.cjs' ? {} : require(name),
  });
  const { getThumbnailMemoryPolicy } = module.exports;
  for (const low of [false, true]) {
    const profile = getMemoryProfile(low), policy = getThumbnailMemoryPolicy(low);
    assert.deepEqual([policy.concurrency, policy.cacheLimitBytes, policy.workerIdleMs, policy.destroyAllOnIdle],
      [profile.thumbnailConcurrency, profile.thumbnailCacheBytes, profile.thumbnailWorkerIdleMs, profile.thumbnailDestroyAllOnIdle]);
    assert.ok(Object.isFrozen(policy));
  }
  const config = { settings: null }, calls = [], handlers = new Map();
  const syncMemoryMode = vm.runInNewContext(`(${main.match(/function syncMemoryMode\(\) \{[\s\S]*?\n\}/)[0]})`, {
    config, getThumbnailMemoryPolicy, thumbnails: { setMemoryPolicy: policy => calls.push(policy) },
  });
  const ipcModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync('electron/ipc/settings.cjs', 'utf8'), {
    module: ipcModule, require: name => name === 'electron' ? {} : name === '../shadowban.cjs' ? {} : require(name),
  });
  ipcModule.exports.registerSettingsIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    getConfig: () => config, saveConfig() {}, syncMcp() {}, syncMemoryMode,
  });
  const set = handlers.get('settings:set');
  for (const value of [true, false, 'true', undefined]) {
    set(null, { lowMemoryMode: value });
    assert.equal(calls.at(-1), getThumbnailMemoryPolicy(value === true));
  }
  const count = calls.length;
  set(null, null); set(null, { huge: 'x'.repeat(65536) });
  assert.equal(calls.length, count, 'invalid/oversized settings do not alter policy');
  assert.match(main, /loadConfig\(\);\s*syncMemoryMode\(\);/);
  assert.match(main, /syncMcp,\s*syncMemoryMode,/);
});
