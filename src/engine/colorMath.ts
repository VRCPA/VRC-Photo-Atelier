import { DevelopParams, ToneCurveSettings } from '../types/editor';

export const LUT_SIZE = 1024;

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  c = Math.max(0, c);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function linearToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** HSV 色相 (度) → 该色相在 Oklab ab 平面上的单位方向（用于色彩分级/着色） */
export function hueToOklabDir(hueDeg: number): [number, number] {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  let r = 0,
    g = 0,
    b = 0;
  if (h < 1) [r, g, b] = [1, x, 0];
  else if (h < 2) [r, g, b] = [x, 1, 0];
  else if (h < 3) [r, g, b] = [0, 1, x];
  else if (h < 4) [r, g, b] = [0, x, 1];
  else if (h < 5) [r, g, b] = [x, 0, 1];
  else [r, g, b] = [1, 0, x];
  const lab = linearToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  const len = Math.hypot(lab[1], lab[2]) || 1;
  return [lab[1] / len, lab[2] / len];
}

/**
 * 单调三次 Hermite 样条 (Fritsch–Carlson)，平滑且不会过冲
 */
export function evaluateCurveSpline(points: Array<{ x: number; y: number }>, t: number): number {
  if (!points || points.length === 0) return t;
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const n = sorted.length;
  if (n === 1) return sorted[0].y;
  if (t <= sorted[0].x) return sorted[0].y;
  if (t >= sorted[n - 1].x) return sorted[n - 1].y;

  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = Math.max(1e-5, sorted[i + 1].x - sorted[i].x);
    dx.push(d);
    m.push((sorted[i + 1].y - sorted[i].y) / d);
  }
  const tan: number[] = new Array(n);
  tan[0] = m[0];
  tan[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    tan[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-9) {
      tan[i] = 0;
      tan[i + 1] = 0;
      continue;
    }
    const a = tan[i] / m[i];
    const b = tan[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      tan[i] = k * a * m[i];
      tan[i + 1] = k * b * m[i];
    }
  }

  let seg = 0;
  while (seg < n - 2 && t > sorted[seg + 1].x) seg++;
  const h = dx[seg];
  const s = (t - sorted[seg].x) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  const val =
    (2 * s3 - 3 * s2 + 1) * sorted[seg].y +
    (s3 - 2 * s2 + s) * h * tan[seg] +
    (-2 * s3 + 3 * s2) * sorted[seg + 1].y +
    (s3 - s2) * h * tan[seg + 1];
  return Math.max(0, Math.min(1, val));
}

function bump(x: number, center: number, halfWidth: number): number {
  const d = (x - center) / halfWidth;
  if (Math.abs(d) >= 1) return 0;
  const c = Math.cos((d * Math.PI) / 2);
  return c * c;
}

/** 参数曲线：阴影/暗调/亮调/高光四个区域，由三个分区点控制 */
export function parametricCurve(tc: ToneCurveSettings, x: number): number {
  const s1 = tc.splitShadows ?? 0.25;
  const s2 = tc.splitMidtones ?? 0.5;
  const s3 = tc.splitHighlights ?? 0.75;
  const pin = 4 * x * (1 - x); // 保持端点 0 / 1 不变
  const pinS = Math.min(1, x * 6) * (1 - x);
  const pinH = x * Math.min(1, (1 - x) * 6);
  const off =
    (tc.parametricShadows / 100) * 0.16 * bump(x, s1 * 0.5, Math.max(0.12, s1 * 0.9)) * pinS +
    (tc.parametricDarks / 100) * 0.14 * bump(x, (s1 + s2) / 2, Math.max(0.12, (s2 - s1) * 1.4)) * pin +
    (tc.parametricLights / 100) * 0.14 * bump(x, (s2 + s3) / 2, Math.max(0.12, (s3 - s2) * 1.4)) * pin +
    (tc.parametricHighlights / 100) * 0.16 * bump(x, (s3 + 1) / 2, Math.max(0.12, (1 - s3) * 0.9)) * pinH;
  return x + off;
}

/**
 * 构建 1024 级浮点曲线 LUT（RGBA = R/G/B 通道最终输出，A = 主曲线），在编码 (sRGB) 空间
 */
export function buildToneCurveLUT(params: DevelopParams): Float32Array {
  return buildCurveLUT(params.toneCurve);
}

export function buildCurveLUT(tc: ToneCurveSettings): Float32Array {
  const lut = new Float32Array(LUT_SIZE * 4);
  let prev = 0;
  for (let i = 0; i < LUT_SIZE; i++) {
    const x = i / (LUT_SIZE - 1);
    let p = Math.max(0, Math.min(1, parametricCurve(tc, x)));
    if (p < prev) p = prev; // 强制单调
    prev = p;
    const master = evaluateCurveSpline(tc.rgb, p);
    lut[i * 4 + 0] = evaluateCurveSpline(tc.r, master);
    lut[i * 4 + 1] = evaluateCurveSpline(tc.g, master);
    lut[i * 4 + 2] = evaluateCurveSpline(tc.b, master);
    lut[i * 4 + 3] = master;
  }
  return lut;
}

export function isIdentityCurve(tc: ToneCurveSettings): boolean {
  const idt = (pts: Array<{ x: number; y: number }>) =>
    pts.length === 2 &&
    Math.abs(pts[0].x) < 1e-4 &&
    Math.abs(pts[0].y) < 1e-4 &&
    Math.abs(pts[1].x - 1) < 1e-4 &&
    Math.abs(pts[1].y - 1) < 1e-4;
  return (
    tc.parametricHighlights === 0 &&
    tc.parametricLights === 0 &&
    tc.parametricDarks === 0 &&
    tc.parametricShadows === 0 &&
    idt(tc.rgb) &&
    idt(tc.r) &&
    idt(tc.g) &&
    idt(tc.b)
  );
}
