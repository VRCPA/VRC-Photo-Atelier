import { VirtualGrid, type GridRange } from './VirtualGrid';
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useThumbState } from './library/useThumbState';
import { captureTimestamp, useStablePhotoTimes } from './library/useStablePhotoTimes';
import { useLibraryAnchor } from './library/useLibraryAnchor';
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpNarrowWide,
  Calendar,
  Check,
  ChevronRight,
  Filter,
  Folder,
  FolderOpen,
  Globe,
  Image,
  ImageOff,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Search,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { Breadcrumbs, Button, Chip, Dropdown, Label, SearchField, Separator } from '@heroui/react';
import type { PhotoItem, TagDef } from '../types/editor';
import type { LibraryMode } from '../settings/settings';
import { isPhotoDirty, rps } from '../workspace/workspace';
import { filterPhotosByKeyword, matchesPhotoFilters, photoFilterOptions } from '../workspace/photoQuery';
import { getLocale, LOCALE_TAG, useT } from '../i18n';
import { Segmented, Tip } from './ui';
import { LibraryLoadStatus, useThrottledText } from './LibraryLoadStatus';
import type { GalleryVisible, MetaProgress, WorkspaceLoadState } from '../workspace/bridge';
import { guideAnchor } from '../guide/anchors';

let visibleGeneration = 0;

function withRetryToken(src: string, attempt: number) {
  const hashAt = src.indexOf('#');
  const hash = hashAt >= 0 ? src.slice(hashAt) : '';
  const base = hashAt >= 0 ? src.slice(0, hashAt) : src;
  const split = base.indexOf('?');
  const path = split >= 0 ? base.slice(0, split) : base;
  const params = new URLSearchParams(split >= 0 ? base.slice(split + 1) : '');
  params.set('r', String(attempt));
  return `${path}?${params.toString()}${hash}`;
}

function ThumbImage({ src, alt, framed = false }: { src: string; alt: string; framed?: boolean }) {
  const t = useT();
  const [retryOf, setRetryOf] = useState(src);
  const [attempt, setAttempt] = useState(0);
  if (retryOf !== src) {
    setRetryOf(src);
    setAttempt(0);
  }
  const requestSrc = attempt > 0 ? withRetryToken(src, attempt) : src;
  const { ref, state, onLoad, onError } = useThumbState(requestSrc);
  const [instant, setInstant] = useState(false);
  useLayoutEffect(() => {
    const img = ref.current;
    setInstant(!!img && img.complete && img.naturalWidth > 0);
  }, [requestSrc, ref]);
  const failed = t('lib.thumb.failed');
  return <>
    <img
      ref={ref}
      src={requestSrc}
      alt={alt}
      decoding="async"
      onLoad={onLoad}
      onError={onError}
      className={framed ? `library-card-thumb${state === 'loaded' ? ' is-loaded' : ''}${instant && state === 'loaded' ? ' is-instant' : ''}` : undefined}
    />
    {framed && state === 'loading' && (
      <span className="library-card-placeholder" aria-hidden="true">
        <Image size={20} />
      </span>
    )}
    {framed && state === 'error' && (
      <span className="library-card-thumb-error">
        <span className="library-card-thumb-failed" title={failed}>
          <ImageOff size={20} aria-label={failed} />
        </span>
        <span
          className="library-card-thumb-retry"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Button size="sm" variant="ghost" onPress={() => setAttempt((current) => current + 1)}>
            {t('lib.thumb.retry')}
          </Button>
        </span>
      </span>
    )}
  </>;
}

export const UNGROUPED_KEY = '__ungrouped__';

export type VrcGroupBy = 'world' | 'friend' | 'date';
export type SortBy = 'time' | 'name';
export type SortOrder = 'desc' | 'asc';

export interface LibraryViewProps {
  photos: PhotoItem[];
  currentPhotoId: string | null;
  tags: TagDef[];
  workspace: string | null;
  dirtyCount: number;
  libraryMode: LibraryMode;
  loadState?: WorkspaceLoadState | null;
  /** Background metadata counts; separate from directory discovery. Used by todo-19. */
  metaProgress?: MetaProgress | null;
  /** Unknown matches in the current range while metadata is pending or failed. */
  pendingInFilter?: number;
  onRetryMeta?: (rels: string[]) => void;
  onStopLoading?: () => void;
  onSelectPhoto: (id: string) => void;
  onOpenPhoto: (id: string) => void;
  onContextMenuPhoto: (id: string, x: number, y: number) => void;
  onRefresh: () => void;
  onRevealWorkspace: () => void;
  onImport: () => void;
}

interface FolderCardData {
  key: string;
  title: string;
  subtitle: string;
  count: number;
  covers: PhotoItem[];
  isUngrouped?: boolean;
  latestTime: number;
}

/**
 * Stable capture key: metadata / filename date, then filesystem mtime.
 * Existing keys are held while scrolling and committed after 500ms idle.
 */
function getPhotoVrcDate(photo: PhotoItem, times?: ReadonlyMap<string, number>): Date | null {
  const parsed = times?.get(photo.id) ?? captureTimestamp(photo);
  if (!parsed || !Number.isFinite(parsed)) return null;
  const date = new Date(parsed);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Resolve sortable timestamp (VRChat capture time when present, else file mtime).
 */
function getPhotoTimestamp(photo: PhotoItem, times?: ReadonlyMap<string, number>): number {
  const vrcDate = getPhotoVrcDate(photo, times);
  if (vrcDate) return vrcDate.getTime();
  return typeof photo.mtime === 'number' && Number.isFinite(photo.mtime) ? photo.mtime : 0;
}

function sortPhotosList(items: PhotoItem[], sortBy: SortBy, sortOrder: SortOrder, collator: Intl.Collator, times?: ReadonlyMap<string, number>): PhotoItem[] {
  const copy = [...items];
  copy.sort((a, b) => {
    let diff = 0;
    if (sortBy === 'time') {
      diff = getPhotoTimestamp(a, times) - getPhotoTimestamp(b, times);
      if (diff === 0) {
        diff = collator.compare(a.name, b.name);
      }
    } else {
      diff = collator.compare(a.name, b.name);
      if (diff === 0) {
        diff = collator.compare(a.relPath ?? a.name, b.relPath ?? b.name);
      }
    }
    return sortOrder === 'desc' ? -diff : diff;
  });
  return copy;
}

function pickCoverPhotos(items: PhotoItem[], collator: Intl.Collator, times?: ReadonlyMap<string, number>): { covers: PhotoItem[]; latestTime: number } {
  const newestFirst = sortPhotosList(items, 'time', 'desc', collator, times);
  return {
    covers: newestFirst.slice(0, 3),
    latestTime: newestFirst.length > 0 ? getPhotoTimestamp(newestFirst[0], times) : 0,
  };
}

const PhotoCard = React.memo(function PhotoCard({ photo: p, selected, isFirst, tags, onSelectPhoto, onOpenPhoto, onContextMenuPhoto }: {
  photo: PhotoItem; selected: boolean; isFirst: boolean; tags: TagDef[];
  onSelectPhoto: (id: string) => void; onOpenPhoto: (id: string) => void;
  onContextMenuPhoto: (id: string, x: number, y: number) => void;
}) {
  const t = useT();
  return (
    <div
      key={p.id}
      {...(isFirst ? guideAnchor('lib-first-card') : {})}
      className={`library-grid-card ${selected ? 'is-selected' : ''}`}
      onClick={() => onSelectPhoto(p.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelectPhoto(p.id);
        onContextMenuPhoto(p.id, e.clientX, e.clientY);
      }}
      onDoubleClick={() => onOpenPhoto(p.id)}
    >
      <div className="library-card-img-wrap">
        <ThumbImage src={p.thumbUrl ?? p.url} alt={p.name} framed />
        <span className="library-card-format">{p.meta.format}</span>
        {isPhotoDirty(p) && (
          <span className="library-card-unsaved" title={t('lib.unsavedBadge')}>
            ●
          </span>
        )}
        {!isPhotoDirty(p) && (p.history.length > 1 || p.savedEdits === true) && (
          <span className="library-card-edited" title={t('lib.editedTip')}>
            {t('common.edited')}
          </span>
        )}
      </div>
      <div className="library-card-meta">
        <div className="library-card-title" title={p.relPath ?? p.name}>
          {p.relPath ?? p.name}
        </div>
        {p.metaStatus === 'pending' ? (
          <div className="library-card-world is-pending" aria-hidden="true" />
        ) : p.metaStatus !== 'error' && p.vrc?.world ? (
          <div className="library-card-world" title={p.vrc.world}>
            {p.vrc.world}
          </div>
        ) : null}
        <div className={`library-card-sub ${p.rating ? 'has-rating' : ''}`}>
          {'★'.repeat(p.rating) || t('lib.unrated')}
          {p.flag === 'picked' && <Check size={11} className="library-card-flag is-picked" />}
          {p.flag === 'rejected' && <XCircle size={11} className="library-card-flag is-rejected" />}
        </div>
        {!!(p.tags ?? []).length && (
          <div className="library-card-tags">
            {(p.tags ?? []).map((id) => {
              const tag = tags.find((x) => x.id === id);
              return tag ? (
                <span
                  key={id}
                  className="library-card-tag"
                  style={{ ['--tag' as string]: tag.color } as React.CSSProperties}
                  title={tag.name}
                >
                  {tag.name}
                </span>
              ) : null;
            })}
          </div>
        )}
      </div>
    </div>
  );
});

export const LibraryView: React.FC<LibraryViewProps> = ({
  photos,
  currentPhotoId,
  tags,
  workspace,
  dirtyCount,
  libraryMode,
  loadState,
  onStopLoading,
  metaProgress,
  pendingInFilter: pendingInFilterProp,
  onRetryMeta,
  onSelectPhoto,
  onOpenPhoto,
  onContextMenuPhoto,
  onRefresh,
  onRevealWorkspace,
  onImport,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sortTimes = useStablePhotoTimes(photos, containerRef, workspace, libraryMode === 'vrchat');
  const t = useT();
  const locale = getLocale();
  const collator = useMemo(
    () => new Intl.Collator(LOCALE_TAG[locale] ?? undefined, { numeric: true, sensitivity: 'base' }),
    [locale],
  );
  const loading = loadState?.status === 'loading';
  const [search, setSearch] = useState('');
  const keyword = useDeferredValue(search.trim());
  const searching = keyword.length > 0;

  // Regular mode filter state
  const [selectedWorlds, setSelectedWorlds] = useState<Set<string>>(() => new Set());
  const [selectedFriends, setSelectedFriends] = useState<Set<string>>(() => new Set());

  // VRChat mode folder navigation & sorting state (defaults: World / Time Descending)
  const [vrcGroupBy, setVrcGroupBy] = useState<VrcGroupBy>('world');
  const [folderPath, setFolderPath] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortBy>('time');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

  // Collect available World & Friend filter options across loaded photos
  const { worlds: worldOptions, friends: friendOptions } = useMemo(() => photoFilterOptions(photos, collator), [photos, collator]);

  // Reset filters & folder path when workspace changes
  useEffect(() => {
    setSearch('');
    setSelectedWorlds(new Set());
    setSelectedFriends(new Set());
    setFolderPath([]);
  }, [workspace]);

  // Reset folder path when switching grouping dimension or exiting/re-entering VRChat mode
  useEffect(() => {
    setFolderPath([]);
  }, [vrcGroupBy, libraryMode]);

  // Prune only once every photo has a known result.
  useEffect(() => {
    if (photos.some(photo => photo.metaStatus !== 'ready')) return;
    const validWorlds = new Set(worldOptions.map((o) => o.name));
    setSelectedWorlds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((w) => validWorlds.has(w)));
      return next.size === prev.size ? prev : next;
    });
    const validFriends = new Set(friendOptions.map((o) => o.name));
    setSelectedFriends((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((f) => validFriends.has(f)));
      return next.size === prev.size ? prev : next;
    });
  }, [worldOptions, friendOptions, photos]);

  // Build VRChat folder maps
  const worldMap = useMemo(() => {
    const map = new Map<string, PhotoItem[]>();
    if (libraryMode !== 'vrchat' || vrcGroupBy !== 'world') return map;
    for (const p of photos) {
      if (p.metaStatus !== 'ready') continue;
      const worldName = p.vrc?.world?.trim();
      const key = worldName || UNGROUPED_KEY;
      const list = map.get(key);
      if (list) list.push(p);
      else map.set(key, [p]);
    }
    return map;
  }, [photos, libraryMode, vrcGroupBy]);

  const friendMap = useMemo(() => {
    const map = new Map<string, PhotoItem[]>();
    if (libraryMode !== 'vrchat' || vrcGroupBy !== 'friend') return map;
    for (const p of photos) {
      if (p.metaStatus !== 'ready') continue;
      const uniquePlayers = new Set<string>();
      for (const rawPlayer of p.vrc?.players ?? []) {
        const name = rawPlayer.trim();
        if (name) uniquePlayers.add(name);
      }
      if (uniquePlayers.size === 0) {
        const list = map.get(UNGROUPED_KEY);
        if (list) list.push(p);
        else map.set(UNGROUPED_KEY, [p]);
      } else {
        for (const player of uniquePlayers) {
          const list = map.get(player);
          if (list) list.push(p);
          else map.set(player, [p]);
        }
      }
    }
    return map;
  }, [photos, libraryMode, vrcGroupBy]);

  const dateGrouping = useMemo(() => {
    const years = new Map<string, Map<string, PhotoItem[]>>();
    const ungrouped: PhotoItem[] = [];
    if (libraryMode !== 'vrchat' || vrcGroupBy !== 'date') return { years, ungrouped };
    for (const p of photos) {
      const d = getPhotoVrcDate(p, sortTimes);
      if (!d) {
        ungrouped.push(p);
        continue;
      }
      const yearKey = String(d.getFullYear());
      const monthKey = String(d.getMonth() + 1).padStart(2, '0');
      let months = years.get(yearKey);
      if (!months) {
        months = new Map<string, PhotoItem[]>();
        years.set(yearKey, months);
      }
      const monthList = months.get(monthKey);
      if (monthList) monthList.push(p);
      else months.set(monthKey, [p]);
    }
    return { years, ungrouped };
  }, [photos, sortTimes, libraryMode, vrcGroupBy]);

  // Auto-heal folder path if underlying photos disappear
  useEffect(() => {
    if (libraryMode !== 'vrchat' || folderPath.length === 0) return;
    if (photos.some(photo => photo.metaStatus !== 'ready')) return;
    if (vrcGroupBy === 'date') {
      const [yearKey, monthKey] = folderPath;
      if (yearKey === UNGROUPED_KEY) {
        if (dateGrouping.ungrouped.length === 0) setFolderPath([]);
        else if (folderPath.length > 1) setFolderPath([UNGROUPED_KEY]);
        return;
      }
      const months = dateGrouping.years.get(yearKey);
      if (!months || months.size === 0) {
        setFolderPath([]);
        return;
      }
      if (monthKey && !months.get(monthKey)?.length) {
        setFolderPath([yearKey]);
      }
      return;
    }
    const targetMap = vrcGroupBy === 'world' ? worldMap : friendMap;
    if (!targetMap.has(folderPath[0])) {
      setFolderPath([]);
    } else if (folderPath.length > 1) {
      setFolderPath([folderPath[0]]);
    }
  }, [libraryMode, vrcGroupBy, folderPath, dateGrouping, worldMap, friendMap, photos]);

  // Regular mode union/OR filtering
  const activeFilterCount = selectedWorlds.size + selectedFriends.size;
  const hasStandardFilters = libraryMode === 'standard' && activeFilterCount > 0;
  const derivedMeta = useMemo<MetaProgress>(() => {
    let done = 0;
    let errors = 0;
    for (const photo of photos) {
      if (photo.metaStatus === 'error') { done += 1; errors += 1; }
      else if (photo.metaStatus === 'ready') done += 1;
    }
    return { done, total: photos.length, errors };
  }, [photos]);
  const meta = metaProgress && metaProgress.total > 0 ? metaProgress : derivedMeta;
  const derivedPending = useMemo(() => {
    const folderFiltering = libraryMode === 'vrchat' && folderPath.length > 0 && !searching;
    const metadataFiltering = hasStandardFilters || folderFiltering;
    if (!metadataFiltering && !searching) return 0;
    let count = 0;
    for (const photo of photos) {
      if (photo.metaStatus === 'ready' || (searching && photo.metaStatus !== 'pending')) continue;
      if (folderFiltering && vrcGroupBy === 'date') {
        const date = getPhotoVrcDate(photo, sortTimes);
        if (folderPath[0] === UNGROUPED_KEY ? !!date : !date || String(date.getFullYear()) !== folderPath[0] ||
            (folderPath.length > 1 && String(date.getMonth() + 1).padStart(2, '0') !== folderPath[1])) continue;
      }
      count += 1;
    }
    return count;
  }, [photos, hasStandardFilters, libraryMode, folderPath, vrcGroupBy, sortTimes, searching]);
  const pendingCount = pendingInFilterProp ?? derivedPending;
  const optionsPending = meta.total > 0 && meta.done < meta.total;
  const formatCount = (count: number) => count.toLocaleString(LOCALE_TAG[locale] ?? undefined);
  const [filterSlot, setFilterSlot] = useState<'off' | 'on' | 'out'>('off');
  const filterArmed = searching || hasStandardFilters || (libraryMode === 'vrchat' && folderPath.length > 0);
  let nextFilterSlot = filterSlot;
  if (!filterArmed) nextFilterSlot = 'off';
  else if (pendingCount > 0) nextFilterSlot = 'on';
  else if (filterSlot === 'on') nextFilterSlot = 'out';
  if (nextFilterSlot !== filterSlot) setFilterSlot(nextFilterSlot);
  useEffect(() => {
    if (filterSlot !== 'out') return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setFilterSlot((current) => current === 'out' ? 'off' : current), reduce ? 0 : 120);
    return () => window.clearTimeout(timer);
  }, [filterSlot]);
  const heldPending = useRef(pendingCount);
  if (pendingCount > 0) heldPending.current = pendingCount;
  const filterPendingText = t('lib.meta.filterPending', { count: formatCount(pendingCount) });
  const filterPendingLive = useThrottledText(filterSlot === 'on' ? filterPendingText : '');
  const metaOpen = meta.total > 0 && (meta.done < meta.total || meta.errors > 0);
  const statusState = loadState ?? (metaOpen ? { status: 'done' as const, loaded: photos.length, skipped: 0, limited: false } : null);
  const retryFailedMeta = () => {
    const rels = photos.flatMap((photo) => photo.metaStatus === 'error' && photo.relPath ? [photo.relPath] : []);
    if (onRetryMeta) onRetryMeta(rels);
    else if (rels.length) rps?.retryMeta?.(rels);
  };
  const clearFilters = () => {
    setSelectedWorlds(new Set());
    setSelectedFriends(new Set());
  };

  const keywordMatches = useMemo(() => filterPhotosByKeyword(photos, keyword, tags), [photos, keyword, tags]);
  const standardFilteredPhotos = useMemo(() => hasStandardFilters
    ? keywordMatches.filter(photo => matchesPhotoFilters(photo, selectedWorlds, selectedFriends))
    : keywordMatches, [keywordMatches, hasStandardFilters, selectedWorlds, selectedFriends]);

  // VRChat mode view resolution (folder cards vs inside-folder photos)
  const isInsideFolder =
    libraryMode === 'vrchat' &&
    (vrcGroupBy === 'date'
      ? folderPath.length === 2 || (folderPath.length === 1 && folderPath[0] === UNGROUPED_KEY)
      : folderPath.length === 1);
  const showFolders = libraryMode === 'vrchat' && !searching && !isInsideFolder;

  const currentFolderCards = useMemo<FolderCardData[]>(() => {
    if (!showFolders) return [];

    if (vrcGroupBy === 'date') {
      if (folderPath.length === 0) {
        const cards: FolderCardData[] = [];
        const sortedYears = Array.from(dateGrouping.years.keys()).sort((a, b) => Number(b) - Number(a));
        for (const yearKey of sortedYears) {
          const months = dateGrouping.years.get(yearKey)!;
          const allYearPhotos: PhotoItem[] = [];
          for (const list of months.values()) allYearPhotos.push(...list);
          const { covers, latestTime } = pickCoverPhotos(allYearPhotos, collator, sortTimes);
          cards.push({
            key: yearKey,
            title: t('lib.yearLabel', { year: yearKey }),
            subtitle: t('lib.monthCount', { months: months.size, count: allYearPhotos.length }),
            count: allYearPhotos.length,
            covers,
            latestTime,
          });
        }
        if (dateGrouping.ungrouped.length > 0) {
          const { covers, latestTime } = pickCoverPhotos(dateGrouping.ungrouped, collator, sortTimes);
          cards.push({
            key: UNGROUPED_KEY,
            title: t('lib.ungrouped'),
            subtitle: t('lib.ungroupedDesc'),
            count: dateGrouping.ungrouped.length,
            covers,
            isUngrouped: true,
            latestTime,
          });
        }
        return cards;
      }

      // Date Level 1: Month folders for selected year
      const yearKey = folderPath[0];
      const months = dateGrouping.years.get(yearKey);
      if (!months) return [];
      const sortedMonths = Array.from(months.keys()).sort((a, b) => Number(b) - Number(a));
      return sortedMonths.map((monthKey) => {
        const items = months.get(monthKey)!;
        const { covers, latestTime } = pickCoverPhotos(items, collator, sortTimes);
        return {
          key: monthKey,
          title: t('lib.monthLabel', { month: Number(monthKey) }),
          subtitle: t('lib.count', { count: items.length }),
          count: items.length,
          covers,
          latestTime,
        };
      });
    }

    // World / Friend Level 0
    const sourceMap = vrcGroupBy === 'world' ? worldMap : friendMap;
    const namedCards: FolderCardData[] = [];
    let ungroupedCard: FolderCardData | null = null;

    for (const [key, items] of sourceMap.entries()) {
      const { covers, latestTime } = pickCoverPhotos(items, collator, sortTimes);
      if (key === UNGROUPED_KEY) {
        ungroupedCard = {
          key: UNGROUPED_KEY,
          title: t('lib.ungrouped'),
          subtitle: t('lib.ungroupedDesc'),
          count: items.length,
          covers,
          isUngrouped: true,
          latestTime,
        };
      } else {
        namedCards.push({
          key,
          title: key,
          subtitle: t('lib.count', { count: items.length }),
          count: items.length,
          covers,
          latestTime,
        });
      }
    }

    namedCards.sort((a, b) => {
      if (vrcGroupBy === 'friend') {
        if (b.count !== a.count) return b.count - a.count;
      }
      if (b.latestTime !== a.latestTime) return b.latestTime - a.latestTime;
      return collator.compare(a.title, b.title);
    });

    if (ungroupedCard) namedCards.push(ungroupedCard);
    return namedCards;
  }, [showFolders, vrcGroupBy, folderPath, dateGrouping, worldMap, friendMap, collator, t, sortTimes]);

  const vrcDisplayedPhotos = useMemo(() => {
    if (libraryMode === 'vrchat' && searching) return sortPhotosList(keywordMatches, sortBy, sortOrder, collator, sortTimes);
    if (!isInsideFolder) return [];
    let raw: PhotoItem[] = [];
    if (vrcGroupBy === 'date') {
      if (folderPath[0] === UNGROUPED_KEY) {
        raw = dateGrouping.ungrouped;
      } else {
        raw = dateGrouping.years.get(folderPath[0])?.get(folderPath[1]) ?? [];
      }
    } else if (vrcGroupBy === 'world') {
      raw = worldMap.get(folderPath[0]) ?? [];
    } else {
      raw = friendMap.get(folderPath[0]) ?? [];
    }
    return sortPhotosList(raw, sortBy, sortOrder, collator, sortTimes);
  }, [libraryMode, searching, keywordMatches, isInsideFolder, vrcGroupBy, folderPath, dateGrouping, worldMap, friendMap, sortBy, sortOrder, collator, sortTimes]);

  const displayedPhotos = useDeferredValue(libraryMode === 'standard' ? standardFilteredPhotos : vrcDisplayedPhotos);
  const anchorKeys = useMemo(() => showFolders
    ? currentFolderCards.map(folder => folder.title) : displayedPhotos.map(photo => photo.relPath ?? photo.name),
    [showFolders, currentFolderCards, displayedPhotos]);
  useLayoutEffect(() => {
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, [keyword]);
  useLibraryAnchor(containerRef, anchorKeys, `${workspace}|${libraryMode}|${vrcGroupBy}|${folderPath.join('/')}|${sortBy}|${sortOrder}|${[...selectedWorlds].join()}|${[...selectedFriends].join()}|${keyword}`);
  const [gridRange, setGridRange] = useState<GridRange | null>(null);
  const visibleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVisibleSent = useRef(-Infinity);
  const latestVisible = useRef<Omit<GalleryVisible, 'generation'>>({ visible: [], prefetch: [] });
  useEffect(() => {
    if (!rps?.setVisible) return;
    const rels = (first: number, end: number) => {
      const items = showFolders ? currentFolderCards.slice(first, end).flatMap(folder => folder.covers) : displayedPhotos.slice(first, end);
      return [...new Set(items.flatMap(photo => photo.relPath ? [photo.relPath] : []))];
    };
    latestVisible.current = gridRange
      ? { visible: rels(gridRange.first, gridRange.end), prefetch: rels(gridRange.end, gridRange.overscanEnd) }
      : { visible: [], prefetch: [] };
    if (visibleTimer.current === null) {
      visibleTimer.current = setTimeout(() => {
        visibleTimer.current = null;
        lastVisibleSent.current = performance.now();
        rps?.setVisible?.({ generation: ++visibleGeneration, ...latestVisible.current });
      }, Math.max(0, 100 - (performance.now() - lastVisibleSent.current)));
    }
  }, [gridRange, displayedPhotos, currentFolderCards, showFolders, workspace]);
  useEffect(() => () => {
    if (visibleTimer.current !== null) clearTimeout(visibleTimer.current);
    visibleTimer.current = null;
    rps?.setVisible?.({ generation: ++visibleGeneration, visible: [], prefetch: [] });
  }, []);

  const rootCrumbLabel =
    vrcGroupBy === 'world' ? t('lib.allWorlds') : vrcGroupBy === 'friend' ? t('lib.allFriends') : t('lib.allDates');

  const formatCrumb1 = (key: string): string => {
    if (key === UNGROUPED_KEY) return t('lib.ungrouped');
    if (vrcGroupBy === 'date') return t('lib.yearLabel', { year: key });
    return key;
  };

  const sortTip =
    sortBy === 'time'
      ? sortOrder === 'desc'
        ? t('lib.sortTimeDescTip')
        : t('lib.sortTimeAscTip')
      : sortOrder === 'desc'
        ? t('lib.sortNameDescTip')
        : t('lib.sortNameAscTip');
  const resultCount = t('lib.filteredCount', { shown: displayedPhotos.length, total: photos.length });

  const photoActions = useRef({ onSelectPhoto, onOpenPhoto, onContextMenuPhoto });
  photoActions.current = { onSelectPhoto, onOpenPhoto, onContextMenuPhoto };
  const selectPhoto = useCallback((id: string) => photoActions.current.onSelectPhoto(id), []);
  const openPhoto = useCallback((id: string) => photoActions.current.onOpenPhoto(id), []);
  const contextPhoto = useCallback((id: string, x: number, y: number) => photoActions.current.onContextMenuPhoto(id, x, y), []);
  const firstPhotoId = displayedPhotos[0]?.id ?? null;
  const renderPhotoCard = useCallback((p: PhotoItem) => <PhotoCard key={p.id} photo={p} selected={p.id === currentPhotoId}
    isFirst={p.id === firstPhotoId} tags={tags} onSelectPhoto={selectPhoto} onOpenPhoto={openPhoto} onContextMenuPhoto={contextPhoto} />,
    [currentPhotoId, firstPhotoId, tags, selectPhoto, openPhoto, contextPhoto]);

  const renderFolderIcon = (folder: FolderCardData) => {
    if (folder.isUngrouped) return <Folder size={13} />;
    if (vrcGroupBy === 'world') return <Globe size={13} />;
    if (vrcGroupBy === 'friend') return <Users size={13} />;
    return <Calendar size={13} />;
  };

  return (
    <div ref={containerRef} className="library-grid-view" {...guideAnchor('lib-grid')}>
      <div className="library-header">
        <div className="library-heading">
          <h2>
            {t('lib.title')}
            <span className="library-count">{t('lib.count', { count: photos.length })}</span>
            {dirtyCount > 0 && <span className="library-unsaved">{t('lib.unsaved', { count: dirtyCount })}</span>}
          </h2>
          <div className="library-sub">
            {workspace && (
              <span className="library-ws-path mono" title={workspace}>
                {workspace}
              </span>
            )}
            {photos.length > 0 && <span className="library-hint">{t('lib.dblHint')}</span>}
          </div>
        </div>

        <div className="library-actions">
          <SearchField
            aria-label={t('lib.search')}
            variant="secondary"
            className="library-search"
            value={search}
            onChange={setSearch}
          >
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input ref={searchInputRef} placeholder={t('lib.searchPlaceholder')} />
              <SearchField.ClearButton aria-label={t('lib.clearSearch')} />
            </SearchField.Group>
          </SearchField>
          {libraryMode === 'vrchat' && (
            <Segmented<VrcGroupBy>
              guideId="lib-group-by"
              value={vrcGroupBy}
              onChange={setVrcGroupBy}
              ariaLabel={t('lib.groupBy')}
              size="sm"
              fullWidth={false}
              isDisabled={searching}
              options={[
                { id: 'world', label: t('lib.groupWorld') },
                { id: 'friend', label: t('lib.groupFriend') },
                { id: 'date', label: t('lib.groupDate') },
              ]}
            />
          )}

          {libraryMode === 'standard' && (
            <Dropdown>
              <Button
                {...guideAnchor('lib-filter')}
                size="sm"
                variant={activeFilterCount > 0 ? 'primary' : 'secondary'}
                className="lib-filter-trigger"
                aria-label={t('lib.filterTip')}
              >
                <Filter size={14} />
                <span>{t('lib.filter')}</span>
                {activeFilterCount > 0 && <span className="lib-filter-count">{activeFilterCount}</span>}
              </Button>
              <Dropdown.Popover placement="bottom end" className="lib-filter-popover">
                <Dropdown.Menu
                  aria-label={t('lib.filter')}
                  onAction={(key) => {
                    if (key === 'clear') clearFilters();
                  }}
                >
                  <Dropdown.SubmenuTrigger>
                    <Dropdown.Item id="submenu-world" textValue={t('lib.filterWorld')}>
                      <Globe size={14} className="lib-menu-icon" />
                      <Label className="lib-submenu-item-label">
                        <span className="lib-submenu-title">
                          <span>{t('lib.filterWorld')}</span>
                          {optionsPending && <span className="lib-meta-options-pending">{t('lib.meta.optionsPending')}</span>}
                        </span>
                        {selectedWorlds.size > 0 && (
                          <span className="lib-submenu-selected-count">{selectedWorlds.size}</span>
                        )}
                      </Label>
                      <Dropdown.SubmenuIndicator />
                    </Dropdown.Item>
                    <Dropdown.Popover placement="left top" className="lib-filter-submenu-popover">
                      <Dropdown.Menu
                        aria-label={t('lib.filterWorld')}
                        selectionMode={worldOptions.length > 0 ? 'multiple' : 'none'}
                        shouldCloseOnSelect={false}
                        selectedKeys={selectedWorlds}
                        onSelectionChange={(keys) => {
                          if (keys === 'all') return;
                          setSelectedWorlds(new Set(Array.from(keys, String)));
                        }}
                      >
                        {worldOptions.length === 0 ? (
                          <Dropdown.Item id="empty-world" isDisabled textValue={t('lib.noWorldMeta')}>
                            <Label>{t('lib.noWorldMeta')}</Label>
                          </Dropdown.Item>
                        ) : (
                          worldOptions.map((opt) => (
                            <Dropdown.Item key={opt.name} id={opt.name} textValue={opt.name}>
                              <Dropdown.ItemIndicator type="checkmark" />
                              <Label className="lib-menu-option-label" title={opt.name}>
                                <span className="lib-menu-option-name">{opt.name}</span>
                                <span className="lib-menu-option-count">{opt.count}</span>
                              </Label>
                            </Dropdown.Item>
                          ))
                        )}
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown.SubmenuTrigger>

                  <Dropdown.SubmenuTrigger>
                    <Dropdown.Item id="submenu-friend" textValue={t('lib.filterFriend')}>
                      <Users size={14} className="lib-menu-icon" />
                      <Label className="lib-submenu-item-label">
                        <span className="lib-submenu-title">
                          <span>{t('lib.filterFriend')}</span>
                          {optionsPending && <span className="lib-meta-options-pending">{t('lib.meta.optionsPending')}</span>}
                        </span>
                        {selectedFriends.size > 0 && (
                          <span className="lib-submenu-selected-count">{selectedFriends.size}</span>
                        )}
                      </Label>
                      <Dropdown.SubmenuIndicator />
                    </Dropdown.Item>
                    <Dropdown.Popover placement="left top" className="lib-filter-submenu-popover">
                      <Dropdown.Menu
                        aria-label={t('lib.filterFriend')}
                        selectionMode={friendOptions.length > 0 ? 'multiple' : 'none'}
                        shouldCloseOnSelect={false}
                        selectedKeys={selectedFriends}
                        onSelectionChange={(keys) => {
                          if (keys === 'all') return;
                          setSelectedFriends(new Set(Array.from(keys, String)));
                        }}
                      >
                        {friendOptions.length === 0 ? (
                          <Dropdown.Item id="empty-friend" isDisabled textValue={t('lib.noFriendMeta')}>
                            <Label>{t('lib.noFriendMeta')}</Label>
                          </Dropdown.Item>
                        ) : (
                          friendOptions.map((opt) => (
                            <Dropdown.Item key={opt.name} id={opt.name} textValue={opt.name}>
                              <Dropdown.ItemIndicator type="checkmark" />
                              <Label className="lib-menu-option-label" title={opt.name}>
                                <span className="lib-menu-option-name">{opt.name}</span>
                                <span className="lib-menu-option-count">{opt.count}</span>
                              </Label>
                            </Dropdown.Item>
                          ))
                        )}
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown.SubmenuTrigger>

                  {activeFilterCount > 0 && <Separator />}
                  {activeFilterCount > 0 && (
                    <Dropdown.Item id="clear" textValue={t('lib.clearFilter')} className="lib-menu-clear">
                      <RotateCcw size={14} className="lib-menu-icon" />
                      <Label>{t('lib.clearFilter')}</Label>
                    </Dropdown.Item>
                  )}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}

          {rps && workspace && (
            <>
              <Tip tip={t('lib.refreshTip')}>
                <Button {...guideAnchor('lib-refresh')} size="sm" variant="secondary" onPress={onRefresh} isDisabled={loading}>
                  <RefreshCw size={14} /> {t('lib.refresh')}
                </Button>
              </Tip>
              <Button size="sm" variant="secondary" onPress={onRevealWorkspace}>
                <FolderOpen size={14} /> {t('lib.openFolder')}
              </Button>
            </>
          )}
          <Button size="sm" variant="primary" onPress={onImport}>
            <ImagePlus size={14} /> {t('top.import')}
          </Button>
        </div>
      </div>

      {statusState && photos.length > 0 && <LibraryLoadStatus state={statusState} centered={false} onStop={onStopLoading} onRetry={onRefresh} meta={meta} onRetryMeta={retryFailedMeta} />}

      {libraryMode === 'standard' && searching && !hasStandardFilters && (
        <p className="library-search-summary library-filter-stat" role="status">{resultCount}</p>
      )}
      {hasStandardFilters && (
        <div className="library-active-filters">
          <span className="library-filter-stat" role="status">{resultCount}</span>
          <div className="library-filter-chips">
            {Array.from(selectedWorlds).map((world) => (
              <Chip key={`w:${world}`} size="sm" variant="soft" color="accent" className="library-filter-chip">
                <Globe size={11} />
                <span className="library-filter-chip-label" title={world}>
                  {world}
                </span>
                <button
                  type="button"
                  className="library-filter-chip-remove"
                  aria-label={`${t('lib.clearFilter')}: ${world}`}
                  onClick={() =>
                    setSelectedWorlds((prev) => {
                      const next = new Set(prev);
                      next.delete(world);
                      return next;
                    })
                  }
                >
                  <X size={11} />
                </button>
              </Chip>
            ))}
            {Array.from(selectedFriends).map((friend) => (
              <Chip key={`f:${friend}`} size="sm" variant="soft" color="accent" className="library-filter-chip">
                <Users size={11} />
                <span className="library-filter-chip-label" title={friend}>
                  {friend}
                </span>
                <button
                  type="button"
                  className="library-filter-chip-remove"
                  aria-label={`${t('lib.clearFilter')}: ${friend}`}
                  onClick={() =>
                    setSelectedFriends((prev) => {
                      const next = new Set(prev);
                      next.delete(friend);
                      return next;
                    })
                  }
                >
                  <X size={11} />
                </button>
              </Chip>
            ))}
          </div>
          <Button size="sm" variant="ghost" className="library-filter-clear-btn" onPress={clearFilters}>
            <RotateCcw size={12} /> {t('lib.clearFilter')}
          </Button>
        </div>
      )}

      {libraryMode === 'vrchat' && photos.length > 0 && (
        <div className="library-vrc-toolbar">
          {searching ? (
            <span className="library-filter-stat" role="status">{resultCount}</span>
          ) : (
            <div className="library-breadcrumbs-wrap" {...guideAnchor('lib-breadcrumbs')}>
              {folderPath.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  isIconOnly
                  className="library-back-btn"
                  aria-label={folderPath.length === 2 ? formatCrumb1(folderPath[0]) : rootCrumbLabel}
                  onPress={() => setFolderPath((prev) => prev.slice(0, -1))}
                >
                  <ArrowLeft size={14} />
                </Button>
              )}
              <Breadcrumbs separator={<ChevronRight size={13} />}>
                <Breadcrumbs.Item onPress={() => setFolderPath([])}>{rootCrumbLabel}</Breadcrumbs.Item>
                {folderPath.length >= 1 && (
                  <Breadcrumbs.Item onPress={() => setFolderPath([folderPath[0]])}>
                    {formatCrumb1(folderPath[0])}
                  </Breadcrumbs.Item>
                )}
                {folderPath.length >= 2 && (
                  <Breadcrumbs.Item>{t('lib.monthLabel', { month: Number(folderPath[1]) })}</Breadcrumbs.Item>
                )}
              </Breadcrumbs>
            </div>
          )}

          <div className="library-sort-controls" {...guideAnchor('lib-sort')}>
            {!showFolders ? (
              <>
                {!searching && <span className="library-folder-photo-count">{t('lib.count', { count: vrcDisplayedPhotos.length })}</span>}
                <Segmented<SortBy>
                  value={sortBy}
                  onChange={setSortBy}
                  ariaLabel={t('lib.sortBy')}
                  size="sm"
                  fullWidth={false}
                  className="lib-sort-seg"
                  options={[
                    { id: 'time', label: t('lib.sortTime') },
                    { id: 'name', label: t('lib.sortName') },
                  ]}
                />
                <Tip tip={sortTip}>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="lib-sort-order-btn"
                    aria-label={sortTip}
                    onPress={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                  >
                    {sortOrder === 'desc' ? <ArrowDownWideNarrow size={14} /> : <ArrowUpNarrowWide size={14} />}
                    <span>{sortOrder === 'desc' ? t('lib.sortDesc') : t('lib.sortAsc')}</span>
                  </Button>
                </Tip>
              </>
            ) : (
              <span className="library-folder-photo-count">
                {t('lib.folderCount', { count: currentFolderCards.length })}
              </span>
            )}
          </div>
        </div>
      )}

      {(filterSlot === 'on' || filterSlot === 'out') && (
        <div className="library-meta-filter-slot">
          <p className={`library-meta-filter-pending${filterSlot === 'out' ? ' is-fading' : ''}`} aria-hidden="true">
            {t('lib.meta.filterPending', { count: formatCount(filterSlot === 'out' ? heldPending.current : pendingCount) })}
          </p>
          <span className="library-sr-only" role="status" aria-live="polite">{filterPendingLive}</span>
        </div>
      )}

      {/* Body */}
      {photos.length === 0 && loadState ? (
        <LibraryLoadStatus state={loadState} centered onStop={onStopLoading} onRetry={onRefresh} meta={meta} onRetryMeta={retryFailedMeta} />
      ) : photos.length === 0 ? (
        <div className="library-empty">
          <ImagePlus size={36} />
          <p>{rps ? t('lib.emptyDesktop') : t('lib.emptyWeb')}</p>
        </div>
      ) : searching && displayedPhotos.length === 0 && !loading && pendingCount === 0 && filterSlot === 'off' ? (
        <div className="library-empty">
          <Search size={34} />
          <p>{t('lib.noSearchMatch')}</p>
          <Button size="sm" variant="secondary" onPress={() => { setSearch(''); searchInputRef.current?.focus(); }}>
            {t('lib.clearSearch')}
          </Button>
        </div>
      ) : !searching && hasStandardFilters && standardFilteredPhotos.length === 0 && pendingCount === 0 && filterSlot === 'off' ? (
        <div className="library-empty">
          <Filter size={34} />
          <p>{t('lib.noFilterMatch')}</p>
          <Button size="sm" variant="secondary" onPress={clearFilters}>
            <RotateCcw size={14} /> {t('lib.clearFilter')}
          </Button>
        </div>
      ) : showFolders ? (
        <VirtualGrid items={currentFolderCards} minWidth={220} imageRatio={4 / 3} onRangeChange={setGridRange} renderItem={(folder) => (
            <button
              key={folder.key}
              type="button"
              className={`library-folder-card ${folder.isUngrouped ? 'is-ungrouped' : ''}`}
              onClick={() => setFolderPath((prev) => [...prev, folder.key])}
            >
              <div className={`library-folder-cover is-count-${Math.min(folder.covers.length, 3)}`}>
                {folder.covers.map((c, idx) => (
                  <div key={c.id} className={`library-folder-cover-slot slot-${idx}`}>
                    <ThumbImage src={c.thumbUrl ?? c.url} alt="" />
                  </div>
                ))}
                <span className="library-folder-badge">{renderFolderIcon(folder)}</span>
                <span className="library-folder-count-badge">{folder.count}</span>
              </div>
              <div className="library-folder-meta">
                <div className="library-folder-title" title={folder.title}>
                  {folder.title}
                </div>
                <div className="library-folder-sub">{folder.subtitle}</div>
              </div>
            </button>
          )} />
      ) : (
        <VirtualGrid items={displayedPhotos} renderItem={renderPhotoCard} onRangeChange={setGridRange} />
      )}
    </div>
  );
};
