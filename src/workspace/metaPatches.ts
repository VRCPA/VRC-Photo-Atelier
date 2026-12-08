import type { PhotoItem, PhotoMetaPatch } from '../types/editor';
import { wsFileUrl, wsThumbUrl } from './workspace';

const same = (a: unknown, b: unknown) =>
  a === b || (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
// Metadata replaces objects without changing their order. Reuse its index next batch.
const indicesByArray = new WeakMap<readonly PhotoItem[], ReadonlyMap<string, number>>();

/** O(catalog + patches). Unchanged photo objects and the original array are reused. */
export function applyMetaPatches(photos: PhotoItem[], patches: PhotoMetaPatch[], indexByRel: ReadonlyMap<string, number>): PhotoItem[] {
  let result = photos;
  for (const patch of patches) {
    const index = indexByRel.get(patch.rel);
    if (index === undefined) continue;
    const photo = result[index];
    if (!photo || photo.relPath !== patch.rel) continue;
    const mismatch = photo.fileSize !== patch.size || photo.mtime !== patch.mtime;
    if (mismatch && patch.mtime <= (photo.mtime ?? 0)) continue;
    const fields: Partial<PhotoItem> = { metaStatus: patch.status, vrc: patch.vrc,
      ...(patch.width !== undefined ? { width: patch.width } : {}),
      ...(patch.height !== undefined ? { height: patch.height } : {}),
      ...(mismatch ? { fileSize: patch.size, mtime: patch.mtime, url: wsFileUrl(patch.rel, patch.mtime), thumbUrl: wsThumbUrl(patch.rel, patch.mtime, patch.size) } : {}),
    };
    if (photo.sidecarState !== 'full') {
      if (patch.sidecar) {
        fields.savedEdits = patch.sidecar.hasEdits === true;
        fields.sidecarState = 'summary';
        if (!photo.metaDirty) Object.assign(fields, { rating: patch.sidecar.rating, flag: patch.sidecar.flag,
          colorLabel: patch.sidecar.colorLabel, tags: patch.sidecar.tags, tagDefs: patch.sidecar.tagDefs });
        if (!patch.width && patch.sidecar.width) fields.width = patch.sidecar.width;
        if (!patch.height && patch.sidecar.height) fields.height = patch.sidecar.height;
      } else if (photo.sidecarState === 'none') fields.savedEdits = false;
    }
    if (Object.entries(fields).every(([key, value]) => same(photo[key as keyof PhotoItem], value))) continue;
    if (result === photos) result = photos.slice();
    result[index] = { ...photo, ...fields };
  }
  indicesByArray.set(result, indexByRel);
  return result;
}

export function indexPhotosByRel(photos: readonly PhotoItem[]) {
  const cached = indicesByArray.get(photos);
  if (cached) return cached;
  const result = new Map<string, number>();
  for (let index = 0; index < photos.length; index++) {
    const rel = photos[index].relPath;
    if (rel) result.set(rel, index);
  }
  indicesByArray.set(photos, result);
  return result;
}
