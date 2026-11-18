import type { PhotoItem } from '../../types/editor';

export type PhotoSortBy = 'time' | 'name';
export type PhotoSortOrder = 'asc' | 'desc';

export interface FilterOption { name: string; count: number }

export interface PhotoQuery {
  text: string;
  worlds: ReadonlySet<string>;
  friends: ReadonlySet<string>;
  sortBy: PhotoSortBy;
  sortOrder: PhotoSortOrder;
}

function captureTime(photo: PhotoItem): number {
  const raw = photo.vrc?.takenAt;
  const parsed = raw ? Date.parse(raw) : NaN;
  if (Number.isFinite(parsed)) return parsed;
  return typeof photo.mtime === 'number' && Number.isFinite(photo.mtime) ? photo.mtime : 0;
}

/** Author, people in the instance, and world name. */
export function photoIdentity(photo: PhotoItem): string {
  const meta = photo.vrc;
  return [meta?.author, ...(meta?.players ?? []), meta?.world]
    .map(value => value?.trim() ?? '')
    .filter(Boolean)
    .join('\n')
    .toLocaleLowerCase();
}

export function photoFilterOptions(photos: readonly PhotoItem[], collator: Intl.Collator): { worlds: FilterOption[]; friends: FilterOption[] } {
  const worldCounts = new Map<string, number>();
  const friendCounts = new Map<string, number>();
  for (const photo of photos) {
    if (photo.metaStatus !== 'ready') continue;
    const world = photo.vrc?.world?.trim();
    if (world) worldCounts.set(world, (worldCounts.get(world) ?? 0) + 1);
    const seen = new Set<string>();
    for (const raw of photo.vrc?.players ?? []) {
      const name = raw.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      friendCounts.set(name, (friendCounts.get(name) ?? 0) + 1);
    }
  }
  const toOptions = (counts: Map<string, number>) => [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => collator.compare(a.name, b.name));
  return { worlds: toOptions(worldCounts), friends: toOptions(friendCounts) };
}

/** Filter by world or friend, search filenames and photo metadata, then sort. */
export function queryPhotos(photos: readonly PhotoItem[], query: PhotoQuery, collator: Intl.Collator): PhotoItem[] {
  const needle = query.text.trim().toLocaleLowerCase();
  const filtering = query.worlds.size + query.friends.size > 0;
  const matched = photos.filter(photo => {
    if (filtering) {
      if (photo.metaStatus !== 'ready') return false;
      const world = photo.vrc?.world?.trim();
      const worldHit = !!world && query.worlds.has(world);
      const friendHit = (photo.vrc?.players ?? []).some(name => query.friends.has(name.trim()));
      if (!worldHit && !friendHit) return false;
    }
    return !needle || photo.name.toLocaleLowerCase().includes(needle)
      || (photo.metaStatus === 'ready' && photoIdentity(photo).includes(needle));
  });
  matched.sort((a, b) => {
    const diff = query.sortBy === 'time' ? captureTime(a) - captureTime(b) : collator.compare(a.name, b.name);
    const tie = diff === 0 ? collator.compare(a.name, b.name) : diff;
    return query.sortOrder === 'desc' ? -tie : tie;
  });
  return matched;
}
