import { DevelopParams } from '../types/editor';
import type { RawMask } from './WebGLEngine';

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

/**
 * VRChat 风格的“自动”：
 *  - 以 AI 主体（Avatar）测光，而不是整张画面的中位亮度：Avatar 偏亮时最好看，背景可以保持原有氛围
 *  - 夜景 / 低调世界（整体偏暗但有自发光）不强行拉到中灰，只轻微提亮主体，保留暗部
 *  - VRChat 的自发光、Bloom 容易过曝：按过曝面积压高光，不再推白色色阶
 *  - 卡通着色本身影调平：对比度只做小幅调整；霓虹等高饱和区域较多时不再加鲜艳度
 *  - 普通场景加一点柔光，夜景给灯光加一点光晕（VRChat 照片常用的处理）
 *  白平衡不改：世界的灯光颜色通常是作者有意设计的。
 */
export function computeVrcAuto(src: HTMLCanvasElement, subject: RawMask | null): { params: Partial<DevelopParams>; night: boolean } {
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
  const n = w * h;
  const all = new Float64Array(256);
  const subj = new Float64Array(256);
  let subjN = 0;
  let satSum = 0;
  let neon = 0;
  let clip = 0;
  let emissive = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = d[i * 4] / 255;
      const g = d[i * 4 + 1] / 255;
      const b = d[i * 4 + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const bin = Math.min(255, Math.round(lum * 255));
      all[bin]++;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = mx > 0 ? (mx - mn) / mx : 0;
      satSum += sat;
      if (sat > 0.75 && mx > 0.5) neon++;
      if (mx > 0.985) clip++;
      if (lum > 0.8) emissive++;
      if (subject) {
        const mx2 = Math.min(subject.width - 1, Math.floor((x / w) * subject.width));
        const my2 = Math.min(subject.height - 1, Math.floor((y / h) * subject.height));
        if (subject.data[my2 * subject.width + mx2] > 128) {
          subj[bin]++;
          subjN++;
        }
      }
    }
  }
  const pct = (hist: Float64Array, total: number, p: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= p * total) return i / 255;
    }
    return 1;
  };
  const p01 = pct(all, n, 0.005);
  const p05 = pct(all, n, 0.05);
  const p50 = pct(all, n, 0.5);
  const p95 = pct(all, n, 0.95);
  const p99 = pct(all, n, 0.995);
  const useSubject = subjN > n * 0.03;
  const meter = useSubject ? pct(subj, subjN, 0.5) : p50;
  const avgSat = satSum / n;
  const neonFrac = neon / n;
  const clipFrac = clip / n;
  const night = p50 < 0.2 && (emissive / n > 0.004 || p99 > 0.85);

  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const target = night ? 0.42 : useSubject ? 0.56 : 0.48;
  let exposure = Math.log2(lin(target) / Math.max(1e-3, lin(Math.max(0.02, meter)))) * 0.7;
  exposure = Math.max(night ? -1 : -1.5, Math.min(night ? 0.6 : 1.2, exposure));
  // 过曝保护：提亮后整幅画面的 90% 分位不超过 0.92（VRChat 画面常有大面积亮色，按主体测光容易把背景推爆）
  const p90 = pct(all, n, 0.9);
  if (exposure > 0 && p90 > 0.05) {
    const maxUp = Math.log2(lin(0.92) / Math.max(1e-3, lin(p90)));
    exposure = Math.min(exposure, Math.max(0, maxUp));
  }

  const highlights = -Math.round(Math.min(60, clipFrac * 900 + Math.max(0, p95 - 0.8) * 160 + Math.max(0, exposure) * 12));
  const shadows = Math.round(night ? Math.min(15, Math.max(0, (0.12 - p05) * 60)) : Math.min(40, Math.max(0, (0.2 - p05) * 160)));
  const whites = Math.round(Math.max(-20, Math.min(clipFrac > 0.01 ? 0 : 20, (0.95 - p99) * 100)));
  const blacks = night ? -8 : Math.round(Math.max(-20, Math.min(15, (0.03 - p01) * 300)));
  const range = p95 - p05;
  const contrast = Math.round(Math.max(-10, Math.min(15, (0.55 - range) * 30)));
  const dehaze = night ? 0 : Math.round(Math.max(0, Math.min(15, (0.45 - range) * 60)));
  const vibrance = neonFrac > 0.08 ? 0 : Math.round(Math.max(0, Math.min(25, (0.4 - avgSat) * 60)));
  const saturation = neonFrac > 0.15 ? -6 : 0;

  return {
    night,
    params: {
      exposure: Number(exposure.toFixed(2)),
      contrast,
      highlights,
      shadows,
      whites,
      blacks,
      dehaze,
      vibrance,
      saturation,
      glowSoft: night ? 0 : 10,
      glowBloom: night ? 22 : 0,
      glowSize: night ? 55 : 50,
    },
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
