import { DevelopParams } from '../types/editor';

/**
 * “自动”影调：基于原图亮度分布估算曝光、对比、高光、阴影、白色、黑色、鲜艳度
 * 在原图（未调整）上统计，结果与当前滑块无关，可重复点击。
 */
export function computeAutoTone(src: HTMLCanvasElement): Partial<DevelopParams> {
  const L = 256;
  const s = Math.min(1, L / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * s));
  const h = Math.max(8, Math.round(src.height * s));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const hist = new Float64Array(256);
  let satSum = 0;
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4] / 255;
    const g = d[i * 4 + 1] / 255;
    const b = d[i * 4 + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    hist[Math.min(255, Math.round(y * 255))]++;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    satSum += mx > 0 ? (mx - mn) / mx : 0;
  }
  const pct = (p: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= p * n) return i / 255;
    }
    return 1;
  };
  const p01 = pct(0.005);
  const p50 = pct(0.5);
  const p99 = pct(0.995);
  const p95 = pct(0.95);
  const p05 = pct(0.05);
  const avgSat = satSum / n;

  // 曝光：把中位亮度推向 ~0.46（感知空间），换算到 EV
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const target = 0.46;
  let exposure = Math.log2(lin(target) / Math.max(1e-3, lin(Math.max(0.02, p50))));
  exposure = Math.max(-2, Math.min(2, exposure * 0.75));

  // 高光/阴影：基于亮部与暗部占比
  const highlights = Math.round(Math.max(-80, Math.min(0, -(p95 - 0.75) * 260 - Math.max(0, exposure) * 20)));
  const shadows = Math.round(Math.max(0, Math.min(70, (0.22 - p05) * 220 + Math.max(0, -exposure) * 10)));

  // 白色/黑色：拉伸端点
  const whites = Math.round(Math.max(-40, Math.min(50, (0.97 - p99) * 160)));
  const blacks = Math.round(Math.max(-40, Math.min(30, (0.02 - p01) * 400)));

  const range = p95 - p05;
  const contrast = Math.round(Math.max(-20, Math.min(30, (0.62 - range) * 50)));
  const vibrance = Math.round(Math.max(0, Math.min(30, (0.35 - avgSat) * 80)));

  return {
    exposure: Number(exposure.toFixed(2)),
    contrast,
    highlights,
    shadows,
    whites,
    blacks,
    vibrance,
    saturation: 0,
  };
}

/** 白平衡吸管：返回使取样点成为中性灰的 色温/色调（与 shader wbGains 一致） */
export function neutralWhiteBalance(rgb: { r: number; g: number; b: number }): { temp: number; tint: number } | null {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const r = lin(rgb.r);
  const g = lin(rgb.g);
  const b = lin(rgb.b);
  if (Math.max(r, g, b) < 0.003 || Math.max(r, g, b) > 0.98) return null;
  const X = Math.log2(Math.max(1e-4, r));
  const Y = Math.log2(Math.max(1e-4, g));
  const Z = Math.log2(Math.max(1e-4, b));
  const t = (Z - X) / 0.74;
  const tn = (Y - X - 0.32 * t) / 0.32;
  return {
    temp: Math.round(Math.max(-100, Math.min(100, t * 100))),
    tint: Math.round(Math.max(-100, Math.min(100, tn * 100))),
  };
}
