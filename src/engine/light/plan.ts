import type { CropSettings, DevelopParams } from '../../types/editor';
import { hueToOklabDir } from '../colorMath';
import { outputToSource } from '../geometry';
import type { LightPlan } from './types';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const hueNorm = (deg: number) => ((((deg % 360) + 360) % 360) / 360);

function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    Math.max(0, 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    Math.max(0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    Math.max(0, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** 色相（度）+ 饱和度（0..1）→ 固定感知亮度的线性 RGB（亮而不刺眼） */
export function rimColorLinear(hueDeg: number, sat01: number): [number, number, number] {
  const [da, db] = hueToOklabDir(hueDeg);
  const c = clamp01(sat01) * 0.16;
  const rgb = oklabToLinear(0.88, da * c, db * c);
  const mx = Math.max(rgb[0], rgb[1], rgb[2], 1);
  return [rgb[0] / mx, rgb[1] / mx, rgb[2] / mx];
}

/** 把输出画面的 +x / +y 单位方向换算到原图像素空间的单位向量 */
export function computeLightOrient(
  srcW: number,
  srcH: number,
  crop: CropSettings,
  ignoreCrop = false,
): { ax: [number, number]; ay: [number, number] } {
  const eps = 1e-3;
  const o = outputToSource({ x: 0.5, y: 0.5 }, srcW, srcH, crop, ignoreCrop);
  const ox = outputToSource({ x: 0.5 + eps, y: 0.5 }, srcW, srcH, crop, ignoreCrop);
  const oy = outputToSource({ x: 0.5, y: 0.5 + eps }, srcW, srcH, crop, ignoreCrop);
  const unit = (dx: number, dy: number, fallback: [number, number]): [number, number] => {
    const px = dx * srcW;
    const py = dy * srcH;
    const len = Math.hypot(px, py);
    return len > 1e-9 ? [px / len, py / len] : fallback;
  };
  return {
    ax: unit(ox.x - o.x, ox.y - o.y, [1, 0]),
    ay: unit(oy.x - o.x, oy.y - o.y, [0, 1]),
  };
}

export function planLight(P: DevelopParams, k: number, env: { hasSubject: boolean }): LightPlan {
  const amt = (v: number | undefined) => {
    const a = ((v ?? 0) / 100) * k;
    return a > 0.005 ? a : 0;
  };

  const lightX = typeof P.lightX === 'number' && Number.isFinite(P.lightX) ? Math.max(-0.5, Math.min(1.5, P.lightX)) : 0.8;
  const lightY = typeof P.lightY === 'number' && Number.isFinite(P.lightY) ? Math.max(-0.5, Math.min(1.5, P.lightY)) : 0.15;

  const flareAmt = amt(P.flareAmount);
  const dustAmt = amt(P.flareDust);
  const flare =
    flareAmt > 0 || dustAmt > 0
      ? {
          amount: flareAmt,
          rainbow: clamp01((P.flareRainbow ?? 50) / 100),
          ghosts: clamp01((P.flareGhosts ?? 50) / 100),
          size: clamp01((P.flareSize ?? 50) / 100),
          dust: dustAmt,
        }
      : null;

  const leakAmt = amt(P.leakAmount);
  const leak = leakAmt > 0 ? { amount: leakAmt, hue: hueNorm(P.leakHue ?? 30) } : null;

  const raysAmt = amt(P.raysAmount);
  const rays =
    raysAmt > 0
      ? {
          amount: raysAmt,
          length: clamp01((P.raysLength ?? 50) / 100),
          threshold: clamp01((P.raysThreshold ?? 50) / 100),
        }
      : null;

  const glintThr = clamp01((P.glintThreshold ?? 60) / 100);
  const starAmt = amt(P.starAmount);
  const star =
    starAmt > 0
      ? {
          amount: starAmt,
          points: (P.starPoints === 6 || P.starPoints === 8 ? P.starPoints : 4) as 4 | 6 | 8,
          length: clamp01((P.starLength ?? 50) / 100),
          angle: ((P.starAngle ?? 0) * Math.PI) / 180,
          rainbow: clamp01((P.starRainbow ?? 30) / 100),
          threshold: glintThr,
        }
      : null;

  const streakAmt = amt(P.streakAmount);
  const streak =
    streakAmt > 0
      ? {
          amount: streakAmt,
          length: clamp01((P.streakLength ?? 50) / 100),
          hue: hueNorm(P.streakHue ?? 210),
          threshold: glintThr,
        }
      : null;

  const rimAmt = amt(P.rimAmount);
  const rim =
    rimAmt > 0 && env.hasSubject
      ? {
          amount: rimAmt,
          angle: ((P.rimAngle ?? 90) * Math.PI) / 180,
          width: clamp01((P.rimWidth ?? 30) / 100),
          feather: clamp01((P.rimFeather ?? 40) / 100),
          color: rimColorLinear(P.rimHue ?? 40, clamp01((P.rimSat ?? 35) / 100)),
        }
      : null;

  return {
    active: Boolean(flare || leak || rays || star || streak || rim),
    light: { x: lightX, y: lightY },
    lightSrc: { x: lightX, y: lightY },
    orient: { ax: [1, 0], ay: [0, 1] },
    flare,
    leak,
    rays,
    star,
    streak,
    rim,
  };
}

/** 画质修复计划（不随 presetIntensity 缩放） */
export function qualityPlan(P: DevelopParams): { antialias: number; deband: number } {
  const aa = clamp01((P.antialias ?? 0) / 100);
  const db = clamp01((P.deband ?? 0) / 100);
  return {
    antialias: aa > 0.005 ? aa : 0,
    deband: db > 0.005 ? db : 0,
  };
}
