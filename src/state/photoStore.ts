import { startTransition, useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { PhotoItem } from '../types/editor';
import { isPhotoDirty } from '../workspace/photoDirty';

export type PhotosUpdater = PhotoItem[] | ((previous: PhotoItem[]) => PhotoItem[]);
type PhotoStoreChange = { transition: boolean; changedPhotos: readonly PhotoItem[] };

export interface PhotoStore {
  get(): PhotoItem[];
  find(id: string): PhotoItem | undefined;
  getDirtyCount(): number;
  getPendingMetaCount(): number;
  getCatalogVersion(): number;
  set(next: PhotosUpdater, opts?: { transition?: boolean }): void;
  update(id: string, fn: (photo: PhotoItem) => PhotoItem): void;
  subscribe(listener: (opts: PhotoStoreChange) => void): () => void;
}

export function createPhotoStore(initial: PhotoItem[] = []): PhotoStore {
  let photos = initial;
  const dirtyIds = new Set<string>();
  // Preserve first-match ID lookup even for malformed lists with duplicate IDs.
  const dirtyReferences = new Map<string, number>();
  let pendingMetaCount = 0;
  let catalogVersion = 0;
  const track = (photo: PhotoItem, delta: 1 | -1) => {
    if (isPhotoDirty(photo)) {
      const count = (dirtyReferences.get(photo.id) ?? 0) + delta;
      if (count > 0) { dirtyReferences.set(photo.id, count); dirtyIds.add(photo.id); }
      else { dirtyReferences.delete(photo.id); dirtyIds.delete(photo.id); }
    }
    if (photo.metaStatus === 'pending' || photo.metaStatus === 'error') pendingMetaCount += delta;
  };
  photos.forEach(photo => track(photo, 1));
  const indexById = new Map<string, number>();
  const rebuildIndex = () => {
    indexById.clear();
    photos.forEach((photo, index) => {
      if (!indexById.has(photo.id)) indexById.set(photo.id, index);
    });
  };
  rebuildIndex();
  const listeners = new Set<(opts: PhotoStoreChange) => void>();

  const set: PhotoStore['set'] = (next, { transition = false } = {}) => {
    const updated = typeof next === 'function' ? next(photos) : next;
    if (updated === photos) return;
    let catalogChanged = updated.length !== photos.length;
    const changedPhotos: PhotoItem[] = [];
    // Arbitrary replacements/reorders must be inspected once; unchanged entries
    // reuse their metadata. Single-photo metadata bookkeeping stays O(1);
    // update still preserves the existing immutable array copy.
    for (let index = 0; index < Math.max(photos.length, updated.length); index++) {
      const previous = photos[index], photo = updated[index];
      if (previous === photo) continue;
      if (previous) track(previous, -1);
      if (photo) { track(photo, 1); changedPhotos.push(photo); }
      if (!previous || !photo || previous.id !== photo.id || catalogFieldsChanged(previous, photo)) catalogChanged = true;
    }
    if (catalogChanged) catalogVersion++;
    photos = updated;
    rebuildIndex();
    for (const listener of listeners) listener({ transition, changedPhotos });
  };

  return {
    get: () => photos,
    getDirtyCount: () => dirtyIds.size,
    getPendingMetaCount: () => pendingMetaCount,
    getCatalogVersion: () => catalogVersion,
    find: id => {
      const index = indexById.get(id);
      return index === undefined ? undefined : photos[index];
    },
    set,
    update(id, fn) {
      const index = indexById.get(id);
      if (index === undefined) return;
      const previous = photos[index];
      const updated = fn(previous);
      if (updated === previous) return;
      const next = photos.slice();
      next[index] = updated;
      if (updated.id !== previous.id) set(next);
      else {
        track(previous, -1);
        track(updated, 1);
        if (catalogFieldsChanged(previous, updated)) catalogVersion++;
        photos = next;
        for (const listener of listeners) listener({ transition: false, changedPhotos: [updated] });
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

function catalogFieldsChanged(previous: PhotoItem, next: PhotoItem): boolean {
  return previous.rating !== next.rating || previous.flag !== next.flag || previous.colorLabel !== next.colorLabel
    || previous.metaStatus !== next.metaStatus || previous.name !== next.name || previous.relPath !== next.relPath
    || previous.thumbUrl !== next.thumbUrl || !sameTags(previous.tags, next.tags);
}

function sameTags(a: PhotoItem['tags'], b: PhotoItem['tags']): boolean {
  return a === b || ((a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((tag, index) => tag === b?.[index]));
}

/** Primitive/object snapshots suppress updates unrelated to this consumer. */
export function usePhoto(store: PhotoStore, id: string): PhotoItem | undefined {
  const getPhoto = useCallback(() => store.find(id), [store, id]);
  return useSyncExternalStore(store.subscribe, getPhoto);
}

export function useDirtyCount(store: PhotoStore): number {
  return useSyncExternalStore(store.subscribe, store.getDirtyCount);
}

export function useCatalogVersion(store: PhotoStore): number {
  return useSyncExternalStore(store.subscribe, store.getCatalogVersion);
}

export function useHasUnsettledMeta(store: PhotoStore): boolean {
  const hasUnsettledMeta = useCallback(() => store.getPendingMetaCount() > 0, [store]);
  return useSyncExternalStore(store.subscribe, hasUnsettledMeta);
}

/** Keep a render snapshot while event handlers read the latest store value. */
export function usePhotos(store: PhotoStore): PhotoItem[] {
  const [photos, setPhotos] = useState(store.get);
  useLayoutEffect(() => {
    const unsubscribe = store.subscribe(({ transition }) => {
      const next = store.get();
      if (transition) startTransition(() => setPhotos(next));
      else setPhotos(next);
    });
    // Catch changes between the initial render and subscription.
    setPhotos(store.get());
    return unsubscribe;
  }, [store]);
  return photos;
}
