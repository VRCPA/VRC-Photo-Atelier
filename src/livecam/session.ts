import { useSyncExternalStore } from 'react';
import { vrcpa } from '../platform/bridge';
import {
  EMPTY_LIVECAM_STATUS,
  type LiveCamResult,
  type LiveCamStatus,
  type LiveLens,
  type LivePose,
  type Vl2SettingName,
} from './types';

let currentStatus: LiveCamStatus = EMPTY_LIVECAM_STATUS;
const listeners = new Set<() => void>();
let unsubBridge: (() => void) | null = null;
let subscribed = false;

function notify() {
  for (const l of listeners) l();
}

function startBridgeSubscription() {
  if (subscribed) return;
  const api = vrcpa?.livecam;
  if (!api) return;
  subscribed = true;
  unsubBridge = api.onStatus((next) => {
    currentStatus = next;
    notify();
  });
  void api
    .getStatus()
    .then((initial) => {
      if (!subscribed) return;
      currentStatus = initial;
      notify();
    })
    .catch(() => {});
}

function stopBridgeSubscription() {
  if (!subscribed) return;
  subscribed = false;
  unsubBridge?.();
  unsubBridge = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) startBridgeSubscription();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopBridgeSubscription();
  };
}

function getSnapshot(): LiveCamStatus {
  return vrcpa?.livecam ? currentStatus : EMPTY_LIVECAM_STATUS;
}

export function useLiveCamStatus(): LiveCamStatus {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const UNSUPPORTED: LiveCamResult = { ok: false, error: 'unsupported' };

export const liveCamActions = {
  vcamStart: (opts: { width: number; height: number; fps: number }) => vrcpa?.livecam?.vcamStart(opts) ?? Promise.resolve(UNSUPPORTED),
  vcamStop: () => vrcpa?.livecam?.vcamStop() ?? Promise.resolve(),
  vcamInstallDriver: () => vrcpa?.livecam?.vcamInstallDriver() ?? Promise.resolve(UNSUPPORTED),
  vcamUninstallDriver: () => vrcpa?.livecam?.vcamUninstallDriver() ?? Promise.resolve(UNSUPPORTED),
  vcamRefreshDriver: () => vrcpa?.livecam?.vcamRefreshDriver() ?? Promise.resolve(EMPTY_LIVECAM_STATUS.vcam),
  /** 直接向主进程读取最新状态（相机推流页未打开时使用） */
  getStatus(): Promise<LiveCamStatus> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(EMPTY_LIVECAM_STATUS);
    return api.getStatus();
  },
  setActive(active: boolean): Promise<void> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve();
    return api.setActive(active);
  },
  setPrintMode(on: boolean): Promise<LiveCamResult> {
    return vrcpa?.livecam?.setPrintMode(on) ?? Promise.resolve(UNSUPPORTED);
  },
  setCamera(on: boolean, opts?: { printMode?: boolean }): Promise<LiveCamResult> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(UNSUPPORTED);
    return api.setCamera(on, opts);
  },
  setTakeover(on: boolean): Promise<LiveCamResult> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(UNSUPPORTED);
    return api.setTakeover(on);
  },
  setWorldLock(on: boolean): Promise<LiveCamResult> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(UNSUPPORTED);
    return api.setWorldLock(on);
  },
  setMarkerVisible(on: boolean): Promise<LiveCamResult> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(UNSUPPORTED);
    return api.setMarkerVisible(on);
  },
  endSession(): Promise<void> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve();
    return api.endSession();
  },
  sendPose(pose: LivePose): void {
    vrcpa?.livecam?.sendPose(pose);
  },
  sendLens(patch: Partial<LiveLens>): void {
    vrcpa?.livecam?.sendLens(patch);
  },
  setVl2(name: Vl2SettingName, value: boolean | number): Promise<LiveCamResult> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(UNSUPPORTED);
    return api.setVl2(name, value);
  },
  touchFocus(x: number, y: number): Promise<LiveCamResult> {
    const api = vrcpa?.livecam;
    if (!api) return Promise.resolve(UNSUPPORTED);
    return api.touchFocus(x, y);
  },
};
