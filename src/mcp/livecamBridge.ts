import type { LiveCamResult, LiveCamStatus, LiveLens, Vl2SettingName, Vl2Settings } from '../livecam/types';

/** 相机推流页对 MCP 暴露的操作（与界面按钮走同一套逻辑） */
export interface LiveCamController {
  status: () => LiveCamStatus;
  vl2: () => Vl2Settings | null;
  setVl2: (name: Vl2SettingName, value: boolean | number) => void;
  setLens: (patch: Partial<LiveLens>) => void;
  setCamera: (on: boolean) => Promise<LiveCamResult>;
  setTakeover: (on: boolean) => Promise<LiveCamResult>;
  setWorldLock: (on: boolean) => Promise<boolean>;
  /** 图像坐标 0..1，左上为原点 */
  touch: (u: number, v: number) => Promise<LiveCamResult>;
  capture: () => Promise<boolean>;
  canvas: () => HTMLCanvasElement | null;
  hasFrame: () => boolean;
}

let controller: (() => LiveCamController) | null = null;
const waiters = new Set<() => void>();

export const getLiveCamController = () => controller?.() ?? null;

export function registerLiveCamController(provider: () => LiveCamController): () => void {
  controller = provider;
  for (const w of waiters) w();
  waiters.clear();
  return () => { if (controller === provider) controller = null; };
}

/** 等相机推流页挂载（最多 timeoutMs） */
export function waitForLiveCamController(timeoutMs: number): Promise<LiveCamController | null> {
  const now = getLiveCamController();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); waiters.delete(done); resolve(getLiveCamController()); };
    const timer = setTimeout(done, timeoutMs);
    waiters.add(done);
  });
}
