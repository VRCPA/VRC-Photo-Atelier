import type { ExportSettings } from '../settings/settings';
import { APP_SHORT_NAME } from '../constants/brand';

export const FORMAT_MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
export const FORMAT_EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

const WIN_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** 去掉 Windows 文件名中不允许的字符，并规避保留设备名（CON/NUL/COM1 等） */
export const cleanFilePart = (s: string) => {
  const cleaned = s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!cleaned || /^\.+$/.test(cleaned)) return '';
  return WIN_RESERVED_NAME_RE.test(cleaned) ? `_${cleaned}` : cleaned;
};

/** 按命名规则生成导出文件名（含扩展名；extOverride 用于视频等非图像导出） */
export function buildExportName(s: ExportSettings, photoName: string, date = new Date(), extOverride?: string): string {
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
      stem = `${s.customText || APP_SHORT_NAME}-${pad(s.startNumber, 3)}`;
      break;
    default:
      stem = `${base}${s.suffix}`;
  }
  const ext = (extOverride ?? FORMAT_EXT[s.format]).replace(/^\./, '');
  return `${cleanFilePart(stem) || 'photo'}.${ext}`;
}

/** X 用设置：JPEG、长边 4096 px（X 的最大显示尺寸）、每张 5 MB 以内 */
export function withXPreset(s: ExportSettings): ExportSettings {
  return {
    ...s,
    format: 'jpeg',
    quality: Math.max(s.quality, 90),
    resizeEnabled: true,
    resizeMode: 'long',
    resizeValue: 4096,
    dontEnlarge: true,
    maxFileMB: 5,
  };
}

export const isXPreset = (s: ExportSettings) =>
  s.format === 'jpeg' && s.resizeEnabled && s.resizeMode === 'long' && s.resizeValue === 4096 && s.maxFileMB === 5;

/** 分割导出的文件名：name.jpg → name_01of05.jpg */
export function splitName(name: string, index: number, count: number): string {
  if (count <= 1) return name;
  const w = String(count).length < 2 ? 2 : String(count).length;
  const tag = `_${String(index + 1).padStart(w, '0')}of${String(count).padStart(w, '0')}`;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) + tag + name.slice(dot) : name + tag;
}

/** 水印文字中的 {world} {author} {date}（用函数替换避免 $& / $$ 被 JS 正则解释） */
export function fillWatermark(text: string, vars: { world?: string; author?: string; date?: string }): string {
  return text
    .replace(/\{world\}/g, () => vars.world ?? '')
    .replace(/\{author\}/g, () => vars.author ?? '')
    .replace(/\{date\}/g, () => vars.date ?? '')
    .trim();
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
