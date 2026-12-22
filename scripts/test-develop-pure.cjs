require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDefaultParams, createDefaultLocalAdjustments, cloneParams, sanitizeParams } = require('../src/constants/defaults.ts');
const { GLOBAL_RANGES, LOCAL_RANGES, CURVE_CHANNELS } = require('../src/constants/paramRanges.ts');
const { buildCurveLUT } = require('../src/engine/colorMath.ts');
const { dragAngle, dragCropRect, fitCropToRotatedBounds, maxCenteredCropRect, straightenFromDrag, toCanvasCropRect } = require('../src/develop/cropDrag.ts');
const { outputToSource } = require('../src/engine/geometry.ts');
const { commitHistory, HISTORY_LIMIT, jumpHistory, newHistoryStamp } = require('../src/develop/history.ts');
const { dragMaskShape, extendBrushStroke } = require('../src/develop/maskDrag.ts');
const { mergePresetParams } = require('../src/develop/presets.ts');
const { isPhotoDirty } = require('../src/workspace/photoDirty.ts');

test('sanitizeParams keeps saved defaults and tolerates malformed roots and nested containers', () => {
  const base = createDefaultParams();
  for (const input of [undefined, null, NaN, Infinity, 'bad', 42, true, [], {}]) {
    assert.deepEqual(cloneParams(sanitizeParams(input)), base);
  }
  for (const invalid of [null, NaN, Infinity, 'bad', 42, true, []]) {
    const clean = sanitizeParams({ toneCurve: invalid, hsl: invalid, colorGrading: invalid, crop: invalid, masks: invalid });
    assert.deepEqual(cloneParams(clean), base);
  }
});

test('shared ranges cover every default numeric field and optional local vibrance', () => {
  for (const [key, value] of Object.entries(createDefaultParams())) {
    if (typeof value === 'number' && key !== 'starPoints') assert.ok(Object.hasOwn(GLOBAL_RANGES, key), key);
  }
  for (const [key, value] of Object.entries(createDefaultLocalAdjustments())) {
    if (typeof value === 'number') assert.ok(Object.hasOwn(LOCAL_RANGES, key), key);
  }
  assert.deepEqual(LOCAL_RANGES.vibrance, [-100, 100]);
});

test('sanitizeParams rejects non-number and non-finite scalars and clamps all global and local ranges without rounding', () => {
  const defaults = createDefaultParams();
  const localDefaults = createDefaultLocalAdjustments();
  const invalidValues = [NaN, Infinity, -Infinity, '12.5', null, undefined, false, [], {}];
  for (const ranges of [GLOBAL_RANGES, LOCAL_RANGES]) {
    const local = ranges === LOCAL_RANGES;
    const sanitize = (patch) => local
      ? sanitizeParams({ masks: [{ components: [], adjustments: patch }] }).masks[0].adjustments
      : sanitizeParams(patch);
    const base = local ? localDefaults : defaults;
    for (const invalid of invalidValues) {
      const patch = Object.fromEntries(Object.keys(ranges).map((key) => [key, invalid]));
      const clean = sanitize(patch);
      for (const key of Object.keys(ranges)) assert.equal(clean[key], base[key] ?? 0, `${local ? 'local' : 'global'}.${key}: ${String(invalid)}`);
    }
    for (const position of ['below', 'above', 'inside']) {
      const patch = Object.fromEntries(Object.entries(ranges).map(([key, [min, max]]) => [
        key, position === 'below' ? min - 1000 : position === 'above' ? max + 1000 : min + (max - min) * 0.123456789,
      ]));
      const clean = sanitize(patch);
      for (const [key, [min, max]] of Object.entries(ranges)) {
        assert.equal(clean[key], position === 'below' ? min : position === 'above' ? max : patch[key], key);
      }
    }
  }
  for (const invalid of [NaN, Infinity, '6', 5]) assert.equal(sanitizeParams({ starPoints: invalid }).starPoints, 4);
});

test('sanitizeParams repairs every HSL band and color wheel, including partial objects', () => {
  const base = createDefaultParams();
  const hsl = Object.fromEntries(Object.keys(base.hsl).map((band) => [band, { hue: -999, sat: 999, lum: '20' }]));
  const colorGrading = {
    ...Object.fromEntries(['shadows', 'midtones', 'highlights', 'global'].map((wheel) => [wheel, { hue: -20, sat: 300, lum: -200 }])),
    blending: Infinity, balance: 999,
  };
  const clean = sanitizeParams({ hsl, colorGrading });
  for (const band of Object.keys(base.hsl)) assert.deepEqual(clean.hsl[band], { hue: -100, sat: 100, lum: 0 });
  for (const wheel of ['shadows', 'midtones', 'highlights', 'global']) {
    assert.deepEqual(clean.colorGrading[wheel], { hue: 0, sat: 100, lum: -100 });
    const partial = sanitizeParams({ colorGrading: { [wheel]: { sat: 12.3456789, hue: NaN, lum: Infinity } } });
    assert.deepEqual(partial.colorGrading[wheel], { ...base.colorGrading[wheel], sat: 12.3456789 });
    for (const invalid of [null, [], 'bad', 42]) {
      assert.deepEqual(sanitizeParams({ colorGrading: { [wheel]: invalid } }).colorGrading[wheel], base.colorGrading[wheel]);
    }
  }
  assert.equal(clean.colorGrading.blending, 50);
  assert.equal(clean.colorGrading.balance, 100);
  assert.equal(sanitizeParams({ colorGrading: { blending: -1, balance: -999 } }).colorGrading.blending, 0);
  assert.equal(sanitizeParams({ colorGrading: { blending: 999, balance: -999 } }).colorGrading.balance, -100);
  for (const band of Object.keys(base.hsl)) {
    for (const invalid of [null, [], 'bad', 42]) assert.deepEqual(sanitizeParams({ hsl: { [band]: invalid } }).hsl[band], base.hsl[band]);
  }
  assert.deepEqual(sanitizeParams({ hsl: { red: { sat: 12.3456789 } } }).hsl.red, { hue: 0, sat: 12.3456789, lum: 0 });
});

test('sanitizeParams repairs curve controls and yields finite curve LUTs for damaged point arrays', () => {
  const toneCurve = {
    parametricHighlights: 999, parametricLights: -999, parametricDarks: NaN, parametricShadows: '50',
    splitShadows: NaN, splitMidtones: Infinity, splitHighlights: '0.9',
    rgb: [{ x: 2, y: 1.4 }, null, { x: -1, y: -2 }, { x: 0.123456789, y: 0.234567891 }, { x: NaN, y: 1 }],
    r: [{ x: 0, y: '1' }, { x: 1, y: Infinity }],
    g: [{ x: 0.5, y: 0.5 }],
    b: Array.from({ length: 17 }, (_, i) => ({ x: i / 16, y: i / 16 })),
  };
  const clean = sanitizeParams({ toneCurve }).toneCurve;
  assert.equal(clean.parametricHighlights, 100);
  assert.equal(clean.parametricLights, -100);
  assert.equal(clean.parametricDarks, 0);
  assert.equal(clean.parametricShadows, 0);
  assert.equal(clean.splitShadows, 0.25);
  assert.equal(clean.splitMidtones, 0.5);
  assert.equal(clean.splitHighlights, 0.75);
  assert.deepEqual(clean.rgb, [{ x: 0, y: 0 }, { x: 0.123456789, y: 0.234567891 }, { x: 1, y: 1 }]);
  const base = createDefaultParams().toneCurve;
  for (const channel of ['r', 'g', 'b']) assert.deepEqual(clean[channel], base[channel]);
  assert.ok([...buildCurveLUT(clean)].every(Number.isFinite), 'repaired curve is safe for rendering');
  for (const channel of CURVE_CHANNELS) {
    for (const invalid of [null, 'bad', 42, [], [null, null], [{ x: 0, y: 0 }, { x: Infinity, y: 1 }]]) {
      assert.deepEqual(sanitizeParams({ toneCurve: { [channel]: invalid } }).toneCurve[channel], base[channel]);
    }
    const points = Array.from({ length: 16 }, (_, i) => ({ x: i / 15, y: (i / 15) ** 2 }));
    assert.deepEqual(sanitizeParams({ toneCurve: { [channel]: points } }).toneCurve[channel], points);
  }
  const splits = sanitizeParams({ toneCurve: { splitShadows: -3, splitMidtones: 0.456789123, splitHighlights: 5 } }).toneCurve;
  assert.equal(splits.splitShadows, 0);
  assert.equal(splits.splitMidtones, 0.456789123);
  assert.equal(splits.splitHighlights, 1);
  assert.equal(Object.hasOwn(sanitizeParams({}).toneCurve, 'splitMidtones'), false);
});

test('sanitizeParams cleans crop numbers and keeps existing rotation and X split semantics', () => {
  const clean = sanitizeParams({ crop: {
    x: -2, y: 2, w: '0.5', h: Infinity, straighten: -999, rotate90: '90', flipH: 1, flipV: 'true', aspectRatio: 'bad', space: 'invalid',
  } }).crop;
  assert.deepEqual(clean, { ...createDefaultParams().crop, x: 0, y: 1, straighten: -45, xSplit: undefined });
  assert.equal(sanitizeParams({ crop: { space: 'canvas' } }).crop.space, 'canvas');
  for (const rotate90 of [0, 90, 180, 270]) assert.equal(sanitizeParams({ crop: { rotate90 } }).crop.rotate90, rotate90);
  for (const rotate90 of [NaN, Infinity, 45]) assert.equal(sanitizeParams({ crop: { rotate90 } }).crop.rotate90, 0);
  const precise = { x: 0.123456789, y: 0.234567891, w: 0.7654321, h: 0.654321, straighten: 1.23456789 };
  const crop = sanitizeParams({ crop: precise }).crop;
  for (const [key, value] of Object.entries(precise)) assert.equal(crop[key], value);
  assert.deepEqual(sanitizeParams({ crop: { aspectRatio: 'x', xSplit: { count: 99, ratio: '4:5' } } }).crop.xSplit, { count: 20, ratio: '4:5' });
  assert.deepEqual(sanitizeParams({ crop: { xSplit: { count: 2.6, ratio: 'legacy' } } }).crop.xSplit, { count: 3, ratio: 'auto' });
  for (const count of [NaN, Infinity, '3', null, 1]) {
    const crop = sanitizeParams({ crop: { aspectRatio: 'x', xSplit: { count, ratio: 'auto' } } }).crop;
    assert.equal(crop.aspectRatio, 'free');
    assert.equal(crop.xSplit, undefined);
  }
});

test('sanitizeParams cleans modern and legacy mask adjustments and optional nested settings', () => {
  const adjustments = {
    exposure: 12, blur: NaN, blurFeather: '50', vibrance: -999, rimAngle: Infinity,
    toneCurve: { rgb: null, parametricShadows: -999, splitMidtones: NaN },
    hsl: { blue: { hue: Infinity, sat: 1234, lum: -2345 } },
    colorGrading: { shadows: { hue: '42', sat: NaN, lum: 1234 }, blending: '50' },
    legacyExtension: { enabled: true },
  };
  const clean = sanitizeParams({ masks: [
    null, 42, 'bad', [], { components: [null, { type: 'group', children: [null] }], amount: NaN, adjustments },
    { type: 'brush', strokes: 'bad', adjustments },
  ] });
  assert.equal(clean.masks.length, 2);
  assert.equal(clean.masks[0].amount, 100);
  assert.deepEqual(clean.masks[0].components[0].children, []);
  for (const mask of clean.masks) {
    const local = mask.adjustments;
    assert.equal(local.exposure, 4);
    assert.equal(local.blur, 0);
    assert.equal(local.blurFeather, 0);
    assert.equal(local.vibrance, -100);
    assert.equal(local.rimAngle, 90);
    assert.deepEqual(local.toneCurve.rgb, createDefaultParams().toneCurve.rgb);
    assert.equal(local.toneCurve.parametricShadows, -100);
    assert.equal(local.toneCurve.splitMidtones, 0.5);
    assert.ok([...buildCurveLUT(local.toneCurve)].every(Number.isFinite));
    assert.deepEqual(local.hsl.blue, { hue: 0, sat: 100, lum: -100 });
    assert.deepEqual(local.colorGrading.shadows, { hue: 220, sat: 0, lum: 100 });
    assert.equal(local.colorGrading.blending, 50);
    assert.deepEqual(local.legacyExtension, { enabled: true });
  }
  for (const invalid of [null, 'bad', [], NaN]) {
    assert.deepEqual(sanitizeParams({ masks: [{ components: [], adjustments: invalid }] }).masks[0].adjustments, createDefaultLocalAdjustments());
  }
  const nested = sanitizeParams({ masks: [{ components: [], adjustments: { toneCurve: null, hsl: [], colorGrading: 'bad' } }] }).masks[0].adjustments;
  for (const key of ['toneCurve', 'hsl', 'colorGrading']) assert.deepEqual(nested[key], createDefaultParams()[key]);
  const unset = sanitizeParams({ masks: [{ components: [], adjustments: {} }] }).masks[0].adjustments;
  for (const key of ['toneCurve', 'hsl', 'colorGrading', 'vibrance']) assert.equal(Object.hasOwn(unset, key), false);
});

test('sanitizeParams preserves extension keys and leaves frozen source objects untouched', () => {
  const input = {
    exposure: 0.123456789, legacyExtension: { version: 1 },
    toneCurve: { rgb: [{ x: 1, y: 2 }, { x: 0, y: -1 }], oldFlag: true },
    hsl: { red: { sat: 12.3456789, oldFlag: true } },
    colorGrading: { shadows: { hue: 240.123456789, oldFlag: true } },
    crop: { x: 0.123456789, oldFlag: true },
    masks: [{ components: [], adjustments: { toneCurve: { r: [{ x: 1, y: 1 }, { x: 0, y: 0 }] } } }],
  };
  const snapshot = structuredClone(input);
  function freeze(value) {
    if (!value || typeof value !== 'object') return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  freeze(input);
  const clean = sanitizeParams(input);
  assert.deepEqual(input, snapshot);
  assert.equal(clean.exposure, input.exposure);
  assert.equal(clean.colorGrading.shadows.hue, input.colorGrading.shadows.hue);
  assert.equal(clean.hsl.red.sat, input.hsl.red.sat);
  assert.deepEqual(clean.legacyExtension, { version: 1 });
  for (const nested of [clean.toneCurve, clean.hsl.red, clean.colorGrading.shadows, clean.crop]) assert.equal(nested.oldFlag, true);
  assert.notEqual(clean.toneCurve.rgb, input.toneCurve.rgb);
  assert.notEqual(clean.masks[0].adjustments.toneCurve.r, input.masks[0].adjustments.toneCurve.r);
  assert.deepEqual(sanitizeParams(clean), clean, 'cleaning is idempotent');
});

test('sanitizeParams strips malformed mask components, fillWatermark preserves $&, and cleanFilePart guards Windows reserved names', () => {
  const { cleanFilePart, fillWatermark } = require('../src/export/exportUtils.ts');
  const { parseCube } = require('../src/lut/cube.ts');
  const dirty = sanitizeParams({
    masks: [{
      id: 'm1', name: 'bad', enabled: true, inverted: false, amount: 100,
      components: [
        { id: 'c1', type: 'colorRange', samples: {}, feather: NaN },
        { id: 'c2', type: 'brush', strokes: [{ points: null, radius: 'bad' }] },
        { id: 'c3', type: 'unknownType' },
      ],
      adjustments: {},
    }],
  });
  assert.equal(dirty.masks[0].components.length, 2);
  assert.deepEqual(dirty.masks[0].components[0].samples, []);
  assert.deepEqual(dirty.masks[0].components[1].strokes, []);
  assert.equal(fillWatermark('{world}  by  {author}', { world: 'Costs $& $$ more', author: 'A' }), 'Costs $& $$ more  by  A');
  assert.equal(cleanFilePart('CON'), '_CON');
  assert.equal(cleanFilePart('nul.png'), '_nul.png');
  assert.equal(cleanFilePart('COM1'), '_COM1');
  const dupCube = parseCube('LUT_3D_SIZE 2\nLUT_3D_SIZE 3\n' + '0 0 0\n'.repeat(27));
  assert.equal(dupCube.ok, false);
});

function referenceStraighten(st, a1) {
  let d = ((a1 - (st.angle ?? 0)) * 180) / Math.PI;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  const next = Math.max(-45, Math.min(45, Math.round((st.crop.straighten - d) * 10) / 10));
  return next;
}

function referenceMaskShape(dragMode, s, startSrc, startComp, activeComp) {
  if (dragMode === 'linear-p1') return { x1: s.x, y1: s.y };
  else if (dragMode === 'linear-p2') return { x2: s.x, y2: s.y };
  else if (dragMode === 'linear-move' && startSrc && startComp) {
    const s0 = startSrc;
    const c0 = startComp;
    const dx = s.x - s0.x;
    const dy = s.y - s0.y;
    return { x1: c0.x1 + dx, y1: c0.y1 + dy, x2: c0.x2 + dx, y2: c0.y2 + dy };
  } else if (dragMode === 'radial-center') return { cx: s.x, cy: s.y };
  else if (dragMode === 'radial-rx' && activeComp) return { rx: Math.max(0.01, Math.abs(s.x - activeComp.cx)) };
  else if (dragMode === 'radial-ry' && activeComp) return { ry: Math.max(0.01, Math.abs(s.y - activeComp.cy)) };
  return null;
}

function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function assertNoBlackCorners(rect, orientedW, orientedH, straighten, msg) {
  assert.ok(rect.x >= -1e-9 && rect.y >= -1e-9 && rect.x + rect.w <= 1 + 1e-9 && rect.y + rect.h <= 1 + 1e-9, `${msg}: canvas bounds`);
  const crop = {
    aspectRatio: 'free', rotate90: 0, flipH: false, flipV: false,
    straighten, space: 'canvas', ...rect,
  };
  for (const [px, py] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const src = outputToSource({ x: px, y: py }, orientedW, orientedH, crop, false);
    assert.ok(src.x >= -1e-6 && src.x <= 1 + 1e-6 && src.y >= -1e-6 && src.y <= 1 + 1e-6,
      `${msg}: corner (${px},${py}) -> (${src.x.toFixed(6)}, ${src.y.toFixed(6)}) outside source`);
  }
}

test('crop move and all eight resize handles keep rotated corners inside valid image and preserve locked aspect', () => {
  const random = rng(41);
  const modes = ['crop-move', 'crop-nw', 'crop-ne', 'crop-sw', 'crop-se', 'crop-n', 'crop-s', 'crop-e', 'crop-w'];
  const aspects = [['free'], ['1:1'], ['16:9'], ['x', 'auto'], ['x', '4:5']];
  const configs = [
    { orientedW: 1000, orientedH: 1000, straighten: 0 },
    { orientedW: 4320, orientedH: 7680, straighten: 18.4 },
    { orientedW: 7680, orientedH: 4320, straighten: -30 },
    { orientedW: 4320, orientedH: 7680, straighten: 45 },
  ];
  for (const ctx of configs) {
    for (const mode of modes) {
      for (const [aspectRatio, ratio] of aspects) {
        const lockAspect = aspectRatio !== 'free' && ratio !== 'auto';
        for (let i = 0; i < 40; i++) {
          const raw = { x: random() * 0.5, y: random() * 0.5, w: 0.08 + random() * 0.35, h: 0.08 + random() * 0.35 };
          const fitted = fitCropToRotatedBounds(raw, ctx);
          const crop = { ...fitted, aspectRatio, rotate90: 0, flipH: false, flipV: false, straighten: ctx.straighten, space: 'canvas' };
          if (ratio) crop.xSplit = { ratio, count: 2 };
          const du = random() * 1.2 - 0.6;
          const dv = random() * 1.2 - 0.6;
          const actual = dragCropRect(mode, crop, du, dv, ctx);
          assert.ok(actual !== null, `${mode} ${aspectRatio} ${ctx.straighten}`);
          assertNoBlackCorners(actual, ctx.orientedW, ctx.orientedH, ctx.straighten, `${mode} ${aspectRatio} ${ctx.straighten}`);
          if (lockAspect) {
            assert.ok(Math.abs(actual.w / actual.h - crop.w / crop.h) < 1e-6, `${mode} preserves locked aspect`);
          }
          if (mode === 'crop-move') {
            assert.ok(Math.abs(actual.w - crop.w) < 1e-9 && Math.abs(actual.h - crop.h) < 1e-9, 'move keeps size');
          }
        }
      }
    }
  }
});

test('rotated small crop box can move freely across the full tilted portrait without getting trapped in 1/k', () => {
  const ctx = { orientedW: 4320, orientedH: 7680, straighten: 18.4 };
  // Old 1/k cage trapped y inside [0.169, 0.831].
  const start = {
    aspectRatio: 'original', rotate90: 0, flipH: false, flipV: false,
    straighten: 18.4, space: 'canvas', x: 0.35, y: 0.35, w: 0.25, h: 0.25,
  };
  const movedUp = dragCropRect('crop-move', start, -0.25, -0.45, ctx);
  assertNoBlackCorners(movedUp, ctx.orientedW, ctx.orientedH, ctx.straighten, 'movedUp');
  assert.ok(movedUp.y < 0.08, `expected crop box to reach top valid region, got y=${movedUp.y}`);

  const movedDown = dragCropRect('crop-move', start, 0.25, 0.45, ctx);
  assertNoBlackCorners(movedDown, ctx.orientedW, ctx.orientedH, ctx.straighten, 'movedDown');
  assert.ok(movedDown.y + movedDown.h > 0.92, `expected crop box to reach bottom valid region, got bottom=${movedDown.y + movedDown.h}`);
});

test('locked-aspect corner handles follow vertical, horizontal and diagonal drags and side handles slide along edges', () => {
  const ctx = { orientedW: 4320, orientedH: 7680, straighten: 0 };
  const c0 = {
    aspectRatio: 'original', rotate90: 0, flipH: false, flipV: false,
    straighten: 0, x: 0.2, y: 0.2, w: 0.3, h: 0.3,
  };
  // Pure vertical drag on SE corner must enlarge the box (previously ignored dv completely).
  const vertGrow = dragCropRect('crop-se', c0, 0, 0.2, ctx);
  assert.ok(vertGrow.w > c0.w + 0.05 && vertGrow.h > c0.h + 0.05, 'SE responds to pure vertical drag');
  assert.ok(Math.abs(vertGrow.w / vertGrow.h - 1) < 1e-9);

  // Diagonal drag along the exact aspect ray tracks 1:1.
  const diag = dragCropRect('crop-se', c0, 0.2, 0.2, ctx);
  assert.ok(Math.abs(diag.w - 0.5) < 1e-9 && Math.abs(diag.h - 0.5) < 1e-9, 'SE tracks diagonal 1:1');

  // Side handle touching top edge (y=0) must slide downward to keep growing instead of freezing.
  const topTouching = { ...c0, x: 0.1, y: 0, w: 0.3, h: 0.3 };
  const grownRight = dragCropRect('crop-e', topTouching, 0.2, 0, ctx);
  assert.ok(Math.abs(grownRight.w - 0.5) < 1e-9 && Math.abs(grownRight.h - 0.5) < 1e-9 && Math.abs(grownRight.y) < 1e-9);
});

test('toCanvasCropRect preserves exact source mapping and maxCenteredCropRect fits without black corners', () => {
  const legacy = {
    aspectRatio: 'original', rotate90: 90, flipH: false, flipV: false,
    straighten: 18.4, x: 0.15, y: 0.2, w: 0.6, h: 0.5,
  };
  const canvasRect = toCanvasCropRect(legacy, 4320, 7680);
  const migrated = { ...legacy, ...canvasRect, space: 'canvas' };
  for (const p of [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }]) {
    const a = outputToSource(p, 7680, 4320, legacy, false);
    const b = outputToSource(p, 7680, 4320, migrated, false);
    assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9, 'zero visual jump on space migration');
  }
  const maxSquare = maxCenteredCropRect(1, { orientedW: 4320, orientedH: 7680, straighten: 18.4 });
  assertNoBlackCorners(maxSquare, 4320, 7680, 18.4, 'maxSquare');
  assert.ok(Math.abs((maxSquare.w * 4320) / (maxSquare.h * 7680) - 1) < 1e-9);
});

test('straightening and angle wraparound match the original drag code', () => {
  const random = rng(42);
  for (let i = 0; i < 1000; i++) {
    const straighten = random() * 90 - 45;
    const angle = (random() * 2 - 1) * Math.PI;
    const next = (random() * 2 - 1) * Math.PI;
    assert.equal(straightenFromDrag(straighten, angle, next), referenceStraighten({ angle, crop: { straighten } }, next));
  }
});

test('mask handles match the original code when drag state or active masks are absent', () => {
  const random = rng(43);
  const modes = ['linear-p1', 'linear-p2', 'linear-move', 'radial-center', 'radial-rx', 'radial-ry'];
  for (const mode of modes) {
    for (let i = 0; i < 200; i++) {
      const s = { x: random(), y: random() };
      const start = { x: random(), y: random() };
      const component = { x1: random(), y1: random(), x2: random(), y2: random() };
      const current = { cx: random(), cy: random() };
      for (const startSrc of [null, start]) {
        for (const startComp of [undefined, component]) {
          for (const active of [null, undefined, current]) {
            assert.deepEqual(dragMaskShape(mode, s, startSrc, startComp, active), referenceMaskShape(mode, s, startSrc, startComp, active));
          }
        }
      }
    }
  }
});

const stamp = { id: 'test-step', timestamp: '12:00:00' };
function photoWithHistory(length, historyIndex) {
  const history = Array.from({ length }, (_, i) => ({ id: String(i), params: { ...createDefaultParams(), exposure: i } }));
  return { params: history[historyIndex].params, history, historyIndex, pendingEdit: true };
}

test('commit drops redo steps, keeps live parameters and clones the snapshot', () => {
  const photo = photoWithHistory(3, 1);
  photo.params = { ...photo.params, exposure: 1.5 };
  const updated = commitHistory(photo, 'Exposure', undefined, stamp);
  assert.deepEqual(updated.history.map(step => step.id), ['0', '1', stamp.id]);
  assert.equal(updated.historyIndex, 2);
  assert.equal(updated.pendingEdit, false);
  assert.equal(updated.params, photo.params);
  assert.notEqual(updated.history[2].params, updated.params);
  assert.deepEqual(updated.history[2], { ...stamp, label: 'Exposure', params: updated.params });
  assert.equal(commitHistory(photo, 'Click', { type: 'click' }, stamp).params, photo.params);
  const explicit = { ...createDefaultParams(), exposure: 2 };
  const explicitCommit = commitHistory(photo, 'Explicit', explicit, stamp);
  assert.equal(explicitCommit.params, explicit);
  assert.notEqual(explicitCommit.history[2].params, explicit);
  assert.deepEqual(explicitCommit.history[2].params, explicit);
});

test('unchanged commits keep redo, history identity, live references and saved dirty state', () => {
  for (const copied of [false, true]) {
    const photo = { ...photoWithHistory(3, 1), pendingEdit: false, relPath: 'photo.png', savedHistoryId: '1' };
    if (copied) photo.params = cloneParams(photo.params);
    assert.equal(isPhotoDirty(photo), false);
    for (const explicit of [undefined, cloneParams(photo.params), { type: 'click' }]) {
      const updated = commitHistory(photo, 'No change', explicit, stamp);
      assert.equal(updated, photo);
      assert.equal(updated.params, photo.params);
      assert.equal(updated.history, photo.history);
      assert.equal(updated.historyIndex, 1);
      assert.equal(updated.history[2].id, '2', 'redo survives');
      assert.equal(updated.savedHistoryId, '1');
      assert.equal(isPhotoDirty(updated), false);
    }
    for (const dirty of [{ metaDirty: true }, { savedHistoryId: '0' }]) {
      const unsaved = { ...photo, ...dirty };
      assert.equal(isPhotoDirty(commitHistory(unsaved, 'No change', undefined, stamp)), true);
    }
    const pending = { ...photo, pendingEdit: true };
    const cleared = commitHistory(pending, 'Returned to original', undefined, stamp);
    assert.deepEqual(cleared, { ...pending, pendingEdit: false });
    assert.equal(cleared.params, pending.params);
    assert.equal(cleared.history, pending.history);
    assert.equal(pending.pendingEdit, true, 'input remains untouched');
    assert.equal(isPhotoDirty(cleared), false);
    assert.equal(commitHistory(cleared, 'Again', undefined, stamp), cleared);
  }
});

test('history deduplication compares nested JSON content, optional fields and all scalar params', () => {
  const params = createDefaultParams();
  params.crop.xSplit = { count: 2, ratio: 'auto' };
  params.lut = { id: 'lut-test', name: 'Film', size: 17 };
  params.masks = [{ id: 'mask', components: [{ type: 'group', children: [{
    type: 'brush', strokes: [{ points: [{ x: 0.2, y: 0.3 }], radius: 0.1, feather: 0.5, flow: 1 }],
    samples: [{ r: 0.1, g: 0.2, b: 0.3 }],
  }] }], adjustments: { ...createDefaultLocalAdjustments(), toneCurve: cloneParams(params.toneCurve) } }];
  params.overlays = [{ id: 'overlay', text: 'Caption', src: 'data:image/png;base64,AA==',
    frameConfig: { fields: { author: { text: 'Name', enabled: true } } } }];
  params.legacyExtension = { enabled: true };
  params.crop.xSplit.optional = undefined;
  const photo = { params, history: [{ id: 'saved', params: cloneParams(params) }], historyIndex: 0, pendingEdit: false };
  assert.equal(commitHistory(photo, 'Copy', cloneParams(params), stamp), photo);
  const reordered = Object.fromEntries(Object.entries(params).reverse());
  assert.equal(commitHistory(photo, 'Key order', reordered, stamp), photo);
  const changed = [
    ...Object.keys(params).filter(key => typeof params[key] === 'number').map(key => p => { p[key] += 0.125; }),
    p => { p.toneCurve.rgb[1].y = 0.8; },
    p => { p.toneCurve.rgb.reverse(); },
    p => { p.hsl.red.sat = 10; },
    p => { p.colorGrading.global.hue = 10; },
    p => { p.crop.xSplit.count = 3; },
    p => { p.crop.flipH = true; },
    p => { p.lut.name = 'Other'; },
    p => { p.masks[0].components[0].children[0].strokes[0].points[0].x = 0.4; },
    p => { p.masks[0].components[0].children[0].samples[0].r = 0.4; },
    p => { p.masks[0].adjustments.toneCurve.r.push({ x: 0.5, y: 0.4 }); },
    p => { p.overlays[0].frameConfig.fields.author.text = 'Other'; },
    p => { p.overlays[0].src += 'A'; },
    p => { p.activePresetId = 'preset'; },
    p => { p.legacyExtension.enabled = false; },
    p => { p.newExtension = { version: 1 }; },
    p => { delete p.legacyExtension; },
  ];
  const before = structuredClone(params);
  for (const mutate of changed) {
    const explicit = cloneParams(params);
    mutate(explicit);
    const updated = commitHistory(photo, 'Changed', explicit, stamp);
    assert.equal(updated.history.length, 2);
    assert.equal(updated.params, explicit);
    assert.notEqual(updated.history[1].params, explicit);
    assert.deepEqual(updated.history[1].params, explicit);
  }
  assert.deepEqual(params, before, 'comparison leaves live params untouched');
  const omitted = { ...photo, params: cloneParams(params) };
  omitted.history = [{ id: 'saved', params }];
  assert.equal(commitHistory(omitted, 'Omitted optional', undefined, stamp), omitted);
});

test('unchanged commits at the history limit cannot evict saved history', () => {
  let photo = { ...photoWithHistory(HISTORY_LIMIT, HISTORY_LIMIT - 1), pendingEdit: false, savedHistoryId: '0' };
  const original = photo;
  for (let i = 0; i < HISTORY_LIMIT + 1; i++) photo = commitHistory(photo, 'No change', undefined, stamp);
  assert.equal(photo, original);
  assert.equal(photo.history[0].id, photo.savedHistoryId);
});

test('commit initializes an empty history', () => {
  const photo = { params: createDefaultParams(), history: [], historyIndex: -1, pendingEdit: true };
  const updated = commitHistory(photo, 'Initial', undefined, stamp);
  assert.equal(updated.history.length, 1);
  assert.equal(updated.historyIndex, 0);
  assert.equal(updated.params, photo.params);
});

test('commit trims the oldest step at the history limit', () => {
  const photo = photoWithHistory(HISTORY_LIMIT, HISTORY_LIMIT - 1);
  photo.params = { ...photo.params, exposure: HISTORY_LIMIT };
  const updated = commitHistory(photo, 'Exposure', undefined, stamp);
  assert.equal(updated.history.length, 200);
  assert.equal(updated.history[0].id, '1');
  assert.equal(updated.historyIndex, 199);
});

test('jump clamps both ends and deep-copies the selected parameters', () => {
  const photo = photoWithHistory(3, 1);
  for (const [target, expected] of [[-5, 0], [999, 2]]) {
    const updated = jumpHistory(photo, target);
    assert.equal(updated.historyIndex, expected);
    assert.equal(updated.pendingEdit, false);
    assert.notEqual(updated.params, photo.history[expected].params);
    assert.deepEqual(updated.params, photo.history[expected].params);
  }
});

test('stamp preserves the timestamp and original id format', () => {
  const generated = newHistoryStamp('12:00:00');
  assert.equal(generated.timestamp, '12:00:00');
  assert.match(generated.id, /^h-\d+-[a-z0-9]{1,4}$/);
});

test('brush spacing and straight-line endpoints match the original stroke behavior', () => {
  const first = { x: 0.2, y: 0.2 };
  const last = { x: 0.3, y: 0.3 };
  const next = { x: 0.4, y: 0.4 };
  const previous = { points: [first], radius: 0.2 };
  const component = { strokes: [previous, { points: [first, last], radius: 0.2 }] };
  assert.equal(extendBrushStroke({ strokes: [] }, next, false), null);
  assert.equal(extendBrushStroke({ strokes: [{ points: [] }] }, next, false), null);
  assert.equal(extendBrushStroke(component, { x: 0.31, y: 0.3 }, false), null);
  assert.equal(extendBrushStroke(component, last, true), null);
  const free = extendBrushStroke(component, next, false);
  assert.equal(free.strokes[0], previous);
  assert.deepEqual(free.strokes[1].points, [first, last, next]);
  const line = extendBrushStroke(component, next, true);
  assert.equal(line.strokes[0], previous);
  assert.deepEqual(line.strokes[1].points, [first, next]);
});

test('drag angles use the visible canvas center', () => {
  assert.equal(dragAngle(0.5, 0.5, 100, 100), 0);
  assert.equal(dragAngle(1, 0.5, 100, 100), 0);
  assert.equal(dragAngle(0.5, 1, 100, 100), Math.PI / 2);
});

// 独立的预设合并基线；用于验证保留字段、默认值与参数清理行为。
function referenceMergePreset(params, preset) {
  const merged = sanitizeParams({
    ...createDefaultParams(),
    ...cloneParams(preset.params),
    crop: cloneParams(params.crop),
    masks: params.masks,
    overlays: params.overlays,
    activePresetId: preset.id,
    presetIntensity: params.presetIntensity,
  });
  merged.masks = params.masks;
  return merged;
}

test('mergePresetParams matches the independent baseline across typical and random inputs', () => {
  const random = rng(93);
  const masks = [{ id: 'm1', name: 'Mask 1', enabled: true, inverted: false, amount: 80, components: [], adjustments: {} }];
  const overlays = [{ id: 'ov1', name: 'T', kind: 'text', visible: true, locked: false, x: 0.2, y: 0.2, w: 0.3, h: 0.1, rotation: 0, opacity: 100, behindMaskId: null, text: 'hi', fontFamily: 'Inter', fontSize: 5, bold: false, vertical: false, align: 'left', color: '#ffffff', fill: '#000000', stroke: '#000000', strokeWidth: 0 }];

  for (let i = 0; i < 40; i++) {
    const current = {
      ...createDefaultParams(),
      exposure: (random() - 0.5) * 4,
      contrast: Math.round((random() - 0.5) * 100),
      presetIntensity: Math.round(random() * 100),
      crop: {
        ...createDefaultParams().crop,
        aspectRatio: i % 2 === 0 ? '16:9' : 'free',
        x: random() * 0.2,
        y: random() * 0.2,
        w: 0.5 + random() * 0.3,
        h: 0.5 + random() * 0.3,
        rotate90: [0, 90, 180, 270][i % 4],
      },
      masks: i % 3 === 0 ? masks : [],
      overlays: i % 2 === 0 ? overlays : [],
    };
    const preset = {
      id: `preset-${i}`,
      name: `Preset ${i}`,
      category: i % 4 === 0 ? 'lut' : 'film',
      categoryLabel: 'Film',
      description: 'Test',
      params: {
        temp: Math.round((random() - 0.5) * 80),
        exposure: (random() - 0.5) * 2,
        saturation: Math.round((random() - 0.5) * 60),
        lut: i % 4 === 0 ? { id: 'lut-0123456789abcdef', name: 'Film', size: 17 } : null,
        // Preset-provided crop/masks/overlays must be overridden by current
        crop: createDefaultParams().crop,
        masks: [],
      },
    };
    const actual = mergePresetParams(current, preset);
    const expected = referenceMergePreset(current, preset);
    assert.deepEqual(actual, expected);
    assert.equal(actual.masks, current.masks, 'masks reference preserved');
    assert.notEqual(actual.crop, current.crop, 'crop cloned');
  }
});
