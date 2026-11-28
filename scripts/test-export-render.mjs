// Exercise the real tile loop with deterministic GPU readback, without opening a browser/client.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
class TestImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
}

function loadModule(relative, dependencies, globals = {}) {
  const filename = new URL(relative, import.meta.url);
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename.pathname,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports,
    require: name => dependencies[name] ?? {},
    Uint8Array, Uint8ClampedArray, ImageData: TestImageData, console,
    ...globals,
  }, { filename: filename.pathname });
  return module.exports;
}

function fixture({ width = 2051, height = 2050, onYield, failAt } = {}) {
  const yields = [], progress = [], textures = [], freed = [], restored = [], regions = [];
  let engine;
  const { WebGLPhotoEngine } = loadModule('../src/engine/WebGLEngine.ts', {
    './overlays': { assertOverlayAssets() {} },
    '../i18n': { t: key => key },
  }, {
    setTimeout: (resolve, delay) => {
      yields.push(delay);
      return setTimeout(() => { onYield?.(engine); resolve(); }, delay);
    },
  });
  engine = Object.create(WebGLPhotoEngine.prototype);
  Object.assign(engine, {
    srcTex: {}, disposed: false, lastParams: { viewport: true }, lastOptions: { viewport: true },
    cacheVersion: 0, prepareCount: 0,
    prepare() {
      this.prepareCount++;
      return { out: { w: width, h: height }, cacheVersion: ++this.cacheVersion };
    },
    makeTex(w, h) { const tile = { w, h }; textures.push(tile); return tile; },
    freeTex(tile) { if (tile) freed.push(tile); },
    developInto(tile, w, h, prep, region) {
      assert.equal(prep.cacheVersion, this.cacheVersion, 'rebuild invalidated caches after yielding');
      regions.push(region);
      this.region = region;
      if (regions.length === failAt) throw new Error('GPU readback failed');
    },
    drawOverlays() {},
    render(params, options) { restored.push({ params, options }); ++this.cacheVersion; },
    gl: {
      readPixels(x, y, w, h, format, type, buf) {
        const x0 = Math.round(engine.region.x * width), y0 = Math.round(engine.region.y * height);
        for (let r = 0; r < h; r++) {
          for (let c = 0; c < w; c++) {
            const i = (r * w + c) * 4;
            buf[i] = (x0 + c) % 251;
            buf[i + 1] = (y0 + r) % 251;
            buf[i + 2] = ((x0 + c) + (y0 + r)) % 251;
            buf[i + 3] = 255;
          }
        }
      },
    },
  });
  return {
    engine, yields, progress, textures, freed, restored, regions,
    hooks: { onProgress: (done, total) => progress.push([done, total]) },
  };
}

test('async tiles preserve synchronous readback pixels, edge rows, progress and task yields', async () => {
  const async = fixture({ onYield: engine => engine.render({ changed: true }, {}) });
  const sync = fixture();
  const params = { overlays: [] };
  const expected = sync.engine.renderFull(params);
  const actual = await async.engine.renderFullAsync(params, {}, async.hooks);
  assert.equal(actual.width, 2051);
  assert.equal(actual.height, 2050);
  assert.deepEqual(actual.data, expected.data);
  assert.deepEqual(async.progress, [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.deepEqual(async.yields, [0, 0, 0]);
  assert.equal(async.engine.prepareCount, 4);
  assert.equal(async.restored.length, 4, 'three intervening viewport renders and final restoration');
  assert.deepEqual(async.freed, async.textures, 'every edge-size tile texture is freed');
});

test('render without optional progress hooks still yields once per intermediate tile', async () => {
  const f = fixture({ width: 4097, height: 1 });
  const data = await f.engine.renderFullAsync({ overlays: [] });
  assert.equal(data.data[(4096 * 4)], 4096 % 251);
  assert.equal(f.yields.length, 2);
  assert.equal(f.restored.length, 1);
});

test('a pre-aborted signal avoids preparation and GPU allocation', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(f.engine.renderFullAsync({ overlays: [] }, {}, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(f.engine.prepareCount, 0);
  assert.equal(f.textures.length, 0);
});

test('canceling between tiles frees the active texture, restores the viewport and stops readback', async () => {
  const controller = new AbortController();
  const f = fixture({ onYield: () => controller.abort() });
  await assert.rejects(f.engine.renderFullAsync({ overlays: [] }, {}, { ...f.hooks, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(f.regions.length, 1);
  assert.deepEqual(f.progress, [[1, 4]]);
  assert.deepEqual(f.freed, f.textures);
  assert.equal(f.restored.length, 1);
});

test('canceling from final progress prevents successful completion and frees resources', async () => {
  const controller = new AbortController();
  const f = fixture({ width: 2, height: 2 });
  await assert.rejects(f.engine.renderFullAsync({ overlays: [] }, {}, {
    signal: controller.signal,
    onProgress: () => controller.abort(),
  }), { name: 'AbortError' });
  assert.deepEqual(f.freed, f.textures);
  assert.equal(f.restored.length, 1);
});

test('GPU failures and throwing progress listeners release tiles and restore the viewport', async () => {
  for (const progressFailure of [false, true]) {
    const f = fixture({ failAt: progressFailure ? undefined : 2 });
    await assert.rejects(f.engine.renderFullAsync({ overlays: [] }, {}, {
      onProgress: progressFailure ? () => { throw new Error('listener failed'); } : undefined,
    }), /failed/);
    assert.deepEqual(f.freed, f.textures);
    assert.equal(f.restored.length, 1);
  }
});

test('source replacement and disposal between tiles reject rather than stitch mixed photos', async () => {
  for (const disposed of [false, true]) {
    const f = fixture({ onYield: engine => { if (disposed) engine.disposed = true; else engine.srcTex = {}; } });
    await assert.rejects(f.engine.renderFullAsync({ overlays: [] }), /err.render/);
    assert.equal(f.regions.length, 1);
    assert.deepEqual(f.freed, f.textures);
    assert.equal(f.restored.length, disposed ? 0 : 1);
  }
});

function compareFixture({ failChrome = false } = {}) {
  const canvases = [], chrome = [], renders = [];
  const ctx = { putImageData() {} };
  const { renderCompareFullCanvasAsync } = loadModule('../src/export/compareExport.ts', {
    './liquidGlass': { drawCompareChrome: (...args) => { chrome.push(args); if (failChrome) throw new Error('chrome failed'); } },
  }, {
    document: { createElement() { const canvas = { width: 0, height: 0, getContext: () => ctx }; canvases.push(canvas); return canvas; } },
  });
  const engine = { async renderFullAsync(...args) { renders.push(args); return new TestImageData(new Uint8ClampedArray(24), 3, 2); } };
  return { render: renderCompareFullCanvasAsync, engine, canvases, chrome, renders };
}

test('compare rendering forwards split and hooks before applying export chrome', async () => {
  const f = compareFixture();
  const params = {}, hooks = {}, opts = { splitPos: 0.3, showLabels: true };
  const canvas = await f.render(f.engine, params, opts, { before: 'Before', after: 'After' }, hooks);
  assert.equal(canvas.width, 3);
  assert.equal(canvas.height, 2);
  assert.equal(f.renders[0][0], params);
  assert.equal(f.renders[0][1].splitPos, 0.3);
  assert.equal(f.renders[0][2], hooks);
  assert.equal(f.chrome[0][3].beforeText, 'Before');
  assert.equal(f.chrome[0][3].quality, 'export');
});

test('compare cancellation after WebGL avoids canvas allocation and chrome work', async () => {
  const f = compareFixture(), controller = new AbortController();
  controller.abort();
  await assert.rejects(f.render(f.engine, {}, { splitPos: 0.5 }, {}, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(f.canvases.length, 0);
  assert.equal(f.chrome.length, 0);
});

test('compare chrome errors release its allocated output canvas', async () => {
  const f = compareFixture({ failChrome: true });
  await assert.rejects(f.render(f.engine, {}, { splitPos: 0.5 }, {}), /chrome failed/);
  assert.equal(f.canvases[0].width, 0);
  assert.equal(f.canvases[0].height, 0);
});
