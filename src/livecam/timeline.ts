/**
 * 运镜时间轴纯函数核心（无 React / 无 DOM / 无随机源）。
 * 统一以「秒」为时间单位（精度 0.01 s）：视野缩放平移、曲线反解、整段缓动重排、
 * 关键帧编辑与吸附、框选命中与刻度步长全部集中在此，供时间轴 / 窗口 / 列表共用。
 */
import {
  DEFAULT_EASE, PATH_LIMITS, cubicBezierEase, easePreset,
  type EaseCurve, type EasePresetId, type KeyEase, type LensKey,
} from './path';
import type { LivePose } from './types';

export interface TimeView { start: number; end: number }

export interface EaseSpan {
  id: string;
  from: number;
  to: number;
  preset: EasePresetId | 'custom';
  curve: EaseCurve;
  base: number[];
}

/** 最小可见时间跨度（秒） */
export const TIME_MIN_SPAN = 0.5;
/** 关键帧最小时间间隔（秒） */
export const KEY_GAP = 0.1;

const SNAP_GRID = 0.1;
const SNAP_TOLERANCE = 0.05;
const TICK_STEPS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 60] as const;

type TimedKey = { t: number };
type SpanKey = { t: number; ease?: KeyEase };
type FullDraftKey = { t: number; pose: Required<LivePose>; ease?: KeyEase };

let spanSeq = 0;
const nextSpanId = (): string => `span-${++spanSeq}`;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);

/** 时间统一落到 0.01 s，消除浮点尾差与 -0 */
function roundTime(t: number): number {
  const r = Math.round(t * 100) / 100;
  return r === 0 ? 0 : r;
}

/* ------------------------------ 视野 ------------------------------ */

/**
 * 把任意时间视野收进合法范围 [0, max(TIME_MIN_SPAN, duration)]：
 * 跨度夹在 [TIME_MIN_SPAN, limit]，起点夹在 [0, limit - span]，避免滚轮/平移越界。
 */
export function clampView(v: TimeView, duration: number): TimeView {
  const limit = Math.max(TIME_MIN_SPAN, Number.isFinite(duration) ? duration : TIME_MIN_SPAN);
  const rawSpan = Number.isFinite(v.start) && Number.isFinite(v.end) ? v.end - v.start : limit;
  const span = clamp(rawSpan, TIME_MIN_SPAN, limit);
  const start = clamp(Number.isFinite(v.start) ? v.start : 0, 0, limit - span);
  return { start, end: start + span };
}

/**
 * 适配整段视野：返回 { start: 0, end: max(TIME_MIN_SPAN, duration) }。
 */
export function fitView(duration: number): TimeView {
  const limit = Math.max(TIME_MIN_SPAN, Number.isFinite(duration) ? duration : TIME_MIN_SPAN);
  return { start: 0, end: limit };
}

/**
 * 以光标所在秒数 anchorSec 为锚点缩放视野：
 * ratio = (anchorSec - start) / curSpan，nextSpan = clamp(curSpan * factor, minSpan, limit)，
 * nextStart = anchorSec - ratio * nextSpan，使缩放前后光标指向同一时间点。
 */
export function zoomView(v: TimeView, duration: number, factor: number, anchorSec: number): TimeView {
  const cur = clampView(v, duration);
  if (!Number.isFinite(factor) || factor <= 0) return cur;
  const limit = Math.max(TIME_MIN_SPAN, Number.isFinite(duration) ? duration : TIME_MIN_SPAN);
  const curSpan = cur.end - cur.start;
  const nextSpan = clamp(curSpan * factor, TIME_MIN_SPAN, limit);
  const anchor = Number.isFinite(anchorSec) ? clamp(anchorSec, 0, limit) : (cur.start + cur.end) / 2;
  const ratio = curSpan > 1e-9 ? (anchor - cur.start) / curSpan : 0;
  const nextStart = anchor - ratio * nextSpan;
  return clampView({ start: nextStart, end: nextStart + nextSpan }, duration);
}

/**
 * 平移视野 deltaSec 秒：保持可见跨度不变，起点夹紧到 [0, limit - span]。
 */
export function panView(v: TimeView, duration: number, deltaSec: number): TimeView {
  const cur = clampView(v, duration);
  if (!Number.isFinite(deltaSec) || deltaSec === 0) return cur;
  const limit = Math.max(TIME_MIN_SPAN, Number.isFinite(duration) ? duration : TIME_MIN_SPAN);
  const span = cur.end - cur.start;
  const start = clamp(cur.start + deltaSec, 0, limit - span);
  return { start, end: start + span };
}

/* ------------------------------ 曲线可逆性 ------------------------------ */

/**
 * 把任意曲线控制点夹紧为可逆的单调曲线：
 * x1 = clamp01(out[0]), y1 = clamp01(out[1]), x2 = clamp01(in[0]), y2 = clamp01(in[1])，
 * 并保证 x1 <= x2、y1 <= y2，消除越界与回弹。
 */
export function monotoneCurve(curve: EaseCurve): EaseCurve {
  const x2 = clamp01(Number.isFinite(curve.in[0]) ? curve.in[0] : 2 / 3);
  const y2 = clamp01(Number.isFinite(curve.in[1]) ? curve.in[1] : 2 / 3);
  const x1 = Math.min(clamp01(Number.isFinite(curve.out[0]) ? curve.out[0] : 1 / 3), x2);
  const y1 = Math.min(clamp01(Number.isFinite(curve.out[1]) ? curve.out[1] : 1 / 3), y2);
  return { out: [x1, y1], in: [x2, y2] };
}

/**
 * 判断曲线能否用于「首帧 → 末帧」整段重排：
 * 要求非 hold、控制点有限且 x, y 均在 [0, 1] 内（此时三次贝塞尔 y(u) 在 [0, 1] 必单调非减）；
 * backOut（y > 1）与 hold（阶跃 [1, 0] / [1, 0] 或带 hold 标记）返回 false。
 */
export function curveIsSpanable(curve: EaseCurve & { hold?: boolean }): boolean {
  if (curve.hold) return false;
  const [x1, y1] = curve.out;
  const [x2, y2] = curve.in;
  if (![x1, y1, x2, y2].every(Number.isFinite)) return false;
  // hold 预设的退化控制点（[1, 0], [1, 0]）不具备可逆缓动语义
  if (x1 >= 1 - 1e-6 && y1 <= 1e-6 && x2 >= 1 - 1e-6 && y2 <= 1e-6) return false;
  return x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1 && y1 >= 0 && y1 <= 1 && y2 >= 0 && y2 <= 1;
}

/**
 * 求缓动曲线的逆函数 c⁻¹(y)：
 * 原曲线为 (x(u), y(u)) = (B(x1, x2, u), B(y1, y2, u))，
 * 交换控制点 x/y 分量即得逆曲线 cubicBezierEase([y1, x1], [y2, x2])。
 */
export function invertEase(curve: EaseCurve): (y: number) => number {
  const safe = monotoneCurve(curve);
  return cubicBezierEase([safe.out[1], safe.out[0]], [safe.in[1], safe.in[0]]);
}

/* ------------------------------ 整段缓动区间 ------------------------------ */

/**
 * 按基线时间 base[] 与单调曲线 curve 计算整段重排后的到达时间：
 * D = base[last] - base[0]；x_i = (base[i] - base[0]) / D；t_i = base[0] + D * c⁻¹(x_i)。
 * 端点不变；结果落到 0.01 s，若舍入导致相邻重合并列则按 ±0.01 s 保序。
 */
function computeSpanTimes(base: number[], curve: EaseCurve): number[] {
  const last = base.length - 1;
  if (last < 1) return [...base];
  const t0 = base[0];
  const tEnd = base[last];
  const duration = tEnd - t0;
  if (duration <= 1e-6) return base.map(roundTime);
  const inv = invertEase(curve);
  const times = base.map((bt, idx) => {
    if (idx === 0) return roundTime(t0);
    if (idx === last) return roundTime(tEnd);
    const x = clamp01((bt - t0) / duration);
    return roundTime(t0 + duration * inv(x));
  });
  for (let i = 1; i < last; i++) {
    const minT = roundTime(times[i - 1] + 0.01);
    if (times[i] < minT) times[i] = minT;
  }
  for (let i = last - 1; i >= 1; i--) {
    const maxT = roundTime(times[i + 1] - 0.01);
    if (times[i] > maxT) times[i] = maxT;
  }
  times[0] = roundTime(t0);
  times[last] = roundTime(tEnd);
  return times;
}

/** 清空区间内帧的逐段手柄（out / in），保留 hold 标记 */
function stripSegmentEase(ease?: KeyEase): KeyEase | undefined {
  if (!ease) return undefined;
  return ease.hold ? { hold: true } : undefined;
}

/** 写回区间内各帧的时间并同步逐段手柄：3 帧及以上清空手柄避免双重缓动；仅 2 帧无中间帧时把曲线写到两端手柄 */
function writeSpanToKeys<K extends SpanKey>(keys: K[], from: number, times: number[], curve: EaseCurve): K[] {
  const to = from + times.length - 1;
  const twoKey = to - from === 1;
  return keys.map((key, idx) => {
    if (idx < from || idx > to) return key;
    const baseEase = stripSegmentEase(key.ease);
    const next: K = { ...key, t: times[idx - from] };
    if (twoKey) {
      const sideEase: KeyEase = { ...baseEase };
      if (idx === from) sideEase.out = [...curve.out];
      if (idx === to) sideEase.in = [...curve.in];
      next.ease = sideEase;
    } else if (baseEase) {
      next.ease = baseEase;
    } else {
      delete next.ease;
    }
    return next;
  });
}

/**
 * 查找覆盖指定关键帧下标的曲线区间（区间互不重叠，最多一条）。
 */
export function spanAt(spans: EaseSpan[], index: number): EaseSpan | null {
  return spans.find((s) => index >= s.from && index <= s.to) ?? null;
}

/**
 * 删除与闭区间 [from, to] 有任何重叠的曲线记录（不修改关键帧时间）。
 */
export function clearSpans(spans: EaseSpan[], from: number, to: number): EaseSpan[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return spans.filter((s) => s.to < lo || s.from > hi);
}

/**
 * 把曲线套用到关键帧闭区间 [from, to]：
 * 1. 下标越界或 to - from < 1 时原样返回；
 * 2. 若已存在完全同范围的 span，复用其 base 以避免连续切换预设产生叠加漂移；
 *    否则清除所有重叠旧 span，并以当前显示时间快照作为新 base；
 * 3. 按 t_i = base[0] + D * c⁻¹((base[i] - base[0]) / D) 重排中间帧并清理逐段手柄。
 */
export function applySpan<K extends SpanKey>(
  keys: K[],
  spans: EaseSpan[],
  from: number,
  to: number,
  preset: EasePresetId | 'custom',
  curve?: EaseCurve,
): { keys: K[]; spans: EaseSpan[] } {
  const n = keys.length;
  if (n < 2) return { keys, spans };
  const rawLo = Math.min(from, to);
  const rawHi = Math.max(from, to);
  const lo = clamp(Math.trunc(rawLo), 0, n - 1);
  const hi = clamp(Math.trunc(rawHi), 0, n - 1);
  if (hi - lo < 1) return { keys, spans };

  const rawCurve: EaseCurve = curve
    ?? (preset === 'custom' ? DEFAULT_EASE : { out: easePreset(preset).out, in: easePreset(preset).in });
  const safeCurve = curveIsSpanable(rawCurve) ? rawCurve : monotoneCurve(rawCurve);

  const exact = spans.find((s) => s.from === lo && s.to === hi && s.base.length === hi - lo + 1);
  const base = exact ? [...exact.base] : keys.slice(lo, hi + 1).map((k) => roundTime(k.t));
  const times = computeSpanTimes(base, safeCurve);
  const nextKeys = writeSpanToKeys(keys, lo, times, safeCurve);
  const nextSpan: EaseSpan = {
    id: exact ? exact.id : nextSpanId(),
    from: lo,
    to: hi,
    preset,
    curve: { out: [...safeCurve.out], in: [...safeCurve.in] },
    base,
  };
  const nextSpans = [...clearSpans(spans, lo, hi), nextSpan].sort((a, b) => a.from - b.from);
  return { keys: nextKeys, spans: nextSpans };
}

/**
 * 从 span.base 重新应用曲线（拖动手柄反复微调专用，永远不以当前显示时间当输入，故零漂移）。
 * 可选传入完整 spans 列表以保留其他不重叠区间；未传时仅返回更新后的单条区间数组。
 */
export function reapplySpan<K extends SpanKey>(
  keys: K[],
  span: EaseSpan,
  curve: EaseCurve,
  preset: EasePresetId | 'custom',
  allSpans?: EaseSpan[],
): { keys: K[]; spans: EaseSpan[] } {
  const safeCurve = curveIsSpanable(curve) ? curve : monotoneCurve(curve);
  const base = [...span.base];
  const times = computeSpanTimes(base, safeCurve);
  const nextKeys = writeSpanToKeys(keys, span.from, times, safeCurve);
  const nextSpan: EaseSpan = {
    ...span,
    preset,
    curve: { out: [...safeCurve.out], in: [...safeCurve.in] },
    base,
  };
  const nextSpans = allSpans
    ? allSpans.map((s) => (s.id === span.id ? nextSpan : s))
    : [nextSpan];
  return { keys: nextKeys, spans: nextSpans };
}

/**
 * 还原指定曲线区间：用 span.base 恢复区间内所有关键帧的原始时间，并删除该条记录。
 */
export function resetSpan<K extends SpanKey>(
  keys: K[],
  spans: EaseSpan[],
  spanId: string,
): { keys: K[]; spans: EaseSpan[] } {
  const target = spans.find((s) => s.id === spanId);
  if (!target) return { keys, spans };
  const nextKeys = keys.map((key, idx) => {
    if (idx < target.from || idx > target.to) return key;
    const baseT = target.base[idx - target.from];
    const ease = stripSegmentEase(key.ease);
    const next: K = { ...key, t: baseT === undefined ? key.t : roundTime(baseT) };
    if (ease) next.ease = ease;
    else delete next.ease;
    return next;
  });
  return { keys: nextKeys, spans: spans.filter((s) => s.id !== spanId) };
}

/**
 * 拖动单个关键帧并同步维护所属曲线区间：
 * 1. 先按左右邻帧 ± KEY_GAP 与 [0, duration] 夹紧目标时间；
 * 2. 若该帧位于某 span 内部：通过正向曲线反推基线时间 base_i = t0 + D * c((t - t0) / D)
 *    （拖动端点时按比例伸缩内部 base），再经 reapplySpan 重算，使整段曲线继续成立；
 * 3. 若不在任何 span 内：直接改该帧时间。
 */
export function retimeWithSpans<K extends SpanKey>(
  keys: K[],
  spans: EaseSpan[],
  index: number,
  t: number,
  duration?: number,
): { keys: K[]; spans: EaseSpan[] } {
  const n = keys.length;
  if (index < 0 || index >= n || !Number.isFinite(t)) return { keys, spans };
  const maxBound = duration !== undefined && Number.isFinite(duration) ? Math.max(0, duration) : Infinity;
  const lo = index > 0 ? roundTime(keys[index - 1].t + KEY_GAP) : 0;
  const hi = index < n - 1 ? roundTime(keys[index + 1].t - KEY_GAP) : maxBound;
  if (lo > hi + 1e-9) return { keys, spans };
  const clamped = roundTime(clamp(t, lo, hi));
  if (Math.abs(clamped - keys[index].t) < 1e-9) return { keys, spans };

  const owner = spanAt(spans, index);
  if (!owner) {
    return {
      keys: keys.map((k, i) => (i === index ? { ...k, t: clamped } : k)),
      spans,
    };
  }

  const local = index - owner.from;
  const last = owner.base.length - 1;
  const nextBase = [...owner.base];
  const oldStart = owner.base[0];
  const oldEnd = owner.base[last];
  const oldD = oldEnd - oldStart;

  if (local === 0 || local === last) {
    const newStart = local === 0 ? clamped : oldStart;
    const newEnd = local === last ? clamped : oldEnd;
    const newD = newEnd - newStart;
    for (let i = 0; i <= last; i++) {
      if (i === 0) nextBase[i] = newStart;
      else if (i === last) nextBase[i] = newEnd;
      else {
        const ratio = oldD > 1e-6 ? (owner.base[i] - oldStart) / oldD : i / last;
        nextBase[i] = roundTime(newStart + ratio * newD);
      }
    }
  } else if (oldD > 1e-6) {
    const u = clamp01((clamped - oldStart) / oldD);
    const forward = cubicBezierEase(owner.curve.out, owner.curve.in);
    const prevBase = nextBase[local - 1] + 0.01;
    const afterBase = nextBase[local + 1] - 0.01;
    const mapped = oldStart + oldD * clamp01(forward(u));
    nextBase[local] = roundTime(prevBase <= afterBase ? clamp(mapped, prevBase, afterBase) : mapped);
  }

  return reapplySpan(keys, { ...owner, base: nextBase }, owner.curve, owner.preset, spans);
}

/* ------------------------------ 点编辑与吸附 ------------------------------ */

/**
 * 整组平移选中的关键帧 deltaSec 秒：
 * 每个选中帧不得越过相邻未选中帧 ± KEY_GAP，也不得越出 [0, duration]；
 * 超界时按所有选中帧共同允许的最大可行量截断，保持相对间距与顺序不变。
 */
export function moveSelection<K extends TimedKey>(
  keys: K[],
  selected: number[],
  deltaSec: number,
  duration: number,
): K[] {
  const n = keys.length;
  const sel = new Set(selected.filter((i) => i >= 0 && i < n));
  if (sel.size === 0 || !Number.isFinite(deltaSec) || deltaSec === 0) return keys;
  const limit = Math.max(0, Number.isFinite(duration) ? duration : 0);
  let minDelta = -Infinity;
  let maxDelta = Infinity;
  for (const i of sel) {
    const lo = i > 0 && !sel.has(i - 1) ? keys[i - 1].t + KEY_GAP : 0;
    const hi = i < n - 1 && !sel.has(i + 1) ? keys[i + 1].t - KEY_GAP : limit;
    minDelta = Math.max(minDelta, lo - keys[i].t);
    maxDelta = Math.min(maxDelta, hi - keys[i].t);
  }
  if (!(minDelta <= maxDelta + 1e-9)) return keys;
  const d = clamp(deltaSec, minDelta, maxDelta);
  if (Math.abs(d) < 1e-9) return keys;
  return keys.map((key, i) => (sel.has(i) ? { ...key, t: roundTime(clamp(key.t + d, 0, limit)) } : key));
}

/**
 * 键盘微调选中关键帧（±0.1 s / Shift ±1 s）：
 * 单选与多选均走 moveSelection，按最小让路量安全平移。
 */
export function nudgeSelection<K extends TimedKey>(
  keys: K[],
  selected: number[],
  deltaSec: number,
  duration: number,
): K[] {
  return moveSelection(keys, selected, deltaSec, duration);
}

/**
 * 通用时间关键帧插入（就地修改并按时间升序排序，返回插入后的新下标）：
 * 超过上限 PATH_LIMITS.maxKeys（64）或与已有点距离 < KEY_GAP（0.1 s）时拒绝并返回 null。
 */
export function insertTimedKeyAt<K extends TimedKey>(keys: K[], item: K, duration: number): number | null {
  if (!Number.isFinite(item.t) || keys.length >= PATH_LIMITS.maxKeys) return null;
  const limit = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const clamped = roundTime(clamp(item.t, 0, limit));
  if (keys.some((k) => Math.abs(k.t - clamped) < KEY_GAP - 1e-9)) return null;
  const inserted: K = { ...item, t: clamped };
  keys.push(inserted);
  keys.sort((a, b) => a.t - b.t);
  return keys.indexOf(inserted);
}

/**
 * 在指定秒数插入新机位关键帧（就地修改 keys 并按时间排序，返回插入后的新下标）。
 */
export function insertKeyAt(
  keys: FullDraftKey[],
  t: number,
  pose: Required<LivePose>,
  duration: number,
): number | null {
  return insertTimedKeyAt(keys, { t, pose: { ...pose } }, duration);
}

/**
 * 在指定秒数插入新镜头关键帧（数值夹紧到 [0, 1]）。
 */
export function insertLensKeyAt(
  keys: LensKey[],
  t: number,
  value: number,
  duration: number,
): number | null {
  if (!Number.isFinite(value)) return null;
  return insertTimedKeyAt(keys, { t, value: clamp01(value) }, duration);
}

/**
 * 为「添加关键帧」按钮选择下一个落点秒数：
 * 0 帧 → 0 s；1 帧 → 末端或 0 s；2 帧及以上 → 末帧后 +0.5 s，超出总时长则取最大空隙中点。
 */
export function nextInsertTime(keys: readonly TimedKey[], duration: number): number {
  const limit = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const n = keys.length;
  if (n === 0) return 0;
  if (n === 1) return keys[0].t <= limit - KEY_GAP ? limit : 0;
  const lastT = keys[n - 1].t;
  if (lastT + 0.5 <= limit) return roundTime(lastT + 0.5);
  let bestGap = -1;
  let bestMid = limit;
  const points = [0, ...keys.map((k) => k.t), limit];
  for (let i = 0; i < points.length - 1; i++) {
    const gap = points[i + 1] - points[i];
    if (gap > bestGap) {
      bestGap = gap;
      bestMid = (points[i] + points[i + 1]) / 2;
    }
  }
  return roundTime(bestMid);
}

/** 插入新关键帧后同步平移后续 span 下标，清除被插入点打断的 span */
export function adjustSpansAfterInsert(spans: EaseSpan[], insertedIndex: number): EaseSpan[] {
  const out: EaseSpan[] = [];
  for (const span of spans) {
    if (span.to < insertedIndex) out.push(span);
    else if (span.from >= insertedIndex) out.push({ ...span, from: span.from + 1, to: span.to + 1 });
  }
  return out;
}

/** 删除多个关键帧后同步前移未受影响的 span 下标，清除被删点触及的 span */
export function adjustSpansAfterDelete(spans: EaseSpan[], removedIndices: number[]): EaseSpan[] {
  const removed = new Set(removedIndices);
  const out: EaseSpan[] = [];
  for (const span of spans) {
    let touched = false;
    for (let i = span.from; i <= span.to; i++) {
      if (removed.has(i)) { touched = true; break; }
    }
    if (touched) continue;
    let shift = 0;
    for (const r of removed) if (r < span.from) shift++;
    out.push({ ...span, from: span.from - shift, to: span.to - shift });
  }
  return out;
}

/**
 * 删除选中的关键帧：删除后不足 minRemaining（机位默认 2，镜头通道可为 0）时拒绝操作并原样返回。
 */
export function deleteKeys<K extends TimedKey>(keys: K[], selected: number[], minRemaining = 2): K[] {
  const n = keys.length;
  const remove = new Set(selected.filter((i) => i >= 0 && i < n));
  if (remove.size === 0 || n - remove.size < minRemaining) return keys;
  return keys.filter((_, i) => !remove.has(i));
}

/**
 * 调换关键帧顺序：把 fromIndex 对应的关键帧内容（机位 pose / 镜头 value 与 hold 标记）
 * 移动到 toIndex，保留各槽位原本的时间点 t 与段缓动曲线，确保时间轴仍严格递增。
 */
export function reorderKeys<K extends SpanKey>(
  keys: K[],
  spans: EaseSpan[],
  fromIndex: number,
  toIndex: number,
): { keys: K[]; spans: EaseSpan[] } {
  const n = keys.length;
  if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= n || toIndex < 0 || toIndex >= n) {
    return { keys, spans };
  }
  const payloads = [...keys];
  const [moved] = payloads.splice(fromIndex, 1);
  payloads.splice(toIndex, 0, moved);

  const nextKeys = keys.map((slot, idx) => {
    const src = payloads[idx];
    const slotOut = slot.ease?.out ? ([...slot.ease.out] as [number, number]) : undefined;
    const slotIn = slot.ease?.in ? ([...slot.ease.in] as [number, number]) : undefined;
    const keepHold = Boolean(src.ease?.hold) && idx < n - 1 && spanAt(spans, idx) === null;
    const nextEase: KeyEase = {};
    if (slotOut) nextEase.out = slotOut;
    if (slotIn) nextEase.in = slotIn;
    if (keepHold) nextEase.hold = true;
    const next: K = { ...src, t: slot.t };
    if (Object.keys(nextEase).length > 0) next.ease = nextEase;
    else delete next.ease;
    return next;
  });

  return { keys: nextKeys, spans };
}

/**
 * 时间吸附（容差 0.05 s）：
 * enabled 为 false 直接返回原值（落到 0.01 s）；
 * 否则优先吸附到 keep（其他关键帧 / 拍摄点）以及 0 / duration 中最近且距离 ≤ 0.05 s 的目标，
 * 其次吸附到 0.1 s 网格。
 */
export function snapTime(t: number, keep: number[], duration: number, enabled: boolean): number {
  if (!Number.isFinite(t)) return 0;
  if (!enabled) return roundTime(t);
  const limit = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const targets = [...keep, 0, limit];
  let bestTarget: number | null = null;
  let bestDist = SNAP_TOLERANCE + 1e-9;
  for (const candidate of targets) {
    if (!Number.isFinite(candidate)) continue;
    const dist = Math.abs(candidate - t);
    if (dist < bestDist) {
      bestDist = dist;
      bestTarget = candidate;
    }
  }
  if (bestTarget !== null) return roundTime(clamp(bestTarget, 0, limit));

  const grid = clamp(Math.round(t / SNAP_GRID) * SNAP_GRID, 0, limit);
  if (Math.abs(grid - t) <= SNAP_TOLERANCE + 1e-9) return roundTime(grid);
  return roundTime(clamp(t, 0, limit));
}

/* ------------------------------ 框选命中与刻度 ------------------------------ */

/**
 * 框选命中：返回同时位于当前可见视野 view 且落在 [fromSec, toSec] 内的关键帧下标（按时间升序）。
 */
export function keysInBand<K extends TimedKey>(
  keys: K[],
  view: TimeView,
  fromSec: number,
  toSec: number,
): number[] {
  const lo = Math.max(view.start, Math.min(fromSec, toSec));
  const hi = Math.min(view.end, Math.max(fromSec, toSec));
  if (lo > hi + 1e-9) return [];
  const hits: Array<{ i: number; t: number }> = [];
  for (let i = 0; i < keys.length; i++) {
    const kt = keys[i].t;
    if (kt >= lo - 1e-6 && kt <= hi + 1e-6) hits.push({ i, t: kt });
  }
  hits.sort((a, b) => a.t - b.t || a.i - b.i);
  return hits.map((h) => h.i);
}

/**
 * 标尺刻度步长：从标准序列里取第一个满足 spanSec / step <= 10 的步长，保证标签不重叠。
 */
export function tickStep(spanSec: number): number {
  const span = Number.isFinite(spanSec) && spanSec > 0 ? spanSec : TIME_MIN_SPAN;
  return TICK_STEPS.find((step) => span / step <= 10) ?? 60;
}
