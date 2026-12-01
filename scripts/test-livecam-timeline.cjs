'use strict';

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const { EASE_PRESETS, cubicBezierEase, easePreset } = require('../src/livecam/path.ts');
const {
  TIME_MIN_SPAN, KEY_GAP,
  clampView, fitView, zoomView, panView,
  invertEase, monotoneCurve, curveIsSpanable,
  spanAt, applySpan, reapplySpan, clearSpans, resetSpan, retimeWithSpans,
  moveSelection, nudgeSelection, insertKeyAt, insertLensKeyAt, nextInsertTime,
  adjustSpansAfterInsert, adjustSpansAfterDelete, deleteKeys, reorderKeys, snapTime,
  keysInBand, tickStep,
} = require('../src/livecam/timeline.ts');

const ZERO = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
const makeKeys = (times) => times.map((t, i) => ({ t, pose: { ...ZERO, x: i * 0.1 } }));

/* ------------------------------ 曲线可逆性 ------------------------------ */

test('invertEase accurately inverts monotone curves and linear stays identity', () => {
  const easeInOut = easePreset('easeInOut');
  const fwd = cubicBezierEase(easeInOut.out, easeInOut.in);
  const inv = invertEase(easeInOut);
  for (let i = 0; i <= 20; i++) {
    const x = i * 0.05;
    assert.ok(Math.abs(inv(fwd(x)) - x) < 2e-3, `easeInOut round-trip at x=${x}`);
    assert.ok(Math.abs(fwd(inv(x)) - x) < 2e-3, `easeInOut inverse round-trip at y=${x}`);
  }

  const linearInv = invertEase(easePreset('linear'));
  for (const y of [0, 0.1, 0.33, 0.5, 0.87, 1]) {
    assert.ok(Math.abs(linearInv(y) - y) < 1e-6, `linear inverse at ${y}`);
  }
});

test('curveIsSpanable rejects only backOut and hold among built-in presets', () => {
  for (const preset of EASE_PRESETS) {
    const expected = preset.id !== 'backOut' && preset.id !== 'hold';
    assert.equal(curveIsSpanable(preset), expected, `preset ${preset.id}`);
    assert.equal(curveIsSpanable({ out: preset.out, in: preset.in }), expected, `raw curve ${preset.id}`);
  }
  assert.equal(curveIsSpanable({ out: [0.2, 0.1], in: [0.8, 0.9] }), true);
  assert.equal(curveIsSpanable({ out: [0.2, -0.1], in: [0.8, 1] }), false);
  assert.equal(curveIsSpanable({ out: [0.2, 0.2], in: [0.8, 1.1] }), false);
});

test('monotoneCurve clamps handles to [0,1] and orders x1<=x2, y1<=y2', () => {
  assert.deepEqual(monotoneCurve({ out: [0.8, 1.3], in: [0.3, 0.4] }), { out: [0.3, 0.4], in: [0.3, 0.4] });
  assert.deepEqual(monotoneCurve({ out: [-0.2, -0.5], in: [1.4, 0.8] }), { out: [0, 0], in: [1, 0.8] });
});

/* ------------------------------ 整段重排 ------------------------------ */

test('applySpan retimes interior keys by inverse ease while preserving endpoints', () => {
  // 3 帧 [0, 1, 4] 套 easeInOut：x1 = 0.25，c⁻¹(0.25) ≈ 0.3458 → t1 = 1.38 s，首末帧不变
  const k3 = makeKeys([0, 1, 4]);
  const res = applySpan(k3, [], 0, 2, 'easeInOut');
  assert.equal(res.keys[0].t, 0);
  assert.equal(res.keys[2].t, 4);
  assert.ok(Math.abs(res.keys[1].t - 1.38) <= 0.02, `expected ~1.38, got ${res.keys[1].t}`);
  const fwd = cubicBezierEase(easePreset('easeInOut').out, easePreset('easeInOut').in);
  assert.ok(Math.abs(fwd(res.keys[1].t / 4) - 0.25) < 0.01, 'c(t1 / D) matches original progress 0.25');
  assert.equal(res.spans.length, 1);
  assert.deepEqual(res.spans[0].base, [0, 1, 4]);

  // 3 帧 [0, 2, 3] 套 linear：完全不变
  const lin = applySpan(makeKeys([0, 2, 3]), [], 0, 2, 'linear');
  assert.deepEqual(lin.keys.map((k) => k.t), [0, 2, 3]);

  // 5 帧均匀 [0, 1, 2, 3, 4] 套 easeOut：前快后慢，中间帧提前（t1 < 1, t2 < 2）
  const out = applySpan(makeKeys([0, 1, 2, 3, 4]), [], 0, 4, 'easeOut');
  assert.equal(out.keys[0].t, 0);
  assert.equal(out.keys[4].t, 4);
  assert.ok(out.keys[1].t < 1.0, `t1=${out.keys[1].t} < 1`);
  assert.ok(out.keys[2].t < 2.0, `t2=${out.keys[2].t} < 2`);
});

test('applySpan strips segment handles, preserves hold, and handles 2-key / overlapping spans', () => {
  const keys = [
    { t: 0, pose: ZERO, ease: { out: [0.4, 0], hold: true } },
    { t: 2, pose: ZERO, ease: { in: [0.6, 1], out: [0.2, 0] } },
    { t: 4, pose: ZERO, ease: { in: [0.8, 1] } },
  ];
  const applied = applySpan(keys, [], 0, 2, 'easeIn');
  assert.deepEqual(applied.keys[0].ease, { hold: true }, 'hold survives, out cleared');
  assert.equal(applied.keys[1].ease, undefined, 'out/in cleared');
  assert.equal(applied.keys[2].ease, undefined, 'in cleared');

  // 2 帧套曲线：时间不变，spans +1，base 长度为 2
  const pair = applySpan(makeKeys([0, 4]), [], 0, 1, 'easeInOut');
  assert.deepEqual(pair.keys.map((k) => k.t), [0, 4]);
  assert.equal(pair.spans.length, 1);
  assert.deepEqual(pair.spans[0].base, [0, 4]);

  // 同区间切换预设（easeIn -> easeOut）应复用原 base，不叠加漂移
  const switched = applySpan(applied.keys, applied.spans, 0, 2, 'easeOut');
  assert.deepEqual(switched.spans[0].base, [0, 2, 4]);
  assert.ok(switched.keys[1].t < 2, 'easeOut moves midpoint earlier from original base');

  // 重叠的不同区间替换旧记录（以当前显示时间作新 base）
  const four = makeKeys([0, 2, 4, 6]);
  const s1 = applySpan(four, [], 0, 2, 'easeIn');
  const s2 = applySpan(s1.keys, s1.spans, 1, 3, 'easeOut');
  assert.equal(s2.spans.length, 1);
  assert.equal(s2.spans[0].from, 1);
  assert.equal(s2.spans[0].to, 3);
  assert.equal(s2.spans[0].base[0], s1.keys[1].t);

  // 无效区间原样返回
  const noop = applySpan(four, s1.spans, 2, 2, 'easeIn');
  assert.equal(noop.keys, four);
  assert.equal(noop.spans, s1.spans);
});

test('reapplySpan has zero drift over 20 calls and resetSpan restores exact times', () => {
  const initial = makeKeys([0, 1, 2.5, 4]);
  const first = applySpan(initial, [], 0, 3, 'easeInOut');
  let curKeys = first.keys;
  let curSpan = first.spans[0];
  for (let i = 0; i < 20; i++) {
    const step = reapplySpan(curKeys, curSpan, easePreset('easeInOut'), 'easeInOut');
    curKeys = step.keys;
    curSpan = step.spans[0];
  }
  assert.deepEqual(curKeys.map((k) => k.t), first.keys.map((k) => k.t), 'zero drift after 20 reapplies');

  const restored = resetSpan(curKeys, [curSpan], curSpan.id);
  assert.deepEqual(restored.keys.map((k) => k.t), [0, 1, 2.5, 4]);
  assert.equal(restored.spans.length, 0);
});

test('retimeWithSpans updates base inside spans and clamps against neighbors', () => {
  const initial = makeKeys([0, 2, 4]);
  const { keys, spans } = applySpan(initial, [], 0, 2, 'easeIn');
  assert.equal(spanAt(spans, 1).id, spans[0].id);
  assert.equal(spanAt(spans, 5), null);

  // 手拖区间中间点到 1.5 s：曲线记录保留，结果落到 1.5 s
  const retimed = retimeWithSpans(keys, spans, 1, 1.5, 6);
  assert.equal(retimed.spans.length, 1);
  assert.ok(Math.abs(retimed.keys[1].t - 1.5) <= 0.02, `expected ~1.5, got ${retimed.keys[1].t}`);

  // 再用 reapplySpan 重算仍落在同一时间
  const verified = reapplySpan(retimed.keys, retimed.spans[0], retimed.spans[0].curve, 'easeIn');
  assert.equal(verified.keys[1].t, retimed.keys[1].t);

  // 单点夹紧边界
  const clampedLow = retimeWithSpans(makeKeys([0, 1, 4]), [], 1, -5, 4);
  assert.equal(clampedLow.keys[1].t, KEY_GAP);
  const clampedHigh = retimeWithSpans(makeKeys([0, 1, 4]), [], 1, 99, 4);
  assert.equal(clampedHigh.keys[1].t, 3.9);

  // clearSpans 只清重叠项
  const two = applySpan(makeKeys([0, 1, 2, 3, 4]), [], 0, 1, 'easeIn');
  const both = applySpan(two.keys, two.spans, 3, 4, 'easeOut');
  assert.equal(both.spans.length, 2);
  assert.equal(clearSpans(both.spans, 0, 2).length, 1);
});

/* ------------------------------ 拖拽与点编辑 ------------------------------ */

test('moveSelection and nudgeSelection clamp groups cleanly without reordering', () => {
  const keys = makeKeys([0, 1, 2, 5]);
  assert.deepEqual(moveSelection(keys, [1, 2], 0.5, 6).map((k) => k.t), [0, 1.5, 2.5, 5]);
  // 向左撞到第 0 帧：停在 0 + 0.1
  assert.deepEqual(moveSelection(keys, [1, 2], -10, 6).map((k) => k.t), [0, 0.1, 1.1, 5]);
  // 向右撞到第 3 帧：停在 5 - 0.1
  assert.deepEqual(moveSelection(keys, [1, 2], 10, 6).map((k) => k.t), [0, 3.9, 4.9, 5]);
  // 首帧拖到 0 以下、末帧拖出 duration
  assert.deepEqual(moveSelection(keys, [0], -2, 6).map((k) => k.t), [0, 1, 2, 5]);
  assert.deepEqual(moveSelection(keys, [3], 5, 6).map((k) => k.t), [0, 1, 2, 6]);
  // 密集点完全卡住
  const tight = makeKeys([0, 0.1, 0.2]);
  assert.deepEqual(moveSelection(tight, [1], 1, 6).map((k) => k.t), [0, 0.1, 0.2]);
  // nudgeSelection
  assert.deepEqual(nudgeSelection(keys, [1, 2], 0.1, 6).map((k) => k.t), [0, 1.1, 2.1, 5]);
});

test('insertKeyAt, deleteKeys, and snapTime enforce limits and tolerances', () => {
  const keys = makeKeys([0, 4]);
  assert.equal(insertKeyAt(keys, 2, ZERO, 6), 1);
  assert.deepEqual(keys.map((k) => k.t), [0, 2, 4]);
  // 距离已有点 < 0.1 s 拒绝
  assert.equal(insertKeyAt(keys, 2.05, ZERO, 6), null);
  assert.equal(keys.length, 3);
  // 达到 64 帧拒绝
  const full = Array.from({ length: 64 }, (_, i) => ({ t: i * 0.2, pose: ZERO }));
  assert.equal(insertKeyAt(full, 20, ZERO, 30), null);

  // 删除到只剩 2 帧时禁止
  assert.equal(deleteKeys(makeKeys([0, 2, 4]), [1]).length, 2);
  const two = makeKeys([0, 4]);
  assert.equal(deleteKeys(two, [0]), two);
  assert.equal(deleteKeys(makeKeys([0, 2, 4]), [0, 1]).length, 3);

  // snapTime：优先吸附 keep，再吸附 0/duration，再吸附 0.1 网格；关闭时原样返回
  assert.equal(snapTime(1.23, [1.26], 6, true), 1.26);
  assert.equal(snapTime(0.03, [2], 6, true), 0);
  assert.equal(snapTime(5.97, [2], 6, true), 6);
  assert.equal(snapTime(1.24, [4], 6, true), 1.2);
  assert.equal(snapTime(1.23, [1.26], 6, false), 1.23);
});

/* ------------------------------ 视野、刻度与命中 ------------------------------ */

test('view zoom keeps anchor stationary and clamps after 20 steps', () => {
  let v = fitView(12);
  assert.deepEqual(v, { start: 0, end: 12 });
  assert.deepEqual(fitView(0.2), { start: 0, end: TIME_MIN_SPAN });

  // 居中锚点缩放：锚点在视野中的相对位置保持不变
  const anchor = 5;
  const ratioBefore = (anchor - v.start) / (v.end - v.start);
  const zoomed = zoomView(v, 12, 0.5, anchor);
  const ratioAfter = (anchor - zoomed.start) / (zoomed.end - zoomed.start);
  assert.ok(Math.abs(ratioAfter - ratioBefore) < 1e-9, 'anchor stays fixed');

  // 连续放大 20 次夹紧到 TIME_MIN_SPAN，锚点仍在视野内
  v = fitView(12);
  for (let i = 0; i < 20; i++) v = zoomView(v, 12, 1 / 1.3, anchor);
  assert.ok(Math.abs((v.end - v.start) - TIME_MIN_SPAN) < 1e-9);
  assert.ok(v.start <= anchor && v.end >= anchor);

  // 连续缩小 20 次回到 [0, 12]
  for (let i = 0; i < 20; i++) v = zoomView(v, 12, 1.3, anchor);
  assert.deepEqual(v, { start: 0, end: 12 });

  // panView 夹紧在 [0, 12]
  const sub = { start: 2, end: 6 };
  assert.deepEqual(panView(sub, 12, -10), { start: 0, end: 4 });
  assert.deepEqual(panView(sub, 12, 20), { start: 8, end: 12 });
  assert.deepEqual(clampView({ start: -5, end: 100 }, 12), { start: 0, end: 12 });
});

test('tickStep keeps at most 10 ticks and keysInBand filters by visible range', () => {
  assert.equal(tickStep(0.5), 0.05);
  assert.equal(tickStep(5), 0.5);
  assert.equal(tickStep(6), 1);
  assert.equal(tickStep(120), 15);
  for (const span of [0.5, 1, 3, 6, 12, 30, 60, 120]) {
    assert.ok(span / tickStep(span) <= 10 + 1e-9, `<= 10 ticks for span=${span}`);
  }

  const keys = makeKeys([0, 1, 2.5, 4, 6]);
  assert.deepEqual(keysInBand(keys, { start: 0.5, end: 5 }, 0, 4.5), [1, 2, 3]);
  assert.deepEqual(keysInBand(keys, { start: 0, end: 6 }, 4.5, 1.5), [2, 3]);
});

test('lens keyframe helpers support 0-key deletion, insertion, and span index updates', () => {
  const lensKeys = [];
  assert.equal(nextInsertTime(lensKeys, 6), 0);
  assert.equal(insertLensKeyAt(lensKeys, 0, 0.25, 6), 0);
  assert.equal(nextInsertTime(lensKeys, 6), 6);
  assert.equal(insertLensKeyAt(lensKeys, 6, 1.5, 6), 1);
  assert.equal(lensKeys[1].value, 1, 'clamped to 1');
  assert.equal(insertLensKeyAt(lensKeys, 3, 0.6, 6), 1);
  assert.deepEqual(lensKeys.map((k) => k.t), [0, 3, 6]);

  // 镜头通道允许删除至 0 帧
  assert.equal(deleteKeys(lensKeys, [0, 1, 2], 0).length, 0);
  assert.equal(deleteKeys(lensKeys, [1], 0).length, 2);

  // span 下标随插入/删除同步调整
  const spans = [{ id: 's1', from: 1, to: 2, preset: 'easeIn', curve: easePreset('easeIn'), base: [3, 6] }];
  assert.deepEqual(adjustSpansAfterInsert(spans, 0).map((s) => [s.from, s.to]), [[2, 3]]);
  assert.deepEqual(adjustSpansAfterInsert(spans, 2), [], 'insert inside span clears it');
  assert.deepEqual(adjustSpansAfterDelete(spans, [0]).map((s) => [s.from, s.to]), [[0, 1]]);
  assert.deepEqual(adjustSpansAfterDelete(spans, [1]), [], 'delete inside span clears it');
});

test('reorderKeys moves payloads across slots while keeping ascending times, spans, and valid hold flags', () => {
  const keys = [
    { t: 0, pose: { ...ZERO, x: 0.1 }, ease: { hold: true } },
    { t: 3.5, pose: { ...ZERO, x: 0.2 } },
    { t: 5, pose: { ...ZERO, x: 0.3 } },
  ];

  // Move last key (#3) to the front (#1): times stay [0, 3.5, 5], poses become [0.3, 0.1, 0.2], hold follows 0.1 to slot 1
  const toFront = reorderKeys(keys, [], 2, 0);
  assert.deepEqual(toFront.keys.map((k) => k.t), [0, 3.5, 5]);
  assert.deepEqual(toFront.keys.map((k) => k.pose.x), [0.3, 0.1, 0.2]);
  assert.equal(toFront.keys[0].ease, undefined);
  assert.equal(toFront.keys[1].ease?.hold, true);

  // Moving a held key into the last slot strips hold
  const toEnd = reorderKeys(keys, [], 0, 2);
  assert.deepEqual(toEnd.keys.map((k) => k.pose.x), [0.2, 0.3, 0.1]);
  assert.equal(toEnd.keys[2].ease?.hold, undefined);

  // 2-key span preserves slot ease handles and span record when reversing order
  const two = applySpan(makeKeys([0, 6]), [], 0, 1, 'easeInOut');
  const reversed = reorderKeys(two.keys, two.spans, 1, 0);
  assert.deepEqual(reversed.keys.map((k) => k.t), [0, 6]);
  assert.deepEqual(reversed.keys.map((k) => k.pose.x), [0.1, 0]);
  assert.deepEqual(reversed.keys[0].ease?.out, two.keys[0].ease?.out);
  assert.deepEqual(reversed.keys[1].ease?.in, two.keys[1].ease?.in);
  assert.deepEqual(reversed.spans, two.spans);

  // Lens channel keys reorder values while keeping time slots
  const lensKeys = [{ t: 0, value: 0.2 }, { t: 2, value: 0.5 }, { t: 6, value: 0.9 }];
  const lensMoved = reorderKeys(lensKeys, [], 2, 0);
  assert.deepEqual(lensMoved.keys.map((k) => k.t), [0, 2, 6]);
  assert.deepEqual(lensMoved.keys.map((k) => k.value), [0.9, 0.2, 0.5]);

  // Out-of-bounds or no-op returns unchanged references
  assert.equal(reorderKeys(keys, [], 1, 1).keys, keys);
  assert.equal(reorderKeys(keys, [], -1, 0).keys, keys);
  assert.equal(reorderKeys(keys, [], 0, 9).keys, keys);
});
