/**
 * 开始前清单（纯函数）：画布中央的清单与「会话」块的状态行共用。
 * 前三步决定能否开始推流；VirtualLens2 与 VRCPA 插件决定能否遥控机位与镜头。
 */
import type { LiveCamStatus } from './types';

export type ReadyStepKey = 'vrchat' | 'osc' | 'camera' | 'vl2' | 'rig';
export type ReadyStepState = 'ok' | 'fail' | 'checking' | 'pending';
export interface ReadyStep { key: ReadyStepKey; state: ReadyStepState }

const check = (v: LiveCamStatus['osc']): ReadyStepState => (v === 'ok' ? 'ok' : v === 'fail' ? 'fail' : 'checking');

export function readySteps(s: LiveCamStatus): ReadyStep[] {
  const vrchat = check(s.vrchat);
  const osc: ReadyStepState = vrchat === 'ok' ? check(s.osc) : 'pending';
  const camera: ReadyStepState = osc !== 'ok' ? 'pending'
    : s.camera === 'on' ? 'ok'
      : s.camera === 'opening' ? 'checking'
        : s.vrcCamera === 'fail' && !s.spoutAvailable ? 'fail' : 'checking';
  const model = (v: LiveCamStatus['vl2']): ReadyStepState => (osc === 'ok' ? check(v) : 'pending');
  return [
    { key: 'vrchat', state: vrchat },
    { key: 'osc', state: osc },
    { key: 'camera', state: camera },
    { key: 'vl2', state: model(s.vl2) },
    { key: 'rig', state: model(s.rig) },
  ];
}

/** 还没完成的步骤数 */
export function remainingSteps(steps: ReadyStep[]): number {
  return steps.filter((step) => step.state !== 'ok').length;
}

/** 第一个没完成的步骤（展开说明） */
export function currentStep(steps: ReadyStep[]): ReadyStepKey | null {
  return steps.find((step) => step.state !== 'ok')?.key ?? null;
}

export type SessionLine =
  | { tone: 'fail'; kind: 'notReady'; remaining: number }
  | { tone: 'warn'; kind: 'waiting' | 'noVl2' | 'noRig' | 'previewOff' }
  | { tone: 'idle'; kind: 'cameraOff' }
  | { tone: 'ok'; kind: 'ready'; width: number; height: number; fps: number };

/** 「会话」块的一行状态 */
export function sessionLine(s: LiveCamStatus, preview: boolean): SessionLine {
  const steps = readySteps(s);
  const gating = steps.slice(0, 2).filter((step) => step.state !== 'ok').length;
  if (gating > 0) return { tone: 'fail', kind: 'notReady', remaining: remainingSteps(steps) };
  if (s.camera !== 'on') return { tone: 'idle', kind: 'cameraOff' };
  if (s.vl2 === 'fail') return { tone: 'warn', kind: 'noVl2' };
  if (s.rig === 'fail') return { tone: 'warn', kind: 'noRig' };
  if (!preview) return { tone: 'warn', kind: 'previewOff' };
  if (s.spout.state !== 'receiving') return { tone: 'warn', kind: 'waiting' };
  return { tone: 'ok', kind: 'ready', width: Math.round(s.spout.width), height: Math.round(s.spout.height), fps: Math.round(s.spout.fps) };
}
