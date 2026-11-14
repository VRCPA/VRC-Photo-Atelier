import type { ExportSettings } from '../settings/settings';

export const FORMAT_MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
export const FORMAT_EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 去掉 Windows 文件名中不允许的字符 */
export const cleanFilePart = (s: string) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();

/** 按命名规则生成导出文件名（含扩展名） */
export function buildExportName(s: ExportSettings, photoName: string, date = new Date()): string {
  const base = photoName.replace(/\.[^.]+$/, '') || 'photo';
  let stem: string;
  switch (s.naming) {
    case 'original':
      stem = base;
      break;
    case 'date':
      stem = `${base}_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
      break;
    case 'custom':
      stem = `${s.customText || 'RPS'}-${pad(s.startNumber, 3)}`;
      break;
    default:
      stem = `${base}${s.suffix}`;
  }
  return `${cleanFilePart(stem) || 'photo'}.${FORMAT_EXT[s.format]}`;
}

/** 根据“调整大小以适合”计算缩放比例 */
export function exportScale(s: ExportSettings, w: number, h: number): number {
  if (!s.resizeEnabled || !w || !h) return 1;
  const v = Math.max(1, s.resizeValue);
  let k: number;
  switch (s.resizeMode) {
    case 'short':
      k = v / Math.min(w, h);
      break;
    case 'width':
      k = v / w;
      break;
    case 'height':
      k = v / h;
      break;
    case 'percent':
      k = v / 100;
      break;
    default:
      k = v / Math.max(w, h);
  }
  if (s.dontEnlarge) k = Math.min(1, k);
  return Math.max(0.01, k);
}
