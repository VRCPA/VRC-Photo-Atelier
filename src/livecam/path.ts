/**
 * 运镜路径（纯函数）：预设（环绕 / 推拉 / 升降 / 摇镜）与自定义关键帧。
 * 位姿用插件参数单位（位置 ±1 = ±10 米，yaw ±1 = ±180°，pitch ±1 = ±80°，roll ±1 = ±180°）；
 * 预设参数用米和度，便于界面与 AI 描述。
 */
import { POS_RANGE_M, PITCH_RANGE_DEG, ROLL_RANGE_DEG, YAW_RANGE_DEG, cameraBasis, wrapYaw } from './poseMath';
import type { LiveLens, LivePose } from './types';

export type PathPreset = 'orbit' | 'dolly' | 'crane' | 'pan' | 'custom';
export const PATH_PRESETS: PathPreset[] = ['orbit', 'dolly', 'crane', 'pan', 'custom'];
export type PathEase = 'smooth' | 'linear';

/** 一段缓动曲线的两个控制点（x = 时间比例，y = 进度比例），与 CSS cubic-bezier 同义 */
export type EaseHandle = [number, number];
export interface EaseCurve { out: EaseHandle; in: EaseHandle }
/** 关键帧两侧的手柄；hold = 保持当前值直到下一帧 */
export interface KeyEase { out?: EaseHandle; in?: EaseHandle; hold?: boolean }

export type EasePresetId =
  | 'linear' | 'smooth' | 'easeIn' | 'easeOut' | 'easeInOut' | 'sine' | 'quintIn' | 'expoOut' | 'backOut' | 'hold';

interface EasePreset { id: EasePresetId; out: EaseHandle; in: EaseHandle; hold?: boolean }

/** 曲线预设。新增预设只需在这里加一项，界面与测试都从这里读取。 */
export const EASE_PRESETS: EasePreset[] = [
  { id: 'linear', out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3] },
  { id: 'smooth', out: [1 / 3, 0], in: [2 / 3, 1] },
  { id: 'easeIn', out: [0.42, 0], in: [1, 1] },
  { id: 'easeOut', out: [0, 0], in: [0.58, 1] },
  { id: 'easeInOut', out: [0.42, 0], in: [0.58, 1] },
  { id: 'sine', out: [0.37, 0], in: [0.63, 1] },
  { id: 'quintIn', out: [0.64, 0], in: [0.78, 0] },
  { id: 'expoOut', out: [0.16, 1], in: [0.3, 1] },
  { id: 'backOut', out: [0.34, 1.22], in: [0.64, 1] },
  { id: 'hold', out: [1, 0], in: [1, 0], hold: true },
];

export const DEFAULT_EASE: EaseCurve = { out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3] };

/**
 * 曲线通道注册表：机位 + 光圈 / 曝光 / 焦距均已支持独立关键帧与缓动曲线。
 */
export type CurveChannelId = 'pose' | 'zoom' | 'aperture' | 'exposure';
export const CURVE_CHANNELS: Array<{ id: CurveChannelId; enabled: boolean }> = [
  { id: 'pose', enabled: true },
  { id: 'aperture', enabled: true },
  { id: 'exposure', enabled: true },
  { id: 'zoom', enabled: true },
];
export type LensCurveChannel = Exclude<CurveChannelId, 'pose'>;
export const LENS_CURVE_CHANNELS: LensCurveChannel[] = ['zoom', 'aperture', 'exposure'];

/** 单镜头通道关键帧：到达时间（秒）、归一化数值 [0, 1] 与可选缓动/停留 */
export interface LensKey {
  t: number;
  value: number;
  ease?: KeyEase;
}
export type LensTrackMap = Partial<Record<LensCurveChannel, readonly LensKey[]>>;

export interface PathOptions {
  duration: number;   // 秒
  radius: number;     // 环绕半径（米）：中心 = 镜头正前方 radius 米
  sweep: number;      // 环绕 / 摇镜扫过角度（度，正值右转）
  distance: number;   // 推拉距离（米，正值前进）
  height: number;     // 升降高度（米，正值上升）
  ease: PathEase;
  /** 预设运镜的整段曲线；未设置时按 ease（平滑 / 线性） */
  curve?: EaseCurve;
}

export const DEFAULT_PATH_OPTIONS: Record<Exclude<PathPreset, 'custom'>, PathOptions> = {
  orbit: { duration: 8, radius: 2.5, sweep: 180, distance: 0, height: 0, ease: 'smooth' },
  dolly: { duration: 4, radius: 0, sweep: 0, distance: 2, height: 0, ease: 'smooth' },
  crane: { duration: 4, radius: 0, sweep: 0, distance: 0, height: 1.5, ease: 'smooth' },
  pan: { duration: 6, radius: 0, sweep: 90, distance: 0, height: 0, ease: 'smooth' },
};

export const PATH_LIMITS = {
  maxDuration: 120,
  minDuration: 0.5,
  maxKeys: 64,
  maxShots: 30,
  minShotGap: 1, // VRChat 每秒最多拍一张
};

/** 世界单位位姿：位置（米）+ 角度（度），角度连续不回绕 */
export interface MetricPose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number }
export interface PathKey { t: number; pose: MetricPose; lens?: Partial<LiveLens>; ease?: KeyEase }
export interface PathSample { pose: Required<LivePose>; lens: Partial<LiveLens> | null }
export interface CameraPath {
  duration: number;
  sample: (t: number) => PathSample;
  /** 关键帧路径的时间列表（秒），供 validatePath 校验最小间隔 */
  readonly keyTimes?: readonly number[];
}

export function toMetric(p: LivePose): MetricPose {
  return {
    x: p.x * POS_RANGE_M, y: p.y * POS_RANGE_M, z: p.z * POS_RANGE_M,
    yaw: p.yaw * YAW_RANGE_DEG, pitch: p.pitch * PITCH_RANGE_DEG, roll: (p.roll ?? 0) * ROLL_RANGE_DEG,
  };
}

/** 世界单位 → 插件参数；不夹紧（越界由 validatePath 报告） */
export function fromMetric(m: MetricPose): Required<LivePose> {
  return {
    x: m.x / POS_RANGE_M, y: m.y / POS_RANGE_M, z: m.z / POS_RANGE_M,
    yaw: wrapYaw(m.yaw / YAW_RANGE_DEG), pitch: m.pitch / PITCH_RANGE_DEG,
    roll: (((m.roll + 180) % 360 + 360) % 360 - 180) / ROLL_RANGE_DEG,
  };
}

const smooth = (u: number) => u * u * (3 - 2 * u);
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const finite = (...v: number[]) => v.every(Number.isFinite);

/* ------------------------------ 缓动曲线 ------------------------------ */

function bezierAxis(a: number, b: number, u: number): number {
  const m = 1 - u;
  return 3 * m * m * u * a + 3 * m * u * u * b + u * u * u;
}

/** 由 x 反解参数 t（控制点保证 x 单调，牛顿迭代 + 二分兜底） */
function solveCurveT(x: number, x1: number, x2: number): number {
  const f = (u: number) => bezierAxis(x1, x2, u) - x;
  const df = (u: number) => 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2);
  let u = x;
  for (let i = 0; i < 8; i++) {
    const value = f(u);
    if (Math.abs(value) < 1e-6) return u;
    const slope = df(u);
    if (Math.abs(slope) < 1e-6) break;
    u -= value / slope;
    if (!(u >= 0 && u <= 1)) { u = clamp01(u); break; }
  }
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    u = (lo + hi) / 2;
    if (f(u) > 0) hi = u; else lo = u;
  }
  return u;
}

/** cubic-bezier(x1, y1, x2, y2)：输入时间比例，输出进度比例（backOut 会略超过 1） */
export function cubicBezierEase(out: EaseHandle, inn: EaseHandle): (x: number) => number {
  const [x1, y1] = out;
  const [x2, y2] = inn;
  const flat = x1 === y1 && x2 === y2;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return flat ? x : bezierAxis(y1, y2, solveCurveT(x, x1, x2));
  };
}

export function easePreset(id: EasePresetId): EasePreset {
  return EASE_PRESETS.find((preset) => preset.id === id) ?? EASE_PRESETS[0];
}

/** 两个关键帧之间的曲线；未设置手柄时为线性 */
export function segmentEase(a: { ease?: KeyEase }, b: { ease?: KeyEase }): EaseCurve {
  return {
    out: a.ease?.out ?? DEFAULT_EASE.out,
    in: b.ease?.in ?? DEFAULT_EASE.in,
  };
}

/** 把预设应用到第 i 段（i → i+1），返回新的关键帧数组 */
export function setSegmentEase<T extends { ease?: KeyEase }>(keys: T[], i: number, preset: EasePresetId): T[] {
  const p = easePreset(preset);
  return keys.map((key, index) => {
    if (index === i) {
      const hold = p.hold === true;
      return { ...key, ease: { ...key.ease, out: hold ? undefined : p.out, hold: hold || undefined } };
    }
    if (index === i + 1) return { ...key, ease: { ...key.ease, in: p.in } };
    return key;
  });
}

/** 拖动手柄：只改一侧控制点 */
export function setEaseHandle<T extends { ease?: KeyEase }>(keys: T[], i: number, side: 'out' | 'in', handle: EaseHandle): T[] {
  const target = side === 'out' ? i : i + 1;
  return keys.map((key, index) => index === target
    ? { ...key, ease: { ...key.ease, [side]: [clamp01(handle[0]), handle[1]], ...(side === 'out' ? { hold: undefined } : {}) } }
    : key);
}

/** 均匀分布关键帧的时间（保留手柄） */
export function spreadKeyTimes(keys: PathKey[], duration: number): PathKey[] {
  const n = keys.length;
  return keys.map((key, i) => ({ ...key, t: n <= 1 ? 0 : (duration * i) / (n - 1) }));
}

function forwardOf(m: MetricPose) {
  return cameraBasis({ x: 0, y: 0, z: 0, yaw: m.yaw / YAW_RANGE_DEG, pitch: m.pitch / PITCH_RANGE_DEG }).forward;
}

/** 预设运镜，从当前机位 start 出发 */
export function presetPath(preset: Exclude<PathPreset, 'custom'>, start: LivePose, opts: PathOptions): CameraPath {
  const duration = Math.max(PATH_LIMITS.minDuration, Math.min(PATH_LIMITS.maxDuration, opts.duration));
  const s = toMetric(start);
  const f0 = forwardOf(s);
  const ease = opts.curve
    ? cubicBezierEase(opts.curve.out, opts.curve.in)
    : opts.ease === 'linear' ? (u: number) => u : smooth;
  const at = (fn: (e: number) => MetricPose): CameraPath => ({
    duration,
    sample: (t) => ({ pose: fromMetric(fn(ease(clamp01(t / duration)))), lens: null }),
  });
  if (preset === 'orbit') {
    const r = opts.radius;
    const c = { x: s.x + f0.x * r, y: s.y + f0.y * r, z: s.z + f0.z * r };
    return at((e) => {
      const yaw = s.yaw + opts.sweep * e;
      const f = forwardOf({ ...s, yaw });
      return { ...s, yaw, x: c.x - f.x * r, y: c.y - f.y * r, z: c.z - f.z * r };
    });
  }
  if (preset === 'dolly') {
    return at((e) => ({ ...s, x: s.x + f0.x * opts.distance * e, y: s.y + f0.y * opts.distance * e, z: s.z + f0.z * opts.distance * e }));
  }
  if (preset === 'crane') return at((e) => ({ ...s, y: s.y + opts.height * e }));
  return at((e) => ({ ...s, yaw: s.yaw + opts.sweep * e }));
}

/** 最短方向展开角度，使相邻关键帧的差不超过 180° */
function unwrapAngles(keys: PathKey[], field: 'yaw' | 'roll'): number[] {
  const out: number[] = [];
  for (let i = 0; i < keys.length; i++) {
    const v = keys[i].pose[field];
    if (i === 0) { out.push(v); continue; }
    const prev = out[i - 1];
    let d = ((v - prev) % 360 + 540) % 360 - 180;
    if (d === -180 && v - prev > 0) d = 180;
    out.push(prev + d);
  }
  return out;
}

function catmull(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
}

/**
 * 自定义关键帧路径：位置用 Catmull-Rom，角度按最短方向，镜头线性。
 * 每段默认线性；关键帧带 ease 手柄时按 cubic-bezier 缓动，hold 则停在本帧直到下一帧。
 * lensChannels 为后续按通道 k 帧（光圈 / 曝光 / 焦距）预留。
 */
export function keyframePath(
  input: PathKey[],
  ease: PathEase = 'linear',
  opts: { lensChannels?: LensCurveChannel[]; duration?: number } = {},
): CameraPath {
  const keys = [...input].filter((k) => finite(k.t, k.pose.x, k.pose.y, k.pose.z, k.pose.yaw, k.pose.pitch, k.pose.roll))
    .sort((a, b) => a.t - b.t);
  if (keys.length === 0) throw new Error('A path needs at least one keyframe.');
  const yaws = unwrapAngles(keys, 'yaw');
  const rolls = unwrapAngles(keys, 'roll');
  const lastT = Math.max(0, keys[keys.length - 1].t);
  const duration = opts.duration !== undefined && Number.isFinite(opts.duration) ? Math.max(lastT, opts.duration) : lastT;
  const channels = opts.lensChannels ?? LENS_CURVE_CHANNELS;
  const easers = keys.slice(0, -1).map((key, i) => {
    if (key.ease?.hold) return (u: number) => (u >= 1 ? 1 : 0);
    const next = keys[i + 1];
    if (key.ease?.out || next.ease?.in) {
      const curve = segmentEase(key, next);
      return cubicBezierEase(curve.out, curve.in);
    }
    return ease === 'smooth' ? smooth : (u: number) => u;
  });
  const lensAt = (i: number, j: number, u: number): Partial<LiveLens> | null => {
    const a = keys[i].lens;
    const b = keys[j].lens;
    if (!a && !b) return null;
    const out: Partial<LiveLens> = {};
    for (const k of channels) {
      const va = a?.[k];
      const vb = b?.[k];
      if (va === undefined && vb === undefined) continue;
      out[k] = va === undefined ? vb : vb === undefined ? va : va + (vb - va) * u;
    }
    return out;
  };
  return {
    duration,
    keyTimes: keys.map((k) => k.t),
    sample: (raw) => {
      const t = Math.max(keys[0].t, Math.min(duration, raw));
      let i = 0;
      while (i < keys.length - 2 && t > keys[i + 1].t) i++;
      const j = Math.min(keys.length - 1, i + 1);
      const span = keys[j].t - keys[i].t;
      const rawU = span > 0 ? clamp01((t - keys[i].t) / span) : 0;
      const u = easers.length > 0 ? easers[Math.min(i, easers.length - 1)](rawU) : rawU;
      const p = (n: number) => keys[Math.max(0, Math.min(keys.length - 1, n))].pose;
      const c = (field: 'x' | 'y' | 'z') => catmull(p(i - 1)[field], p(i)[field], p(j)[field], p(j + 1)[field], u);
      const lin = (arr: number[]) => arr[i] + (arr[j] - arr[i]) * u;
      const pitch = keys[i].pose.pitch + (keys[j].pose.pitch - keys[i].pose.pitch) * u;
      return {
        pose: fromMetric({ x: c('x'), y: c('y'), z: c('z'), yaw: lin(yaws), pitch, roll: lin(rolls) }),
        lens: lensAt(i, j, u),
      };
    },
  };
}

/** 把关键帧均匀分布到 duration 秒（保留缓动手柄与镜头值） */
export function spreadKeys(poses: Array<{ pose: LivePose; lens?: Partial<LiveLens>; ease?: KeyEase }>, duration: number): PathKey[] {
  const n = poses.length;
  return poses.map((p, i) => ({
    t: n <= 1 ? 0 : (duration * i) / (n - 1),
    pose: toMetric(p.pose),
    ...(p.lens ? { lens: p.lens } : {}),
    ...(p.ease ? { ease: p.ease } : {}),
  }));
}

export type PathProblem =
  | { kind: 'range'; t: number; axis: 'x' | 'y' | 'z' | 'pitch' }
  | { kind: 'duration' }
  | { kind: 'shots' }
  | { kind: 'keys' };

/** 夹紧后采样：用于时间轴拖动播放头（scrub） */
export function samplePathAt(path: CameraPath, t: number): PathSample {
  const clamped = Number.isFinite(t) ? Math.max(0, Math.min(path.duration, t)) : 0;
  return path.sample(clamped);
}

/** 整条采样检查：任一时刻超出 ±10 米或俯仰超出 ±80° 都整条拒绝（不偷偷截断） */
export function validatePath(path: CameraPath, shots: number[] = []): PathProblem | null {
  if (!(path.duration >= PATH_LIMITS.minDuration) || path.duration > PATH_LIMITS.maxDuration) return { kind: 'duration' };
  if (path.keyTimes && path.keyTimes.length >= 2) {
    for (let i = 1; i < path.keyTimes.length; i++) {
      if (path.keyTimes[i] - path.keyTimes[i - 1] < 0.01 - 1e-9) return { kind: 'keys' };
    }
  }
  const sorted = [...shots].sort((a, b) => a - b);
  if (sorted.length > PATH_LIMITS.maxShots || sorted.some((t, i) => !Number.isFinite(t) || t < 0 || t > path.duration ||
    (i > 0 && t - sorted[i - 1] < PATH_LIMITS.minShotGap - 1e-6))) return { kind: 'shots' };
  const n = Math.max(60, Math.ceil(path.duration * 30));
  for (let i = 0; i <= n; i++) {
    const t = (path.duration * i) / n;
    const { pose } = path.sample(t);
    for (const axis of ['x', 'y', 'z', 'pitch'] as const) {
      if (!Number.isFinite(pose[axis]) || Math.abs(pose[axis]) > 1 + 1e-6) return { kind: 'range', t: Math.round(t * 10) / 10, axis };
    }
  }
  return null;
}

/** 采样单个镜头通道轨迹：0 帧返回 undefined，1 帧保持常值，2 帧及以上按段缓动 / 停留插值 */
export function sampleLensTrack(input: readonly LensKey[], t: number): number | undefined {
  const keys = input.filter((k) => finite(k.t, k.value));
  if (keys.length === 0) return undefined;
  let ordered = true;
  for (let i = 1; i < keys.length; i++) {
    if (keys[i].t < keys[i - 1].t) { ordered = false; break; }
  }
  const sorted = ordered ? keys : [...keys].sort((a, b) => a.t - b.t);
  if (sorted.length === 1 || !Number.isFinite(t) || t <= sorted[0].t) return clamp01(sorted[0].value);
  const last = sorted.length - 1;
  if (t >= sorted[last].t) return clamp01(sorted[last].value);

  let i = 0;
  while (i < last - 1 && t > sorted[i + 1].t) i++;
  const a = sorted[i];
  const b = sorted[i + 1];
  const span = b.t - a.t;
  const rawU = span > 0 ? clamp01((t - a.t) / span) : 0;
  if (a.ease?.hold) return clamp01(rawU >= 1 ? b.value : a.value);
  const u = a.ease?.out || b.ease?.in
    ? cubicBezierEase(segmentEase(a, b).out, segmentEase(a, b).in)(rawU)
    : rawU;
  return clamp01(a.value + (b.value - a.value) * u);
}

/** 采样全部非空镜头通道；若无任何通道含关键帧返回 null */
export function sampleLensTracks(
  tracks: LensTrackMap | undefined,
  t: number,
  channels: readonly LensCurveChannel[] = LENS_CURVE_CHANNELS,
): Partial<LiveLens> | null {
  if (!tracks) return null;
  let out: Partial<LiveLens> | null = null;
  for (const ch of channels) {
    const keys = tracks[ch];
    if (!keys || keys.length === 0) continue;
    const value = sampleLensTrack(keys, t);
    if (value === undefined) continue;
    out ??= {};
    out[ch] = value;
  }
  return out;
}

/** 把独立镜头通道叠加到任意运镜路径（预设运镜与自定义关键帧通用） */
export function withLensTracks(
  path: CameraPath,
  tracks: LensTrackMap | undefined,
  channels: readonly LensCurveChannel[] = LENS_CURVE_CHANNELS,
): CameraPath {
  if (!tracks || !channels.some((ch) => (tracks[ch]?.length ?? 0) > 0)) return path;
  return {
    duration: path.duration,
    ...(path.keyTimes ? { keyTimes: path.keyTimes } : {}),
    sample: (t) => {
      const base = path.sample(t);
      const extra = sampleLensTracks(tracks, t, channels);
      if (!extra) return base;
      return {
        pose: base.pose,
        lens: base.lens ? { ...base.lens, ...extra } : extra,
      };
    },
  };
}

/** 两个机位之间的平滑过渡（书签调用） */
export function transitionPath(from: LivePose, to: LivePose, duration = 0.8): CameraPath {
  return keyframePath([{ t: 0, pose: toMetric(from) }, { t: duration, pose: toMetric(to) }], 'smooth');
}
