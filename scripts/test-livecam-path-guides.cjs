'use strict';

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  PATH_LIMITS, DEFAULT_PATH_OPTIONS, toMetric, fromMetric, presetPath, keyframePath, samplePathAt, spreadKeys, validatePath,
  transitionPath, sampleLensTrack, sampleLensTracks, withLensTracks,
} = require('../src/livecam/path.ts');
const { guideStrokes, aspectRect, centerCrop, strokePath, safeFrameStrokes } = require('../src/livecam/guides.ts');
const {
  draftKeys, evenDraftKeys, sortDraftKeys, emptyLensTracks, buildDraftPath, clampLensTracksDuration,
  getPathDraft, setPathDraft, setLensTrack, commitPathDraft, undoPathDraft, redoPathDraft, clearPathHistory,
} = require('../src/livecam/pathDraft.ts');
const { applySpan, spanAt } = require('../src/livecam/timeline.ts');
const { readySteps, remainingSteps, currentStep, sessionLine } = require('../src/livecam/readiness.ts');
const { compareShotToVl2, VL2_RESOLUTION_LONG } = require('../src/livecam/lastShot.ts');
const { peakingMask } = require('../src/livecam/peaking.ts');
const { normalizeVl2Value, VL2_SETTINGS } = require('../electron/livecam/session.cjs');

const ZERO = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/* ------------------------------ 运镜 ------------------------------ */

test('metric conversion round-trips the plugin parameter ranges', () => {
  const m = toMetric({ x: 0.5, y: -0.25, z: 1, yaw: 0.5, pitch: -0.5, roll: 0.25 });
  assert.deepEqual(m, { x: 5, y: -2.5, z: 10, yaw: 90, pitch: -40, roll: 45 });
  const back = fromMetric(m);
  assert.ok(Math.abs(back.x - 0.5) < 1e-9 && Math.abs(back.z - 1) < 1e-9);
  assert.ok(Math.abs(back.yaw - 0.5) < 1e-9 && Math.abs(back.pitch + 0.5) < 1e-9);
});

test('orbit keeps a constant distance from the point in front of the camera and turns by the sweep', () => {
  const path = presetPath('orbit', ZERO, { ...DEFAULT_PATH_OPTIONS.orbit, radius: 2.5, sweep: 180, duration: 8 });
  const start = path.sample(0);
  const mid = path.sample(4);
  const end = path.sample(8);
  assert.ok(Math.abs(mid.pose.yaw - 0.5) < 1e-6, 'half of a +180° sweep');
  // 中心点：零位正前方 2.5 米（anchor -Z 方向）
  const center = { x: 0, y: 0, z: -2.5 };
  for (const s of [start, mid, end]) {
    const p = toMetric(s.pose);
    assert.ok(Math.abs(Math.hypot(p.x - center.x, p.y - center.y, p.z - center.z) - 2.5) < 1e-6, 'radius kept');
  }
  assert.ok(Math.abs(end.pose.yaw) < 1e-6 || Math.abs(Math.abs(end.pose.yaw) - 1) < 1e-6, 'full sweep wraps yaw');
});

test('dolly and crane move only along the intended axis', () => {
  const dolly = presetPath('dolly', ZERO, { ...DEFAULT_PATH_OPTIONS.dolly, distance: 2, duration: 4 });
  assert.ok(dolly.sample(4).pose.z < 0, 'forward is -Z at the zero pose');
  assert.ok(Math.abs(dolly.sample(4).pose.y) < 1e-9);
  const crane = presetPath('crane', ZERO, { ...DEFAULT_PATH_OPTIONS.crane, height: 1.5, duration: 4 });
  assert.ok(Math.abs(crane.sample(4).pose.y - 0.15) < 1e-6, '+1.5 m = +0.15 parameter');
  assert.ok(Math.abs(crane.sample(4).pose.x) < 1e-9 && Math.abs(crane.sample(4).pose.z) < 1e-9);
  const pan = presetPath('pan', ZERO, { ...DEFAULT_PATH_OPTIONS.pan, sweep: 90, duration: 6 });
  assert.ok(Math.abs(pan.sample(3).pose.yaw - 0.25) < 1e-6);
  assert.ok(Math.abs(pan.sample(6).pose.x) < 1e-9, 'pan does not translate');
});

test('keyframes interpolate positions, take the shortest turn and carry lens values', () => {
  const path = keyframePath([
    { t: 0, pose: { x: 0, y: 0, z: 0, yaw: 170, pitch: 0, roll: 0 }, lens: { zoom: 0.2 } },
    { t: 2, pose: { x: 2, y: 0, z: 0, yaw: -170, pitch: 0, roll: 0 }, lens: { zoom: 0.6 } },
  ]);
  assert.equal(path.duration, 2);
  const mid = path.sample(1);
  assert.ok(Math.abs(mid.lens.zoom - 0.4) < 1e-6);
  // 170° → -170° 走最短方向（跨 180°），中点应在 ±180° 附近而不是 0°
  const yawDeg = mid.pose.yaw * 180;
  assert.ok(Math.abs(Math.abs(yawDeg) - 180) < 1, `mid yaw ${yawDeg}`);
});

test('validatePath rejects out-of-range moves, bad durations and shots that are too close', () => {
  assert.equal(validatePath(presetPath('crane', ZERO, { ...DEFAULT_PATH_OPTIONS.crane, height: 30, duration: 3 })).kind, 'range');
  assert.equal(validatePath(transitionPath(ZERO, ZERO, 0.2)).kind, 'duration');
  const path = presetPath('pan', ZERO, { ...DEFAULT_PATH_OPTIONS.pan, duration: 4 });
  assert.equal(validatePath(path, [1, 1.5]).kind, 'shots');
  assert.equal(validatePath(path, [1, 2, 3]), null);
  assert.equal(validatePath(path, [5]).kind, 'shots', 'shots outside the duration');
  const problem = validatePath(presetPath('dolly', { ...ZERO, z: -0.99 }, { ...DEFAULT_PATH_OPTIONS.dolly, distance: 5, duration: 2 }));
  assert.deepEqual(problem, { kind: 'range', t: problem.t, axis: 'z' });
});

test('spreadKeys distributes recorded poses evenly', () => {
  const keys = spreadKeys([{ pose: ZERO }, { pose: { ...ZERO, x: 0.2 } }, { pose: { ...ZERO, x: 0.4 } }], 6);
  assert.deepEqual(keys.map((k) => k.t), [0, 3, 6]);
  assert.equal(keys.length, PATH_LIMITS.maxKeys <= 3 ? keys.length : 3);
});

/* ------------------------------ 构图线 ------------------------------ */

test('guide geometry: thirds, golden ratio and 6×4 grids', () => {
  const thirds = guideStrokes('thirds', 300, 150);
  assert.equal(thirds.length, 4);
  assert.deepEqual(thirds[0].points, [[100, 0], [100, 150]]);
  const phi = guideStrokes('phi', 100, 100);
  assert.ok(Math.abs(phi[0].points[0][0] - 38.1966) < 0.01);
  assert.equal(guideStrokes('grid64', 600, 400).length, 8);
  assert.equal(guideStrokes('none', 300, 150).length, 0);
});

test('golden spiral and triangle stay inside the frame for all orientations', () => {
  for (const orientation of [0, 1, 2, 3]) {
    for (const flip of [false, true]) {
      for (const style of ['spiral', 'triangle', 'diagonal', 'center']) {
        const strokes = guideStrokes(style, 320, 180, orientation, flip);
        assert.ok(strokes.length > 0, style);
        for (const s of strokes) {
          for (const [x, y] of s.points) {
            assert.ok(x >= -0.01 && x <= 320.01 && y >= -0.01 && y <= 180.01, `${style} ${orientation} ${flip}: ${x},${y}`);
          }
        }
      }
    }
  }
});

test('aspect masks center the frame and conversion helpers agree', () => {
  assert.deepEqual(aspectRect(400, 200, '1:1'), { x: 100, y: 0, w: 200, h: 200 });
  const portrait = aspectRect(200, 400, '9:16');
  assert.deepEqual([portrait.x, round(portrait.y), round(portrait.w), round(portrait.h)], [0, 22.22, 200, 355.56], 'centred vertically');
  assert.deepEqual(aspectRect(400, 200, 'original'), { x: 0, y: 0, w: 400, h: 200 });
  const crop = centerCrop(1920, 1080, '4:5');
  assert.ok(Math.abs(crop.w * 1920 - 864) < 1e-6 && Math.abs(crop.h) === 1);
  assert.equal(centerCrop(1920, 1080, 'original'), null);
  assert.equal(safeFrameStrokes(100, 100).length, 2);
  assert.match(strokePath({ points: [[0, 0], [1.25, 2]], closed: true }), /^M0 0L1\.3 2Z$/);
});

/* ------------------------------ 开始前清单 ------------------------------ */

const status = (patch) => ({
  supported: true, vrchat: 'ok', osc: 'ok', vrcCamera: 'ok', vl2: 'ok', rig: 'ok', avatarId: 'a',
  controlReadVersion: 1, camera: 'on', takeover: true, worldLocked: false, pose: null, lens: null, lensRanges: null,
  vl2Settings: null, vl2Info: null, spoutAvailable: false, spout: { state: 'receiving', sender: 's', width: 1920, height: 1080, fps: 60, error: null },
  error: null, ...patch,
});

test('readiness counts only unfinished steps and picks the first one', () => {
  assert.equal(remainingSteps(readySteps(status({}))), 0);
  const missing = readySteps(status({ camera: 'off', vl2: 'fail' }));
  assert.equal(remainingSteps(missing), 2);
  assert.equal(currentStep(missing), 'camera');
  assert.equal(currentStep(readySteps(status({ osc: 'fail', camera: 'on' }))), 'osc');
  assert.deepEqual(readySteps(status({ vrchat: 'fail' })).map((s) => s.state), ['fail', 'pending', 'pending', 'pending', 'pending']);
  // Camera closed without Spout is fail; with existing Spout sender it stays checking (direct-connect allowed)
  assert.equal(readySteps(status({ camera: 'off', vrcCamera: 'fail', spoutAvailable: false }))[2].state, 'fail');
  assert.equal(readySteps(status({ camera: 'off', vrcCamera: 'fail', spoutAvailable: true }))[2].state, 'checking');
});

test('session line prioritises connection, then warnings, then readiness', () => {
  assert.deepEqual(sessionLine(status({ osc: 'fail' }), true), { tone: 'fail', kind: 'notReady', remaining: 4 });
  assert.deepEqual(sessionLine(status({ camera: 'off' }), true), { tone: 'idle', kind: 'cameraOff' });
  assert.deepEqual(sessionLine(status({ vl2: 'fail' }), true), { tone: 'warn', kind: 'noVl2' });
  assert.deepEqual(sessionLine(status({}), false), { tone: 'warn', kind: 'previewOff' });
  assert.deepEqual(sessionLine(status({ spout: { ...status({}).spout, state: 'waiting' } }), true), { tone: 'warn', kind: 'waiting' });
  assert.deepEqual(sessionLine(status({}), true), { tone: 'ok', kind: 'ready', width: 1920, height: 1080, fps: 60 });
});

/* ------------------------------ 分辨率与峰值 ------------------------------ */

test('photo size is compared with the VL2 internal resolution', () => {
  assert.equal(compareShotToVl2({ width: 3840, height: 2160 }, 2), 'match');
  assert.equal(compareShotToVl2({ width: 1920, height: 1080 }, 2), 'photoSmaller', 'QHD renders more than the 1920 photo holds');
  assert.equal(compareShotToVl2({ width: 7680, height: 4320 }, 0), 'photoLarger');
  assert.equal(compareShotToVl2({ width: 2160, height: 3840 }, 1), 'photoLarger', 'QHD is 2560 on the short side of a portrait frame');
  assert.equal(VL2_RESOLUTION_LONG.length, 4);
});

test('peaking keeps only the strongest edges', () => {
  const w = 16;
  const h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // 左半黑右半白：中间一条竖边
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = x < 8 ? 0 : 255;
    const i = (y * w + x) * 4;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
    rgba[i + 3] = 255;
  }
  const mask = peakingMask(rgba, w, h, 10);
  let on = 0;
  for (let i = 0; i < mask.length; i++) on += mask[i];
  assert.ok(on > 0 && on < w * h / 2, `edges only (${on})`);
  assert.ok(mask[8 * w + 8] === 1 || mask[8 * w + 7] === 1, 'the vertical edge is marked');
  assert.equal(mask[8 * w + 1], 0, 'flat area is not marked');
});

/* ------------------------------ VL2 设置白名单 ------------------------------ */

test('VL2 settings normalize and clamp to the documented ranges', () => {
  assert.equal(normalizeVl2Value('afMode', 2), 2);
  assert.equal(normalizeVl2Value('afMode', 9), 2);
  assert.equal(normalizeVl2Value('afMode', -3), 0);
  assert.equal(normalizeVl2Value('focusLock', true), true);
  assert.equal(normalizeVl2Value('focusLock', 0), false);
  assert.equal(normalizeVl2Value('resolution', 3), 3);
  assert.equal(normalizeVl2Value('distance', 1.7), 1);
  assert.equal(normalizeVl2Value('distance', Number.NaN), null);
  assert.equal(normalizeVl2Value('localPlayer', 'yes'), null);
  assert.equal(normalizeVl2Value('unknown', 1), null);
  assert.equal(VL2_SETTINGS.resolution.max, 3);
});

/* ------------------------------ 运镜曲线（AE Flow 式） ------------------------------ */

const {
  EASE_PRESETS, CURVE_CHANNELS, LENS_CURVE_CHANNELS, cubicBezierEase, easePreset, segmentEase, setSegmentEase,
  setEaseHandle, spreadKeyTimes,
} = require('../src/livecam/path.ts');

test('bezier easing hits the endpoints, reproduces linear and smoothstep, and stays monotonic', () => {
  const linear = cubicBezierEase([1 / 3, 1 / 3], [2 / 3, 2 / 3]);
  for (const x of [0.1, 0.25, 0.5, 0.75, 0.9]) assert.ok(Math.abs(linear(x) - x) < 1e-6, `linear ${x}`);
  assert.equal(linear(0), 0);
  assert.equal(linear(1), 1);
  const smooth = cubicBezierEase([1 / 3, 0], [2 / 3, 1]);
  assert.ok(Math.abs(smooth(0.25) - 0.15625) < 1e-6, 'smoothstep at 0.25');
  assert.ok(Math.abs(smooth(0.5) - 0.5) < 1e-6);
  const easeIn = easePreset('easeIn');
  const f = cubicBezierEase(easeIn.out, easeIn.in);
  assert.ok(f(0.5) < 0.45, 'ease-in lags at the midpoint');
  const easeOut = easePreset('easeOut');
  assert.ok(cubicBezierEase(easeOut.out, easeOut.in)(0.5) > 0.55, 'ease-out leads at the midpoint');
  let prev = 0;
  for (let i = 1; i <= 60; i++) { const v = f(i / 60); assert.ok(v >= prev - 1e-9, 'monotonic'); prev = v; }
  const back = easePreset('backOut');
  assert.ok(cubicBezierEase(back.out, back.in)(0.75) > 1, 'overshoot preset passes 1');
});

test('every preset is well formed and listed once', () => {
  assert.equal(new Set(EASE_PRESETS.map((p) => p.id)).size, EASE_PRESETS.length);
  for (const preset of EASE_PRESETS) {
    for (const handle of [preset.out, preset.in]) {
      assert.ok(handle[0] >= 0 && handle[0] <= 1, `${preset.id} x`);
      assert.ok(handle[1] >= -0.5 && handle[1] <= 1.5, `${preset.id} y`);
    }
    assert.equal(easePreset(preset.id).id, preset.id);
  }
  assert.equal(easePreset('hold').hold, true);
});

test('ease handles attach to the matching key on each side of a segment', () => {
  const keys = [
    { t: 0, pose: ZERO },
    { t: 2, pose: ZERO },
    { t: 4, pose: ZERO },
  ];
  const eased = setSegmentEase(keys, 0, 'easeIn');
  assert.deepEqual(eased[0].ease.out, [0.42, 0]);
  assert.deepEqual(eased[1].ease.in, [1, 1]);
  assert.equal(eased[1].ease.out, undefined);
  const held = setSegmentEase(keys, 1, 'hold');
  assert.equal(held[1].ease.hold, true);
  const dragged = setEaseHandle(held, 1, 'out', [0.2, 0.3]);
  assert.deepEqual(dragged[1].ease.out, [0.2, 0.3]);
  assert.equal(dragged[1].ease.hold, undefined, 'dragging a handle releases the hold');
  assert.deepEqual(setEaseHandle(keys, 0, 'in', [0.8, 0.1])[1].ease.in, [0.8, 0.1]);
  assert.deepEqual(segmentEase(keys[0], keys[1]).out, segmentEase(keys[0], keys[1]).out);
});

test('keyframe paths honour per-segment easing and hold', () => {
  const metric = (x) => ({ x, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
  const plain = keyframePath([{ t: 0, pose: metric(0) }, { t: 2, pose: metric(1) }]);
  const eased = keyframePath(setSegmentEase([{ t: 0, pose: metric(0) }, { t: 2, pose: metric(1) }], 0, 'easeIn'));
  assert.ok(eased.sample(1).pose.x < plain.sample(1).pose.x - 0.02, 'ease-in is behind linear at the midpoint');
  assert.ok(Math.abs(eased.sample(0).pose.x) < 1e-9 && Math.abs(eased.sample(2).pose.x - plain.sample(2).pose.x) < 1e-9);
  const holdKeys = setSegmentEase([{ t: 0, pose: metric(0) }, { t: 2, pose: metric(1) }], 0, 'hold');
  const held = keyframePath(holdKeys);
  assert.ok(Math.abs(held.sample(1.5).pose.x) < 1e-9, 'hold keeps the first key until the next one');
});

test('preset moves take a curve when one is set', () => {
  const opts = { ...DEFAULT_PATH_OPTIONS.dolly, distance: 2, duration: 4 };
  const straight = presetPath('dolly', ZERO, opts);
  const eased = presetPath('dolly', ZERO, { ...opts, curve: easePreset('easeIn') });
  assert.ok(eased.sample(2).pose.z > straight.sample(2).pose.z, 'forward travel is slower at half time');
  assert.ok(Math.abs(eased.sample(4).pose.z - straight.sample(4).pose.z) < 1e-9);
});

test('spreadKeys keeps ease handles, and draftKeys/evenDraftKeys work directly in seconds', () => {
  const keys = spreadKeys([{ pose: ZERO, ease: { out: [0.2, 0], in: [0.8, 1] } }], 5);
  assert.deepEqual(keys[0].ease, { out: [0.2, 0], in: [0.8, 1] });
  const draft = {
    preset: 'custom', options: DEFAULT_PATH_OPTIONS, customDuration: 10, spans: [], shots: [], lockWorld: true,
    keys: [{ t: 0, pose: ZERO }, { t: 2.5, pose: ZERO }, { t: 10, pose: ZERO }],
  };
  assert.deepEqual(draftKeys(draft).map((k) => k.t), [0, 2.5, 10]);
  assert.deepEqual(evenDraftKeys(draft.keys, 10).map((k) => k.t), [0, 5, 10]);
  assert.deepEqual(spreadKeyTimes([{ t: 0, pose: ZERO }, { t: 1, pose: ZERO }], 8).map((k) => k.t), [0, 8]);
});

test('the curve channel registry enables camera, aperture, exposure, and zoom channels', () => {
  assert.deepEqual(CURVE_CHANNELS.map((c) => c.id), ['pose', 'aperture', 'exposure', 'zoom']);
  assert.ok(CURVE_CHANNELS.every((c) => c.enabled === true));
  assert.deepEqual(LENS_CURVE_CHANNELS, ['zoom', 'aperture', 'exposure']);
});

test('sampleLensTrack and withLensTracks animate aperture, exposure, and zoom independently', () => {
  assert.equal(sampleLensTrack([], 1), undefined);
  assert.equal(sampleLensTrack([{ t: 2, value: 0.4 }], 0), 0.4);
  assert.equal(sampleLensTrack([{ t: 2, value: 0.4 }], 5), 0.4);

  const linear = [{ t: 1, value: 0.2 }, { t: 3, value: 0.8 }];
  assert.equal(sampleLensTrack(linear, 0), 0.2);
  assert.ok(Math.abs(sampleLensTrack(linear, 2) - 0.5) < 1e-6);
  assert.equal(sampleLensTrack(linear, 5), 0.8);

  const held = [{ t: 0, value: 0.2, ease: { hold: true } }, { t: 4, value: 0.9 }];
  assert.equal(sampleLensTrack(held, 2), 0.2);
  assert.equal(sampleLensTrack(held, 4), 0.9);

  const eased = applySpan([{ t: 0, value: 0 }, { t: 4, value: 1 }], [], 0, 1, 'easeIn');
  assert.ok(sampleLensTrack(eased.keys, 2) < 0.45, 'easeIn lens track lags at midpoint');

  // 预设运镜 + 独立镜头轨道（如推拉 + 焦距/光圈/曝光）
  const base = presetPath('dolly', ZERO, { ...DEFAULT_PATH_OPTIONS.dolly, duration: 4 });
  const combined = withLensTracks(base, {
    aperture: [{ t: 0, value: 0.1 }, { t: 4, value: 0.9 }],
    exposure: [{ t: 0, value: 0.5 }, { t: 4, value: 0.7 }],
    zoom: [{ t: 0, value: 0.2 }, { t: 4, value: 0.6 }],
  });
  const mid = combined.sample(2);
  assert.ok(Math.abs(mid.lens.aperture - 0.5) < 1e-6);
  assert.ok(Math.abs(mid.lens.exposure - 0.6) < 1e-6);
  assert.ok(Math.abs(mid.lens.zoom - 0.4) < 1e-6);
  assert.equal(sampleLensTracks({ aperture: [], exposure: [], zoom: [] }, 1), null);
});

test('lensTracks integrate with buildDraftPath, duration clamping, and undo/redo history', () => {
  clearPathHistory();
  setPathDraft({
    preset: 'dolly',
    customDuration: 6,
    keys: [{ t: 0, pose: ZERO }, { t: 6, pose: ZERO }],
    spans: [],
    lensTracks: emptyLensTracks(),
    shots: [],
  });
  clearPathHistory();

  setLensTrack('aperture', { keys: [{ t: 0, value: 0.2 }, { t: 4, value: 0.8 }], spans: [] }, true);
  setLensTrack('zoom', { keys: [{ t: 0, value: 0.1 }, { t: 6, value: 0.7 }], spans: [] }, true);
  assert.equal(getPathDraft().lensTracks.aperture.keys.length, 2);
  assert.equal(getPathDraft().lensTracks.zoom.keys.length, 2);

  const clamped = clampLensTracksDuration(getPathDraft().lensTracks, 3);
  assert.equal(clamped.aperture.keys[1].t, 3);
  assert.equal(clamped.zoom.keys[1].t, 3);

  const built = buildDraftPath(getPathDraft(), ZERO);
  assert.ok(Math.abs(built.sample(2).lens.aperture - 0.5) < 1e-6);

  assert.equal(undoPathDraft(), true);
  assert.equal(getPathDraft().lensTracks.zoom.keys.length, 0);
  assert.equal(getPathDraft().lensTracks.aperture.keys.length, 2);
  assert.equal(redoPathDraft(), true);
  assert.equal(getPathDraft().lensTracks.zoom.keys.length, 2);
  clearPathHistory();
});

/* ------------------------------ 秒制草稿、延长播放与整段采样（TODO-104） ------------------------------ */

test('keyframePath honors opts.duration beyond the last key and holds final pose', () => {
  const metric = (x) => ({ x, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
  const path = keyframePath([{ t: 0, pose: metric(0) }, { t: 4, pose: metric(3) }], 'linear', { duration: 10 });
  assert.equal(path.duration, 10);
  const atEnd = path.sample(4).pose;
  const held = path.sample(8).pose;
  assert.ok(Math.abs(held.x - atEnd.x) < 1e-9 && Math.abs(held.x - 0.3) < 1e-9);
  assert.deepEqual(samplePathAt(path, -5).pose, path.sample(0).pose);
  assert.deepEqual(samplePathAt(path, 99).pose, atEnd);
});

test('two-key easeInOut span lags behind linear at t=1 s', () => {
  const linearKeys = [{ t: 0, pose: ZERO }, { t: 4, pose: { ...ZERO, x: 0.4 } }];
  const linearPath = keyframePath(draftKeys({
    preset: 'custom', options: DEFAULT_PATH_OPTIONS, customDuration: 4, keys: linearKeys, spans: [], shots: [], lockWorld: true,
  }), 'linear', { duration: 4 });
  const eased = applySpan(linearKeys, [], 0, 1, 'easeInOut');
  const easedPath = keyframePath(draftKeys({
    preset: 'custom', options: DEFAULT_PATH_OPTIONS, customDuration: 4, keys: eased.keys, spans: eased.spans, shots: [], lockWorld: true,
  }), 'linear', { duration: 4 });
  assert.ok(easedPath.sample(1).pose.x < linearPath.sample(1).pose.x - 0.01, 'easeInOut moves slower early');
  assert.ok(Math.abs(easedPath.sample(4).pose.x - 0.4) < 1e-6);
});

test('sortDraftKeys remaps span indices and base when keys arrive out of order', () => {
  const unordered = [
    { t: 0, pose: ZERO },
    { t: 4, pose: { ...ZERO, x: 0.4 } },
    { t: 2, pose: { ...ZERO, x: 0.2 } },
  ];
  const span = {
    id: 'span-order',
    from: 1,
    to: 2,
    preset: 'easeIn',
    curve: { out: [0.42, 0], in: [1, 1] },
    base: [4, 2],
  };
  const sorted = sortDraftKeys(unordered, [span]);
  assert.deepEqual(sorted.keys.map((k) => k.t), [0, 2, 4]);
  const hit = spanAt(sorted.spans, 1);
  assert.ok(hit && hit.id === 'span-order');
  assert.equal(hit.from, 1);
  assert.equal(hit.to, 2);
  assert.deepEqual(hit.base, [2, 4]);
  assert.equal(spanAt(sorted.spans, 0), null);
});

test('validatePath rejects keyframes closer than 0.01 s', () => {
  const metric = (x) => ({ x, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
  const bad = keyframePath([
    { t: 0, pose: metric(0) },
    { t: 0.004, pose: metric(0.2) },
    { t: 4, pose: metric(1) },
  ], 'linear', { duration: 4 });
  assert.deepEqual(validatePath(bad), { kind: 'keys' });
});

test('commitPathDraft / undoPathDraft / redoPathDraft maintain a bounded snapshot stack', () => {
  clearPathHistory();
  setPathDraft({ customDuration: 6, keys: [{ t: 0, pose: ZERO }, { t: 6, pose: ZERO }], spans: [], shots: [] });
  clearPathHistory();
  // 拖动过程中 setPathDraft 不记历史
  setPathDraft({ keys: [{ t: 0, pose: ZERO }, { t: 4, pose: ZERO }] });
  assert.equal(undoPathDraft(), false);
  // 松手 commitPathDraft({}) 入栈
  commitPathDraft({});
  assert.equal(getPathDraft().keys[1].t, 4);
  assert.equal(undoPathDraft(), true);
  assert.equal(getPathDraft().keys[1].t, 6);
  assert.equal(redoPathDraft(), true);
  assert.equal(getPathDraft().keys[1].t, 4);
  clearPathHistory();
});
