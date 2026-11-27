import { startTransition, useLayoutEffect, useState } from 'react';
import type { PhotoItem } from '../types/editor';

export type PhotosUpdater = PhotoItem[] | ((previous: PhotoItem[]) => PhotoItem[]);

export interface PhotoStore {
  get(): PhotoItem[];
  find(id: string): PhotoItem | undefined;
  set(next: PhotosUpdater, opts?: { transition?: boolean }): void;
  update(id: string, fn: (photo: PhotoItem) => PhotoItem): void;
  subscribe(listener: (opts: { transition: boolean }) => void): () => void;
}

export function createPhotoStore(initial: PhotoItem[] = []): PhotoStore {
  let photos = initial;
  const indexById = new Map<string, number>();
  const rebuildIndex = () => {
    indexById.clear();
    photos.forEach((photo, index) => {
      if (!indexById.has(photo.id)) indexById.set(photo.id, index);
    });
  };
  rebuildIndex();
  const listeners = new Set<(opts: { transition: boolean }) => void>();

  const set: PhotoStore['set'] = (next, { transition = false } = {}) => {
    const updated = typeof next === 'function' ? next(photos) : next;
    if (updated === photos) return;
    photos = updated;
    rebuildIndex();
    for (const listener of listeners) listener({ transition });
  };

  return {
    get: () => photos,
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
        photos = next;
        for (const listener of listeners) listener({ transition: false });
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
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
