import { cloneParams, createDefaultParams } from '../constants/defaults';
import type { DevelopParams } from '../types/editor';

export type LiveDockTool = 'develop' | 'crop' | 'mask' | 'layers';
export type LiveParamDisposition = 'open' | 'locked' | 'hidden';

export const LIVE_HIDDEN_TOOLS: readonly LiveDockTool[] = ['crop', 'mask', 'layers'] as const;

/** RightDevelopDock.tsx 中 toggle('xxx') 对应的 section key（todo-90 §9） */
export const LIVE_HIDDEN_SECTIONS: readonly string[] = ['portrait', 'light'] as const;

/** 推流期间允许调整的字段 */
export const LIVE_OPEN_KEYS: ReadonlySet<keyof DevelopParams> = new Set<keyof DevelopParams>([
  // 基本（含纹理 / 清晰度 / 去雾）
  'temp',
  'tint',
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'texture',
  'clarity',
  'dehaze',
  'vibrance',
  'saturation',
  // 曲线 / HSL / 颜色分级
  'toneCurve',
  'hsl',
  'colorGrading',
  // 效果 fx：柔光 / 光晕
  'glowSoft',
  'glowBloom',
  'glowSize',
  // 细节：锐化
  'sharpenAmount',
  'sharpenRadius',
  'sharpenDetail',
  'sharpenMasking',
  // 暗角 / 颗粒 / 镜头校正
  'vignetteAmount',
  'vignetteMidpoint',
  'vignetteRoundness',
  'vignetteFeather',
  'vignetteHighlights',
  'grainAmount',
  'grainSize',
  'grainRoughness',
  'lensDistortion',
  'lensVignette',
  'chromaticAberration',
  // 预设 / LUT
  'activePresetId',
  'presetIntensity',
  'lut',
]);

/** 推流期间所在分区可见但单项锁定（高负载 / 模型）的字段 */
export const LIVE_LOCKED_KEYS: ReadonlySet<keyof DevelopParams> = new Set<keyof DevelopParams>([
  // 效果 fx：背景虚化（模型）
  'bgBlur',
  'bokehShape',
  'bokehHighlights',
  // 细节：降噪 / 抗锯齿 / 色带消除
  'noiseLuminance',
  'noiseLumDetail',
  'noiseColor',
  'antialias',
  'deband',
]);

/** 推流期间整节 / 整工具隐藏的字段 */
export const LIVE_HIDDEN_KEYS: ReadonlySet<keyof DevelopParams> = new Set<keyof DevelopParams>([
  // 人像（整节隐藏）
  'skinSmooth',
  'skinUnify',
  'skinWhiten',
  'skinRuddy',
  'faceSlim',
  'eyeBrighten',
  'teethWhiten',
  // 光效（整节隐藏）
  'lightX',
  'lightY',
  'flareAmount',
  'flareRainbow',
  'flareGhosts',
  'flareSize',
  'flareDust',
  'leakAmount',
  'leakHue',
  'raysAmount',
  'raysLength',
  'raysThreshold',
  'starAmount',
  'starPoints',
  'starLength',
  'starAngle',
  'starRainbow',
  'streakAmount',
  'streakLength',
  'streakHue',
  'glintThreshold',
  'rimAmount',
  'rimAngle',
  'rimWidth',
  'rimFeather',
  'rimHue',
  'rimSat',
  // 裁剪 / 蒙版 / 图层（隐藏工具页签）
  'crop',
  'masks',
  'overlays',
]);

export function isLiveLocked(key: keyof DevelopParams): boolean {
  return LIVE_LOCKED_KEYS.has(key);
}

/** 隐藏 / 锁定字段一律重置为 createDefaultParams() 的值；masks/overlays 清空；crop 用默认值。不修改入参。 */
export function restrictLiveParams(p: DevelopParams): DevelopParams {
  const defaults = createDefaultParams();
  const out = cloneParams(p);
  const target = out as unknown as Record<string, unknown>;
  const def = defaults as unknown as Record<string, unknown>;
  for (const key of LIVE_LOCKED_KEYS) {
    target[key] = def[key];
  }
  for (const key of LIVE_HIDDEN_KEYS) {
    target[key] = def[key];
  }
  out.masks = [];
  out.overlays = [];
  out.crop = defaults.crop;
  return out;
}

export interface LiveDockRestriction {
  hiddenTools: readonly LiveDockTool[];
  hiddenSections: readonly string[];
  isLocked: (key: keyof DevelopParams) => boolean;
  lockedLabel: string;
  quickActions: 'resetOnly';
}

export function createLiveDockRestriction(lockedLabel: string): LiveDockRestriction {
  return {
    hiddenTools: LIVE_HIDDEN_TOOLS,
    hiddenSections: LIVE_HIDDEN_SECTIONS,
    isLocked: isLiveLocked,
    lockedLabel,
    quickActions: 'resetOnly',
  };
}
