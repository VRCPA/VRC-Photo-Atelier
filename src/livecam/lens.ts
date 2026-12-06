import type { LiveLensRanges } from './types';

export type LensKind = 'zoom' | 'aperture' | 'exposure';

const MINUS_SIGN = '\u2212';

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function validPositiveRange(min: number, max: number): boolean {
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && max > min;
}

/**
 * 把归一化镜头参数 [0, 1] 格式化为显示文字：
 * - 有量程：zoom → "35 mm"；aperture → "f/2.8"（<10 留 1 位小数，≥10 取整）；exposure → "+0.7 EV" / "−1.3 EV" / "0 EV"（负号 U+2212）
 * - 无量程："{round(x*100)}%"
 */
export function lensDisplay(kind: LensKind, x: number, ranges: LiveLensRanges | null): string {
  const t = clamp01(x);
  if (!ranges) return `${Math.round(t * 100)}%`;

  if (kind === 'zoom') {
    if (!validPositiveRange(ranges.zoomMin, ranges.zoomMax)) return `${Math.round(t * 100)}%`;
    const mm = ranges.zoomMin * Math.pow(ranges.zoomMax / ranges.zoomMin, t);
    return `${Math.round(mm)} mm`;
  }

  if (kind === 'aperture') {
    if (!validPositiveRange(ranges.apertureMin, ranges.apertureMax)) return `${Math.round(t * 100)}%`;
    // VL2 实际语义：0 = F_max（景深关闭/最小光圈），1 = F_min（最大光圈/最强虚化）
    const fNum = ranges.apertureMin * Math.pow(ranges.apertureMax / ranges.apertureMin, 1 - t);
    const rounded = Math.round(fNum * 10) / 10;
    return rounded < 10 ? `f/${rounded.toFixed(1)}` : `f/${Math.round(fNum)}`;
  }

  if (!Number.isFinite(ranges.exposureRange) || ranges.exposureRange <= 0) {
    return `${Math.round(t * 100)}%`;
  }
  const ev = (2 * t - 1) * ranges.exposureRange;
  const rounded = Math.round(ev * 10) / 10;
  if (rounded === 0) return '0 EV';
  if (rounded > 0) return `+${rounded.toFixed(1)} EV`;
  return `${MINUS_SIGN}${Math.abs(rounded).toFixed(1)} EV`;
}

/** 归一化 0..1 → ProSlider 整数 0..100 */
export function lensToSlider(x: number): number {
  return Math.round(clamp01(x) * 100);
}

/** 归一化 0..1 → ProSlider 细粒度 0..100（保留两位小数，支持按显示单位 1 步进且不截断整数百分比） */
export function lensToFineSlider(x: number): number {
  return Math.round(clamp01(x) * 10000) / 100;
}

/** ProSlider 0..100 → 归一化 0..1 */
export function lensFromSlider(s: number): number {
  if (!Number.isFinite(s)) return 0;
  return Math.max(0, Math.min(100, s)) / 100;
}

/**
 * 按当前显示单位微调 1 步，返回归一化 [0, 1] 值：
 * - 有量程：zoom ±1 mm；aperture <10 时 ±0.1、≥10 时 ±1（f/10 减 1 步回 f/9.9）；exposure ±0.1 EV
 * - 无量程（或量程非法）：±1%
 */
export function stepLensValue(
  kind: LensKind,
  x: number,
  dir: -1 | 1,
  ranges: LiveLensRanges | null,
): number {
  const t = clamp01(x);
  if (!ranges) {
    return Math.max(0, Math.min(100, Math.round(t * 100) + dir)) / 100;
  }

  if (kind === 'zoom') {
    if (!validPositiveRange(ranges.zoomMin, ranges.zoomMax)) {
      return Math.max(0, Math.min(100, Math.round(t * 100) + dir)) / 100;
    }
    const mm = ranges.zoomMin * Math.pow(ranges.zoomMax / ranges.zoomMin, t);
    const nextMm = Math.round(mm) + dir;
    if (nextMm <= ranges.zoomMin) return 0;
    if (nextMm >= ranges.zoomMax) return 1;
    return clamp01(Math.log(nextMm / ranges.zoomMin) / Math.log(ranges.zoomMax / ranges.zoomMin));
  }

  if (kind === 'aperture') {
    if (!validPositiveRange(ranges.apertureMin, ranges.apertureMax)) {
      return Math.max(0, Math.min(100, Math.round(t * 100) + dir)) / 100;
    }
    // 滑块向右（dir = +1）= 开大光圈（F 值减小），向左（dir = -1）= 收小光圈（F 值增大）
    const fNum = ranges.apertureMin * Math.pow(ranges.apertureMax / ranges.apertureMin, 1 - t);
    const rounded = Math.round(fNum * 10) / 10;
    const fDir = -dir;
    let nextF: number;
    if (rounded < 10) {
      nextF = Math.round((rounded + fDir * 0.1) * 10) / 10;
    } else {
      const curInt = Math.round(fNum);
      nextF = fDir < 0 && curInt <= 10 ? 9.9 : curInt + fDir;
    }
    if (nextF >= ranges.apertureMax) return 0;
    if (nextF <= ranges.apertureMin) return 1;
    return clamp01(1 - Math.log(nextF / ranges.apertureMin) / Math.log(ranges.apertureMax / ranges.apertureMin));
  }

  if (!Number.isFinite(ranges.exposureRange) || ranges.exposureRange <= 0) {
    return Math.max(0, Math.min(100, Math.round(t * 100) + dir)) / 100;
  }
  const ev = (2 * t - 1) * ranges.exposureRange;
  const curEv = Math.round(ev * 10) / 10;
  const nextEv = Math.round((curEv + dir * 0.1) * 10) / 10;
  return clamp01((nextEv / ranges.exposureRange + 1) / 2);
}

/** 是否还能沿指定方向微调（到达量程边界后禁用对应按钮） */
export function canStepLensValue(
  kind: LensKind,
  x: number,
  dir: -1 | 1,
  ranges: LiveLensRanges | null,
): boolean {
  const t = clamp01(x);
  const next = stepLensValue(kind, t, dir, ranges);
  return dir < 0 ? next < t - 1e-6 : next > t + 1e-6;
}
