/**
 * 机位书签：保存机位、镜头与对焦，数字键调用（Ctrl+数字保存）。
 * 存在本机 localStorage（缩略图较大，不放进软件设置）；书签按 Avatar 根骨骼相对坐标保存，换装后仍可用。
 */
import { useSyncExternalStore } from 'react';
import type { LiveLens, LivePose } from './types';

export const MAX_BOOKMARKS = 9;
const KEY = 'vrcpa-livecam-bookmarks';

export interface LiveBookmark {
  slot: number;               // 1..9（数字键）
  name: string;
  pose: Required<LivePose>;
  lens: LiveLens | null;
  focus: { afMode: number | null; distance: number | null } | null;
  thumb: string | null;       // 小尺寸 JPEG data URL
  savedAt: number;
}

const listeners = new Set<() => void>();
let cache: LiveBookmark[] | null = null;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function sanitize(raw: unknown): LiveBookmark[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveBookmark[] = [];
  for (const b of raw) {
    if (!b || typeof b !== 'object') continue;
    const p = (b as LiveBookmark).pose;
    const slot = (b as LiveBookmark).slot;
    if (!finite(slot) || slot < 1 || slot > MAX_BOOKMARKS || out.some((x) => x.slot === slot)) continue;
    if (!p || ![p.x, p.y, p.z, p.yaw, p.pitch].every(finite)) continue;
    const l = (b as LiveBookmark).lens;
    const f = (b as LiveBookmark).focus;
    out.push({
      slot: Math.round(slot),
      name: typeof (b as LiveBookmark).name === 'string' ? (b as LiveBookmark).name.slice(0, 40) : '',
      pose: {
        x: clamp(p.x, -1, 1), y: clamp(p.y, -1, 1), z: clamp(p.z, -1, 1),
        yaw: clamp(p.yaw, -1, 1), pitch: clamp(p.pitch, -1, 1), roll: finite(p.roll) ? clamp(p.roll, -1, 1) : 0,
      },
      lens: l && [l.zoom, l.aperture, l.exposure].every(finite)
        ? { zoom: clamp(l.zoom, 0, 1), aperture: clamp(l.aperture, 0, 1), exposure: clamp(l.exposure, 0, 1) } : null,
      focus: f && typeof f === 'object'
        ? { afMode: finite(f.afMode) ? Math.round(clamp(f.afMode, 0, 2)) : null, distance: finite(f.distance) ? clamp(f.distance, 0, 1) : null }
        : null,
      thumb: typeof (b as LiveBookmark).thumb === 'string' && (b as LiveBookmark).thumb!.startsWith('data:image/') ? (b as LiveBookmark).thumb : null,
      savedAt: finite((b as LiveBookmark).savedAt) ? (b as LiveBookmark).savedAt : 0,
    });
  }
  return out.sort((a, b) => a.slot - b.slot);
}

function read(): LiveBookmark[] {
  if (cache) return cache;
  try {
    cache = sanitize(JSON.parse(localStorage.getItem(KEY) || '[]'));
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: LiveBookmark[]): boolean {
  cache = sanitize(next);
  let persisted = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // 存储满或不可用：仍保留在内存中，本次运行可用
    persisted = false;
  }
  for (const l of listeners) l();
  return persisted;
}

export function getBookmarks(): LiveBookmark[] {
  return read();
}

export function useBookmarks(): LiveBookmark[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, read, read);
}

/** 第一个空槽位；已满时返回 null */
export function freeSlot(): number | null {
  const used = new Set(read().map((b) => b.slot));
  for (let i = 1; i <= MAX_BOOKMARKS; i++) if (!used.has(i)) return i;
  return null;
}

export function saveBookmark(b: Omit<LiveBookmark, 'savedAt'>): boolean {
  return write([...read().filter((x) => x.slot !== b.slot), { ...b, savedAt: Date.now() }]);
}

export function renameBookmark(slot: number, name: string): void {
  write(read().map((b) => (b.slot === slot ? { ...b, name: name.slice(0, 40) } : b)));
}

export function deleteBookmark(slot: number): void {
  write(read().filter((b) => b.slot !== slot));
}
