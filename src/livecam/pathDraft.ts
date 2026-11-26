/**
 * 运镜草稿：切换页签、开关曲线窗口后保留。
 * 关键帧的时间用 0–1 的比例（at）保存，总时长改变时整段等比例伸缩；
 * ease 记录这一段两侧的缓动手柄，后续可按通道扩展（光圈 / 曝光 / 焦距）。
 */
import { useSyncExternalStore } from 'react';
import {
  DEFAULT_PATH_OPTIONS, setSegmentEase, toMetric,
  type EasePresetId, type KeyEase, type PathKey, type PathOptions, type PathPreset,
} from './path';
import type { LivePose } from './types';

export interface DraftKey { pose: Required<LivePose>; at?: number; ease?: KeyEase }

export interface PathDraft {
  preset: PathPreset;
  options: Record<Exclude<PathPreset, 'custom'>, PathOptions>;
  customDuration: number;
  keys: DraftKey[];
  shots: number[];
  lockWorld: boolean;
}

let draft: PathDraft = {
  preset: 'orbit',
  options: { ...DEFAULT_PATH_OPTIONS },
  customDuration: 6,
  keys: [],
  shots: [],
  lockWorld: true,
};
const listeners = new Set<() => void>();

export const getPathDraft = (): PathDraft => draft;
export function setPathDraft(patch: Partial<PathDraft>): void {
  draft = { ...draft, ...patch };
  for (const l of listeners) l();
}
export function usePathDraft(): PathDraft {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    getPathDraft,
    getPathDraft,
  );
}

export function draftDuration(d: PathDraft): number {
  return d.preset === 'custom' ? d.customDuration : d.options[d.preset].duration;
}

const atOf = (k: DraftKey, i: number, n: number) => k.at ?? (n <= 1 ? 0 : i / (n - 1));

/** 草稿关键帧 → 播放用路径关键帧（时间按总时长换算） */
export function draftKeys(d: PathDraft): PathKey[] {
  const n = d.keys.length;
  return d.keys.map((key, i) => ({
    t: Math.max(0, Math.min(1, atOf(key, i, n))) * d.customDuration,
    pose: toMetric(key.pose),
    ...(key.ease ? { ease: key.ease } : {}),
  }));
}

/** 把关键帧平均分布到整段（保留手柄与机位） */
export function evenDraftKeys(keys: DraftKey[]): DraftKey[] {
  const n = keys.length;
  return keys.map((key, i) => ({ ...key, at: n <= 1 ? 0 : i / (n - 1) }));
}

/** 单帧改时间：夹在相邻两帧之间，至少留 0.05 的间隔 */
export function retimeKey(keys: DraftKey[], index: number, at: number): DraftKey[] {
  const n = keys.length;
  if (index < 0 || index >= n) return keys;
  const gap = 0.05;
  const prev = index > 0 ? atOf(keys[index - 1], index - 1, n) + gap : 0;
  const next = index < n - 1 ? atOf(keys[index + 1], index + 1, n) - gap : 1;
  const value = Math.max(prev, Math.min(next, at));
  return keys.map((key, i) => (i === index ? { ...key, at: value } : key));
}

/** 第 i 帧的时间（0–1） */
export const keyTimeAt = (keys: DraftKey[], index: number): number => atOf(keys[index], index, keys.length);

/** 时间轴上拖拽的最小间隔（与 retimeKey 一致） */
export const KEY_GAP = 0.05;

/**
 * 选择的关键帧覆盖到哪些段（0-based 段号，含两端）。
 * 只选一帧时取它右侧那段；选多帧时取最左到最右之间的全部段。
 */
export function selectionSegments(selected: number[], keyCount: number): { from: number; to: number } | null {
  const last = keyCount - 2;
  if (keyCount < 2 || selected.length === 0 || last < 0) return null;
  const lo = Math.min(...selected);
  const hi = Math.max(...selected);
  const from = Math.max(0, Math.min(last, lo));
  const to = Math.max(from, Math.min(last, hi - 1));
  return { from, to };
}

/**
 * 整组平移时间（0–1）：选中帧保持相对间距一起挪，夹在未选中的相邻帧之间。
 * delta 超界时按能移动的最大量截断，不会打乱顺序。
 */
export function shiftKeys(keys: DraftKey[], selected: number[], delta: number): DraftKey[] {
  const n = keys.length;
  const sel = new Set(selected.filter((i) => i >= 0 && i < n));
  if (sel.size === 0 || !Number.isFinite(delta) || delta === 0) return keys;
  const times = keys.map((_, i) => atOf(keys[i], i, n));
  let min = -Infinity;
  let max = Infinity;
  for (const i of sel) {
    const lo = i > 0 && !sel.has(i - 1) ? times[i - 1] + KEY_GAP : 0;
    const hi = i < n - 1 && !sel.has(i + 1) ? times[i + 1] - KEY_GAP : 1;
    min = Math.max(min, lo - times[i]);
    max = Math.min(max, hi - times[i]);
  }
  if (!(min <= max)) return keys;
  const d = Math.max(min, Math.min(max, delta));
  if (Math.abs(d) < 1e-9) return keys;
  return keys.map((key, i) => (sel.has(i) ? { ...key, at: Math.min(1, Math.max(0, times[i] + d)) } : key));
}

/** 把缓动预设套到 from–to 的每一段（多选时一次改完） */
export function applyPresetToSegments(keys: DraftKey[], from: number, to: number, id: EasePresetId): DraftKey[] {
  let out = keys;
  const lo = Math.max(0, from);
  const hi = Math.min(keys.length - 2, to);
  for (let i = lo; i <= hi; i++) out = setSegmentEase(out, i, id);
  return out;
}

/** 清掉 from–to 每一段两侧的自定义手柄 / 停留，回到默认曲线 */
export function clearSegmentsEase(keys: DraftKey[], from: number, to: number): DraftKey[] {
  const lo = Math.max(0, from);
  const hi = Math.min(keys.length - 2, to);
  const inSides = new Set<number>();
  const outSides = new Set<number>();
  for (let i = lo; i <= hi; i++) {
    outSides.add(i);
    inSides.add(i + 1);
  }
  return keys.map((key, i) => {
    if (!outSides.has(i) && !inSides.has(i)) return key;
    const ease: KeyEase = { ...key.ease };
    if (outSides.has(i)) { delete ease.out; delete ease.hold; }
    if (inSides.has(i)) delete ease.in;
    return { ...key, ease };
  });
}

/** 某一段是否已经自定义过快慢 */
export function segmentIsEased(keys: DraftKey[], i: number): boolean {
  const a = keys[i]?.ease;
  const b = keys[i + 1]?.ease;
  return Boolean(a?.hold || a?.out || b?.in);
}
