import { t } from '../i18n';
import type { ExportSettings } from '../settings/settings';
import { exportScale, FORMAT_MIME } from './exportUtils';

/** 编码；设置了大小上限时逐步降低品质，仍超出则缩小尺寸 */
export async function encodeCanvas(src: HTMLCanvasElement, opts: ExportSettings): Promise<{ blob: Blob; w: number; h: number }> {
  const mime = FORMAT_MIME[opts.format];
  const limit = opts.maxFileMB > 0 ? opts.maxFileMB * 1024 * 1024 * 0.97 : Infinity;
  const enc = (c: HTMLCanvasElement, q?: number) => new Promise<Blob | null>((r) => c.toBlob(r, mime, q));
  let c = src;
  for (let attempt = 0; attempt < 4; attempt++) {
    let q = opts.format === 'png' ? undefined : opts.quality / 100;
    let blob = await enc(c, q);
    while (blob && q !== undefined && blob.size > limit && q > 0.6) {
      q = Math.max(0.6, q - 0.05);
      blob = await enc(c, q);
    }
    if (!blob) throw new Error(t('err.encode'));
    if (blob.size <= limit || attempt === 3) return { blob, w: c.width, h: c.height };
    // 品质已降到下限仍超出：缩小 15% 再试
    const next = document.createElement('canvas');
    next.width = Math.max(1, Math.round(c.width * 0.85));
    next.height = Math.max(1, Math.round(c.height * 0.85));
    const nctx = next.getContext('2d')!;
    nctx.imageSmoothingQuality = 'high';
    nctx.drawImage(c, 0, 0, next.width, next.height);
    c = next;
  }
  throw new Error(t('err.encode'));
}

/** 截取 [sx, sx + sw) 横向区域并按导出设置缩放 */
export function scaleCanvas(src: HTMLCanvasElement, sx: number, sw: number, opts: ExportSettings): HTMLCanvasElement {
  const k = exportScale(opts, sw, src.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k));
  c.height = Math.max(1, Math.round(src.height * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, 0, sw, src.height, 0, 0, c.width, c.height);
  return c;
}
