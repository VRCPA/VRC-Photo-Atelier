/**
 * 照片元数据 → 纪念边框可用的显示文本（todo-70 §7）。
 * 相机字段的清洗沿用 frames/config 的 extractPhotoMeta，不另写一份。
 */
import { cleanMetaString, extractPhotoMeta, parseTimestamp } from '../engine/frames/config';
import type { PhotoItem } from '../types/editor';
import type { BorderMetaValues, DateFormat } from './types';

const MAX = 120;
const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatBorderDate(d: Date, format: DateFormat): string {
  const y = d.getFullYear(), m = pad2(d.getMonth() + 1), day = pad2(d.getDate());
  switch (format) {
    case 'dash': return `${y}-${m}-${day}`;
    case 'slash': return `${y}/${m}/${day}`;
    case 'cjk': return `${y}年${d.getMonth() + 1}月${d.getDate()}日`;
    default: return `${y}.${m}.${day}`;
  }
}

export function formatBorderTime(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** F1.8 / 1.8 / f/1.8 → f/1.8 */
export function normalizeAperture(v: string | undefined): string | undefined {
  const s = cleanMetaString(v);
  if (!s) return undefined;
  const m = /^(?:f\s*\/?\s*)?(\d+(?:\.\d+)?)$/i.exec(s);
  return m ? `f/${Number(m[1])}` : s;
}

/** 1/250 → 1/250s；0.5 → 0.5s；已带 s 不重复 */
export function normalizeShutter(v: string | undefined): string | undefined {
  const s = cleanMetaString(v)?.replace(/\s+/g, '');
  if (!s) return undefined;
  if (/^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?$/.test(s)) return `${s}s`;
  if (/^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?(?:s|sec)$/i.test(s)) return s.replace(/sec$/i, 's').replace(/S$/, 's');
  return s;
}

/** 35 → 35mm；"35 mm" → 35mm */
export function normalizeFocal(v: string | undefined): string | undefined {
  const s = cleanMetaString(v);
  if (!s) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(?:mm)?$/i.exec(s);
  return m ? `${Number(m[1])}mm` : s;
}

function formatPlayers(players: readonly string[] | undefined): string | undefined {
  const names = (players ?? []).map(p => p.trim()).filter(Boolean);
  if (!names.length) return undefined;
  const head = names.slice(0, 5).join('、');
  return names.length > 5 ? `${head} +${names.length - 5}` : head;
}

const clip = (v: string | undefined) => {
  const s = v?.trim();
  return s ? s.slice(0, MAX) : undefined;
};

export function extractBorderMeta(
  photo: PhotoItem | null | undefined,
  outputSize: { w: number; h: number } | null,
  dateFormat: DateFormat,
): BorderMetaValues {
  const out: BorderMetaValues = {};
  const set = (k: keyof BorderMetaValues, v: string | undefined) => {
    const s = clip(v);
    if (s) out[k] = s;
  };
  if (outputSize && outputSize.w > 0 && outputSize.h > 0) {
    set('resolution', `${Math.round(outputSize.w)} × ${Math.round(outputSize.h)}`);
  }
  if (!photo) return out;

  const base = extractPhotoMeta(photo);
  set('world', base.world);
  set('author', base.author);

  const ts = parseTimestamp(photo);
  if (ts) {
    const date = formatBorderDate(ts, dateFormat), time = formatBorderTime(ts);
    set('date', date);
    set('time', time);
    set('datetime', `${date} ${time}`);
  }

  set('camera', base.camera);
  // extractPhotoMeta 的 lens 会回落到焦距；这里只要真正的镜头名
  set('lens', cleanMetaString(photo.meta?.lens));
  const focal = normalizeFocal(photo.meta?.focalLength);
  const aperture = normalizeAperture(photo.meta?.aperture);
  const shutter = normalizeShutter(photo.meta?.shutter);
  set('focal', focal);
  set('aperture', aperture);
  set('shutter', shutter);
  set('iso', base.iso);
  const exposure = [focal, aperture, shutter, base.iso].filter(Boolean).join('  ');
  set('exposure', exposure);

  const players = photo.vrc?.players;
  set('players', formatPlayers(players));
  const count = players?.filter(p => p.trim()).length ?? 0;
  if (count > 0) set('playerCount', String(count));
  set('region', photo.vrc?.region?.toUpperCase());
  set('fileName', photo.name?.replace(/\.[^.]+$/, ''));
  return out;
}
