import { NORMAL_MEMORY_PROFILE } from '../settings/memoryProfile';

export interface AiCachePhotoRef {
  id: string;
  mtime?: number;
  fileSize?: number;
  url?: string;
}

/** Cache entries follow the source file version, including temporary object URLs. */
export function aiCacheKey(photo: AiCachePhotoRef): string {
  if (photo.mtime !== undefined || photo.fileSize !== undefined) {
    return `${photo.id}@${photo.mtime ?? 0}:${photo.fileSize ?? 0}`;
  }
  return `${photo.id}@${photo.url ?? ''}`;
}

export const DEFAULT_AI_CACHE_MAX_BYTES = NORMAL_MEMORY_PROFILE.aiCacheMaxBytes;
export type AiCacheGroup = 'subject' | 'scene' | 'people';
const GROUPS: AiCacheGroup[] = ['subject', 'scene', 'people'];

interface AiMaskCacheOptions<TSubject, TScene, TPeople> {
  maxBytes?: number;
  measureSubject: (value: TSubject) => number;
  measureScene: (value: TScene) => number;
  measurePeople: (value: TPeople) => number;
}

/** Promise deduplication and byte-bounded LRU without browser or inference dependencies. */
export function createAiMaskCache<TSubject, TScene, TPeople>(
  options: AiMaskCacheOptions<TSubject, TScene, TPeople>,
) {
  type Values = { subject: TSubject; scene: TScene; people: TPeople };
  type Promises = { [G in AiCacheGroup]?: Promise<Values[G]> };
  type Entry = Promises & {
    bytes: Record<AiCacheGroup, number>;
    pending: Set<AiCacheGroup>;
    inFlight: number;
  };
  let maxBytes = options.maxBytes ?? DEFAULT_AI_CACHE_MAX_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes < 0) throw new RangeError('Invalid AI cache byte budget');
  const measure: { [G in AiCacheGroup]: (value: Values[G]) => number } = {
    subject: options.measureSubject,
    scene: options.measureScene,
    people: options.measurePeople,
  };
  const entries = new Map<string, Entry>();
  // Pins belong to consumers, so clearing results does not release an active consumer's pin.
  const pins = new Map<string, number>();
  let totalBytes = 0;

  function remove(key: string, entry: Entry) {
    totalBytes -= entry.bytes.subject + entry.bytes.scene + entry.bytes.people;
    entries.delete(key);
  }

  function evictIfNeeded() {
    if (totalBytes <= maxBytes) return;
    for (const [key, entry] of entries) {
      if ((pins.get(key) ?? 0) > 0 || entry.inFlight > 0) continue;
      remove(key, entry);
      if (totalBytes <= maxBytes) break;
    }
  }

  function touch(key: string, entry: Entry) {
    entries.delete(key);
    entries.set(key, entry);
  }

  function clearGroup(key: string, group: AiCacheGroup) {
    const entry = entries.get(key);
    if (!entry || !entry[group]) return;
    delete entry[group];
    totalBytes -= entry.bytes[group];
    entry.bytes[group] = 0;
    if (entry.pending.delete(group)) entry.inFlight--;
    if (!GROUPS.some(g => entry[g])) entries.delete(key);
    evictIfNeeded();
  }

  function getOrCompute<G extends AiCacheGroup>(
    key: string, group: G, producer: () => Values[G] | PromiseLike<Values[G]>,
  ): Promise<Values[G]> {
    let entry = entries.get(key);
    if (!entry) {
      entry = { bytes: { subject: 0, scene: 0, people: 0 }, pending: new Set(), inFlight: 0 };
      entries.set(key, entry);
    } else {
      touch(key, entry);
    }
    // Keep the mapped group/value relationship when indexing the entry intersection.
    const promises: Promises = entry;
    const hit = promises[group];
    if (hit) return hit;
    const current = entry;
    current.pending.add(group);
    current.inFlight++;
    // Register before executing the producer, including synchronous throws and nested groups.
    const promise = Promise.resolve().then(producer).then(value => {
      if (entries.get(key) === current && current[group] === promise) {
        const bytes = measure[group](value);
        if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('Invalid AI mask byte size');
        current.bytes[group] = bytes;
        totalBytes += bytes;
        current.pending.delete(group);
        current.inFlight--;
        evictIfNeeded();
      }
      return value;
    }).catch((error: unknown) => {
      if (entries.get(key) === current && current[group] === promise) {
        clearGroup(key, group);
      }
      throw error;
    });
    promises[group] = promise as Promises[G];
    return promise;
  }

  return {
    getOrCompute,
    has(key: string, group: AiCacheGroup): boolean {
      const entry = entries.get(key);
      if (!entry?.[group]) return false;
      touch(key, entry);
      return true;
    },
    pin(key: string): () => void {
      pins.set(key, (pins.get(key) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const count = pins.get(key)!;
        if (count === 1) pins.delete(key);
        else pins.set(key, count - 1);
        evictIfNeeded();
      };
    },
    clear(target?: string) {
      if (target === undefined) {
        entries.clear();
        totalBytes = 0;
      } else if (target.includes('@')) {
        const entry = entries.get(target);
        if (entry) remove(target, entry);
      } else {
        for (const [key, entry] of entries) {
          if (key === target || key.startsWith(target + '@')) remove(key, entry);
        }
      }
    },
    clearGroup,
    setMaxBytes(nextMaxBytes: number): void {
      if (!Number.isFinite(nextMaxBytes) || nextMaxBytes < 0) throw new RangeError('Invalid AI cache byte budget');
      maxBytes = nextMaxBytes;
      evictIfNeeded();
    },
    invalidateGroups(groups: Partial<Record<AiCacheGroup, boolean>>) {
      for (const key of entries.keys()) {
        for (const group of GROUPS) if (groups[group]) clearGroup(key, group);
      }
    },
    stats() {
      return { entries: entries.size, totalBytes, pinnedKeys: pins.size };
    },
  };
}
