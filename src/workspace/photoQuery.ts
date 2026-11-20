import type { PhotoItem, TagDef } from '../types/editor';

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

function photoNames(photo: PhotoItem): string[] {
  if (photo.metaStatus !== 'ready' || !photo.vrc) return [];
  const { author, players = [], world } = photo.vrc;
  return [author, ...players, world].map(value => value?.trim() ?? '').filter(Boolean);
}

export function matchesPhotoFilters(photo: PhotoItem, worlds: ReadonlySet<string>, friends: ReadonlySet<string>): boolean {
  if (photo.metaStatus !== 'ready') return false;
  const world = photo.vrc?.world?.trim();
  return (!!world && worlds.has(world)) || !!photo.vrc?.players?.some(name => friends.has(name.trim()));
}

/** Known filenames, paths and tags are searchable while VRChat metadata loads. */
export function filterPhotosByKeyword(photos: PhotoItem[], keyword: string, tags: readonly TagDef[]): PhotoItem[] {
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase();
  const terms = normalize(keyword).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return photos;
  const tagNames = new Map(tags.map(tag => [tag.id, tag.name]));
  return photos.filter(photo => {
    const fields = [photo.name, photo.relPath, ...photoNames(photo), ...(photo.tags ?? []).map(id => tagNames.get(id))];
    const text = normalize(fields.join('\n'));
    return terms.every(term => text.includes(term));
  });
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
    if (filtering && !matchesPhotoFilters(photo, query.worlds, query.friends)) return false;
    return !needle || photo.name.toLocaleLowerCase().includes(needle)
      || photoNames(photo).join('\n').toLocaleLowerCase().includes(needle);
  });
  matched.sort((a, b) => {
    const diff = query.sortBy === 'time' ? captureTime(a) - captureTime(b) : collator.compare(a.name, b.name);
    const tie = diff === 0 ? collator.compare(a.name, b.name) : diff;
    return query.sortOrder === 'desc' ? -tie : tie;
  });
  return matched;
}
