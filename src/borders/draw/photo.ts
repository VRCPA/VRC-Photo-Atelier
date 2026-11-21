/** 照片绘制：原样放置（可圆角）、模糊铺底、平均色。 */
import type { Rect } from '../types';
import { rgbToHex } from './color';
import { roundRectPath } from './shapes';

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function sourceSize(img: CanvasImageSource): { w: number; h: number } {
  const s = img as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; width?: number | SVGAnimatedLength; height?: number | SVGAnimatedLength };
  const w = s.naturalWidth || s.videoWidth || (typeof s.width === 'number' ? s.width : 0);
  const h = s.naturalHeight || s.videoHeight || (typeof s.height === 'number' ? s.height : 0);
  return { w: w || 1, h: h || 1 };
}

/** 照片按 rect 原样画（rect 宽高比应与照片一致）；radius > 0 时圆角裁切 */
export function drawPhoto(ctx: CanvasRenderingContext2D, img: CanvasImageSource, rect: Rect, radius = 0): void {
  ctx.save();
  if (radius > 0) { roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius); ctx.clip(); }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
}

/**
 * 照片 cover 铺满 rect 并强模糊。先缩到长边 ≤ 256（预览 128）的离屏画布再 blur，
 * 大图导出也不会卡。blurPx 为布局像素下的模糊半径。
 */
export function drawBlurredCover(
  ctx: CanvasRenderingContext2D, img: CanvasImageSource, rect: Rect, blurPx: number,
  tone: 'dark' | 'light' | 'none', quality: 'preview' | 'export' = 'export',
): void {
  const S = quality === 'preview' ? 128 : 256;
  const k = S / Math.max(rect.w, rect.h);
  const sw = Math.max(1, Math.round(rect.w * k)), sh = Math.max(1, Math.round(rect.h * k));
  const blur = Math.max(0, blurPx * k);
  const m = Math.ceil(blur * 2.5);                 // 四周多画一圈，避免模糊后边缘透明发暗
  const src = makeCanvas(sw + m * 2, sh + m * 2);
  const sctx = src.getContext('2d')!;
  const { w: iw, h: ih } = sourceSize(img);
  const cover = Math.max(src.width / iw, src.height / ih);
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(img, (src.width - iw * cover) / 2, (src.height - ih * cover) / 2, iw * cover, ih * cover);
  const out = makeCanvas(src.width, src.height);
  const octx = out.getContext('2d')!;
  octx.filter = blur > 0 ? `blur(${blur}px)` : 'none';
  octx.drawImage(src, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(out, m, m, sw, sh, rect.x, rect.y, rect.w, rect.h);
  if (tone !== 'none') {
    ctx.fillStyle = tone === 'dark' ? 'rgba(0, 0, 0, 0.32)' : 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.restore();
  src.width = src.height = out.width = out.height = 0;
}

/** 缩到 16×16 取平均色；读取失败（跨域等）返回中灰 */
export function averageColor(img: CanvasImageSource): string {
  try {
    const c = makeCanvas(16, 16);
    const cctx = c.getContext('2d', { willReadFrequently: true })!;
    cctx.drawImage(img, 0, 0, 16, 16);
    const d = cctx.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return rgbToHex({ r: r / n, g: g / n, b: b / n });
  } catch {
    return '#808080';
  }
}
