require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDefaultParams, cloneParams, sanitizeParams } = require('../src/constants/defaults.ts');
const { dragAngle, dragCropRect, straightenFromDrag } = require('../src/develop/cropDrag.ts');
const { commitHistory, HISTORY_LIMIT, jumpHistory, newHistoryStamp } = require('../src/develop/history.ts');
const { dragMaskShape, extendBrushStroke } = require('../src/develop/maskDrag.ts');
const { mergePresetParams } = require('../src/develop/presets.ts');

// 参照：App.tsx 2026-11-19 handleDragMove 原文，禁止随被测实现修改。
function referenceCrop(dragMode, c0, du, dv) {
  let { x, y, w, h } = c0;
  const lockAspect = c0.aspectRatio !== 'free' && !(c0.aspectRatio === 'x' && c0.xSplit?.ratio === 'auto');
  const ar = (c0.w / c0.h) || 1;
  const minS = 0.05;
  if (dragMode === 'crop-move') {
    x = Math.max(0, Math.min(1 - w, x + du));
    y = Math.max(0, Math.min(1 - h, y + dv));
  } else {
    let l = x,
      t = y,
      r = x + w,
      b = y + h;
    if (dragMode.includes('w')) l = Math.max(0, Math.min(r - minS, l + du));
    if (dragMode.includes('e')) r = Math.min(1, Math.max(l + minS, r + du));
    if (dragMode === 'crop-n' || dragMode === 'crop-nw' || dragMode === 'crop-ne') t = Math.max(0, Math.min(b - minS, t + dv));
    if (dragMode === 'crop-s' || dragMode === 'crop-sw' || dragMode === 'crop-se') b = Math.min(1, Math.max(t + minS, b + dv));
    if (lockAspect) {
      if (dragMode === 'crop-n' || dragMode === 'crop-s') {
        const nw = (b - t) * ar;
        const cxm = (l + r) / 2;
        l = cxm - nw / 2;
        r = cxm + nw / 2;
      } else {
        const nh = (r - l) / ar;
        if (dragMode.includes('n')) t = b - nh;
        else if (dragMode.includes('s') || dragMode === 'crop-e' || dragMode === 'crop-w') {
          if (dragMode === 'crop-e' || dragMode === 'crop-w') {
            const cym = (t + b) / 2;
            t = cym - nh / 2;
            b = cym + nh / 2;
          } else b = t + nh;
        }
      }
      if (l < 0 || t < 0 || r > 1 || b > 1) return null;
    }
    x = l;
    y = t;
    w = r - l;
    h = b - t;
  }
  return { x, y, w, h };
}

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

test('crop move and all eight resize handles match the original drag code', () => {
  const random = rng(41);
  const modes = ['crop-move', 'crop-nw', 'crop-ne', 'crop-sw', 'crop-se', 'crop-n', 'crop-s', 'crop-e', 'crop-w'];
  const aspects = [['free'], ['1:1'], ['16:9'], ['x', 'auto'], ['x', '4:5']];
  for (const mode of modes) {
    for (const [aspectRatio, ratio] of aspects) {
      for (let i = 0; i < 200; i++) {
        const crop = { x: random() * 0.5, y: random() * 0.5, w: 0.05 + random() * 0.45, h: 0.05 + random() * 0.45, aspectRatio };
        if (ratio) crop.xSplit = { ratio, count: 2 };
        const du = random() * 1.2 - 0.6;
        const dv = random() * 1.2 - 0.6;
        assert.deepEqual(dragCropRect(mode, crop, du, dv), referenceCrop(mode, crop, du, dv), `${mode} ${aspectRatio} ${ratio ?? ''}`);
      }
    }
  }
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
  const updated = commitHistory(photo, 'Exposure', undefined, stamp);
  assert.deepEqual(updated.history.map(step => step.id), ['0', '1', stamp.id]);
  assert.equal(updated.historyIndex, 2);
  assert.equal(updated.pendingEdit, false);
  assert.equal(updated.params, photo.params);
  assert.notEqual(updated.history[2].params, updated.params);
  assert.deepEqual(updated.history[2], { ...stamp, label: 'Exposure', params: updated.params });
  assert.equal(commitHistory(photo, 'Click', { type: 'click' }, stamp).params, photo.params);
  const explicit = createDefaultParams();
  assert.equal(commitHistory(photo, 'Explicit', explicit, stamp).params, explicit);
});

test('commit trims the oldest step at the history limit', () => {
  const photo = photoWithHistory(HISTORY_LIMIT, HISTORY_LIMIT - 1);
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

// 参照：App.tsx 2026-11-24 handleApplyPreset 原文，禁止随被测实现修改。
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

test('mergePresetParams matches App.tsx 2026-11-24 handleApplyPreset across typical and random inputs', () => {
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
