import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal } from '@heroui/react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Check,
  Filter,
  ImagePlus,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { PhotoItem } from '../types/editor';
import { getLocale, LOCALE_TAG, useT } from '../i18n';
import { photoFilterOptions, queryPhotos, type PhotoSortBy, type PhotoSortOrder } from '../workspace/photoQuery';
import { ActivePhotoFilterChips, PhotoFilterDropdown } from './PhotoFilterControls';
import { Segmented, Tip } from './ui';
import { VirtualGrid } from './VirtualGrid';

export interface LibraryPhotoPickerModalProps {
  open: boolean;
  photos: PhotoItem[];
  title?: string;
  currentId?: string | null;
  multiple?: boolean;
  confirmLabel?: (count: number) => string;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
  onSelectPhoto?: (photo: PhotoItem) => void;
  onSelectMany?: (photoIds: string[]) => void;
  onUploadFile?: (file: File) => void;
  dragMimeType?: string;
  onDragPhoto?: (photo: PhotoItem) => void;
}

/** Shared HeroUI virtualized library photo picker used by Comic panels, Personal cards, and Memory borders. */
export function LibraryPhotoPickerModal({
  open,
  photos,
  title,
  currentId = null,
  multiple = false,
  confirmLabel,
  loading = false,
  error = null,
  onClose,
  onSelectPhoto,
  onSelectMany,
  onUploadFile,
  dragMimeType,
  onDragPhoto,
}: LibraryPhotoPickerModalProps) {
  const t = useT();
  const uploadRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [worlds, setWorlds] = useState<Set<string>>(() => new Set());
  const [friends, setFriends] = useState<Set<string>>(() => new Set());
  const [sortBy, setSortBy] = useState<PhotoSortBy>('time');
  const [sortOrder, setSortOrder] = useState<PhotoSortOrder>('desc');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setText('');
    setWorlds(new Set());
    setFriends(new Set());
    if (multiple) setSelectedIds([]);
  }, [open, multiple]);

  const collator = useMemo(
    () => new Intl.Collator(LOCALE_TAG[getLocale()] ?? undefined, { numeric: true, sensitivity: 'base' }),
    [open],
  );
  const { worlds: worldOptions, friends: friendOptions } = useMemo(
    () => (open ? photoFilterOptions(photos, collator) : { worlds: [], friends: [] }),
    [open, photos, collator],
  );

  useEffect(() => {
    if (!open) return;
    if (photos.some(photo => photo.metaStatus === 'pending')) return;
    const validWorlds = new Set(worldOptions.map(option => option.name));
    const validFriends = new Set(friendOptions.map(option => option.name));
    setWorlds(prev => (prev.size === 0 || [...prev].every(name => validWorlds.has(name))
      ? prev
      : new Set([...prev].filter(name => validWorlds.has(name)))));
    setFriends(prev => (prev.size === 0 || [...prev].every(name => validFriends.has(name))
      ? prev
      : new Set([...prev].filter(name => validFriends.has(name)))));
  }, [open, worldOptions, friendOptions, photos]);

  const visible = useMemo(
    () => (open ? queryPhotos(photos, { text, worlds, friends, sortBy, sortOrder }, collator) : []),
    [open, photos, text, worlds, friends, sortBy, sortOrder, collator],
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const toggleSelected = (photoId: string) => {
    setSelectedIds(prev => (prev.includes(photoId) ? prev.filter(id => id !== photoId) : [...prev, photoId]));
  };

  const activeFilterCount = worlds.size + friends.size;
  const filtering = activeFilterCount > 0 || text.trim().length > 0;
  const hasPendingMeta = photos.some(photo => photo.metaStatus === 'pending');
  const pendingInFilter = filtering ? photos.filter(photo => photo.metaStatus === 'pending').length : 0;
  const clearFilters = () => {
    setText('');
    setWorlds(new Set());
    setFriends(new Set());
  };
  const sortTip = t(
    sortBy === 'time'
      ? (sortOrder === 'desc' ? 'lib.sortTimeDescTip' : 'lib.sortTimeAscTip')
      : (sortOrder === 'desc' ? 'lib.sortNameDescTip' : 'lib.sortNameAscTip'),
  );

  const renderPhoto = (photo: PhotoItem) => {
    const meta = [photo.vrc?.world, photo.vrc?.author].map(value => value?.trim()).filter(Boolean).join(' · ');
    const isChecked = multiple && selectedSet.has(photo.id);
    const isCurrent = !multiple && photo.id === currentId;
    const tile = (
      <Button
        className="comic-picker-photo"
        variant="ghost"
        data-current={isCurrent || undefined}
        data-checked={isChecked || undefined}
        aria-pressed={multiple ? isChecked : undefined}
        aria-label={meta ? `${photo.name}, ${meta}` : photo.name}
        isDisabled={loading}
        onPress={() => {
          if (multiple) toggleSelected(photo.id);
          else onSelectPhoto?.(photo);
        }}
      >
        <div className="comic-picker-thumb">
          <img loading="lazy" decoding="async" src={photo.thumbUrl || photo.url} alt="" draggable={false} />
          {multiple && (
            <span className="comic-picker-check" aria-hidden>
              {isChecked && <Check size={12} strokeWidth={2.75} />}
            </span>
          )}
        </div>
        <span className="comic-picker-name">{photo.name}</span>
        {meta && <span className="comic-picker-meta">{meta}</span>}
      </Button>
    );

    if (dragMimeType) {
      return (
        <div
          draggable={!loading}
          onDragStart={event => {
            event.dataTransfer.setData(dragMimeType, photo.id);
            event.dataTransfer.effectAllowed = 'copy';
            onDragPhoto?.(photo);
          }}
        >
          {tile}
        </div>
      );
    }
    return tile;
  };

  return (
    <Modal.Backdrop variant="blur" isOpen={open} isDismissable={!loading} isKeyboardDismissDisabled={loading} onOpenChange={value => { if (!value && !loading) onClose(); }}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className="vrcpa-modal comic-picker">
          <Modal.CloseTrigger isDisabled={loading} />
          <Modal.Header>
            <Modal.Heading>{title ?? t('comic.pickImage')}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <div className="comic-picker-tools">
              <input
                className="comic-field comic-picker-search"
                value={text}
                placeholder={t('comic.searchPhoto')}
                aria-label={t('comic.searchPhoto')}
                onChange={event => setText(event.target.value)}
              />
              <PhotoFilterDropdown
                worldOptions={worldOptions}
                friendOptions={friendOptions}
                selectedWorlds={worlds}
                selectedFriends={friends}
                onWorldsChange={setWorlds}
                onFriendsChange={setFriends}
                onClear={clearFilters}
                optionsPending={hasPendingMeta}
              />
              <Segmented<PhotoSortBy>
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
                  onPress={() => setSortOrder(order => (order === 'desc' ? 'asc' : 'desc'))}
                >
                  {sortOrder === 'desc' ? <ArrowDownWideNarrow size={14} /> : <ArrowUpNarrowWide size={14} />}
                  <span>{sortOrder === 'desc' ? t('lib.sortDesc') : t('lib.sortAsc')}</span>
                </Button>
              </Tip>
              {onUploadFile && (
                <Button size="sm" variant="secondary" onPress={() => uploadRef.current?.click()} isDisabled={loading}>
                  <ImagePlus size={16} />{t('comic.upload')}
                </Button>
              )}
            </div>
            {onUploadFile && (
              <input
                ref={uploadRef}
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) onUploadFile(file);
                }}
              />
            )}
            {filtering && (
              <ActivePhotoFilterChips
                className="comic-picker-filters"
                stat={t('lib.filteredCount', { shown: visible.length, total: photos.length })}
                keyword={text}
                selectedWorlds={worlds}
                selectedFriends={friends}
                onClearKeyword={() => setText('')}
                onRemoveWorld={world => setWorlds(prev => { const next = new Set(prev); next.delete(world); return next; })}
                onRemoveFriend={friend => setFriends(prev => { const next = new Set(prev); next.delete(friend); return next; })}
                onClearAll={clearFilters}
              />
            )}
            {loading && <p className="comic-status" role="status"><Loader2 size={16} className="spin" />{t('comic.loading')}</p>}
            {error && <p className="comic-error" role="alert">{error}</p>}
            {!photos.length ? (
              <div className="comic-empty">
                <ImagePlus size={36} />
                <p>{t('comic.emptyLibrary')}</p>
              </div>
            ) : !visible.length && pendingInFilter > 0 ? (
              <div className="comic-empty">
                <Loader2 size={28} className="spin" />
                <p>{t('lib.meta.filterPending', { count: pendingInFilter.toLocaleString(LOCALE_TAG[getLocale()] ?? undefined) })}</p>
              </div>
            ) : !visible.length && !pendingInFilter ? (
              <div className="comic-empty">
                <Filter size={36} />
                <p>{t('lib.noFilterMatch')}</p>
                <Button size="sm" variant="secondary" onPress={clearFilters}>
                  <RotateCcw size={14} />{t('lib.clearFilter')}
                </Button>
              </div>
            ) : (
              <div className="comic-picker-scroll library-grid-view">
                {visible.length > 500 ? (
                  <VirtualGrid items={visible} getKey={photo => photo.id} renderItem={renderPhoto} minWidth={150} rowExtra={74} />
                ) : (
                  <div className="comic-picker-grid">
                    {visible.map(photo => <div key={photo.id}>{renderPhoto(photo)}</div>)}
                  </div>
                )}
              </div>
            )}
          </Modal.Body>
          {multiple && (
            <Modal.Footer className="comic-picker-footer">
              <span className="comic-picker-footer-count">{t('border.batch.selected', { n: selectedIds.length })}</span>
              <div className="comic-picker-footer-actions">
                <Button variant="secondary" isDisabled={loading} onPress={onClose}>{t('common.cancel')}</Button>
                <Button
                  variant="primary"
                  isDisabled={loading || selectedIds.length === 0}
                  onPress={() => {
                    onSelectMany?.(selectedIds);
                    onClose();
                  }}
                >
                  {confirmLabel ? confirmLabel(selectedIds.length) : t('border.batch.exportBtn', { n: selectedIds.length })}
                </Button>
              </div>
            </Modal.Footer>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
