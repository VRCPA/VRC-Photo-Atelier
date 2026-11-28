global.window = new EventTarget();
let installedModels = [
  { id: 'subject', installed: true, downloading: false },
  { id: 'scene', installed: true, downloading: false },
  { id: 'faceparse', installed: true, downloading: false },
];
global.window.vrcpa = { modelStatus: async () => installedModels };

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

// segmentation.ts uses dynamic import() / worker URLs unrelated to developMaskKinds.
const segPath = path.resolve(__dirname, '../src/ai/segmentation.ts');
require.cache[segPath] = {
  id: segPath, filename: segPath, loaded: true,
  exports: {
    aiCacheKey: require('../src/ai/maskCache.ts').aiCacheKey,
    pinAiCache: () => () => {},
  },
};

const {
  createDefaultParams,
  sanitizeParams,
  QUALITY_FIX_PRESET,
  DEFAULT_LIGHT_POS,
} = require('../src/constants/defaults.ts');
const { developMaskKinds } = require('../src/ai/developMasks.ts');
const { refreshModels } = require('../src/ai/optionalModels.ts');
const { getLutExclusions } = require('../src/lut/lutCoverage.ts');
const { WebGLPhotoEngine } = require('../src/engine/WebGLEngine.ts');

test('same-size live frames invalidate only source-sampled mask and nested group signatures', () => {
  const { createMask, createMaskComponent } = require('../src/constants/defaults.ts');
  const engine = Object.create(WebGLPhotoEngine.prototype);
  const gl = { pixelStorei() {}, bindTexture() {}, texSubImage2D() {}, generateMipmap() {} };
  Object.assign(engine, {
    gl, hasImage: true, maxWorkDim: 4096, imageWidth: 32, imageHeight: 16,
    srcTex: { tex: {}, w: 32, h: 16 }, srcFrameVer: 0,
    aiVersion: new Map([['subject', 1]]), compTex: new Map(), maskSigs: ['cached'],
    maskW: 32, maskH: 16, makeTex: () => ({}),
  });
  const geometric = ['linear', 'radial', 'brush', 'ai'].map(type => createMaskComponent(type, { aiKind: 'subject' }));
  const ranges = ['colorRange', 'lumRange'].map(type => createMaskComponent(type));
  const rangeGroup = createMaskComponent('group', { children: ranges });
  const nested = createMaskComponent('group', { children: [rangeGroup, ...geometric] });
  const staticGroup = createMaskComponent('group', { children: geometric });
  const components = [...ranges, ...geometric, rangeGroup, nested, staticGroup];
  const masks = components.map(c => createMask(c, 1));
  const signatures = () => masks.map(m => engine.maskSignature(m));
  // Preserve recursive prepareGroups behavior while replacing the GPU fold with a counter.
  const folds = [];
  engine.foldComponents = list => { engine.prepareGroups(list); folds.push(list); };
  const groups = [nested, staticGroup];
  engine.prepareGroups(groups);
  const groupTex = engine.compTex.get(rangeGroup.id).tex;
  const stableKey = engine.compTex.get(staticGroup.id).key;
  const before = signatures();
  const frame = { kind: 'rgba8', data: new Uint8Array(32 * 16 * 4) };
  for (let i = 0; i < 2; i++) {
    const old = signatures();
    engine.setFrame(frame, 32, 16);
    const next = signatures();
    for (const index of [0, 1, 6, 7]) assert.notEqual(next[index], old[index]);
    for (const index of [2, 3, 4, 5, 8]) assert.equal(next[index], before[index]);
    assert.deepEqual(engine.maskSigs, ['cached'], 'setFrame must not blanket-clear mask signatures');
    folds.length = 0;
    engine.prepareGroups(groups);
    assert.deepEqual(folds, [ranges, nested.children]);
    assert.strictEqual(engine.compTex.get(rangeGroup.id).tex, groupTex, 'reuse group texture');
    assert.equal(engine.compTex.get(staticGroup.id).key, stableKey);
    folds.length = 0;
    engine.prepareGroups(groups);
    assert.equal(folds.length, 0, 'unchanged frame keeps group cache hits');
  }
  assert.equal(engine.srcFrameVer, 2);
});

const EXPECTED_NEW_DEFAULTS = {
  lightX: 0.8,
  lightY: 0.15,
  flareAmount: 0,
  flareRainbow: 50,
  flareGhosts: 50,
  flareSize: 50,
  flareDust: 0,
  leakAmount: 0,
  leakHue: 30,
  raysAmount: 0,
  raysLength: 50,
  raysThreshold: 50,
  starAmount: 0,
  starPoints: 4,
  starLength: 50,
  starAngle: 0,
  starRainbow: 30,
  streakAmount: 0,
  streakLength: 50,
  streakHue: 210,
  glintThreshold: 60,
  bokehShape: 'circle',
  bokehHighlights: 0,
  rimAmount: 0,
  rimAngle: 90,
  rimWidth: 30,
  rimFeather: 40,
  rimHue: 40,
  rimSat: 35,
  antialias: 0,
  deband: 0,
};

test('createDefaultParams contains all light effect and clean-up fields with exact defaults', () => {
  const p = createDefaultParams();
  for (const [key, expected] of Object.entries(EXPECTED_NEW_DEFAULTS)) {
    assert.strictEqual(p[key], expected, `default ${key}`);
  }
  assert.deepEqual(QUALITY_FIX_PRESET, { antialias: 60, deband: 50 });
  assert.deepEqual(DEFAULT_LIGHT_POS, { x: 0.8, y: 0.15 });
});

test('sanitizeParams fills new defaults for empty and legacy sidecar objects', () => {
  const fromEmpty = sanitizeParams({});
  const legacy = {
    exposure: 0.5,
    contrast: 12,
    glowSoft: 20,
    glowBloom: 10,
    glowSize: 50,
    crop: { aspectRatio: '16:9', rotate90: 0, straighten: 0, flipH: false, flipV: false, x: 0, y: 0, w: 1, h: 1 },
    masks: [],
  };
  const fromLegacy = sanitizeParams(legacy);
  for (const [key, expected] of Object.entries(EXPECTED_NEW_DEFAULTS)) {
    assert.strictEqual(fromEmpty[key], expected, `empty ${key}`);
    assert.strictEqual(fromLegacy[key], expected, `legacy ${key}`);
  }
  assert.equal(fromLegacy.exposure, 0.5);
  assert.equal(fromLegacy.glowSoft, 20);
});

test('sanitizeParams clamps light coordinates and rejects invalid enums', () => {
  const sanitized = sanitizeParams({ bokehShape: 'star', starPoints: 5, lightX: 9, lightY: NaN });
  assert.equal(sanitized.bokehShape, 'circle');
  assert.equal(sanitized.starPoints, 4);
  assert.equal(sanitized.lightX, 1.5);
  assert.equal(sanitized.lightY, 0.15);

  const clampedLow = sanitizeParams({ bokehShape: 'heart', starPoints: 8, lightX: -2, lightY: Infinity });
  assert.equal(clampedLow.bokehShape, 'heart');
  assert.equal(clampedLow.starPoints, 8);
  assert.equal(clampedLow.lightX, -0.5);
  assert.equal(clampedLow.lightY, 0.15);
});

test('developMaskKinds requests subject/sky for rays and subject for rim when models are available', async () => {
  installedModels = [
    { id: 'subject', installed: true, downloading: false },
    { id: 'scene', installed: true, downloading: false },
  ];
  await refreshModels();

  const defaults = createDefaultParams();
  assert.deepEqual(developMaskKinds(defaults), []);

  const rayKinds = developMaskKinds({ ...defaults, raysAmount: 10 });
  assert.ok(rayKinds.includes('subject'), 'rays should require subject');
  assert.ok(rayKinds.includes('sky'), 'rays should require sky');

  const rimKinds = developMaskKinds({ ...defaults, rimAmount: 25 });
  assert.deepEqual(rimKinds, ['subject']);

  installedModels = [];
  await refreshModels();
  assert.deepEqual(developMaskKinds({ ...defaults, raysAmount: 10, rimAmount: 25 }), []);
});

test('getLutExclusions flags light effects and clean-up adjustments', () => {
  const defaults = createDefaultParams();
  assert.deepEqual(getLutExclusions(defaults), []);
  assert.ok(getLutExclusions({ ...defaults, flareAmount: 1 }).includes('lutExport.ex.light'));
  assert.ok(getLutExclusions({ ...defaults, flareDust: 5 }).includes('lutExport.ex.light'));
  assert.ok(getLutExclusions({ ...defaults, rimAmount: 1 }).includes('lutExport.ex.light'));
  assert.ok(getLutExclusions({ ...defaults, bokehHighlights: 1 }).includes('lutExport.ex.light'));
  assert.ok(getLutExclusions({ ...defaults, deband: 1 }).includes('lutExport.ex.quality'));
  assert.ok(getLutExclusions({ ...defaults, antialias: 1 }).includes('lutExport.ex.quality'));
});

test('MCP set_adjustments validates enums, clamps lightX, and diffs non-default enums', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-light-mcp-'));
  const bundle = path.join(dir, 'agent.cjs');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await require('esbuild').build({
    stdin: {
      contents: "export { createAgent } from './src/mcp/agent'; export { refreshModels } from './src/ai/optionalModels';",
      resolveDir: path.resolve(__dirname, '..'),
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    logLevel: 'silent',
  });
  installedModels = [
    { id: 'subject', installed: true, downloading: false },
    { id: 'scene', installed: true, downloading: false },
  ];
  const { createAgent, refreshModels: refreshBundled } = require(bundle);
  await refreshBundled();

  let currentParams = createDefaultParams();
  const photo = {
    id: 'p1',
    name: 'test.png',
    width: 100,
    height: 100,
    rating: 0,
    flag: 'none',
    params: currentParams,
    history: [{ id: 'h0', label: 'Original', timestamp: '00:00:00', params: currentParams }],
    historyIndex: 0,
    snapshots: [],
    metaStatus: 'ready',
    sidecarState: 'full',
  };
  const agent = createAgent(() => ({
    workspace: null,
    photos: [photo],
    currentPhoto: photo,
    hasPhoto: true,
    params: currentParams,
    moduleMode: 'develop',
    presets: [],
    tags: [],
    aiStatus: {},
    engine: {},
    loadedPhotoId: 'p1',
    selectPhoto() {},
    setModuleMode() {},
    commit(_label, next) {
      currentParams = next;
      photo.params = next;
    },
    undo() {},
    redo() {},
    applyPreset() {},
    async autoTone() {},
    async save() { return 1; },
    updateMeta() {},
    createTag() { return null; },
  }), () => {});

  const initialState = JSON.parse((await agent('get_editor_state', {})).content[0].text);
  assert.deepEqual(initialState.current_photo.adjustments, {});

  const res = await agent('set_adjustments', {
    adjustments: { starPoints: 6, bokehShape: 'heart', lightX: 2 },
    return_preview: false,
  });
  const summary = JSON.parse(res.content[0].text);
  assert.equal(summary.ok, true);
  assert.ok(summary.notes.includes('lightX clamped to 1.5'), `expected clamp note, got ${JSON.stringify(summary.notes)}`);
  assert.equal(currentParams.starPoints, 6);
  assert.equal(currentParams.bokehShape, 'heart');
  assert.equal(currentParams.lightX, 1.5);

  const afterState = JSON.parse((await agent('get_editor_state', {})).content[0].text);
  assert.equal(afterState.current_photo.adjustments.starPoints, 6);
  assert.equal(afterState.current_photo.adjustments.bokehShape, 'heart');
  assert.equal(afterState.current_photo.adjustments.lightX, 1.5);

  await assert.rejects(
    agent('set_adjustments', { adjustments: { starPoints: 5 }, return_preview: false }),
    /4, 6, 8/,
  );
  await assert.rejects(
    agent('set_adjustments', { adjustments: { bokehShape: 'triangle' }, return_preview: false }),
    /circle, hexagon, heart/,
  );
});

for (const scene of ['scene', 'scene-lite', 'scene-hq']) test(`light masks and MCP accept scene slot: ${scene}`, async t => {
  installedModels = [{id: 'subject', installed: true}, {id: scene, installed: true}];
  await refreshModels();
  assert.ok(developMaskKinds({...createDefaultParams(), raysAmount: 10}).includes('sky'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-tier-mcp-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const bundle = path.join(dir, 'agent.cjs');
  await require('esbuild').build({stdin: {contents: "export {createAgent} from './src/mcp/agent'; export {refreshModels} from './src/ai/optionalModels';", resolveDir: path.resolve(__dirname, '..'), loader: 'ts'}, bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent'});
  const api = require(bundle); await api.refreshModels();
  let params = createDefaultParams();
  const agent = api.createAgent(() => ({currentPhoto: {id:'p'}, hasPhoto:true, moduleMode:'develop', engine:{hasAiMask: () => true}, loadedPhotoId:'p', params, aiStatus:{}, commit(_label, next) { params = next; }}), () => {});
  await agent('add_mask', {kind:'sky', adjustments:{}, return_preview:false});
  assert.equal(params.masks.length, 1);
});
