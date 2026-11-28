/**
 * 隐私遮挡推理纯函数（无 DOM / worker / i18n / React 依赖，可在 Node 直接单测）
 *
 * 上游参考实现：
 * - 敏感部位检测预处理与解码：
 *   https://github.com/deepghs/imgutils/blob/main/imgutils/detect/censor.py
 *   https://github.com/deepghs/imgutils/blob/main/imgutils/generic/yolo.py
 * - 整图分级预处理与分类：
 *   https://github.com/deepghs/imgutils/blob/main/imgutils/validate/rating.py
 *   https://github.com/deepghs/imgutils/blob/main/imgutils/generic/classify.py
 */
import type { CensorBox, CensorLabel, ImageStats, RatingResult } from './types';
import type { AiPrivacySettings } from '../../settings/settings';
import type { PhotoAiPrivacy, PhotoAiPrivacyMode } from '../../types/editor';

export const AIP_PARAMS = {
  light:    { detect: 0.238, r18: 0.5, r18Pre: 0.78, pad: 0.25, padMin: 0.02 },
  standard: { detect: 0.238, r18: 0.2,  r18Pre: 0.78, pad: 0.25, padMin: 0.02 },
  strict:   { detect: 0.15,  r18: 0.15, r18Pre: 0.65, pad: 0.40, padMin: 0.03 },
} as const;

export function resolveAiPrivacyMode(privacy: AiPrivacySettings, photo?: PhotoAiPrivacy): PhotoAiPrivacyMode {
  if (photo?.block) return 'blocked';
  return photo?.mode ?? (privacy.auto ? 'auto' : 'manual');
}

export const CENSOR_LABELS: readonly CensorLabel[] = ['nipple_f', 'penis', 'pussy'];
export const CENSOR_MAX = 640;   // 推理长边
export const RATING_SIZE = 384;

const clamp01 = (v: number) => {
  if (!Number.isFinite(v)) throw new Error('Non-finite coordinate');
  return v < 0 ? 0 : v > 1 ? 1 : v;
};

/**
 * 纯 JS 双线性缩放 RGBA → CHW Float32Array
 * 采用与 PIL Image.BILINEAR 一致的像素中心映射：(dx + 0.5) * (sw / dw) - 0.5。
 */
function resizeRgbaToChw(
  rgba: Uint8ClampedArray,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  scale: number,
  offset: number,
  whiteBg: boolean,
): Float32Array {
  const plane = dw * dh;
  const out = new Float32Array(3 * plane);
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return out;

  const x0Off = new Int32Array(dw);
  const x1Off = new Int32Array(dw);
  const fxArr = new Float32Array(dw);
  const scaleX = sw / dw;
  const maxX = sw - 1;
  for (let dx = 0; dx < dw; dx++) {
    const sx = (dx + 0.5) * scaleX - 0.5;
    if (sx <= 0) {
      x0Off[dx] = 0;
      x1Off[dx] = 0;
      fxArr[dx] = 0;
    } else if (sx >= maxX) {
      const off = maxX * 4;
      x0Off[dx] = off;
      x1Off[dx] = off;
      fxArr[dx] = 0;
    } else {
      const ix = sx | 0;
      x0Off[dx] = ix * 4;
      x1Off[dx] = (ix + 1) * 4;
      fxArr[dx] = sx - ix;
    }
  }

  const scaleY = sh / dh;
  const maxY = sh - 1;
  const stride = sw * 4;
  const gBase = plane;
  const bBase = plane * 2;

  for (let dy = 0; dy < dh; dy++) {
    const sy = (dy + 0.5) * scaleY - 0.5;
    let iy0: number;
    let iy1: number;
    let fy: number;
    if (sy <= 0) {
      iy0 = 0;
      iy1 = 0;
      fy = 0;
    } else if (sy >= maxY) {
      iy0 = maxY;
      iy1 = maxY;
      fy = 0;
    } else {
      iy0 = sy | 0;
      iy1 = iy0 + 1;
      fy = sy - iy0;
    }
    const fy0 = 1 - fy;
    const row0 = iy0 * stride;
    const row1 = iy1 * stride;
    const outRow = dy * dw;

    if (!whiteBg) {
      for (let dx = 0; dx < dw; dx++) {
        const xo0 = x0Off[dx];
        const xo1 = x1Off[dx];
        const wx1 = fxArr[dx];
        const wx0 = 1 - wx1;
        const w00 = fy0 * wx0;
        const w01 = fy0 * wx1;
        const w10 = fy * wx0;
        const w11 = fy * wx1;
        const i00 = row0 + xo0;
        const i01 = row0 + xo1;
        const i10 = row1 + xo0;
        const i11 = row1 + xo1;
        const idx = outRow + dx;
        out[idx] = (rgba[i00] * w00 + rgba[i01] * w01 + rgba[i10] * w10 + rgba[i11] * w11) * scale + offset;
        out[gBase + idx] = (rgba[i00 + 1] * w00 + rgba[i01 + 1] * w01 + rgba[i10 + 1] * w10 + rgba[i11 + 1] * w11) * scale + offset;
        out[bBase + idx] = (rgba[i00 + 2] * w00 + rgba[i01 + 2] * w01 + rgba[i10 + 2] * w10 + rgba[i11 + 2] * w11) * scale + offset;
      }
    } else {
      for (let dx = 0; dx < dw; dx++) {
        const xo0 = x0Off[dx];
        const xo1 = x1Off[dx];
        const wx1 = fxArr[dx];
        const wx0 = 1 - wx1;
        const w00 = fy0 * wx0;
        const w01 = fy0 * wx1;
        const w10 = fy * wx0;
        const w11 = fy * wx1;
        const i00 = row0 + xo0;
        const i01 = row0 + xo1;
        const i10 = row1 + xo0;
        const i11 = row1 + xo1;
        const idx = outRow + dx;
        const a00 = rgba[i00 + 3];
        const a01 = rgba[i01 + 3];
        const a10 = rgba[i10 + 3];
        const a11 = rgba[i11 + 3];
        if ((a00 & a01 & a10 & a11) === 255) {
          out[idx] = (rgba[i00] * w00 + rgba[i01] * w01 + rgba[i10] * w10 + rgba[i11] * w11) * scale + offset;
          out[gBase + idx] = (rgba[i00 + 1] * w00 + rgba[i01 + 1] * w01 + rgba[i10 + 1] * w10 + rgba[i11 + 1] * w11) * scale + offset;
          out[bBase + idx] = (rgba[i00 + 2] * w00 + rgba[i01 + 2] * w01 + rgba[i10 + 2] * w10 + rgba[i11 + 2] * w11) * scale + offset;
        } else {
          // 与 imgutils classify.py 的 load_image(..., force_background='white', mode='RGB') 一致
          const inv255 = 1 / 255;
          const f00 = a00 * inv255, bg00 = 255 - a00;
          const f01 = a01 * inv255, bg01 = 255 - a01;
          const f10 = a10 * inv255, bg10 = 255 - a10;
          const f11 = a11 * inv255, bg11 = 255 - a11;
          const r = (rgba[i00] * f00 + bg00) * w00 + (rgba[i01] * f01 + bg01) * w01 + (rgba[i10] * f10 + bg10) * w10 + (rgba[i11] * f11 + bg11) * w11;
          const g = (rgba[i00 + 1] * f00 + bg00) * w00 + (rgba[i01 + 1] * f01 + bg01) * w01 + (rgba[i10 + 1] * f10 + bg10) * w10 + (rgba[i11 + 1] * f11 + bg11) * w11;
          const b = (rgba[i00 + 2] * f00 + bg00) * w00 + (rgba[i01 + 2] * f01 + bg01) * w01 + (rgba[i10 + 2] * f10 + bg10) * w10 + (rgba[i11 + 2] * f11 + bg11) * w11;
          out[idx] = r * scale + offset;
          out[gBase + idx] = g * scale + offset;
          out[bBase + idx] = b * scale + offset;
        }
      }
    }
  }
  return out;
}

/**
 * RGBA → CHW float32（0..1），按 imgutils yolo.py（allow_dynamic=True, align=32）规则缩放：
 * 长边缩到 ≤640，宽高各自向上取整到 32 的倍数，直接拉伸（不加黑边）。
 */
export function prepCensorInput(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { input: Float32Array; dims: [1, 3, number, number]; sx: number; sy: number } {
  const maxSide = Math.max(w, h);
  let nw = w;
  let nh = h;
  if (maxSide > CENSOR_MAX) {
    const r = CENSOR_MAX / maxSide;
    nw = w >= h ? CENSOR_MAX : w * r;
    nh = h >= w ? CENSOR_MAX : h * r;
  }
  const dw = Math.max(32, Math.ceil((nw - 1e-6) / 32) * 32);
  const dh = Math.max(32, Math.ceil((nh - 1e-6) / 32) * 32);
  const input = resizeRgbaToChw(rgba, w, h, dw, dh, 1 / 255, 0, false);
  return { input, dims: [1, 3, dh, dw], sx: dw / w, sy: dh / h };
}

function boxIoU(a: CensorBox, b: CensorBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const iw = x2 - x1;
  const ih = y2 - y1;
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** 按类别做 NMS（同类 IoU > iou 时丢弃低分框；不同类别重叠框均保留） */
export function nms(boxes: CensorBox[], iou: number): CensorBox[] {
  if (boxes.length <= 1) return boxes.slice();
  const sorted = boxes.slice().sort((a, b) => b.score - a.score);
  const kept: CensorBox[] = [];
  for (const cand of sorted) {
    let suppressed = false;
    for (const k of kept) {
      if (k.label === cand.label && boxIoU(k, cand) > iou) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) kept.push(cand);
  }
  return kept;
}

/** YOLOv8 输出 [1, 4+C, N] → 原图归一化框；分数取各类最大值；过阈值后按类 NMS（IoU 0.7） */
export function decodeYolo(
  out: Float32Array,
  dims: readonly number[],
  inputW: number,
  inputH: number,
  threshold: number,
): CensorBox[] {
  if (dims.length < 2 || inputW <= 0 || inputH <= 0) return [];
  const rows = dims[dims.length - 2];
  const n = dims[dims.length - 1];
  const numClasses = CENSOR_LABELS.length;
  if (rows < 4 + numClasses || n <= 0) return [];

  const candidates: CensorBox[] = [];
  for (let j = 0; j < n; j++) {
    let bestCls = 0;
    let bestScore = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const s = out[(4 + c) * n + j];
      if (!Number.isFinite(s)) throw new Error('Non-finite YOLO output');
      if (s > bestScore) {
        bestScore = s;
        bestCls = c;
      }
    }
    const cx = out[j];
    const cy = out[n + j];
    const bw = out[2 * n + j];
    const bh = out[3 * n + j];
    // 低分 anchor 也必须校验坐标，异常模型输出不能静默丢弃。
    if (!(Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(bw) && Number.isFinite(bh))) {
      throw new Error('Non-finite YOLO output');
    }
    if (!(bestScore >= threshold)) continue;

    const x1 = clamp01((cx - bw * 0.5) / inputW);
    const y1 = clamp01((cy - bh * 0.5) / inputH);
    const x2 = clamp01((cx + bw * 0.5) / inputW);
    const y2 = clamp01((cy + bh * 0.5) / inputH);
    if (!(Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)
      && x2 > x1 && y2 > y1)) continue;

    candidates.push({
      x: x1,
      y: y1,
      w: x2 - x1,
      h: y2 - y1,
      label: CENSOR_LABELS[bestCls],
      score: bestScore,
    });
  }
  return nms(candidates, 0.7);
}

/** 384×384 拉伸，RGB/255，再 (x-0.5)/0.5（与 imgutils classify.py _img_encode 一致） */
export function prepRatingInput(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { input: Float32Array; dims: [1, 3, 384, 384] } {
  const input = resizeRgbaToChw(rgba, w, h, RATING_SIZE, RATING_SIZE, 2 / 255, -1, true);
  return { input, dims: [1, 3, RATING_SIZE, RATING_SIZE] };
}

/** 接受概率或 logits：若总和偏离 1 超过 0.05 或存在负值，则应用 softmax。 */
export function toRating(out: Float32Array): RatingResult {
  const a = out[0] ?? 0;
  const b = out[1] ?? 0;
  const c = out[2] ?? 0;
  if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c))) {
    throw new Error('Non-finite rating output');
  }
  const sum = a + b + c;
  if (a >= 0 && b >= 0 && c >= 0 && Math.abs(sum - 1) <= 0.05) {
    return { safe: a, r15: b, r18: c };
  }
  const m = Math.max(a, b, c);
  const ea = Math.exp(a - m);
  const eb = Math.exp(b - m);
  const ec = Math.exp(c - m);
  const s = ea + eb + ec || 1;
  return { safe: ea / s, r15: eb / s, r18: ec / s };
}

/** 外扩：每边加 max(框边长*pad, 图像短边*padMin)，裁到 0..1 */
export function padBox(
  b: { x: number; y: number; w: number; h: number },
  pad: number,
  padMin: number,
  aspect: number,
): { x: number; y: number; w: number; h: number } {
  const ar = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  // 短边在归一化 X/Y 上的比例：min(W,H)/W = min(1, 1/ar)，min(W,H)/H = min(1, ar)
  const minPadX = Math.min(1, 1 / ar) * padMin;
  const minPadY = Math.min(1, ar) * padMin;
  const px = Math.max(b.w * pad, minPadX);
  const py = Math.max(b.h * pad, minPadY);
  const x1 = clamp01(b.x - px);
  const y1 = clamp01(b.y - py);
  const x2 = clamp01(b.x + b.w + px);
  const y2 = clamp01(b.y + b.h + py);
  return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) };
}

/** 整图颜色与亮度统计（Rec.709 亮度，用于遮挡/扣图时向 AI 提供色彩与影调参考） */
export function imageStats(rgba: Uint8ClampedArray, w: number, h: number): ImageStats {
  const n = Math.max(0, Math.min(w * h, Math.floor(rgba.length / 4)));
  if (n === 0) {
    return {
      meanRgb: [0, 0, 0],
      lumaPercentiles: { p1: 0, p5: 0, p50: 0, p95: 0, p99: 0 },
      clippedHighlights: 0,
      clippedShadows: 0,
      lumaHistogram16: new Array<number>(16).fill(0),
    };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let hi = 0;
  let sh = 0;
  const hist256 = new Uint32Array(256);

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    sumR += r;
    sumG += g;
    sumB += b;
    if (r >= 254 || g >= 254 || b >= 254) hi++;
    if (r <= 1 && g <= 1 && b <= 1) sh++;
    const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    hist256[y < 0 ? 0 : y > 255 ? 255 : y]++;
  }

  const percentile = (q: number): number => {
    const target = Math.max(1, Math.ceil(q * n));
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist256[i];
      if (acc >= target) return i;
    }
    return 255;
  };

  const lumaHistogram16 = new Array<number>(16);
  for (let bin = 0; bin < 16; bin++) {
    let c = 0;
    const base = bin * 16;
    for (let k = 0; k < 16; k++) c += hist256[base + k];
    lumaHistogram16[bin] = c / n;
  }

  return {
    meanRgb: [sumR / n, sumG / n, sumB / n],
    lumaPercentiles: {
      p1: percentile(0.01),
      p5: percentile(0.05),
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
    },
    clippedHighlights: hi / n,
    clippedShadows: sh / n,
    lumaHistogram16,
  };
}
