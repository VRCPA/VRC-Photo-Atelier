import type { DevelopParams, PhotoItem } from '../types/editor';
import { cloneParams } from '../constants/defaults';

/** 每张照片最多保留的历史步数 */
export const HISTORY_LIMIT = 200;

export interface HistoryStamp { id: string; timestamp: string }

/** 生成历史记录的 id 与时间。 */
export function newHistoryStamp(timestamp: string): HistoryStamp {
  return { id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp };
}

/** 参数是 JSON 结构；逐项比较并复用相同引用，不序列化大笔触或叠图数据。 */
function paramsEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!paramsEqual(a[i], b[i])) return false;
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of Object.keys(left)) {
    if (!paramsEqual(left[key], Object.hasOwn(right, key) ? right[key] : undefined)) return false;
  }
  // cloneParams 的 JSON 快照会省略 undefined，可选字段的缺省与 undefined 等价。
  for (const key of Object.keys(right)) {
    if (!Object.hasOwn(left, key) && right[key] !== undefined) return false;
  }
  return true;
}

/** 提交一步历史 */
export function commitHistory(p: PhotoItem, label: string, explicitParams: DevelopParams | undefined, stamp: HistoryStamp): PhotoItem {
  const valid = explicitParams && typeof explicitParams === 'object' && 'toneCurve' in explicitParams ? explicitParams : undefined;
  const live = valid ?? p.params;
  const cur = p.history[p.historyIndex];
  if (cur && paramsEqual(cur.params, live)) return p.pendingEdit ? { ...p, pendingEdit: false } : p;
  const snapshotParams = cloneParams(live);
  const truncated = p.history.slice(0, p.historyIndex + 1);
  const nextHistory = [
    ...truncated,
    { id: stamp.id, label, timestamp: stamp.timestamp, params: snapshotParams },
  ].slice(-HISTORY_LIMIT);
  // 当前参数保持原对象引用（避免引擎重新合成所有蒙版）
  return { ...p, params: live, history: nextHistory, historyIndex: nextHistory.length - 1, pendingEdit: false };
}

/** 跳到第 targetIdx 步 */
export function jumpHistory(p: PhotoItem, targetIdx: number): PhotoItem {
  const clamped = Math.max(0, Math.min(p.history.length - 1, targetIdx));
  return { ...p, historyIndex: clamped, params: cloneParams(p.history[clamped].params), pendingEdit: false };
}
