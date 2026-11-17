import { VirtualGrid } from './VirtualGrid';
import React, { useEffect, useMemo, useState } from 'react';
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
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { Breadcrumbs, Button, Chip, Dropdown, Label, Separator } from '@heroui/react';
import type { PhotoItem, TagDef } from '../types/editor';
import type { LibraryMode } from '../settings/settings';
import { isPhotoDirty, rps } from '../workspace/workspace';
import { getLocale, LOCALE_TAG, useT } from '../i18n';
import { Segmented, Tip } from './ui';
import { LibraryLoadStatus } from './LibraryLoadStatus';
import type { WorkspaceLoadState } from '../workspace/bridge';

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
  onStopLoading?: () => void;
  onSelectPhoto: (id: string) => void;
  onOpenPhoto: (id: string) => void;
  onContextMenuPhoto: (id: string, x: number, y: number) => void;
  onRefresh: () => void;
  onRevealWorkspace: () => void;
  onImport: () => void;
}

interface FilterOption {
  name: string;
  count: number;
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
 * Parse VRChat capture date strictly from `photo.vrc.takenAt`.
 * Does NOT fall back to filesystem `mtime`, so photos lacking capture metadata
 * are grouped cleanly into "Ungrouped".
 */
function getPhotoVrcDate(photo: PhotoItem): Date | null {
  const raw = photo.vrc?.takenAt;
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) return null;
  const date = new Date(parsed);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Resolve sortable timestamp (VRChat capture time when present, else file mtime).
 */
function getPhotoTimestamp(photo: PhotoItem): number {
  const vrcDate = getPhotoVrcDate(photo);
  if (vrcDate) return vrcDate.getTime();
  return typeof photo.mtime === 'number' && Number.isFinite(photo.mtime) ? photo.mtime : 0;
}

function sortPhotosList(items: PhotoItem[], sortBy: SortBy, sortOrder: SortOrder, collator: Intl.Collator): PhotoItem[] {
  const copy = [...items];
  copy.sort((a, b) => {
    let diff = 0;
    if (sortBy === 'time') {
      diff = getPhotoTimestamp(a) - getPhotoTimestamp(b);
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

function pickCoverPhotos(items: PhotoItem[], collator: Intl.Collator): { covers: PhotoItem[]; latestTime: number } {
  const newestFirst = sortPhotosList(items, 'time', 'desc', collator);
  return {
    covers: newestFirst.slice(0, 3),
    latestTime: newestFirst.length > 0 ? getPhotoTimestamp(newestFirst[0]) : 0,
  };
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  photos,
  currentPhotoId,
  tags,
  workspace,
  dirtyCount,
  libraryMode,
  loadState,
  onStopLoading,
  onSelectPhoto,
  onOpenPhoto,
  onContextMenuPhoto,
  onRefresh,
  onRevealWorkspace,
  onImport,
}) => {
  const t = useT();
  const locale = getLocale();
  const collator = useMemo(
    () => new Intl.Collator(LOCALE_TAG[locale] ?? undefined, { numeric: true, sensitivity: 'base' }),
    [locale],
  );
  const loading = loadState?.status === 'loading';

  // Regular mode filter state
  const [selectedWorlds, setSelectedWorlds] = useState<Set<string>>(() => new Set());
  const [selectedFriends, setSelectedFriends] = useState<Set<string>>(() => new Set());

  // VRChat mode folder navigation & sorting state (defaults: World / Time Descending)
  const [vrcGroupBy, setVrcGroupBy] = useState<VrcGroupBy>('world');
  const [folderPath, setFolderPath] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortBy>('time');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

  // Collect available World & Friend filter options across loaded photos
  const { worldOptions, friendOptions } = useMemo(() => {
    const worldCounts = new Map<string, number>();
    const friendCounts = new Map<string, number>();
    for (const p of photos) {
      const worldName = p.vrc?.world?.trim();
      if (worldName) {
        worldCounts.set(worldName, (worldCounts.get(worldName) ?? 0) + 1);
      }
      const players = p.vrc?.players;
      if (players?.length) {
        const seenInPhoto = new Set<string>();
        for (const rawPlayer of players) {
          const playerName = rawPlayer.trim();
          if (playerName && !seenInPhoto.has(playerName)) {
            seenInPhoto.add(playerName);
            friendCounts.set(playerName, (friendCounts.get(playerName) ?? 0) + 1);
          }
        }
      }
    }
    const worlds: FilterOption[] = Array.from(worldCounts, ([name, count]) => ({ name, count })).sort((a, b) =>
      collator.compare(a.name, b.name),
    );
    const friends: FilterOption[] = Array.from(friendCounts, ([name, count]) => ({ name, count })).sort((a, b) =>
      collator.compare(a.name, b.name),
    );
    return { worldOptions: worlds, friendOptions: friends };
  }, [photos, collator]);

  // Reset filters & folder path when workspace changes
  useEffect(() => {
    setSelectedWorlds(new Set());
    setSelectedFriends(new Set());
    setFolderPath([]);
  }, [workspace]);

  // Reset folder path when switching grouping dimension or exiting/re-entering VRChat mode
  useEffect(() => {
    setFolderPath([]);
  }, [vrcGroupBy, libraryMode]);

  // Prune stale selected filter keys if photos refresh and remove old entries
  useEffect(() => {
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
  }, [worldOptions, friendOptions]);

  // Build VRChat folder maps
  const worldMap = useMemo(() => {
    const map = new Map<string, PhotoItem[]>();
    for (const p of photos) {
      const worldName = p.vrc?.world?.trim();
      const key = worldName || UNGROUPED_KEY;
      const list = map.get(key);
      if (list) list.push(p);
      else map.set(key, [p]);
    }
    return map;
  }, [photos]);

  const friendMap = useMemo(() => {
    const map = new Map<string, PhotoItem[]>();
    for (const p of photos) {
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
  }, [photos]);

  const dateGrouping = useMemo(() => {
    const years = new Map<string, Map<string, PhotoItem[]>>();
    const ungrouped: PhotoItem[] = [];
    for (const p of photos) {
      const d = getPhotoVrcDate(p);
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
  }, [photos]);

  // Auto-heal folder path if underlying photos disappear
  useEffect(() => {
    if (libraryMode !== 'vrchat' || folderPath.length === 0) return;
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
  }, [libraryMode, vrcGroupBy, folderPath, dateGrouping, worldMap, friendMap]);

  // Regular mode union/OR filtering
  const activeFilterCount = selectedWorlds.size + selectedFriends.size;
  const clearFilters = () => {
    setSelectedWorlds(new Set());
    setSelectedFriends(new Set());
  };

  const standardFilteredPhotos = useMemo(() => {
    if (activeFilterCount === 0) return photos;
    return photos.filter((p) => {
      const worldName = p.vrc?.world?.trim();
      if (worldName && selectedWorlds.has(worldName)) return true;
      const players = p.vrc?.players;
      if (players?.some((raw) => selectedFriends.has(raw.trim()))) return true;
      return false;
    });
  }, [photos, activeFilterCount, selectedWorlds, selectedFriends]);

  // VRChat mode view resolution (folder cards vs inside-folder photos)
  const isInsideFolder =
    libraryMode === 'vrchat' &&
    (vrcGroupBy === 'date'
      ? folderPath.length === 2 || (folderPath.length === 1 && folderPath[0] === UNGROUPED_KEY)
      : folderPath.length === 1);

  const currentFolderCards = useMemo<FolderCardData[]>(() => {
    if (libraryMode !== 'vrchat' || isInsideFolder) return [];

    if (vrcGroupBy === 'date') {
      if (folderPath.length === 0) {
        const cards: FolderCardData[] = [];
        const sortedYears = Array.from(dateGrouping.years.keys()).sort((a, b) => Number(b) - Number(a));
        for (const yearKey of sortedYears) {
          const months = dateGrouping.years.get(yearKey)!;
          const allYearPhotos: PhotoItem[] = [];
          for (const list of months.values()) allYearPhotos.push(...list);
          const { covers, latestTime } = pickCoverPhotos(allYearPhotos, collator);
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
          const { covers, latestTime } = pickCoverPhotos(dateGrouping.ungrouped, collator);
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
        const { covers, latestTime } = pickCoverPhotos(items, collator);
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
      const { covers, latestTime } = pickCoverPhotos(items, collator);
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
  }, [libraryMode, isInsideFolder, vrcGroupBy, folderPath, dateGrouping, worldMap, friendMap, collator, t]);

  const activeFolderPhotos = useMemo(() => {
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
    return sortPhotosList(raw, sortBy, sortOrder, collator);
  }, [isInsideFolder, vrcGroupBy, folderPath, dateGrouping, worldMap, friendMap, sortBy, sortOrder, collator]);

  const displayedPhotos = libraryMode === 'standard' ? standardFilteredPhotos : activeFolderPhotos;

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

  const renderPhotoCard = (p: PhotoItem) => (
    <div
      key={p.id}
      className={`library-grid-card ${p.id === currentPhotoId ? 'is-selected' : ''}`}
      onClick={() => onSelectPhoto(p.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelectPhoto(p.id);
        onContextMenuPhoto(p.id, e.clientX, e.clientY);
      }}
      onDoubleClick={() => onOpenPhoto(p.id)}
    >
      <div className="library-card-img-wrap">
        <img src={p.thumbUrl ?? p.url} alt={p.name} loading="lazy" decoding="async" />
        <span className="library-card-format">{p.meta.format}</span>
        {isPhotoDirty(p) && (
          <span className="library-card-unsaved" title={t('lib.unsavedBadge')}>
            ●
          </span>
        )}
        {!isPhotoDirty(p) && p.history.length > 1 && (
          <span className="library-card-edited" title={t('lib.editedTip')}>
            {t('common.edited')}
          </span>
        )}
      </div>
      <div className="library-card-meta">
        <div className="library-card-title" title={p.relPath ?? p.name}>
          {p.relPath ?? p.name}
        </div>
        {p.vrc?.world && (
          <div className="library-card-world" title={p.vrc.world}>
            {p.vrc.world}
          </div>
        )}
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

  const renderFolderIcon = (folder: FolderCardData) => {
    if (folder.isUngrouped) return <Folder size={13} />;
    if (vrcGroupBy === 'world') return <Globe size={13} />;
    if (vrcGroupBy === 'friend') return <Users size={13} />;
    return <Calendar size={13} />;
  };

  return (
    <div className="library-grid-view">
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
          {libraryMode === 'vrchat' && (
            <Segmented<VrcGroupBy>
              value={vrcGroupBy}
              onChange={setVrcGroupBy}
              ariaLabel={t('lib.groupBy')}
              size="sm"
              fullWidth={false}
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
                        <span>{t('lib.filterWorld')}</span>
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
                        <span>{t('lib.filterFriend')}</span>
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
                <Button size="sm" variant="secondary" onPress={onRefresh} isDisabled={loading}>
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

      {loadState && photos.length > 0 && <LibraryLoadStatus state={loadState} centered={false} onStop={onStopLoading} onRetry={onRefresh} />}

      {/* Regular mode active filter chips */}
      {libraryMode === 'standard' && activeFilterCount > 0 && (
        <div className="library-active-filters">
          <span className="library-filter-stat">
            {t('lib.filteredCount', { shown: standardFilteredPhotos.length, total: photos.length })}
          </span>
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

      {/* VRChat mode breadcrumb & in-folder sort toolbar */}
      {libraryMode === 'vrchat' && photos.length > 0 && (
        <div className="library-vrc-toolbar">
          <div className="library-breadcrumbs-wrap">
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

          <div className="library-sort-controls">
            {isInsideFolder ? (
              <>
                <span className="library-folder-photo-count">{t('lib.count', { count: activeFolderPhotos.length })}</span>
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

      {/* Body */}
      {photos.length === 0 && loadState ? (
        <LibraryLoadStatus state={loadState} centered onStop={onStopLoading} onRetry={onRefresh} />
      ) : photos.length === 0 ? (
        <div className="library-empty">
          <ImagePlus size={36} />
          <p>{rps ? t('lib.emptyDesktop') : t('lib.emptyWeb')}</p>
        </div>
      ) : libraryMode === 'standard' && standardFilteredPhotos.length === 0 ? (
        <div className="library-empty">
          <Filter size={34} />
          <p>{t('lib.noFilterMatch')}</p>
          <Button size="sm" variant="secondary" onPress={clearFilters}>
            <RotateCcw size={14} /> {t('lib.clearFilter')}
          </Button>
        </div>
      ) : libraryMode === 'vrchat' && !isInsideFolder ? (
        <VirtualGrid items={currentFolderCards} minWidth={220} imageRatio={4 / 3} renderItem={(folder) => (
            <button
              key={folder.key}
              type="button"
              className={`library-folder-card ${folder.isUngrouped ? 'is-ungrouped' : ''}`}
              onClick={() => setFolderPath((prev) => [...prev, folder.key])}
            >
              <div className={`library-folder-cover is-count-${Math.min(folder.covers.length, 3)}`}>
                {folder.covers.map((c, idx) => (
                  <div key={c.id} className={`library-folder-cover-slot slot-${idx}`}>
                    <img src={c.thumbUrl ?? c.url} alt="" loading="lazy" decoding="async" />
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
        <VirtualGrid items={displayedPhotos} renderItem={renderPhotoCard} />
      )}
    </div>
  );
};
