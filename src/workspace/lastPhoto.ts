export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'vrcpa.lastPhotoByWorkspace.v1';
const MAX_ENTRIES = 32;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * 归一化工作目录路径：统一斜杠、去掉尾部多余分隔符；
 * Windows 盘符与 UNC 路径按不区分大小写归并，POSIX 路径保持区分大小写。
 */
export function normalizeWorkspaceKey(dir: string): string {
  const trimmed = dir.trim();
  if (!trimmed) return '';
  const unified = trimmed.replace(/\\/g, '/');
  const isWindowsPath = /^[a-zA-Z]:(?:\/|$)/.test(unified) || unified.startsWith('//');
  let normalized = unified;
  if (/^[a-zA-Z]:\/+$/.test(normalized)) {
    normalized = normalized.slice(0, 3);
  } else if (/^\/+$/.test(normalized)) {
    normalized = '/';
  } else {
    normalized = normalized.replace(/\/+$/, '');
  }
  return isWindowsPath ? normalized.toLowerCase() : normalized;
}

export function photoIdForRel(workspace: string, relPath: string): string {
  return `${workspace}|${relPath}`;
}

export function relFromPhotoId(workspace: string, photoId: string): string | null {
  if (!workspace || !photoId) return null;
  const prefix = `${workspace}|`;
  if (!photoId.startsWith(prefix)) return null;
  const rel = photoId.slice(prefix.length);
  return rel || null;
}

function readEntries(storage: StorageLike | null): Array<[string, string]> {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: Array<[string, string]> = [];
    for (const item of parsed) {
      if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string' && item[0] && item[1]) {
        result.push([item[0], item[1]]);
      }
    }
    return result;
  } catch {
    return [];
  }
}

function writeEntries(entries: Array<[string, string]>, storage: StorageLike | null): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

export function getLastWorkspacePhoto(workspace: string, storage: StorageLike | null = defaultStorage()): string | null {
  const key = normalizeWorkspaceKey(workspace);
  if (!key) return null;
  const entries = readEntries(storage);
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i][0] === key) return entries[i][1];
  }
  return null;
}

export function setLastWorkspacePhoto(workspace: string, relPath: string, storage: StorageLike | null = defaultStorage()): void {
  const key = normalizeWorkspaceKey(workspace);
  if (!key || !relPath) return;
  const entries = readEntries(storage);
  const last = entries[entries.length - 1];
  if (last && last[0] === key && last[1] === relPath) return;
  const next = entries.filter(([k]) => k !== key);
  next.push([key, relPath]);
  writeEntries(next, storage);
}

export function clearLastWorkspacePhoto(workspace: string, storage: StorageLike | null = defaultStorage()): void {
  const key = normalizeWorkspaceKey(workspace);
  if (!key) return;
  const entries = readEntries(storage);
  const next = entries.filter(([k]) => k !== key);
  if (next.length !== entries.length) writeEntries(next, storage);
}

/**
 * 纯函数：在扫描批次到达时决定当前照片 ID。
 * - 若已有选中项（用户已手动点选或此前已恢复），始终保留 `previous`；
 * - 若正在等待恢复 `pendingTargetId`，命中则立即选中，否则保持为空继续等待后续批次；
 * - 否则（首次打开的目录）回退到首批第一张。
 */
export function resolveScanPhotoSelection(
  previous: string,
  incomingIds: readonly string[],
  pendingTargetId: string | null,
): string {
  if (previous) return previous;
  if (pendingTargetId) {
    return incomingIds.includes(pendingTargetId) ? pendingTargetId : '';
  }
  return incomingIds[0] ?? '';
}
