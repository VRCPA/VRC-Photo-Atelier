import type { PhotoItem } from '../types/editor';

export const currentHistoryId = (photo: PhotoItem) => photo.history[photo.historyIndex]?.id ?? null;

/** Shared by the store and workspace without loading UI or sidecar codecs. */
export function isPhotoDirty(photo: PhotoItem): boolean {
  if (!photo.relPath) return false;
  return !!photo.metaDirty || !!photo.pendingEdit || currentHistoryId(photo) !== (photo.savedHistoryId ?? null);
}
