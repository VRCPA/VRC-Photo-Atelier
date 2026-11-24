import { useSyncExternalStore } from 'react';
import { createControlReadback } from './controlReadback';
import { liveCamActions } from './session';
import { ZERO_POSE, poseEquals, wrapYaw } from './poseMath';
import type { LivePose } from './types';

const THROTTLE_MS = 33;
let currentPose: LivePose = { ...ZERO_POSE };
const listeners = new Set<() => void>();
const readback = createControlReadback<LivePose>();
let remoteContext: string | null = null;
let remoteReadVersion = -1;

let lastSentAt = -Infinity;
let trailingTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSend: LivePose | null = null;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizePose(next: LivePose): LivePose {
  return {
    x: Number.isFinite(next.x) ? clamp(next.x, -1, 1) : currentPose.x,
    y: Number.isFinite(next.y) ? clamp(next.y, -1, 1) : currentPose.y,
    z: Number.isFinite(next.z) ? clamp(next.z, -1, 1) : currentPose.z,
    yaw: Number.isFinite(next.yaw) ? wrapYaw(next.yaw) : currentPose.yaw,
    pitch: Number.isFinite(next.pitch) ? clamp(next.pitch, -1, 1) : currentPose.pitch,
  };
}

function notify() {
  for (const l of listeners) l();
}

function flushSend() {
  if (trailingTimer !== null) {
    clearTimeout(trailingTimer);
    trailingTimer = null;
  }
  if (!pendingSend) return;
  const toSend = pendingSend;
  pendingSend = null;
  lastSentAt = performance.now();
  liveCamActions.sendPose(toSend);
}

function scheduleUserSend(pose: LivePose) {
  pendingSend = pose;
  const now = performance.now();
  const elapsed = now - lastSentAt;
  if (elapsed >= THROTTLE_MS) {
    flushSend();
  } else if (trailingTimer === null) {
    trailingTimer = setTimeout(flushSend, Math.max(1, Math.ceil(THROTTLE_MS - elapsed)));
  }
}

export function getPose(): LivePose {
  return currentPose;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePose(): LivePose {
  return useSyncExternalStore(subscribe, getPose, getPose);
}

export function setPose(next: LivePose, source: 'user' | 'remote'): void {
  const clean = sanitizePose(next);
  const changed = !poseEquals(clean, currentPose, 1e-6);
  if (!changed) return;
  if (source === 'user') {
    const patch: Partial<LivePose> = {};
    for (const key of Object.keys(clean) as (keyof LivePose)[]) {
      if (clean[key] !== currentPose[key]) patch[key] = clean[key];
    }
    readback.remember(patch);
    scheduleUserSend(clean);
  }
  currentPose = clean;
  notify();
}

/** 归零并立即发送 */
export function resetPose(): void {
  if (trailingTimer !== null) {
    clearTimeout(trailingTimer);
    trailingTimer = null;
  }
  pendingSend = null;
  currentPose = { ...ZERO_POSE };
  readback.remember(currentPose);
  notify();
  lastSentAt = performance.now();
  liveCamActions.sendPose(currentPose);
}

export function adoptRemotePose(p: LivePose | null, context: string | null, version: number): void {
  if (context !== remoteContext) {
    remoteContext = context;
    remoteReadVersion = -1;
    readback.clear();
    if (trailingTimer !== null) clearTimeout(trailingTimer);
    trailingTimer = null;
    pendingSend = null;
    lastSentAt = -Infinity;
  }
  if (!p || context === null || version === remoteReadVersion) return;
  remoteReadVersion = version;
  setPose(readback.merge(currentPose, p), 'remote');
}
