/**
 * 运镜草稿：切换页签、开关曲线窗口后保留。
 * 关键帧时间以真实秒数（t）保存，与拍摄点及时间轴刻度一致；
 * spans 与 lensTracks 记录机位与光圈/曝光/焦距的独立轨道与整段缓动区间，
 * 支持非破坏性微调与 50 步撤销/重做。
 */
import { useSyncExternalStore } from 'react';
import {
  DEFAULT_PATH_OPTIONS, LENS_CURVE_CHANNELS, keyframePath, presetPath, toMetric, withLensTracks,
  type CameraPath, type KeyEase, type LensCurveChannel, type LensKey, type LensTrackMap,
  type PathKey, type PathOptions, type PathPreset,
} from './path';
import { KEY_GAP, type EaseSpan } from './timeline';
import type { LivePose } from './types';

export { KEY_GAP };

export interface DraftKey { t: number; pose: Required<LivePose>; ease?: KeyEase }
export interface LensTrackDraft { keys: LensKey[]; spans: EaseSpan[] }
export type LensTracksDraft = Record<LensCurveChannel, LensTrackDraft>;

export const DEFAULT_LENS_VALUES: Record<LensCurveChannel, number> = {
  zoom: 0,
  aperture: 0,
  exposure: 0.5,
};

export function emptyLensTracks(): LensTracksDraft {
  return {
    aperture: { keys: [], spans: [] },
    exposure: { keys: [], spans: [] },
    zoom: { keys: [], spans: [] },
  };
}

type PathOptionsMap = Record<Exclude<PathPreset, 'custom'>, PathOptions>;

export interface PathDraft {
  preset: PathPreset;
  options: PathOptionsMap;
  customDuration: number;
  keys: DraftKey[];
  spans: EaseSpan[];
  lensTracks: LensTracksDraft;
  shots: number[];
  lockWorld: boolean;
}

export type PathDraftState = PathDraft & { canUndo: boolean; canRedo: boolean };

interface DraftSnapshot {
  preset: PathPreset;
  options: PathOptionsMap;
  keys: DraftKey[];
  spans: EaseSpan[];
  lensTracks: LensTracksDraft;
  shots: number[];
  customDuration: number;
}

const MAX_HISTORY = 50;

const roundTime = (t: number): number => {
  const r = Math.round(t * 100) / 100;
  return r === 0 ? 0 : r;
};

function cloneEase(ease?: KeyEase): KeyEase | undefined {
  if (!ease) return undefined;
  return {
    ...(ease.out ? { out: [...ease.out] as [number, number] } : {}),
    ...(ease.in ? { in: [...ease.in] as [number, number] } : {}),
    ...(ease.hold ? { hold: true } : {}),
  };
}

function cloneKey(key: DraftKey): DraftKey {
  const ease = cloneEase(key.ease);
  return { t: key.t, pose: { ...key.pose }, ...(ease ? { ease } : {}) };
}

function cloneLensKey(key: LensKey): LensKey {
  const ease = cloneEase(key.ease);
  return { t: key.t, value: key.value, ...(ease ? { ease } : {}) };
}

function cloneSpan(span: EaseSpan): EaseSpan {
  return {
    ...span,
    curve: { out: [...span.curve.out], in: [...span.curve.in] },
    base: [...span.base],
  };
}

function cloneLensTracks(tracks: LensTracksDraft): LensTracksDraft {
  return {
    aperture: { keys: tracks.aperture.keys.map(cloneLensKey), spans: tracks.aperture.spans.map(cloneSpan) },
    exposure: { keys: tracks.exposure.keys.map(cloneLensKey), spans: tracks.exposure.spans.map(cloneSpan) },
    zoom: { keys: tracks.zoom.keys.map(cloneLensKey), spans: tracks.zoom.spans.map(cloneSpan) },
  };
}

function cloneOptions(options: PathOptionsMap): PathOptionsMap {
  return {
    orbit: { ...options.orbit, ...(options.orbit.curve ? { curve: { out: [...options.orbit.curve.out], in: [...options.orbit.curve.in] } } : {}) },
    pan: { ...options.pan, ...(options.pan.curve ? { curve: { out: [...options.pan.curve.out], in: [...options.pan.curve.in] } } : {}) },
    dolly: { ...options.dolly, ...(options.dolly.curve ? { curve: { out: [...options.dolly.curve.out], in: [...options.dolly.curve.in] } } : {}) },
    crane: { ...options.crane, ...(options.crane.curve ? { curve: { out: [...options.crane.curve.out], in: [...options.crane.curve.in] } } : {}) },
  };
}

function takeSnapshot(d: PathDraft): DraftSnapshot {
  return {
    preset: d.preset,
    options: cloneOptions(d.options),
    keys: d.keys.map(cloneKey),
    spans: d.spans.map(cloneSpan),
    lensTracks: cloneLensTracks(d.lensTracks),
    shots: [...d.shots],
    customDuration: d.customDuration,
  };
}

function snapshotChanged(a: DraftSnapshot, b: DraftSnapshot): boolean {
  return a.preset !== b.preset
    || a.customDuration !== b.customDuration
    || a.shots.length !== b.shots.length
    || a.keys.length !== b.keys.length
    || a.spans.length !== b.spans.length
    || JSON.stringify(a) !== JSON.stringify(b);
}

let draft: PathDraft = {
  preset: 'orbit',
  options: { ...DEFAULT_PATH_OPTIONS },
  customDuration: 6,
  keys: [],
  spans: [],
  lensTracks: emptyLensTracks(),
  shots: [],
  lockWorld: true,
};

let past: DraftSnapshot[] = [];
let future: DraftSnapshot[] = [];
let lastCommitted: DraftSnapshot = takeSnapshot(draft);
let viewSnapshot: PathDraftState = { ...draft, canUndo: false, canRedo: false };
const listeners = new Set<() => void>();

function notify(): void {
  viewSnapshot = { ...draft, canUndo: past.length > 0, canRedo: future.length > 0 };
  for (const l of listeners) l();
}

/** 按时间升序重排任意关键帧列表，并把 spans 的下标与 base 同步跟随到排序后的新位置 */
export function sortTimedKeys<K extends { t: number }>(
  keys: K[],
  spans: EaseSpan[],
): { keys: K[]; spans: EaseSpan[] } {
  const n = keys.length;
  if (n <= 1) return { keys, spans };
  let ordered = true;
  for (let i = 1; i < n; i++) {
    if (keys[i].t < keys[i - 1].t) { ordered = false; break; }
  }
  if (ordered) return { keys, spans };

  const order = keys.map((_, i) => i).sort((a, b) => keys[a].t - keys[b].t || a - b);
  const oldToNew = new Array<number>(n);
  order.forEach((oldIdx, newIdx) => { oldToNew[oldIdx] = newIdx; });
  const sortedKeys = order.map((oldIdx) => keys[oldIdx]);

  const sortedSpans: EaseSpan[] = [];
  for (const span of spans) {
    const entries: Array<{ newIdx: number; baseT: number }> = [];
    for (let oldIdx = span.from; oldIdx <= span.to; oldIdx++) {
      if (oldIdx < 0 || oldIdx >= n) continue;
      entries.push({ newIdx: oldToNew[oldIdx], baseT: span.base[oldIdx - span.from] ?? keys[oldIdx].t });
    }
    if (entries.length < 2) continue;
    entries.sort((a, b) => a.newIdx - b.newIdx);
    const from = entries[0].newIdx;
    const to = entries[entries.length - 1].newIdx;
    const baseByIdx = new Map(entries.map((e) => [e.newIdx, e.baseT]));
    const base: number[] = [];
    for (let idx = from; idx <= to; idx++) {
      base.push(baseByIdx.get(idx) ?? sortedKeys[idx].t);
    }
    sortedSpans.push({ ...span, from, to, base });
  }
  sortedSpans.sort((a, b) => a.from - b.from);
  return { keys: sortedKeys, spans: sortedSpans };
}

/** 按时间升序重排机位关键帧并同步 spans（兼容导出名） */
export function sortDraftKeys(keys: DraftKey[], spans: EaseSpan[]): { keys: DraftKey[]; spans: EaseSpan[] } {
  return sortTimedKeys(keys, spans);
}

/** 总时长缩短时，等比缩放关键帧与 span.base 到 [0, duration]，避免多帧压叠在同一时间戳或遗留越界 base */
export function clampTimedTrackDuration<K extends { t: number }>(
  keys: K[],
  spans: EaseSpan[],
  duration: number,
): { keys: K[]; spans: EaseSpan[] } {
  const limit = Math.max(0, Number.isFinite(duration) ? duration : 0);
  let maxT = 0;
  for (const k of keys) if (k.t > maxT) maxT = k.t;
  let maxBase = 0;
  for (const s of spans) {
    for (const b of s.base) if (b > maxBase) maxBase = b;
  }
  if (maxT <= limit + 1e-9 && maxBase <= limit + 1e-9) return { keys, spans };
  const scale = maxT > limit && maxT > 1e-9 ? limit / maxT : 1;
  const scaledKeys = keys.map((k) => ({ ...k, t: roundTime(Math.min(limit, k.t * scale)) }));
  const scaledSpans = spans.map((s) => ({
    ...s,
    base: s.base.map((b) => roundTime(Math.min(limit, b * scale))),
  }));
  return { keys: scaledKeys, spans: scaledSpans };
}

/** 总时长缩短时，把镜头轨道关键帧时间与 span.base 缩放到 [0, duration] */
export function clampLensTracksDuration(tracks: LensTracksDraft, duration: number): LensTracksDraft {
  return {
    aperture: clampTimedTrackDuration(tracks.aperture.keys, tracks.aperture.spans, duration),
    exposure: clampTimedTrackDuration(tracks.exposure.keys, tracks.exposure.spans, duration),
    zoom: clampTimedTrackDuration(tracks.zoom.keys, tracks.zoom.spans, duration),
  };
}

function applyPatch(patch: Partial<PathDraft>): void {
  const merged: PathDraft = { ...draft, ...patch };
  if (patch.keys !== undefined) {
    const synced = sortTimedKeys(merged.keys, merged.spans);
    merged.keys = synced.keys;
    merged.spans = synced.spans;
  }
  if (patch.lensTracks !== undefined) {
    const nextTracks = { ...merged.lensTracks };
    for (const ch of LENS_CURVE_CHANNELS) {
      const tr = nextTracks[ch];
      nextTracks[ch] = sortTimedKeys(tr.keys, tr.spans);
    }
    merged.lensTracks = nextTracks;
  }
  draft = merged;
}

export const getPathDraft = (): PathDraft => draft;

/** 更新草稿（不写入撤销历史；拖动过程中高频调用） */
export function setPathDraft(patch: Partial<PathDraft>): void {
  applyPatch(patch);
  notify();
}

/** 提交草稿并记录一条撤销快照（最多保留 50 条；无实际改动时不入栈） */
export function commitPathDraft(patch: Partial<PathDraft> = {}): void {
  if (Object.keys(patch).length > 0) applyPatch(patch);
  const current = takeSnapshot(draft);
  if (snapshotChanged(lastCommitted, current)) {
    past.push(lastCommitted);
    if (past.length > MAX_HISTORY) past.shift();
    future = [];
    lastCommitted = current;
  }
  notify();
}

/** 更新单个镜头通道（支持本地预览更新或直接提交到撤销栈） */
export function setLensTrack(channel: LensCurveChannel, track: LensTrackDraft, commit = false): void {
  const patch: Partial<PathDraft> = {
    lensTracks: { ...draft.lensTracks, [channel]: track },
  };
  if (commit) commitPathDraft(patch);
  else setPathDraft(patch);
}

/** 撤销最近一次提交的运镜时间轴改动 */
export function undoPathDraft(): boolean {
  const prev = past.pop();
  if (!prev) return false;
  future.push(takeSnapshot(draft));
  if (future.length > MAX_HISTORY) future.shift();
  draft = {
    ...draft,
    preset: prev.preset,
    options: cloneOptions(prev.options),
    keys: prev.keys.map(cloneKey),
    spans: prev.spans.map(cloneSpan),
    lensTracks: cloneLensTracks(prev.lensTracks),
    shots: [...prev.shots],
    customDuration: prev.customDuration,
  };
  lastCommitted = takeSnapshot(draft);
  notify();
  return true;
}

/** 重做上一次撤销的运镜时间轴改动 */
export function redoPathDraft(): boolean {
  const next = future.pop();
  if (!next) return false;
  past.push(takeSnapshot(draft));
  if (past.length > MAX_HISTORY) past.shift();
  draft = {
    ...draft,
    preset: next.preset,
    options: cloneOptions(next.options),
    keys: next.keys.map(cloneKey),
    spans: next.spans.map(cloneSpan),
    lensTracks: cloneLensTracks(next.lensTracks),
    shots: [...next.shots],
    customDuration: next.customDuration,
  };
  lastCommitted = takeSnapshot(draft);
  notify();
  return true;
}

export function clearPathHistory(): void {
  past = [];
  future = [];
  lastCommitted = takeSnapshot(draft);
  notify();
}

export function usePathDraft(): PathDraftState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => viewSnapshot,
    () => viewSnapshot,
  );
}

export function draftDuration(d: PathDraft): number {
  return d.preset === 'custom' ? d.customDuration : d.options[d.preset].duration;
}

/** 草稿关键帧 → 播放用路径关键帧（按时间排序，直接保留秒数） */
export function draftKeys(d: Pick<PathDraft, 'keys' | 'spans'>): PathKey[] {
  const { keys } = sortTimedKeys(d.keys, d.spans);
  return keys.map((key) => ({
    t: Math.max(0, key.t),
    pose: toMetric(key.pose),
    ...(key.ease ? { ease: key.ease } : {}),
  }));
}

/** 提取播放 / 采样用的镜头通道轨迹 */
export function draftLensTracks(d: Pick<PathDraft, 'lensTracks'> | { lensTracks?: LensTracksDraft }): LensTrackMap {
  const tracks = d.lensTracks;
  if (!tracks) return {};
  const out: LensTrackMap = {};
  for (const ch of LENS_CURVE_CHANNELS) {
    const tr = tracks[ch];
    if (tr && tr.keys.length > 0) {
      out[ch] = sortTimedKeys(tr.keys, tr.spans).keys;
    }
  }
  return out;
}

export function hasAnyLensKeys(d: Pick<PathDraft, 'lensTracks'> | { lensTracks?: LensTracksDraft }): boolean {
  const tracks = d.lensTracks;
  if (!tracks) return false;
  return LENS_CURVE_CHANNELS.some((ch) => (tracks[ch]?.keys.length ?? 0) > 0);
}

/** 从草稿构造完整的可播放路径（含机位与全部独立镜头轨道） */
export function buildDraftPath(d: PathDraft, startPose: LivePose): CameraPath {
  const base = d.preset === 'custom'
    ? keyframePath(draftKeys(d), 'linear', { duration: draftDuration(d) })
    : presetPath(d.preset, startPose, d.options[d.preset]);
  return withLensTracks(base, draftLensTracks(d));
}

/** 把任意关键帧数组均匀分布到 [0, duration] 秒（保留其余字段，调用方清空 spans） */
export function evenTimedKeys<K extends { t: number }>(keys: K[], duration: number): K[] {
  const n = keys.length;
  const span = Math.max(0, Number.isFinite(duration) ? duration : 0);
  return keys.map((key, i) => ({
    ...key,
    t: n <= 1 ? 0 : roundTime((span * i) / (n - 1)),
  }));
}

/** 把机位关键帧均匀分布到 [0, duration] 秒（兼容导出名） */
export function evenDraftKeys(keys: DraftKey[], duration: number): DraftKey[] {
  return evenTimedKeys(keys, duration);
}
