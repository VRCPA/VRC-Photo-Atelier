// Exercise the real export hook and task runner with controlled offline I/O.
// These regressions launch no browser, WebGL context, Worker or VRChat client.
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { aiCacheKey, createAiMaskCache } = require('../src/ai/maskCache.ts');
const { createDefaultParams } = require('../src/constants/defaults.ts');
const { createExportTaskRunner } = require('../src/export/exportTask.ts');
const exportUtils = require('../src/export/exportUtils.ts');
const { getMemoryProfile } = require('../src/settings/memoryProfile.ts');

const filename = path.resolve(__dirname, '../src/app/hooks/useExportActions.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: filename,
}).outputText;
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

class HookHarness {
  constructor() {
    this.slots = [];
    this.mounted = true;
    this.dirty = true;
    this.react = {
      useRef: value => this.slot(() => ({ current: value })),
      useState: initial => {
        const slot = this.slot(() => ({ value: typeof initial === 'function' ? initial() : initial }));
        slot.set ??= value => {
          if (!this.mounted) return;
          const next = typeof value === 'function' ? value(slot.value) : value;
          if (!Object.is(next, slot.value)) { slot.value = next; this.dirty = true; }
        };
        return [slot.value, slot.set];
      },
      useEffect: (effect, deps) => {
        const slot = this.slot(() => ({ effect: true }));
        if (!slot.deps || deps.length !== slot.deps.length || deps.some((value, index) => !Object.is(value, slot.deps[index]))) {
          slot.deps = deps;
          this.pending.push(() => { slot.cleanup?.(); slot.cleanup = effect(); });
        }
      },
    };
  }
  slot(create) { return this.slots[this.cursor++] ??= create(); }
  flush() {
    for (let count = 0; this.dirty; count++) {
      assert.ok(count < 20, 'export hook render loop settled');
      this.dirty = false;
      this.cursor = 0;
      this.pending = [];
      this.output = this.render();
      for (const effect of this.pending) effect();
    }
    return this.output;
  }
  async settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => setImmediate(resolve));
      this.flush();
    }
  }
  unmount() {
    if (!this.mounted) return;
    this.mounted = false;
    for (const slot of this.slots) if (slot.effect) slot.cleanup?.();
  }
}

function fixture(t, { count = 1, lowMemoryMode = false } = {}) {
  const harness = new HookHarness();
  t.after(() => harness.unmount());
  const cache = createAiMaskCache({ measureSubject: () => 0, measureScene: () => 0, measurePeople: () => 0 });
  const prepares = [], renders = [], comparisons = [], encodes = [], writes = [], videos = [];
  const canvases = [], engines = [], toasts = [], settingsUpdates = [], pins = [], logs = [];
  const controls = {};
  const settings = { lowMemoryMode, export: {
    location: 'custom', customDir: '/original', useSubfolder: true, subfolder: 'exports', conflict: 'rename',
    naming: 'custom', suffix: '_edit', customText: 'original', startNumber: 23, format: 'png', quality: 92,
    resizeEnabled: false, resizeMode: 'long', resizeValue: 4096, dontEnlarge: true,
    watermarkEnabled: false, watermarkText: '{world}', watermarkPos: 'bottom-right', watermarkSize: 2,
    watermarkOpacity: 50, afterExport: 'reveal', maxFileMB: 0,
  } };
  const opts = { ...settings.export };
  const params = createDefaultParams();
  params.exposure = 0.5;
  const photo = {
    id: 'photo-a', url: 'source-a', name: 'a.png', width: 12, height: 6, mtime: 1, fileSize: 10,
    params, vrc: { world: 'original-world', author: 'original-author', takenAt: 1 },
  };
  const makeCanvas = (width = 12, height = 6) => {
    const canvas = { width, height, getContext: () => null };
    canvases.push(canvas);
    return canvas;
  };
  const makeBlob = () => ({
    size: 4,
    arrayBuffer: async () => {
      const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
      if (controls.buffer) await controls.buffer();
      return bytes;
    },
  });
  class Engine {
    constructor() { this.disposed = 0; engines.push(this); }
    async renderFullAsync(p, options, hooks) {
      renders.push({ engine: this, params: p, options, hooks });
      hooks?.onProgress?.(1, 2);
      if (controls.render) await controls.render(hooks);
      hooks?.onProgress?.(2, 2);
      return { width: 12, height: 6 };
    }
    dispose() { this.disposed++; }
  }
  const modules = {
    react: harness.react,
    'react-dom': { flushSync: fn => {
      assert.equal(cache.stats().pinnedKeys, 1, 'export pin is established before suspension');
      fn();
      harness.flush();
      assert.equal(harness.output.exportTask.status, 'running');
      controls.suspend?.();
    } },
    '../../ai/segmentation': {
      aiCacheKey,
      pinAiCache: key => {
        pins.push(key);
        return cache.pin(key);
      },
    },
    '../../engine/geometry': { outputSize: (w, h) => ({ w, h }) },
    '../../engine/overlays': { loadOverlayAssets: async () => {} },
    '../../export/canvasEncode': {
      scaleCanvas: (source, sx, sw, options) => {
        const canvas = makeCanvas(sw, source.height);
        canvas.options = options;
        canvas.sx = sx;
        return canvas;
      },
      encodeCanvas: async (canvas, options, signal) => {
        const call = { canvas, options, signal };
        encodes.push(call);
        if (controls.encode) await controls.encode(call);
        return { blob: makeBlob(), w: canvas.width, h: canvas.height };
      },
      encodeImageBlob: async () => makeBlob(),
    },
    '../../export/compareExport': {
      imageDataToCanvas: data => makeCanvas(data.width, data.height),
      renderCompareFullCanvasAsync: async (engine, p, options, texts, hooks) => {
        comparisons.push({ engine, params: p, options, texts, hooks });
        const data = await engine.renderFullAsync(p, { splitPos: options.splitPos }, hooks);
        hooks.signal.throwIfAborted();
        return makeCanvas(data.width, data.height);
      },
    },
    '../../export/exportUtils': exportUtils,
    '../../export/exportTask': { createExportTaskRunner },
    '../../export/liquidGlass': { drawCompareChrome() {} },
    '../../export/timelapseEncode': {
      prepareTimelapseEngine: async (p, develop, maxWorkDim, signal) => {
        const engine = new Engine();
        const call = { photo: p, params: develop, maxWorkDim, signal, engine };
        prepares.push(call);
        try {
          if (controls.prepare) await controls.prepare(call);
          return engine;
        } catch (error) {
          engine.dispose();
          throw error;
        }
      },
      exportTimelapseVideo: async args => {
        videos.push(args);
        args.onProgress?.({ frame: 1, totalFrames: 2, percent: 50, etaSec: 1 });
        if (controls.video) await controls.video(args);
        return { blob: makeBlob(), ext: 'mp4', width: 12, height: 6 };
      },
    },
    '../../export/writeImage': { copyImageBlob: async () => true },
    '../../i18n': { getLocale: () => 'en', LOCALE_TAG: { en: 'en-US' }, t: key => key },
    '../../lut/exportLut': { buildLutExport: async () => ({}) },
    '../../lut/lutStore': { ensureLutAssets() {}, saveLutExportFile: async () => 'written', serializePresetParams: () => '{}' },
    '../../settings/settings': {
      getSettings: () => settings,
      updateSettings: patch => {
        settingsUpdates.push(plain(patch));
        settings.export = { ...settings.export, ...patch.export };
      },
    },
    '../../settings/memoryProfile': { getMemoryProfile },
    '../../platform/bridge': { vrcpa: {
      writeExport: async request => {
        writes.push(request);
        return controls.write ? await controls.write(request) : { status: 'written', name: request.name };
      },
      openXCompose() {},
    } },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, structuredClone, AbortController, Blob, Date, URL, setTimeout,
    require: name => { assert.ok(name in modules, `unexpected export dependency: ${name}`); return modules[name]; },
    console: { error: (...args) => logs.push(args) },
  }, { filename });
  let liveRenderCalls = 0;
  const options = {
    workspace: 'workspace-a', currentPhoto: photo, params, xSplit: count > 1 ? { count } : null,
    engineRef: { current: { renderFullAsync() { liveRenderCalls++; throw new Error('must isolate export engine'); } } },
    loadedPhotoIdRef: { current: photo.id }, showToast: message => toasts.push(message),
  };
  harness.render = () => module.exports.useExportActions(options);
  harness.flush();
  return {
    harness, options, opts, settings, controls, prepares, renders, comparisons, encodes, writes, videos,
    canvases, engines, toasts, settingsUpdates, pins, logs, cache,
    get output() { return harness.output; },
    get liveRenderCalls() { return liveRenderCalls; },
    select() {
      const nextParams = createDefaultParams();
      nextParams.exposure = 8;
      options.currentPhoto = { ...photo, id: 'photo-b', url: 'source-b', name: 'b.png', mtime: 2, params: nextParams };
      options.params = nextParams;
      options.loadedPhotoIdRef.current = 'photo-b';
      harness.dirty = true;
      harness.flush();
    },
    assertReleased() {
      assert.equal(cache.stats().pinnedKeys, 0, 'AI export pin is released');
      assert.ok(engines.every(engine => engine.disposed === 1), 'owned engines are disposed exactly once');
      assert.ok(canvases.every(canvas => canvas.width === 0 && canvas.height === 0), 'all owned output/panel canvases are released');
    },
  };
}

const compareOptions = () => ({
  splitPos: 0.3, lineWidth: 'thin', lineStyle: 'glass', badgeStyle: 'glass', showHandle: true,
  showLabels: true, labelPosition: 'top', labelLang: 'en',
});
const videoOptions = () => ({ fps: 30, nested: { label: 'original' } });
const runVideo = f => f.output.handleExportTimelapse(f.opts, videoOptions(), kind => kind, () => {}, new AbortController().signal);
const numberUpdates = f => f.settingsUpdates.filter(patch => Object.keys(patch.export).length === 1 && 'startNumber' in patch.export);

for (const kind of ['image', 'compare', 'timelapse']) {
  test(`low-memory ${kind} commits suspension after pinning and before offscreen allocation, including retry`, async t => {
    const f = fixture(t, { lowMemoryMode: true });
    let suspended = 0;
    f.controls.suspend = () => suspended++;
    const check = () => {
      assert.equal(suspended, f.pins.length, 'each attempt suspends before allocating');
      assert.equal(f.cache.stats().pinnedKeys, 1);
      assert.equal(f.output.exportTask.status, 'running');
      if (suspended === 1) throw new Error('fixture first-attempt failure');
    };
    f.controls.prepare = call => {
      check();
      assert.equal(call.maxWorkDim, 10240, 'export retains the original full-resolution engine budget');
    };
    f.controls.video = check;
    if (kind === 'image') await f.output.handleExportCurrentImage(f.opts);
    else if (kind === 'compare') await f.output.handleExportCompareImage(f.opts, compareOptions(), { before: 'Before', after: 'After' }, false);
    else await runVideo(f);
    await f.harness.settle();
    assert.equal(f.output.exportTask.status, 'failed');
    f.output.retryExportTask();
    await f.harness.settle();
    assert.equal(suspended, 2);
    assert.equal(f.output.exportTask, null);
    assert.equal(f.writes.length, 1);
    f.assertReleased();
  });
}

test('image export freezes nested params, photo metadata, split and output options across a selection change', async t => {
  const f = fixture(t, { count: 2 });
  const gate = deferred();
  f.controls.prepare = () => gate.promise;
  const originalCrop = plain(f.options.params.crop);
  const task = f.output.handleExportCurrentImage(f.opts);
  assert.equal(f.cache.stats().pinnedKeys, 1);
  assert.equal(f.pins[0], 'photo-a@1:10');
  f.options.params.exposure = 10;
  f.options.params.crop.left = 0.7;
  f.options.currentPhoto.name = 'mutated.png';
  f.options.currentPhoto.url = 'mutated-source';
  f.options.currentPhoto.vrc.world = 'mutated-world';
  f.options.xSplit.count = 5;
  f.opts.startNumber = 99;
  f.opts.customDir = '/changed';
  f.opts.format = 'jpeg';
  f.select();
  gate.resolve();
  assert.equal(await task, 2);
  assert.equal(f.liveRenderCalls, 0);
  assert.equal(f.prepares.length, 1);
  assert.equal(f.prepares[0].photo.id, 'photo-a');
  assert.equal(f.prepares[0].photo.name, 'a.png');
  assert.equal(f.prepares[0].photo.url, 'source-a');
  assert.equal(f.prepares[0].photo.vrc.world, 'original-world');
  assert.equal(f.renders[0].params.exposure, 0.5);
  assert.deepEqual(plain(f.renders[0].params.crop), originalCrop);
  assert.deepEqual(f.writes.map(call => call.name), ['original-023_01of02.png', 'original-023_02of02.png']);
  assert.ok(f.writes.every(call => call.customDir === '/original'));
  assert.deepEqual(f.writes.map(call => call.reveal), [false, true]);
  assert.deepEqual(numberUpdates(f), [{ export: { startNumber: 24 } }]);
  f.assertReleased();
});

test('compare export snapshots labels and chrome options and ignores X split', async t => {
  const f = fixture(t, { count: 3 });
  const gate = deferred();
  f.controls.prepare = () => gate.promise;
  const compare = compareOptions();
  const texts = { before: 'Before original', after: 'After original' };
  const task = f.output.handleExportCompareImage(f.opts, compare, texts, false);
  compare.splitPos = 0.9;
  compare.lineStyle = 'dark';
  texts.before = 'Changed';
  f.options.params.exposure = 9;
  f.opts.customText = 'changed';
  f.select();
  gate.resolve();
  assert.equal(await task, 1);
  assert.equal(f.comparisons.length, 1);
  assert.equal(f.comparisons[0].options.splitPos, 0.3);
  assert.equal(f.comparisons[0].options.lineStyle, 'glass');
  assert.equal(f.comparisons[0].texts.before, 'Before original');
  assert.equal(f.comparisons[0].params.exposure, 0.5);
  assert.equal(f.writes[0].name, 'original-023.png');
  assert.equal(f.encodes.length, 1);
  f.assertReleased();
});

test('same-turn image work blocks image, compare, copy, remembered settings and video submissions', async t => {
  const f = fixture(t);
  const gate = deferred();
  f.controls.prepare = () => gate.promise;
  const task = f.output.handleExportCurrentImage(f.opts);
  assert.equal(await f.output.handleExportCurrentImage(f.opts), 0);
  assert.equal(await f.output.handleExportCompareImage(f.opts, compareOptions(), { before: 'b', after: 'a' }, true), 0);
  assert.equal(await f.output.handleCopyCompareImage(compareOptions(), { before: 'b', after: 'a' }), false);
  f.output.handleRunExport({ ...f.opts, startNumber: 88 }, true);
  assert.equal(await runVideo(f), 'canceled');
  assert.equal(f.prepares.length, 1);
  assert.equal(f.videos.length, 0);
  assert.equal(f.settingsUpdates.length, 0, 'blocked remember cannot overwrite the active naming settings');
  assert.equal(f.toasts.filter(message => message === 'export.busy').length, 5);
  gate.resolve();
  await task;
  f.assertReleased();
});

test('a running video blocks image and compare exports until its write and cleanup finish', async t => {
  const f = fixture(t);
  const gate = deferred();
  f.controls.video = () => gate.promise;
  const task = runVideo(f);
  assert.equal(await f.output.handleExportCurrentImage(f.opts), 0);
  assert.equal(await f.output.handleExportCompareImage(f.opts, compareOptions(), { before: 'b', after: 'a' }, false), 0);
  assert.equal(f.prepares.length, 0);
  f.harness.flush();
  assert.equal(f.output.exportTask.kind, 'timelapse');
  gate.resolve();
  assert.equal(await task, 'written');
  assert.equal(f.writes.length, 1);
  assert.deepEqual(numberUpdates(f), [{ export: { startNumber: 24 } }]);
  f.assertReleased();
});

for (const phase of ['prepare', 'render', 'encode', 'buffer', 'write']) {
  test(`cancel during ${phase} stops remaining files, preserves numbering and releases owned resources`, async t => {
    const f = fixture(t, { count: 3 });
    const gate = deferred();
    let entered = 0;
    f.controls[phase] = async () => {
      entered++;
      await gate.promise;
      if (phase === 'write') return { status: 'written', name: 'first.png' };
    };
    const task = f.output.handleExportCurrentImage(f.opts);
    await f.harness.settle();
    assert.equal(entered, 1, `reached controlled ${phase}`);
    assert.equal(f.output.exportTask.status, 'running');
    const signal = f.prepares[0].signal;
    f.output.cancelExportTask();
    assert.equal(signal.aborted, true);
    assert.equal(await f.output.handleExportCurrentImage(f.opts), 0, 'cancel keeps ownership until resources are released');
    gate.resolve();
    assert.equal(await task, phase === 'write' ? 1 : 0, 'an already-completed write is counted without writing the remaining panels');
    await f.harness.settle();
    assert.equal(f.output.exportTask, null);
    assert.equal(f.writes.length, phase === 'write' ? 1 : 0);
    if (phase === 'encode') assert.equal(f.encodes.length, 1, 'remaining panels are not encoded');
    assert.equal(numberUpdates(f).length, 0);
    f.assertReleased();
  });
}

for (const statuses of [['canceled'], ['written', 'canceled'], ['skipped', 'skipped']]) {
  test(`system write results ${statuses.join('/')} never advance an incomplete or all-skipped sequence`, async t => {
    const f = fixture(t, { count: statuses.length });
    f.controls.write = async request => ({ status: statuses[f.writes.length - 1], name: request.name });
    const count = await f.output.handleExportCurrentImage(f.opts);
    assert.equal(count, statuses.filter(status => status === 'written').length);
    assert.equal(numberUpdates(f).length, 0);
    await f.harness.settle();
    assert.equal(f.output.exportTask, null);
    f.assertReleased();
  });
}

test('a fully completed split advances custom numbering once when some files are skipped', async t => {
  const f = fixture(t, { count: 3 });
  f.controls.write = async request => ({ status: f.writes.length === 2 ? 'skipped' : 'written', name: request.name });
  assert.equal(await f.output.handleExportCurrentImage(f.opts), 2);
  assert.equal(f.writes.length, 3);
  assert.deepEqual(numberUpdates(f), [{ export: { startNumber: 24 } }]);
  f.assertReleased();
});

test('failed encode remains visible and retry after switching photos reuses the original deep snapshot', async t => {
  const f = fixture(t);
  f.controls.encode = () => { if (f.encodes.length === 1) throw new Error('encoder unavailable'); };
  assert.equal(await f.output.handleExportCurrentImage(f.opts), 0);
  await f.harness.settle();
  assert.equal(f.output.exportTask.status, 'failed');
  assert.equal(f.output.exportTask.photoName, 'a.png');
  assert.equal(f.output.exportTask.error, 'encoder unavailable');
  assert.equal(f.writes.length, 0);
  f.assertReleased();
  f.options.params.exposure = 9;
  f.options.params.crop.left = 0.8;
  f.opts.customText = 'new-options';
  f.opts.startNumber = 88;
  f.opts.customDir = '/new';
  f.select();
  f.output.retryExportTask();
  f.output.retryExportTask();
  await f.harness.settle();
  assert.equal(f.prepares.length, 2, 'duplicate retry is blocked');
  assert.equal(f.prepares[1].photo.id, 'photo-a');
  assert.equal(f.prepares[1].params.exposure, 0.5);
  assert.equal(f.prepares[1].params.crop.left, undefined);
  assert.notEqual(f.prepares[0].signal, f.prepares[1].signal);
  assert.equal(f.writes[0].name, 'original-023.png');
  assert.equal(f.writes[0].customDir, '/original');
  assert.deepEqual(numberUpdates(f), [{ export: { startNumber: 24 } }]);
  assert.equal(f.output.exportTask, null);
  f.assertReleased();
});

test('a render failure releases the engine and AI pin and can be dismissed without retrying', async t => {
  const f = fixture(t);
  f.controls.render = () => { throw new Error('GPU render failed'); };
  assert.equal(await f.output.handleExportCompareImage(f.opts, compareOptions(), { before: 'b', after: 'a' }, false), 0);
  await f.harness.settle();
  assert.equal(f.output.exportTask.status, 'failed');
  assert.equal(f.output.exportTask.kind, 'compare');
  f.assertReleased();
  f.output.dismissExportTask();
  f.output.retryExportTask();
  await f.harness.settle();
  assert.equal(f.output.exportTask, null);
  assert.equal(f.prepares.length, 1);
});

test('video cancellation propagates the modal signal and prevents output numbering or writing', async t => {
  const f = fixture(t);
  const gate = deferred();
  f.controls.video = () => gate.promise;
  const controller = new AbortController();
  const task = f.output.handleExportTimelapse(f.opts, videoOptions(), kind => kind, () => {}, controller.signal);
  assert.equal(f.cache.stats().pinnedKeys, 1);
  controller.abort();
  assert.equal(f.videos[0].signal.aborted, true);
  gate.resolve();
  assert.equal(await task, 'canceled');
  assert.equal(f.writes.length, 0);
  assert.equal(numberUpdates(f).length, 0);
  f.assertReleased();
});

test('video retries retain options and use a fresh signal after the old modal was closed', async t => {
  const f = fixture(t);
  f.controls.video = () => { if (f.videos.length === 1) throw new Error('video encoding failed'); };
  const controller = new AbortController();
  const timelapse = videoOptions();
  const task = f.output.handleExportTimelapse(f.opts, timelapse, kind => kind, () => {}, controller.signal);
  assert.equal(await task, 'failed');
  await f.harness.settle();
  assert.equal(f.output.exportTask.status, 'failed');
  controller.abort();
  timelapse.nested.label = 'changed';
  f.opts.customText = 'changed';
  f.select();
  f.output.retryExportTask();
  await f.harness.settle();
  assert.equal(f.videos.length, 2);
  assert.equal(f.videos[1].photo.id, 'photo-a');
  assert.equal(f.videos[1].options.nested.label, 'original');
  assert.equal(f.videos[1].signal.aborted, false);
  assert.notEqual(f.videos[0].signal, f.videos[1].signal);
  assert.equal(f.writes[0].name, 'original-023.mp4');
  assert.deepEqual(numberUpdates(f), [{ export: { startNumber: 24 } }]);
  assert.equal(f.output.exportTask, null);
  f.assertReleased();
});

test('unmount aborts pending work and still releases its engine and cache pin', async t => {
  const f = fixture(t);
  const gate = deferred();
  f.controls.prepare = () => gate.promise;
  const task = f.output.handleExportCurrentImage(f.opts);
  f.harness.unmount();
  assert.equal(f.prepares[0].signal.aborted, true);
  gate.resolve();
  assert.equal(await task, 0);
  assert.equal(f.writes.length, 0);
  assert.equal(numberUpdates(f).length, 0);
  f.assertReleased();
});

test('switching workspaces aborts a running export before it can write against the new workspace', async t => {
  const f = fixture(t, { count: 2 });
  const gate = deferred();
  f.controls.prepare = () => gate.promise;
  const task = f.output.handleExportCurrentImage(f.opts);
  assert.equal(f.prepares[0].signal.aborted, false);
  f.options.workspace = 'workspace-b';
  f.select();
  assert.equal(f.prepares[0].signal.aborted, true);
  assert.equal(await f.output.handleExportCurrentImage(f.opts), 0, 'the old task retains ownership until cleanup');
  gate.resolve();
  assert.equal(await task, 0);
  await f.harness.settle();
  assert.equal(f.output.exportTask, null);
  assert.equal(f.writes.length, 0);
  assert.equal(numberUpdates(f).length, 0);
  f.output.retryExportTask();
  await f.harness.settle();
  assert.equal(f.prepares.length, 1, 'canceled old-workspace work cannot be retried');
  f.assertReleased();
});

test('switching workspaces dismisses an old failure and removes its retry closure', async t => {
  const f = fixture(t);
  f.controls.encode = () => { throw new Error('old workspace encoder failure'); };
  assert.equal(await f.output.handleExportCurrentImage(f.opts), 0);
  await f.harness.settle();
  assert.equal(f.output.exportTask.status, 'failed');
  f.options.workspace = 'workspace-b';
  f.select();
  assert.equal(f.output.exportTask, null);
  f.output.retryExportTask();
  await f.harness.settle();
  assert.equal(f.prepares.length, 1, 'old relative source URLs must not be resolved in the new workspace');
  assert.equal(f.writes.length, 0);
  assert.equal(numberUpdates(f).length, 0);
  f.assertReleased();
});
