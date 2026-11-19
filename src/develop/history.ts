import type { DevelopParams, PhotoItem } from '../types/editor';
import { cloneParams } from '../constants/defaults';

/** 每张照片最多保留的历史步数 */
export const HISTORY_LIMIT = 200;

export interface HistoryStamp { id: string; timestamp: string }

/** 生成一条历史记录的 id 与时间（id 格式与原代码相同） */
export function newHistoryStamp(timestamp: string): HistoryStamp {
  return { id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp };
}

/** 提交一步历史 */
export function commitHistory(p: PhotoItem, label: string, explicitParams: DevelopParams | undefined, stamp: HistoryStamp): PhotoItem {
  const valid = explicitParams && typeof explicitParams === 'object' && 'toneCurve' in explicitParams ? explicitParams : undefined;
  const live = valid ?? p.params;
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
