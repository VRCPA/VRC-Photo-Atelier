'use strict';

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  POS_RANGE_M,
  YAW_RANGE_DEG,
  PITCH_RANGE_DEG,
  ZERO_POSE,
  cameraBasis,
  integrate,
  wheelStep,
  wrapYaw,
  joystickVector,
  shapeJoystick,
  speedFromSlider,
  sliderFromSpeed,
  poseEquals,
} = require('../src/livecam/poseMath.ts');

const { lensDisplay, lensToSlider, lensToFineSlider, lensFromSlider, stepLensValue, canStepLensValue } = require('../src/livecam/lens.ts');
const { createControlReadback } = require('../src/livecam/controlReadback.ts');

test('lens readback cannot replace a released slider with an old value while the write is pending', () => {
  const readback = createControlReadback();
  const local = { zoom: 0.42, aperture: 0.4, exposure: 0.5 };
  readback.remember({ zoom: local.zoom, aperture: local.aperture }, 0);
  assert.deepEqual(readback.merge(local, { zoom: 0.85, aperture: 0.8, exposure: 0.6 }, 600), { ...local, exposure: 0.6 });
  assert.deepEqual(readback.merge(local, { zoom: 0.42000001, aperture: 0.8, exposure: 0.5 }, 2400), local);
  assert.equal(readback.merge(local, { ...local, zoom: 0.6, aperture: 0.8 }, 4400).zoom, 0.6);
  assert.equal(readback.merge(local, { ...local, aperture: 0.8 }, 8200).aperture, 0.8);
});

test('a delayed pitch read cannot undo a vertical move when yaw starts', () => {
  const readback = createControlReadback();
  readback.remember({ pitch: 0.25 }, 0);
  readback.remember({ yaw: -0.2 }, 900);
  const local = { ...ZERO_POSE, pitch: 0.25, yaw: -0.2 };
  assert.deepEqual(readback.merge(local, { ...ZERO_POSE, x: 0.1 }, 1000), { ...local, x: 0.1 });
  assert.deepEqual(readback.merge(local, { ...ZERO_POSE, pitch: 0.25 }, 2500), local);
  readback.clear();
  assert.deepEqual(readback.merge(local, ZERO_POSE, 2600), ZERO_POSE);
});

test('the 30 Hz path sends and displays each changed sample immediately despite early and late ticks', async (t) => {
  const React = require('react');
  const { getSettings, updateSettings } = require('../src/settings/settings.ts');
  const { liveCamActions } = require('../src/livecam/session.ts');
  const { resetPose, usePose } = require('../src/livecam/pose.ts');
  const { playPath, stopPath } = require('../src/livecam/pathPlayer.ts');
  const previous = getSettings().livecam;
  const sent = [];
  const displayed = [];
  const samples = [];
  let now = 0;
  let tick;
  let unsubscribe;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', (callback, interval) => {
    assert.equal(interval, 33);
    tick = callback;
    return 1;
  });
  t.mock.method(globalThis, 'clearInterval', () => {});
  t.mock.method(globalThis, 'setTimeout', () => 2);
  t.mock.method(globalThis, 'clearTimeout', () => {});
  t.mock.method(liveCamActions, 'sendPose', (pose) => sent.push([now, pose.x]));
  t.mock.method(React, 'useSyncExternalStore', (subscribe, getSnapshot) => {
    unsubscribe = subscribe(() => displayed.push([now, getSnapshot().x]));
    return getSnapshot();
  });

  updateSettings({ livecam: { ...previous, motion: 'control' } });
  try {
    usePose();
    const playback = playPath({
      duration: 0.1,
      sample(time) {
        const pose = { ...ZERO_POSE, x: 0.1 + time };
        samples.push([now, pose.x]);
        return { pose, lens: null };
      },
    }, { source: 'ui', label: '30 Hz timing' });
    for (const time of [57, 66, 100]) {
      now = time;
      tick();
    }
    assert.equal(await playback, 'done');
    assert.deepEqual([...sent], samples);
    assert.deepEqual(displayed, samples);
  } finally {
    unsubscribe?.();
    stopPath('user');
    resetPose();
    updateSettings({ livecam: previous });
  }
});

function approx(a, b, eps = 1e-6, msg) {
  assert.ok(Math.abs(a - b) <= eps, `${msg ?? 'approx'}: expected ${b}, got ${a}`);
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function len(v) {
  return Math.hypot(v.x, v.y, v.z);
}

function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

test('cameraBasis matches zero pose, 90deg yaw, 40deg pitch, and forms orthonormal basis across 1000 random poses', () => {
  assert.equal(POS_RANGE_M, 10);
  assert.equal(YAW_RANGE_DEG, 180);
  assert.equal(PITCH_RANGE_DEG, 80);

  // 零位：镜头在模型视点正前方 1 米看向模型 → forward=(0,0,-1), right=(-1,0,0), up=(0,1,0)
  const b0 = cameraBasis(ZERO_POSE);
  approx(b0.forward.x, 0); approx(b0.forward.y, 0); approx(b0.forward.z, -1); // 镜头朝模型走近
  approx(b0.right.x, -1);  approx(b0.right.y, 0);   approx(b0.right.z, 0);    // 镜头右方 = Anchor -X
  approx(b0.up.x, 0);      approx(b0.up.y, 1);      approx(b0.up.z, 0);       // 镜头上方 = Anchor +Y

  // yaw = 0.5（+90° 右转）→ forward = (-1, 0, 0)（看向原镜头右侧）
  const bYaw = cameraBasis({ ...ZERO_POSE, yaw: 0.5 });
  approx(bYaw.forward.x, -1); approx(bYaw.forward.y, 0); approx(bYaw.forward.z, 0);

  // pitch = 0.5（+40° 低头）→ forward.y < 0（镜头向下看）
  const bPitch = cameraBasis({ ...ZERO_POSE, pitch: 0.5 });
  assert.ok(bPitch.forward.y < -0.6, 'pitch > 0 应让镜头低头（forward.y < 0）');
  approx(bPitch.forward.y, -Math.sin((40 * Math.PI) / 180));

  // 随机 1000 组：单位长度且两两正交
  const random = rng(94);
  for (let i = 0; i < 1000; i++) {
    const p = {
      x: random() * 2 - 1,
      y: random() * 2 - 1,
      z: random() * 2 - 1,
      yaw: random() * 2 - 1,
      pitch: random() * 2 - 1,
    };
    const b = cameraBasis(p);
    approx(len(b.forward), 1, 1e-6, 'forward unit');
    approx(len(b.right), 1, 1e-6, 'right unit');
    approx(len(b.up), 1, 1e-6, 'up unit');
    approx(dot(b.forward, b.right), 0, 1e-6, 'forward ⊥ right');
    approx(dot(b.forward, b.up), 0, 1e-6, 'forward ⊥ up');
    approx(dot(b.right, b.up), 0, 1e-6, 'right ⊥ up');
  }
});

test('integrate moves correctly for W, D, E, clamps at ±10m edge, wraps yaw across ±180deg, and guards NaN', () => {
  const noLook = { yawDeg: 0, pitchDeg: 0 };

  // 零位按 W 前进 1 秒、速度 1 m/s → z 减少 0.1（镜头朝模型走近 1 米）
  const w = integrate(ZERO_POSE, { forward: 1, right: 0, lift: 0 }, noLook, 1, 1);
  approx(w.pose.z, -0.1);
  approx(w.pose.x, 0);
  approx(w.pose.y, 0);
  assert.equal(w.atEdge, false);

  // 零位按 D 右移 1 秒、速度 1 m/s → x 减少 0.1（画面向右平移 1 米）
  const d = integrate(ZERO_POSE, { forward: 0, right: 1, lift: 0 }, noLook, 1, 1);
  approx(d.pose.x, -0.1);
  approx(d.pose.z, 0);

  // 零位按 E 上升 1 秒、速度 1 m/s → y 增加 0.1（镜头沿 Anchor +Y 升高 1 米，不受 pitch 影响）
  const e = integrate({ ...ZERO_POSE, pitch: 0.5 }, { forward: 0, right: 0, lift: 1 }, noLook, 1, 1);
  approx(e.pose.y, 0.1);
  approx(e.pose.x, 0);
  approx(e.pose.z, 0);

  // 越界 clamp + atEdge=true
  const edge = integrate({ ...ZERO_POSE, z: -0.95 }, { forward: 1, right: 0, lift: 0 }, noLook, 2, 1);
  assert.equal(edge.pose.z, -1);
  assert.equal(edge.atEdge, true);

  // yaw 跨 ±180° 回绕连续（+175° + 10° = -175°；-175° - 10° = +175°）
  const wrapPos = integrate({ ...ZERO_POSE, yaw: 175 / 180 }, { forward: 0, right: 0, lift: 0 }, { yawDeg: 10, pitchDeg: 0 }, 1, 0.016);
  approx(wrapPos.pose.yaw, -175 / 180, 1e-6, '跨 +180° 右转应回绕到 -175°');
  const wrapNeg = integrate({ ...ZERO_POSE, yaw: -175 / 180 }, { forward: 0, right: 0, lift: 0 }, { yawDeg: -10, pitchDeg: 0 }, 1, 0.016);
  approx(wrapNeg.pose.yaw, 175 / 180, 1e-6, '跨 -180° 左转应回绕到 +175°');

  // pitch clamp ±80°
  const pMax = integrate({ ...ZERO_POSE, pitch: 0.9 }, { forward: 0, right: 0, lift: 0 }, { yawDeg: 0, pitchDeg: 40 }, 1, 0.016);
  assert.equal(pMax.pose.pitch, 1);
  const pMin = integrate({ ...ZERO_POSE, pitch: -0.9 }, { forward: 0, right: 0, lift: 0 }, { yawDeg: 0, pitchDeg: -40 }, 1, 0.016);
  assert.equal(pMin.pose.pitch, -1);

  // wrapYaw 端点
  assert.equal(wrapYaw(1), -1);
  assert.equal(wrapYaw(-1), -1);
  approx(wrapYaw(0), 0);

  // 非法输入原样返回旧位姿
  const orig = { x: 0.2, y: -0.1, z: 0.3, yaw: 0.1, pitch: -0.2 };
  const bad = integrate(orig, { forward: NaN, right: 0, lift: 0 }, noLook, 1, 0.016);
  assert.deepEqual(bad.pose, orig);
  assert.equal(bad.atEdge, false);
});

test('wheelStep, joystickVector, shapeJoystick, speed slider roundtrip, and poseEquals', () => {
  // 滚轮向上 1 格（notches=+1），速度 2 m/s → 沿 forward 前进 0.5 米 → z -= 0.05
  const w = wheelStep(ZERO_POSE, 1, 2);
  approx(w.pose.z, -0.05);
  assert.equal(w.atEdge, false);

  // 摇杆坐标变换：向上拖 dy=-50（半径 50）→ y=+1；超出半径 clamp 到单位圆
  assert.deepEqual(joystickVector(0, -50, 50), { x: 0, y: 1 });
  assert.deepEqual(joystickVector(50, 0, 50), { x: 1, y: 0 });
  const clamped = joystickVector(100, -100, 50);
  approx(Math.hypot(clamped.x, clamped.y), 1);

  // 摇杆死区 0.12 与 m^1.6 曲线
  assert.deepEqual(shapeJoystick({ x: 0.08, y: 0.08 }), { x: 0, y: 0 }); // hypot≈0.113 ≤ 0.12
  const half = shapeJoystick({ x: 0, y: 0.56 }); // norm = (0.56 - 0.12) / 0.88 = 0.5
  approx(half.x, 0);
  approx(half.y, Math.pow(0.5, 1.6));
  const full = shapeJoystick({ x: 0, y: 1 });
  approx(full.y, 1);

  // 速度滑块往返：s=0→0.1, s=50→1, s=100→10
  approx(speedFromSlider(0), 0.1);
  approx(speedFromSlider(50), 1);
  approx(speedFromSlider(100), 10);
  for (const s of [0, 15, 50, 73, 100]) {
    approx(sliderFromSpeed(speedFromSlider(s)), s, 1e-6);
  }

  assert.equal(poseEquals(ZERO_POSE, { ...ZERO_POSE, x: 5e-5 }), true);
  assert.equal(poseEquals(ZERO_POSE, { ...ZERO_POSE, x: 5e-3 }), false);
});

test('lensDisplay and slider conversion cover ranges, endpoints, midpoints, missing ranges, and invalid inputs', () => {
  const ranges = { zoomMin: 12, zoomMax: 300, apertureMin: 1.4, apertureMax: 22, exposureRange: 3 };

  // Zoom: 12 * (300/12)^x
  assert.equal(lensDisplay('zoom', 0, ranges), '12 mm');
  assert.equal(lensDisplay('zoom', 0.5, ranges), '60 mm'); // 12 * sqrt(25) = 60
  assert.equal(lensDisplay('zoom', 1, ranges), '300 mm');

  // Aperture: 1.4 * (22/1.4)^(1-x) (VL2: 0 = F_max 景深关闭, 1 = F_min 最大光圈; <10 1 decimal, ≥10 integer)
  assert.equal(lensDisplay('aperture', 0, ranges), 'f/22');
  assert.equal(lensDisplay('aperture', 0.5, ranges), 'f/5.5'); // 1.4 * sqrt(22/1.4) ≈ 5.549 → 5.5
  assert.equal(lensDisplay('aperture', 1, ranges), 'f/1.4');
  // 与真实 OSCQuery fixture 交叉验证：f/1–22 下 x ≈ 0.327268541 对应 f/8.0
  assert.equal(lensDisplay('aperture', 0.327268541, { ...ranges, apertureMin: 1, apertureMax: 22 }), 'f/8.0');

  // Exposure: (2x-1)*3, U+2212 minus sign
  assert.equal(lensDisplay('exposure', 0, ranges), '\u22123.0 EV');
  assert.equal(lensDisplay('exposure', 0.5, ranges), '0 EV');
  assert.equal(lensDisplay('exposure', 1, ranges), '+3.0 EV');

  // 无量程：百分比
  assert.equal(lensDisplay('zoom', 0.35, null), '35%');
  assert.equal(lensDisplay('aperture', 0, null), '0%');
  assert.equal(lensDisplay('exposure', 1, null), '100%');

  // 非法输入 clamp / 安全降级
  assert.equal(lensDisplay('zoom', NaN, ranges), '12 mm');
  assert.equal(lensDisplay('zoom', 2, null), '100%');
  assert.equal(lensDisplay('exposure', -0.5, null), '0%');

  // Slider 往返
  assert.equal(lensToSlider(0.354), 35);
  assert.equal(lensToFineSlider(0.42), 42);
  assert.equal(lensToFineSlider(0.99896), 99.9);
  assert.equal(lensToFineSlider(NaN), 0);
  assert.equal(lensFromSlider(35), 0.35);
  assert.equal(lensToSlider(NaN), 0);
  assert.equal(lensFromSlider(150), 1);
});

test('stepLensValue and canStepLensValue step by 1 display unit across ranges, boundaries, and fallback', () => {
  const ranges = { zoomMin: 12, zoomMax: 300, apertureMin: 1.4, apertureMax: 22, exposureRange: 3 };

  // Zoom: ±1 mm（含长焦端与边界）
  assert.equal(canStepLensValue('zoom', 0, -1, ranges), false);
  assert.equal(canStepLensValue('zoom', 0, 1, ranges), true);
  assert.equal(lensDisplay('zoom', stepLensValue('zoom', 0, 1, ranges), ranges), '13 mm');
  assert.equal(lensDisplay('zoom', stepLensValue('zoom', 0.5, 1, ranges), ranges), '61 mm');
  assert.equal(lensDisplay('zoom', stepLensValue('zoom', 0.5, -1, ranges), ranges), '59 mm');
  const at299 = stepLensValue('zoom', 1, -1, ranges);
  assert.equal(lensDisplay('zoom', at299, ranges), '299 mm');
  assert.equal(lensDisplay('zoom', lensFromSlider(lensToFineSlider(at299)), ranges), '299 mm');
  assert.equal(stepLensValue('zoom', at299, 1, ranges), 1);
  assert.equal(canStepLensValue('zoom', 1, 1, ranges), false);

  // Aperture: 滑块右移(+1)=开大光圈(F值减小)，<10 时 ±0.1，≥10 时 ±1，且 f/10 ↔ f/9.9 对称可逆
  assert.equal(canStepLensValue('aperture', 0, -1, ranges), false);
  assert.equal(lensDisplay('aperture', stepLensValue('aperture', 0, 1, ranges), ranges), 'f/21');
  const at10 = 1 - Math.log(10 / 1.4) / Math.log(22 / 1.4);
  assert.equal(lensDisplay('aperture', at10, ranges), 'f/10');
  const at99 = stepLensValue('aperture', at10, 1, ranges);
  assert.equal(lensDisplay('aperture', at99, ranges), 'f/9.9');
  assert.equal(lensDisplay('aperture', stepLensValue('aperture', at99, -1, ranges), ranges), 'f/10');
  assert.equal(lensDisplay('aperture', stepLensValue('aperture', at10, -1, ranges), ranges), 'f/11');
  assert.equal(lensDisplay('aperture', stepLensValue('aperture', 1, -1, ranges), ranges), 'f/1.5');
  assert.equal(canStepLensValue('aperture', 1, 1, ranges), false);

  // Exposure: ±0.1 EV
  const plus01 = stepLensValue('exposure', 0.5, 1, ranges);
  assert.equal(lensDisplay('exposure', plus01, ranges), '+0.1 EV');
  assert.equal(lensDisplay('exposure', stepLensValue('exposure', plus01, -1, ranges), ranges), '0 EV');
  assert.equal(lensDisplay('exposure', stepLensValue('exposure', 0.5, -1, ranges), ranges), '\u22120.1 EV');
  assert.equal(canStepLensValue('exposure', 0, -1, ranges), false);
  assert.equal(canStepLensValue('exposure', 1, 1, ranges), false);

  // 无量程回退 ±1%
  assert.equal(stepLensValue('zoom', 0.35, 1, null), 0.36);
  assert.equal(stepLensValue('zoom', 0.35, -1, null), 0.34);
  assert.equal(canStepLensValue('zoom', 0, -1, null), false);
  assert.equal(canStepLensValue('zoom', 1, 1, null), false);
});
