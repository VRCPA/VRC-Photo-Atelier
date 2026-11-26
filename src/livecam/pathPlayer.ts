/**
 * 运镜播放器：按 60 Hz 写入位姿存储（与界面控件同一条发送通道），在拍摄点按快门。
 * 发送与界面刷新解耦：位姿每个 tick 都直发（绕过 pose 的 33 ms 节流），
 * 进度只在 10 Hz 左右推给 React，避免整页重渲染把 tick 拖长。
 * 任何用户输入、关相机、换模型或结束会话都会立即停止；界面与 AI 共用同一个播放器。
 */
import { useSyncExternalStore } from 'react';
import type { CameraPath } from './path';
import { getPose, setPose } from './pose';
import { getSettings } from '../settings/settings';
import { liveCamActions } from './session';

export type PathSource = 'ui' | 'ai';
export type PathStopReason = 'done' | 'user' | 'ai' | 'camera' | 'avatar' | 'session' | 'error';

export interface PathPlayerState {
  playing: boolean;
  source: PathSource | null;
  label: string;
  t: number;
  duration: number;
  shotsTaken: number;
  shotsTotal: number;
  stoppedBy: PathStopReason | null;
}

const IDLE: PathPlayerState = { playing: false, source: null, label: '', t: 0, duration: 0, shotsTaken: 0, shotsTotal: 0, stoppedBy: null };
/** 位姿写入频率：60 Hz（参数驱动的 Unity 侧逐帧取最新值，发得越密台阶越小） */
const SEND_HZ = 60;
/** 操控优先：回到老节奏，每 33 ms 发一次 */
const CONTROL_HZ = 30;
const TICK_MS = Math.round(1000 / SEND_HZ);
const CONTROL_TICK_MS = Math.round(1000 / CONTROL_HZ);
/** 进度推给界面的频率：只驱动进度条与数值，10 Hz 足够，重渲染不拖慢发送 */
const UI_EMIT_MS = 100;
const SHOT_SETTLE_MS = 300;

let state: PathPlayerState = IDLE;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let resolveDone: ((reason: PathStopReason) => void) | null = null;

function emit(next: Partial<PathPlayerState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export function getPathState(): PathPlayerState {
  return state;
}

export function usePathPlayer(): PathPlayerState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    getPathState,
    getPathState,
  );
}

export function stopPath(reason: PathStopReason): void {
  if (!state.playing) return;
  if (timer) clearInterval(timer);
  timer = null;
  emit({ playing: false, stoppedBy: reason });
  const done = resolveDone;
  resolveDone = null;
  done?.(reason);
}

export interface PlayOptions {
  source: PathSource;
  label: string;
  shots?: number[];
  /** 拍摄回调；返回 false 表示快门没触发（不影响继续播放） */
  capture?: () => Promise<boolean>;
}

/** 播放运镜；返回停止原因。已有运镜会先被停止（原因记为 ai / user 视来源而定） */
export function playPath(path: CameraPath, opts: PlayOptions): Promise<PathStopReason> {
  if (state.playing) stopPath(opts.source === 'ai' ? 'ai' : 'user');
  const shots = [...(opts.shots ?? [])].sort((a, b) => a - b);
  const controlPriority = getSettings().livecam.motion === 'control';
  // 播放定时器决定发送频率；两档都直接发出已采样的位姿。
  const tickMs = controlPriority ? CONTROL_TICK_MS : TICK_MS;
  let nextShot = 0;
  // 路径时间 = baseT + 自 resumeAt 起的墙钟时间；拍摄时停在拍摄点，拍完从那里继续
  let baseT = 0;
  let resumeAt = performance.now();
  let shooting = false;
  emit({
    playing: true, source: opts.source, label: opts.label, t: 0, duration: path.duration,
    shotsTaken: 0, shotsTotal: shots.length, stoppedBy: null,
  });
  return new Promise<PathStopReason>((resolve) => {
    resolveDone = resolve;
    let lastUiEmit = -Infinity;
    const tick = () => {
      if (!state.playing || shooting) return;
      const now = performance.now();
      const t = Math.min(path.duration, baseT + (now - resumeAt) / 1000);
      if (nextShot < shots.length && t >= shots[nextShot]) {
        const shotT = shots[nextShot];
        nextShot++;
        shooting = true;
        applySample(path, shotT, !controlPriority);
        emit({ t: shotT });
        setTimeout(() => {
          if (!state.playing) return;
          void (opts.capture?.() ?? Promise.resolve(false)).catch(() => false).then((ok) => {
            if (!state.playing) return;
            if (ok) emit({ shotsTaken: state.shotsTaken + 1 });
            baseT = shotT;
            resumeAt = performance.now();
            shooting = false;
          });
        }, SHOT_SETTLE_MS);
        return;
      }
      applySample(path, t, !controlPriority);
      const done = t >= path.duration && nextShot >= shots.length;
      if (done) {
        emit({ t });
        stopPath('done');
        return;
      }
      if (now - lastUiEmit >= UI_EMIT_MS) {
        lastUiEmit = now;
        emit({ t });
      }
    };
    tick();
    timer = setInterval(tick, tickMs);
  });
}

function applySample(path: CameraPath, t: number, quietUi: boolean) {
  const { pose, lens } = path.sample(t);
  setPose({ ...getPose(), ...pose }, 'user', { immediate: true, quietUi });
  if (lens && Object.keys(lens).length > 0) liveCamActions.sendLens(lens);
}
