import { useSyncExternalStore } from 'react';
import { cloneParams, createDefaultParams, sanitizeParams } from '../constants/defaults';
import { mergePresetParams } from '../develop/presets';
import type { DevelopParams, PresetItem } from '../types/editor';
import { restrictLiveParams } from './caps';

const STORAGE_KEY = 'vrcpa-livecam-params';
const WRITE_DEBOUNCE_MS = 500;

function loadInitialParams(): DevelopParams {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return restrictLiveParams(sanitizeParams(JSON.parse(raw)));
      }
    }
  } catch {
    /* 存储损坏或不可用时回退默认值 */
  }
  return restrictLiveParams(createDefaultParams());
}

let currentParams: DevelopParams = loadInitialParams();
const listeners = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function schedulePersist() {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(currentParams));
      }
    } catch {
      /* 忽略配额或隐私模式写入错误 */
    }
  }, WRITE_DEBOUNCE_MS);
}

function setRestricted(next: DevelopParams) {
  currentParams = restrictLiveParams(next);
  notify();
  schedulePersist();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): DevelopParams {
  return currentParams;
}

export function useLiveParams(): DevelopParams {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function updateLiveParams(patch: Partial<DevelopParams>): void {
  setRestricted({ ...currentParams, ...patch });
}

export function applyLivePreset(preset: PresetItem): void {
  setRestricted(mergePresetParams(currentParams, preset));
}

export function resetLiveParams(): void {
  setRestricted(createDefaultParams());
}

/** 拍照快门时刻读取快照（独立深拷贝且已 restrict） */
export function getLiveParamsSnapshot(): DevelopParams {
  return restrictLiveParams(cloneParams(currentParams));
}
