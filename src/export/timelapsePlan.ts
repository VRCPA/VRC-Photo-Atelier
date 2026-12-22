import { cloneParams, createDefaultParams, HSL_BANDS } from '../constants/defaults';
import type {
  ColorWheelState,
  CurvePoint,
  DevelopParams,
  HSLSettings,
  MaskLayer,
  OverlayLayer,
  ToneCurveSettings,
} from '../types/editor';
import type { BadgePosition, BadgeSurfaceStyle } from './liquidGlass';

export type TimelapseResolution = '720p' | '1080p' | '2k';
export type TimelapseFps = 30 | 60;
export type TimelapsePace = 'compact' | 'standard' | 'relaxed';
export type TimelapseBadgeLang = 'ui' | 'en';

export interface TimelapseOptions {
  resolution: TimelapseResolution;
  fps: TimelapseFps;
  pace: TimelapsePace;
  showBadge: boolean;
  badgeStyle: BadgeSurfaceStyle;
  badgePosition: BadgePosition;
  badgeLang: TimelapseBadgeLang;
  showStepCounter: boolean;
  endCompareSweep: boolean;
}

export const DEFAULT_TIMELAPSE_OPTIONS: TimelapseOptions = {
  resolution: '1080p',
  fps: 30,
  pace: 'standard',
  showBadge: true,
  badgeStyle: 'glass',
  badgePosition: 'bottom-left',
  badgeLang: 'ui',
  showStepCounter: true,
  endCompareSweep: true,
};

export type TimelapseStageKind =
  | 'original'
  | 'optics'
  | 'tone'
  | 'curve'
  | 'color'
  | 'lut'
  | 'portrait'
  | 'detail'
  | 'mask'
  | 'masksGroup'
  | 'light'
  | 'overlays'
  | 'final'
  | 'sweep';

export interface TimelapseStage {
  id: string;
  kind: TimelapseStageKind;
  /** 仅用于 mask（蒙版名）或 lut（LUT 名称） */
  customName?: string;
  /** 阶段在时间轴上的起始与结束时间（秒） */
  startSec: number;
  endSec: number;
  /** 过渡部分时长（秒），剩余部分为微停顿 */
  transitionSec: number;
  fromParams: DevelopParams;
  toParams: DevelopParams;
  fromLutWeight: number;
  toLutWeight: number;
  /** 是否属于编号的“修图步骤”（不含 original / final / sweep） */
  stepIndex: number; // 0 = 非编号阶段，1..N = 第 N 步
  /** 离散效果（如马赛克蒙版）使用两帧画面级平滑混合 */
  crossfade?: boolean;
}

export interface TimelapsePlan {
  stages: TimelapseStage[];
  totalSteps: number;
  durationSec: number;
  fps: TimelapseFps;
  totalFrames: number;
  hasEdits: boolean;
}

export interface TimelapseFrameState {
  timeSec: number;
  params: DevelopParams;
  bypass: boolean;
  lutWeight: number;
  /** -1 = 不分屏；0..1 = 结尾对比扫过分割线位置 */
  splitPos: number;
  /** 马赛克等离散变化使用画面级双帧交叉淡入 */
  crossfade?: {
    fromParams: DevelopParams;
    fromLutWeight: number;
    alpha: number;
  };
  stageKind: TimelapseStageKind;
  stageCustomName?: string;
  prevStageKind?: TimelapseStageKind;
  prevStageCustomName?: string;
  /** 步骤胶囊切换过渡 0..1 */
  labelTransition: number;
  stepIndex: number;
  totalSteps: number;
  overallProgress: number;
  stageProgress: number;
  badgeAlpha: number;
}

const EPS = 0.015;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Apple 风格平滑缓动曲线（柔和起步、饱满中段、克制减速） */
export function easeApple(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** 强减速缓出曲线（用于胶囊入场/文字浮现） */
export function easeOutQuint(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 5);
}

/** 计算视频输出尺寸：按短边预设适配原图比例，上限保护并自动对齐偶数（满足 H.264 规范） */
export function computeTimelapseSize(
  srcW: number,
  srcH: number,
  resolution: TimelapseResolution,
): { width: number; height: number } {
  const w = Math.max(16, Math.round(srcW || 1920));
  const h = Math.max(16, Math.round(srcH || 1080));
  const spec = {
    '720p': { short: 720, maxLong: 1920 },
    '1080p': { short: 1080, maxLong: 2560 },
    '2k': { short: 1440, maxLong: 3840 },
  }[resolution];

  const shortSide = Math.min(w, h);
  const longSide = Math.max(w, h);
  const scale = Math.min(1, spec.short / shortSide, spec.maxLong / longSide);
  const even = (n: number) => Math.max(16, Math.round(n) & ~1);
  return {
    width: even(w * scale),
    height: even(h * scale),
  };
}

function identityPointsFor(pts: CurvePoint[]): CurvePoint[] {
  if (!Array.isArray(pts) || pts.length < 2) {
    return [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  }
  return pts.map((p) => ({ x: p.x, y: p.x }));
}

function isCurveModified(curve: ToneCurveSettings): boolean {
  if (
    Math.abs(curve.parametricHighlights) > EPS ||
    Math.abs(curve.parametricLights) > EPS ||
    Math.abs(curve.parametricDarks) > EPS ||
    Math.abs(curve.parametricShadows) > EPS
  ) return true;
  const check = (pts: CurvePoint[]) => pts.some((p) => Math.abs(p.y - p.x) > 0.004);
  return check(curve.rgb) || check(curve.r) || check(curve.g) || check(curve.b);
}

function isHslModified(hsl: HSLSettings): boolean {
  return HSL_BANDS.some(({ key }) => {
    const c = hsl[key];
    return Math.abs(c.hue) > EPS || Math.abs(c.sat) > EPS || Math.abs(c.lum) > EPS;
  });
}

function isWheelModified(w: ColorWheelState | undefined): boolean {
  if (!w) return false;
  return Math.abs(w.sat) > EPS || Math.abs(w.lum) > EPS;
}

function isColorGradingModified(cg: DevelopParams['colorGrading']): boolean {
  return (
    isWheelModified(cg.shadows) ||
    isWheelModified(cg.midtones) ||
    isWheelModified(cg.highlights) ||
    isWheelModified(cg.global)
  );
}

function isMaskActive(m: MaskLayer): boolean {
  if (!m.enabled || !m.components.length) return false;
  if (m.effect === 'holyLight' && (m.lightOpacity ?? 100) > 0.5) return true;
  if (m.effect === 'mosaic') return true;
  if ((m.amount ?? 100) <= 0.5) return false;
  const a = m.adjustments;
  const scalarChanged = [
    a.exposure, a.contrast, a.highlights, a.shadows, a.whites, a.blacks,
    a.temp, a.tint, a.hue, a.saturation, a.texture, a.clarity, a.dehaze,
    a.sharpness, a.noise, a.noiseColor ?? 0, a.skinSmooth, a.skinUnify ?? 0,
    a.skinWhiten ?? 0, a.skinRuddy ?? 0, a.colorSat, a.vibrance ?? 0,
    a.blur ?? 0, a.glowSoft ?? 0, a.glowBloom ?? 0, a.grain ?? 0, a.rimAmount ?? 0,
  ].some((v) => Math.abs(v || 0) > EPS);
  if (scalarChanged) return true;
  if (a.toneCurve && isCurveModified(a.toneCurve)) return true;
  if (a.hsl && isHslModified(a.hsl)) return true;
  if (a.colorGrading && isColorGradingModified(a.colorGrading)) return true;
  return false;
}

/** 构造锁定最终构图与辅助几何属性的零改动基准参数，避免过渡中途形状/色相乱跳 */
export function buildLockedBaseParams(target: DevelopParams): DevelopParams {
  const base = createDefaultParams();
  base.crop = cloneParams(target.crop);
  base.presetIntensity = target.presetIntensity;

  // 保持不直接驱动强度的辅助配置参数，确保强度从 0 递增时形态恒定
  base.sharpenRadius = target.sharpenRadius;
  base.sharpenDetail = target.sharpenDetail;
  base.sharpenMasking = target.sharpenMasking;
  base.noiseLumDetail = target.noiseLumDetail;
  base.vignetteMidpoint = target.vignetteMidpoint;
  base.vignetteRoundness = target.vignetteRoundness;
  base.vignetteFeather = target.vignetteFeather;
  base.vignetteHighlights = target.vignetteHighlights;
  base.grainSize = target.grainSize;
  base.grainRoughness = target.grainRoughness;
  base.glowSize = target.glowSize;
  base.lightX = target.lightX;
  base.lightY = target.lightY;
  base.flareRainbow = target.flareRainbow;
  base.flareGhosts = target.flareGhosts;
  base.flareSize = target.flareSize;
  base.flareDust = target.flareDust;
  base.leakHue = target.leakHue;
  base.raysLength = target.raysLength;
  base.raysThreshold = target.raysThreshold;
  base.starPoints = target.starPoints;
  base.starLength = target.starLength;
  base.starAngle = target.starAngle;
  base.starRainbow = target.starRainbow;
  base.streakLength = target.streakLength;
  base.streakHue = target.streakHue;
  base.glintThreshold = target.glintThreshold;
  base.bokehShape = target.bokehShape;
  base.rimAngle = target.rimAngle;
  base.rimWidth = target.rimWidth;
  base.rimFeather = target.rimFeather;
  base.rimHue = target.rimHue;
  base.rimSat = target.rimSat;

  base.colorGrading = {
    shadows: { hue: target.colorGrading.shadows.hue, sat: 0, lum: 0 },
    midtones: { hue: target.colorGrading.midtones.hue, sat: 0, lum: 0 },
    highlights: { hue: target.colorGrading.highlights.hue, sat: 0, lum: 0 },
    global: { hue: target.colorGrading.global?.hue ?? 0, sat: 0, lum: 0 },
    blending: target.colorGrading.blending,
    balance: target.colorGrading.balance,
  };

  base.toneCurve = {
    parametricHighlights: 0,
    parametricLights: 0,
    parametricDarks: 0,
    parametricShadows: 0,
    splitShadows: target.toneCurve.splitShadows,
    splitMidtones: target.toneCurve.splitMidtones,
    splitHighlights: target.toneCurve.splitHighlights,
    rgb: identityPointsFor(target.toneCurve.rgb),
    r: identityPointsFor(target.toneCurve.r),
    g: identityPointsFor(target.toneCurve.g),
    b: identityPointsFor(target.toneCurve.b),
  };

  return base;
}

function interpolateCurvePoints(a: CurvePoint[], b: CurvePoint[], t: number): CurvePoint[] {
  if (a.length === b.length) {
    return b.map((bp, i) => ({
      x: lerp(a[i].x, bp.x, t),
      y: lerp(a[i].y, bp.y, t),
    }));
  }
  return b.map((bp) => ({ x: bp.x, y: lerp(bp.x, bp.y, t) }));
}

function interpolateToneCurve(a: ToneCurveSettings, b: ToneCurveSettings, t: number): ToneCurveSettings {
  return {
    parametricHighlights: lerp(a.parametricHighlights, b.parametricHighlights, t),
    parametricLights: lerp(a.parametricLights, b.parametricLights, t),
    parametricDarks: lerp(a.parametricDarks, b.parametricDarks, t),
    parametricShadows: lerp(a.parametricShadows, b.parametricShadows, t),
    splitShadows: b.splitShadows,
    splitMidtones: b.splitMidtones,
    splitHighlights: b.splitHighlights,
    rgb: interpolateCurvePoints(a.rgb, b.rgb, t),
    r: interpolateCurvePoints(a.r, b.r, t),
    g: interpolateCurvePoints(a.g, b.g, t),
    b: interpolateCurvePoints(a.b, b.b, t),
  };
}

function interpolateHsl(a: HSLSettings, b: HSLSettings, t: number): HSLSettings {
  const out = {} as HSLSettings;
  for (const { key } of HSL_BANDS) {
    out[key] = {
      hue: lerp(a[key].hue, b[key].hue, t),
      sat: lerp(a[key].sat, b[key].sat, t),
      lum: lerp(a[key].lum, b[key].lum, t),
    };
  }
  return out;
}

function interpolateWheel(a: ColorWheelState | undefined, b: ColorWheelState | undefined, t: number): ColorWheelState {
  const bw = b ?? { hue: 0, sat: 0, lum: 0 };
  const aw = a ?? { hue: bw.hue, sat: 0, lum: 0 };
  return {
    hue: bw.hue,
    sat: lerp(aw.sat, bw.sat, t),
    lum: lerp(aw.lum, bw.lum, t),
  };
}

function interpolateMasks(a: MaskLayer[], b: MaskLayer[], t: number): MaskLayer[] {
  const aMap = new Map(a.map((m) => [m.id, m]));
  return b.map((bm) => {
    const am = aMap.get(bm.id);
    if (!am) {
      return {
        ...bm,
        amount: lerp(0, bm.amount ?? 100, t),
        ...(bm.effect === 'holyLight' ? { lightOpacity: lerp(0, bm.lightOpacity ?? 100, t) } : {}),
      };
    }
    if (am === bm) return bm;
    return {
      ...bm,
      amount: lerp(am.amount ?? 100, bm.amount ?? 100, t),
      ...(bm.effect === 'holyLight'
        ? { lightOpacity: lerp(am.lightOpacity ?? 100, bm.lightOpacity ?? 100, t) }
        : {}),
    };
  });
}

function interpolateOverlays(a: OverlayLayer[] | undefined, b: OverlayLayer[] | undefined, t: number): OverlayLayer[] {
  const listB = b ?? [];
  if (!listB.length) return [];
  const aMap = new Map((a ?? []).map((l) => [l.id, l]));
  return listB.map((bl) => {
    const al = aMap.get(bl.id);
    const startOp = al ? al.opacity : 0;
    if (Math.abs(startOp - bl.opacity) < 1e-3) return bl;
    return { ...bl, opacity: lerp(startOp, bl.opacity, t) };
  });
}

/** 连续插值两个 DevelopParams（保证单调丝滑、零离散跳变） */
export function interpolateDevelopParams(a: DevelopParams, b: DevelopParams, rawT: number): DevelopParams {
  const t = clamp01(rawT);
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    ...b,
    temp: lerp(a.temp, b.temp, t),
    tint: lerp(a.tint, b.tint, t),
    exposure: lerp(a.exposure, b.exposure, t),
    contrast: lerp(a.contrast, b.contrast, t),
    highlights: lerp(a.highlights, b.highlights, t),
    shadows: lerp(a.shadows, b.shadows, t),
    whites: lerp(a.whites, b.whites, t),
    blacks: lerp(a.blacks, b.blacks, t),
    texture: lerp(a.texture, b.texture, t),
    clarity: lerp(a.clarity, b.clarity, t),
    dehaze: lerp(a.dehaze, b.dehaze, t),
    vibrance: lerp(a.vibrance, b.vibrance, t),
    saturation: lerp(a.saturation, b.saturation, t),
    toneCurve: interpolateToneCurve(a.toneCurve, b.toneCurve, t),
    hsl: interpolateHsl(a.hsl, b.hsl, t),
    colorGrading: {
      shadows: interpolateWheel(a.colorGrading.shadows, b.colorGrading.shadows, t),
      midtones: interpolateWheel(a.colorGrading.midtones, b.colorGrading.midtones, t),
      highlights: interpolateWheel(a.colorGrading.highlights, b.colorGrading.highlights, t),
      global: interpolateWheel(a.colorGrading.global, b.colorGrading.global, t),
      blending: lerp(a.colorGrading.blending, b.colorGrading.blending, t),
      balance: lerp(a.colorGrading.balance, b.colorGrading.balance, t),
    },
    skinSmooth: lerp(a.skinSmooth, b.skinSmooth, t),
    skinUnify: lerp(a.skinUnify, b.skinUnify, t),
    skinWhiten: lerp(a.skinWhiten, b.skinWhiten, t),
    skinRuddy: lerp(a.skinRuddy, b.skinRuddy, t),
    faceSlim: lerp(a.faceSlim, b.faceSlim, t),
    eyeBrighten: lerp(a.eyeBrighten, b.eyeBrighten, t),
    teethWhiten: lerp(a.teethWhiten, b.teethWhiten, t),
    sharpenAmount: lerp(a.sharpenAmount, b.sharpenAmount, t),
    noiseLuminance: lerp(a.noiseLuminance, b.noiseLuminance, t),
    noiseColor: lerp(a.noiseColor, b.noiseColor, t),
    vignetteAmount: lerp(a.vignetteAmount, b.vignetteAmount, t),
    grainAmount: lerp(a.grainAmount, b.grainAmount, t),
    lensDistortion: lerp(a.lensDistortion, b.lensDistortion, t),
    lensVignette: lerp(a.lensVignette, b.lensVignette, t),
    chromaticAberration: lerp(a.chromaticAberration, b.chromaticAberration, t),
    bgBlur: lerp(a.bgBlur, b.bgBlur, t),
    glowSoft: lerp(a.glowSoft, b.glowSoft, t),
    glowBloom: lerp(a.glowBloom, b.glowBloom, t),
    flareAmount: lerp(a.flareAmount, b.flareAmount, t),
    leakAmount: lerp(a.leakAmount, b.leakAmount, t),
    raysAmount: lerp(a.raysAmount, b.raysAmount, t),
    starAmount: lerp(a.starAmount, b.starAmount, t),
    streakAmount: lerp(a.streakAmount, b.streakAmount, t),
    bokehHighlights: lerp(a.bokehHighlights, b.bokehHighlights, t),
    rimAmount: lerp(a.rimAmount, b.rimAmount, t),
    antialias: lerp(a.antialias, b.antialias, t),
    deband: lerp(a.deband, b.deband, t),
    masks: interpolateMasks(a.masks, b.masks, t),
    overlays: interpolateOverlays(a.overlays, b.overlays, t),
  };
}

interface RawStep {
  kind: TimelapseStageKind;
  customName?: string;
  fromParams: DevelopParams;
  toParams: DevelopParams;
  fromLutWeight: number;
  toLutWeight: number;
  crossfade?: boolean;
}

/**
 * Pipeline Breakdown：对比锁定构图的原图与最终成片，自动拆解出有实质变化的修图阶段并分配时间轴。
 */
export function buildTimelapsePlan(target: DevelopParams, opts: TimelapseOptions): TimelapsePlan {
  const lockedBase = buildLockedBaseParams(target);
  const k = (target.presetIntensity ?? 100) / 100;
  let cur = cloneParams(lockedBase);
  let curLutW = 0;
  const steps: RawStep[] = [];

  const pushIfChanged = (
    kind: TimelapseStageKind,
    mutate: (next: DevelopParams) => boolean,
    extra?: { customName?: string; toLutWeight?: number; crossfade?: boolean },
  ) => {
    const next = cloneParams(cur);
    const changed = mutate(next);
    if (!changed) return;
    const nextLutW = extra?.toLutWeight ?? curLutW;
    steps.push({
      kind,
      customName: extra?.customName,
      fromParams: cur,
      toParams: next,
      fromLutWeight: curLutW,
      toLutWeight: nextLutW,
      crossfade: extra?.crossfade,
    });
    cur = next;
    curLutW = nextLutW;
  };

  // 1. 画质与光学
  pushIfChanged('optics', (n) => {
    const changed =
      Math.abs(target.antialias) > EPS ||
      Math.abs(target.deband) > EPS ||
      Math.abs(target.lensDistortion) > EPS ||
      Math.abs(target.lensVignette) > EPS ||
      Math.abs(target.chromaticAberration) > EPS;
    if (!changed) return false;
    n.antialias = target.antialias;
    n.deband = target.deband;
    n.lensDistortion = target.lensDistortion;
    n.lensVignette = target.lensVignette;
    n.chromaticAberration = target.chromaticAberration;
    return true;
  });

  // 2. 白平衡与基础影调
  pushIfChanged('tone', (n) => {
    const changed = k > 0.005 && [
      target.temp, target.tint, target.exposure, target.contrast,
      target.highlights, target.shadows, target.whites, target.blacks,
    ].some((v) => Math.abs(v) > EPS);
    if (!changed) return false;
    n.temp = target.temp;
    n.tint = target.tint;
    n.exposure = target.exposure;
    n.contrast = target.contrast;
    n.highlights = target.highlights;
    n.shadows = target.shadows;
    n.whites = target.whites;
    n.blacks = target.blacks;
    return true;
  });

  // 3. 色调曲线与质感
  pushIfChanged('curve', (n) => {
    const changed =
      (k > 0.005 && (Math.abs(target.texture) > EPS || Math.abs(target.clarity) > EPS || Math.abs(target.dehaze) > EPS)) ||
      isCurveModified(target.toneCurve);
    if (!changed) return false;
    n.toneCurve = cloneParams(target.toneCurve);
    n.texture = target.texture;
    n.clarity = target.clarity;
    n.dehaze = target.dehaze;
    return true;
  });

  // 4. 色彩与分级
  pushIfChanged('color', (n) => {
    const changed = k > 0.005 && (
      Math.abs(target.vibrance) > EPS ||
      Math.abs(target.saturation) > EPS ||
      isHslModified(target.hsl) ||
      isColorGradingModified(target.colorGrading)
    );
    if (!changed) return false;
    n.vibrance = target.vibrance;
    n.saturation = target.saturation;
    n.hsl = cloneParams(target.hsl);
    n.colorGrading = cloneParams(target.colorGrading);
    return true;
  });

  // 5. 3D LUT（独立阶段，平滑渐入 lutWeight 0 → 1）
  if (target.lut && k > 0.005) {
    pushIfChanged(
      'lut',
      (n) => {
        n.lut = cloneParams(target.lut);
        return true;
      },
      { customName: target.lut.name, toLutWeight: 1 },
    );
  }

  // 6. AI 人像与背景虚化
  pushIfChanged('portrait', (n) => {
    const changed = k > 0.005 && [
      target.skinSmooth, target.skinUnify, target.skinWhiten, target.skinRuddy,
      target.faceSlim, target.eyeBrighten, target.teethWhiten, target.bgBlur, target.bokehHighlights,
    ].some((v) => Math.abs(v) > EPS);
    if (!changed) return false;
    n.skinSmooth = target.skinSmooth;
    n.skinUnify = target.skinUnify;
    n.skinWhiten = target.skinWhiten;
    n.skinRuddy = target.skinRuddy;
    n.faceSlim = target.faceSlim;
    n.eyeBrighten = target.eyeBrighten;
    n.teethWhiten = target.teethWhiten;
    n.bgBlur = target.bgBlur;
    n.bokehHighlights = target.bokehHighlights;
    return true;
  });

  // 7. 细节与胶片质感
  pushIfChanged('detail', (n) => {
    const changed = k > 0.005 && [
      target.sharpenAmount, target.noiseLuminance, target.noiseColor,
      target.vignetteAmount, target.grainAmount,
    ].some((v) => Math.abs(v) > EPS);
    if (!changed) return false;
    n.sharpenAmount = target.sharpenAmount;
    n.noiseLuminance = target.noiseLuminance;
    n.noiseColor = target.noiseColor;
    n.vignetteAmount = target.vignetteAmount;
    n.grainAmount = target.grainAmount;
    return true;
  });

  // 8. 局部蒙版（≤4 个逐个点亮展示蒙版名；>4 个前 3 个独立展示，其余合并渐入）
  const activeMasks = target.masks.filter(isMaskActive);
  if (activeMasks.length > 0) {
    const individual = activeMasks.length <= 4 ? activeMasks : activeMasks.slice(0, 3);
    const grouped = activeMasks.length <= 4 ? [] : activeMasks.slice(3);
    for (const mask of individual) {
      pushIfChanged(
        'mask',
        (n) => {
          n.masks = [...n.masks, cloneParams(mask)];
          return true;
        },
        { customName: mask.name, crossfade: mask.effect === 'mosaic' },
      );
    }
    if (grouped.length > 0) {
      pushIfChanged(
        'masksGroup',
        (n) => {
          n.masks = [...n.masks, ...grouped.map((m) => cloneParams(m))];
          return true;
        },
        { crossfade: grouped.some((m) => m.effect === 'mosaic') },
      );
    }
  }

  // 9. 光影特效
  pushIfChanged('light', (n) => {
    const changed = k > 0.005 && [
      target.glowSoft, target.glowBloom, target.flareAmount, target.leakAmount,
      target.raysAmount, target.starAmount, target.streakAmount, target.rimAmount,
    ].some((v) => Math.abs(v) > EPS);
    if (!changed) return false;
    n.glowSoft = target.glowSoft;
    n.glowBloom = target.glowBloom;
    n.flareAmount = target.flareAmount;
    n.leakAmount = target.leakAmount;
    n.raysAmount = target.raysAmount;
    n.starAmount = target.starAmount;
    n.streakAmount = target.streakAmount;
    n.rimAmount = target.rimAmount;
    return true;
  });

  // 10. 叠加图层与画框
  const visibleOverlays = (target.overlays ?? []).filter((l) => l.visible && l.opacity > 0.5);
  if (visibleOverlays.length > 0) {
    pushIfChanged('overlays', (n) => {
      n.overlays = visibleOverlays.map((l) => cloneParams(l));
      return true;
    });
  }

  const hasEdits = steps.length > 0;
  const finalParams = cloneParams(target);
  const finalLutW = target.lut ? 1 : 0;

  // 分配时间轴（根据节奏预设自适应阶段数）
  const paceCfg = {
    compact: { targetSec: 6.2, introSec: 0.6, sweepSec: 1.45, outroSec: 0.85, minStep: 0.55, maxStep: 1.45 },
    standard: { targetSec: 10.0, introSec: 0.85, sweepSec: 1.9, outroSec: 1.15, minStep: 0.8, maxStep: 2.0 },
    relaxed: { targetSec: 15.0, introSec: 1.1, sweepSec: 2.35, outroSec: 1.5, minStep: 1.15, maxStep: 2.8 },
  }[opts.pace];

  const stages: TimelapseStage[] = [];
  let cursor = 0;

  // 开场原图定格
  const introDur = hasEdits ? paceCfg.introSec : 2.5;
  stages.push({
    id: 'stage-original',
    kind: 'original',
    startSec: cursor,
    endSec: cursor + introDur,
    transitionSec: 0,
    fromParams: lockedBase,
    toParams: lockedBase,
    fromLutWeight: 0,
    toLutWeight: 0,
    stepIndex: 0,
  });
  cursor += introDur;

  if (hasEdits) {
    const fixedExtra = paceCfg.introSec + paceCfg.outroSec + (opts.endCompareSweep ? paceCfg.sweepSec : 0);
    const budgetForSteps = Math.max(0.6 * steps.length, paceCfg.targetSec - fixedExtra);
    const perStep = Math.max(paceCfg.minStep, Math.min(paceCfg.maxStep, budgetForSteps / steps.length));

    steps.forEach((step, idx) => {
      const dur = perStep;
      const trans = dur * 0.82;
      stages.push({
        id: `stage-${idx + 1}-${step.kind}`,
        kind: step.kind,
        customName: step.customName,
        startSec: cursor,
        endSec: cursor + dur,
        transitionSec: trans,
        fromParams: step.fromParams,
        toParams: step.toParams,
        fromLutWeight: step.fromLutWeight,
        toLutWeight: step.toLutWeight,
        stepIndex: idx + 1,
        crossfade: step.crossfade,
      });
      cursor += dur;
    });

    // 结尾前后对比扫过
    if (opts.endCompareSweep) {
      stages.push({
        id: 'stage-sweep',
        kind: 'sweep',
        startSec: cursor,
        endSec: cursor + paceCfg.sweepSec,
        transitionSec: paceCfg.sweepSec,
        fromParams: finalParams,
        toParams: finalParams,
        fromLutWeight: finalLutW,
        toLutWeight: finalLutW,
        stepIndex: 0,
      });
      cursor += paceCfg.sweepSec;
    }

    // 终片呼吸定格
    stages.push({
      id: 'stage-final',
      kind: 'final',
      startSec: cursor,
      endSec: cursor + paceCfg.outroSec,
      transitionSec: 0,
      fromParams: finalParams,
      toParams: finalParams,
      fromLutWeight: finalLutW,
      toLutWeight: finalLutW,
      stepIndex: 0,
    });
    cursor += paceCfg.outroSec;
  }

  const durationSec = Math.max(0.5, cursor);
  const totalFrames = Math.max(1, Math.round(durationSec * opts.fps));
  return {
    stages,
    totalSteps: steps.length,
    durationSec,
    fps: opts.fps,
    totalFrames,
    hasEdits,
  };
}

/** 采样时间轴上任意时刻 t 的完整画面参数与液态玻璃胶囊动效状态 */
export function sampleTimelapseFrame(plan: TimelapsePlan, rawTimeSec: number): TimelapseFrameState {
  const timeSec = Math.max(0, Math.min(plan.durationSec, rawTimeSec));
  const stages = plan.stages;
  let idx = stages.length - 1;
  for (let i = 0; i < stages.length; i++) {
    if (timeSec < stages[i].endSec || i === stages.length - 1) {
      idx = i;
      break;
    }
  }
  const stage = stages[idx];
  const prev = idx > 0 ? stages[idx - 1] : undefined;
  const stageDur = Math.max(1e-4, stage.endSec - stage.startSec);
  const localT = timeSec - stage.startSec;
  const stageProgress = clamp01(localT / stageDur);
  const overallProgress = clamp01(timeSec / Math.max(1e-4, plan.durationSec));

  // 文字与胶囊平滑变形时间窗口（前 0.30s）
  const labelTransition = idx === 0 ? 1 : easeOutQuint(clamp01(localT / Math.min(0.32, stageDur * 0.6)));

  // 胶囊整体优雅显隐（开场轻微淡入，扫过时轻退避免遮挡分割线，终片平稳呼吸淡出）
  let badgeAlpha = 1;
  if (idx === 0) {
    badgeAlpha = easeOutQuint(clamp01(localT / Math.min(0.28, stageDur * 0.5)));
  } else if (stage.kind === 'sweep') {
    badgeAlpha = 1 - easeApple(clamp01(localT / Math.min(0.22, stageDur * 0.2)));
  } else if (stage.kind === 'final') {
    const fadeStart = stageDur * 0.58;
    const fadeIn = prev?.kind === 'sweep' ? easeOutQuint(clamp01(localT / Math.min(0.26, stageDur * 0.3))) : 1;
    const fadeOut = localT > fadeStart ? 1 - easeApple((localT - fadeStart) / Math.max(0.05, stageDur - fadeStart)) : 1;
    badgeAlpha = Math.min(fadeIn, fadeOut);
  }

  if (stage.kind === 'original') {
    return {
      timeSec,
      params: stage.fromParams,
      bypass: true,
      lutWeight: 0,
      splitPos: -1,
      stageKind: stage.kind,
      labelTransition: 1,
      stepIndex: 0,
      totalSteps: plan.totalSteps,
      overallProgress,
      stageProgress,
      badgeAlpha,
    };
  }

  if (stage.kind === 'sweep') {
    // 前 42%：从左到右擦出原图 (0 -> 1)；中间 12% 停顿看一眼原图；后 46%：从右到左扫回终片 (1 -> 0)
    let splitPos = 0;
    if (stageProgress < 0.42) {
      splitPos = easeApple(stageProgress / 0.42);
    } else if (stageProgress < 0.54) {
      splitPos = 1;
    } else {
      splitPos = 1 - easeApple((stageProgress - 0.54) / 0.46);
    }
    return {
      timeSec,
      params: stage.toParams,
      bypass: false,
      lutWeight: stage.toLutWeight,
      splitPos,
      stageKind: stage.kind,
      prevStageKind: prev?.kind,
      prevStageCustomName: prev?.customName,
      labelTransition,
      stepIndex: 0,
      totalSteps: plan.totalSteps,
      overallProgress,
      stageProgress,
      badgeAlpha,
    };
  }

  if (stage.kind === 'final') {
    return {
      timeSec,
      params: stage.toParams,
      bypass: false,
      lutWeight: stage.toLutWeight,
      splitPos: -1,
      stageKind: stage.kind,
      prevStageKind: prev?.kind,
      prevStageCustomName: prev?.customName,
      labelTransition,
      stepIndex: 0,
      totalSteps: plan.totalSteps,
      overallProgress,
      stageProgress,
      badgeAlpha,
    };
  }

  const rawProgress = stage.transitionSec > 0 ? clamp01(localT / stage.transitionSec) : 1;
  const eased = easeApple(rawProgress);

  if (stage.crossfade) {
    return {
      timeSec,
      params: stage.toParams,
      bypass: false,
      lutWeight: stage.toLutWeight,
      splitPos: -1,
      crossfade: eased < 0.999
        ? { fromParams: stage.fromParams, fromLutWeight: stage.fromLutWeight, alpha: eased }
        : undefined,
      stageKind: stage.kind,
      stageCustomName: stage.customName,
      prevStageKind: prev?.kind,
      prevStageCustomName: prev?.customName,
      labelTransition,
      stepIndex: stage.stepIndex,
      totalSteps: plan.totalSteps,
      overallProgress,
      stageProgress,
      badgeAlpha,
    };
  }

  return {
    timeSec,
    params: interpolateDevelopParams(stage.fromParams, stage.toParams, eased),
    bypass: false,
    lutWeight: lerp(stage.fromLutWeight, stage.toLutWeight, eased),
    splitPos: -1,
    stageKind: stage.kind,
    stageCustomName: stage.customName,
    prevStageKind: prev?.kind,
    prevStageCustomName: prev?.customName,
    labelTransition,
    stepIndex: stage.stepIndex,
    totalSteps: plan.totalSteps,
    overallProgress,
    stageProgress,
    badgeAlpha,
  };
}
