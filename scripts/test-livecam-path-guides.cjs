'use strict';

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  PATH_LIMITS, DEFAULT_PATH_OPTIONS, toMetric, fromMetric, presetPath, keyframePath, spreadKeys, validatePath,
  transitionPath,
} = require('../src/livecam/path.ts');
const { guideStrokes, aspectRect, centerCrop, strokePath, safeFrameStrokes } = require('../src/livecam/guides.ts');
const {
  selectionSegments, shiftKeys, applyPresetToSegments, clearSegmentsEase, segmentIsEased, keyTimeAt,
} = require('../src/livecam/pathDraft.ts');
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
  vl2Settings: null, vl2Info: null, spout: { state: 'receiving', sender: 's', width: 1920, height: 1080, fps: 60, error: null },
  error: null, ...patch,
});

test('readiness counts only unfinished steps and picks the first one', () => {
  assert.equal(remainingSteps(readySteps(status({}))), 0);
  const missing = readySteps(status({ camera: 'off', vl2: 'fail' }));
  assert.equal(remainingSteps(missing), 2);
  assert.equal(currentStep(missing), 'camera');
  assert.equal(currentStep(readySteps(status({ osc: 'fail', camera: 'on' }))), 'osc');
  assert.deepEqual(readySteps(status({ vrchat: 'fail' })).map((s) => s.state), ['fail', 'pending', 'pending', 'pending', 'pending']);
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
const { draftKeys, evenDraftKeys, retimeKey } = require('../src/livecam/pathDraft.ts');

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

test('spreadKeys keeps ease handles, and the draft maps proportions to seconds', () => {
  const keys = spreadKeys([{ pose: ZERO, ease: { out: [0.2, 0], in: [0.8, 1] } }], 5);
  assert.deepEqual(keys[0].ease, { out: [0.2, 0], in: [0.8, 1] });
  const draft = {
    preset: 'custom', options: DEFAULT_PATH_OPTIONS, customDuration: 10, shots: [], lockWorld: true,
    keys: [{ pose: ZERO, at: 0 }, { pose: ZERO, at: 0.25 }, { pose: ZERO, at: 1 }],
  };
  assert.deepEqual(draftKeys(draft).map((k) => k.t), [0, 2.5, 10]);
  assert.deepEqual(evenDraftKeys(draft.keys).map((k) => k.at), [0, 0.5, 1]);
  assert.equal(retimeKey(draft.keys, 1, 0.99)[1].at, 0.95, 'keeps a gap before the next key');
  assert.equal(retimeKey(draft.keys, 1, -1)[1].at, 0.05, 'keeps a gap after the previous key');
  assert.deepEqual(spreadKeyTimes([{ t: 0, pose: ZERO }, { t: 1, pose: ZERO }], 8).map((k) => k.t), [0, 8]);
});

test('the curve channel registry keeps future lens channels visible but disabled', () => {
  assert.deepEqual(CURVE_CHANNELS.map((c) => c.id), ['pose', 'aperture', 'exposure', 'zoom']);
  assert.equal(CURVE_CHANNELS[0].enabled, true);
  assert.ok(CURVE_CHANNELS.slice(1).every((c) => c.enabled === false));
  assert.deepEqual(LENS_CURVE_CHANNELS, ['zoom', 'aperture', 'exposure']);
});

/* ------------------------------ 曲线窗口时间轴（Flow 式多选） ------------------------------ */

const draftOf = (ats) => ({
  preset: 'custom', options: DEFAULT_PATH_OPTIONS, customDuration: 6, shots: [], lockWorld: true,
  keys: ats.map((at) => ({ pose: ZERO, at })),
});

test('a keyframe selection maps to the segments it spans', () => {
  assert.deepEqual(selectionSegments([1], 4), { from: 1, to: 1 }, 'a single key edits the segment after it');
  assert.deepEqual(selectionSegments([0, 1, 2], 4), { from: 0, to: 1 }, 'three keys cover two segments');
  assert.deepEqual(selectionSegments([0, 3], 4), { from: 0, to: 2 }, 'spans every segment in between');
  assert.deepEqual(selectionSegments([3], 4), { from: 2, to: 2 }, 'the last key falls back to the last segment');
  assert.equal(selectionSegments([], 4), null);
  assert.equal(selectionSegments([0], 1), null, 'one key has no segment');
});

test('a preset applies to every selected segment at once', () => {
  const keys = draftOf([0, 0.25, 0.5, 1]).keys;
  const range = selectionSegments([0, 1, 2, 3], keys.length);
  const eased = applyPresetToSegments(keys, range.from, range.to, 'easeInOut');
  assert.deepEqual(eased[0].ease.out, [0.42, 0]);
  assert.deepEqual(eased[1].ease.in, [0.58, 1]);
  assert.deepEqual(eased[1].ease.out, [0.42, 0], 'a middle key gets both sides');
  assert.deepEqual(eased[3].ease.in, [0.58, 1]);
  assert.ok([0, 1, 2].every((i) => segmentIsEased(eased, i)));
  assert.equal(eased[0].ease.hold, undefined);
  const cleared = clearSegmentsEase(eased, 0, 2);
  assert.ok(!segmentIsEased(cleared, 0) && !segmentIsEased(cleared, 2));
  assert.deepEqual(cleared[0].ease, {}, 'handles are removed, not just ignored');
});

test('dragging a selection shifts every chosen key and keeps them in order', () => {
  const keys = draftOf([0, 0.2, 0.4, 1]).keys;
  const ats = (list) => list.map((k) => round(k.at, 6));
  assert.deepEqual(ats(shiftKeys(keys, [1, 2], 0.1)), [0, 0.3, 0.5, 1]);
  // 相邻未选中的帧挡住去路，按能移动的最大量截断
  const blocked = ats(shiftKeys(keys, [1, 2], 0.9));
  assert.equal(blocked[2], 0.95, 'stops one gap before the untouched key');
  const back = ats(shiftKeys(keys, [1, 2], -0.9));
  assert.equal(back[1], 0.05, 'stops one gap after the previous key');
  assert.deepEqual(ats(shiftKeys(keys, [], 0.2)), [0, 0.2, 0.4, 1]);
  assert.deepEqual(ats(shiftKeys(keys, [0], 0)), [0, 0.2, 0.4, 1]);
  assert.equal(keyTimeAt(keys, 2), 0.4);
});

test('shifted key times flow through to playback seconds', () => {
  const draft = draftOf([0, 0.2, 0.4, 1]);
  const shifted = shiftKeys(draft.keys, [1], 0.3);
  assert.deepEqual(draftKeys({ ...draft, keys: shifted }).map((k) => round(k.t, 6)), [0, 2.1, 2.4, 6], 'clamped so the order survives');
});
