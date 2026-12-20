import React from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@heroui/react';
import { Check, ClipboardPaste, Copy, Flag, FolderPlus, Star, Tag, XCircle } from 'lucide-react';
import { ColorLabel, PhotoItem, TagDef } from '../types/editor';
import { isPhotoDirty } from '../workspace/workspace';
import { Tip } from './ui';
import { DictKey, useT } from '../i18n';
import { guideAnchor } from '../guide/anchors';
import { usePhoto, type PhotoStore } from '../state/photoStore';

interface FilmstripProps {
  photoStore: PhotoStore;
  catalogVersion: number;
  currentPhotoId: string;
  onSelectPhoto: (id: string) => void;
  onUpdatePhotoMeta: (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>) => void;
  /** 右键照片：打开标记菜单 */
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  tags: TagDef[];
  tagFilter: string | 'all';
  onChangeTagFilter: (id: string | 'all') => void;
  minRatingFilter: number;
  onChangeRatingFilter: (r: number) => void;
  flagFilter: 'all' | 'picked' | 'rejected';
  onChangeFlagFilter: (f: 'all' | 'picked' | 'rejected') => void;
  colorFilter: ColorLabel | 'all';
  onChangeColorFilter: (c: ColorLabel | 'all') => void;
  onCopySettings: () => void;
  onPasteSettings: () => void;
  hasCopiedSettings: boolean;
  onImportClick: () => void;
  hasPhoto?: boolean;
}

export const COLOR_LABELS: Array<{ key: Exclude<ColorLabel, 'none'>; hex: string; label: DictKey }> = [
  { key: 'red', hex: '#ef4444', label: 'label.red' },
  { key: 'yellow', hex: '#eab308', label: 'label.yellow' },
  { key: 'green', hex: '#22c55e', label: 'label.green' },
  { key: 'blue', hex: '#3b82f6', label: 'label.blue' },
  { key: 'purple', hex: '#a855f7', label: 'label.purple' },
];

/** Only visible badges subscribe to edit/history changes, independently of filtering. */
const FilmstripEditBadge: React.FC<{ photoStore: PhotoStore; id: string }> = ({ photoStore, id }) => {
  const photo = usePhoto(photoStore, id);
  const t = useT();
  if (!photo) return null;
  if (isPhotoDirty(photo)) return <span className="film-badge is-unsaved" role="img" aria-label={t('strip.unsavedTip')}>●</span>;
  return photo.historyIndex > 0 || photo.savedEdits === true ? <span className="film-badge" role="img" aria-label={t('strip.editedTip')}>±</span> : null;
};

export const Filmstrip: React.FC<FilmstripProps> = React.memo(({
  photoStore,
  catalogVersion,
  currentPhotoId,
  onSelectPhoto,
  onUpdatePhotoMeta,
  onContextMenu,
  tags,
  tagFilter,
  onChangeTagFilter,
  minRatingFilter,
  onChangeRatingFilter,
  flagFilter,
  onChangeFlagFilter,
  colorFilter,
  onChangeColorFilter,
  onCopySettings,
  onPasteSettings,
  hasCopiedSettings,
  onImportClick,
  hasPhoto = true,
}) => {
  const t = useT();
  const filteredPhotos = React.useMemo(() => photoStore.get().filter((p) => {
    if ((minRatingFilter > 0 || flagFilter !== 'all' || colorFilter !== 'all' || tagFilter !== 'all') && p.metaStatus !== 'ready') return false;
    if (p.rating < minRatingFilter) return false;
    if (flagFilter !== 'all' && p.flag !== flagFilter) return false;
    if (colorFilter !== 'all' && p.colorLabel !== colorFilter) return false;
    if (tagFilter !== 'all' && !(p.tags ?? []).includes(tagFilter)) return false;
    return true;
  }), [photoStore, catalogVersion, minRatingFilter, flagFilter, colorFilter, tagFilter]);
  const stripRef = React.useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = React.useState({ left: 0, width: 1000 });
  React.useLayoutEffect(() => {
    const el = stripRef.current!;
    const update = () => {
      if (el.clientWidth <= 0) return;
      setViewport((prev) => (prev.left === el.scrollLeft && prev.width === el.clientWidth ? prev : { left: el.scrollLeft, width: el.clientWidth }));
    };
    const onWheel = (event: WheelEvent) => {
      // Keep horizontal trackpad gestures native; map vertical mouse wheels to the strip.
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientWidth : 1;
      const before = el.scrollLeft;
      el.scrollLeft += event.deltaY * unit;
      if (el.scrollLeft !== before) event.preventDefault();
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    update();
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', update);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);
  const lastScrolledKeyRef = React.useRef('');
  const scrollTargetKey = `${currentPhotoId}|${minRatingFilter}|${flagFilter}|${colorFilter}|${tagFilter}`;
  React.useEffect(() => {
    if (lastScrolledKeyRef.current === scrollTargetKey) return;
    const el = stripRef.current;
    if (!el || el.clientWidth <= 0) return;
    const index = filteredPhotos.findIndex(p => p.id === currentPhotoId);
    if (index < 0) return;
    lastScrolledKeyRef.current = scrollTargetKey;
    const left = index * 122;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + 112 > el.scrollLeft + el.clientWidth) el.scrollLeft = left + 112 - el.clientWidth;
  }, [scrollTargetKey, currentPhotoId, filteredPhotos, viewport.width]);
  const start = Math.min(Math.max(0, filteredPhotos.length - 1), Math.max(0, Math.floor(viewport.left / 122) - 2));
  const end = Math.min(filteredPhotos.length, start + Math.ceil(viewport.width / 122) + 5);
  const [tagMenuOpen, setTagMenuOpen] = React.useState(false);
  const [tagMenuAt, setTagMenuAt] = React.useState<{ left: number; bottom: number } | null>(null);
  const tagBtnRef = React.useRef<HTMLButtonElement>(null);
  const tagPopRef = React.useRef<HTMLDivElement>(null);
  const updateTagMenuPos = React.useCallback(() => {
    const r = tagBtnRef.current?.getBoundingClientRect();
    if (!r) return;
    setTagMenuAt({
      left: Math.max(8, Math.min(r.left, window.innerWidth - 176)),
      bottom: Math.max(8, window.innerHeight - r.top + 6),
    });
  }, []);
  const closeTagMenu = React.useCallback((restoreFocus = false) => {
    setTagMenuOpen(false);
    if (restoreFocus) tagBtnRef.current?.focus();
  }, []);
  const openTagMenu = () => {
    if (tagMenuOpen) {
      closeTagMenu(false);
      return;
    }
    updateTagMenuPos();
    setTagMenuOpen(true);
  };
  React.useEffect(() => {
    if (!tagMenuOpen) return;
    const first = tagPopRef.current?.querySelector<HTMLButtonElement>('button');
    first?.focus();
    const close = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (tagPopRef.current?.contains(target) || tagBtnRef.current?.contains(target))) return;
      closeTagMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeTagMenu(true);
      }
    };
    const onResize = () => updateTagMenuPos();
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [tagMenuOpen, closeTagMenu, updateTagMenuPos]);

  const hasActiveFilter = flagFilter !== 'all' || minRatingFilter > 0 || tagFilter !== 'all' || colorFilter !== 'all';
  const clearStripFilters = () => {
    onChangeFlagFilter('all');
    onChangeRatingFilter(0);
    onChangeTagFilter('all');
    onChangeColorFilter('all');
  };

  return (
    <footer className="filmstrip" {...guideAnchor('strip')}>
      <div className="filmstrip-toolbar">
        <div className="filmstrip-tools" {...guideAnchor('strip-copy-paste')}>
          <Tip tip={t('strip.importTip')} placement="top">
            <Button size="sm" variant="secondary" onPress={onImportClick}>
              <FolderPlus size={14} />
              {t('strip.import')}
            </Button>
          </Tip>
          <span className="toolbar-sep" />
          <Tip tip={t('strip.copyTip')} placement="top">
            <Button size="sm" variant="ghost" isDisabled={!hasPhoto} onPress={onCopySettings}>
              <Copy size={13} />
              {t('strip.copy')}
            </Button>
          </Tip>
          <Tip tip={t('strip.pasteTip')} placement="top">
            <Button size="sm" variant="ghost" isDisabled={!hasPhoto || !hasCopiedSettings} onPress={onPasteSettings}>
              <ClipboardPaste size={13} />
              {t('strip.paste')}
            </Button>
          </Tip>
        </div>

        <div className="filmstrip-filters" role="group" aria-label={t('strip.filter')} {...guideAnchor('strip-filters')}>
          <span className="filter-label">{t('strip.filter')}</span>
          <div className="filter-pills">
            <button
              type="button"
              className={`filter-pill ${flagFilter === 'all' ? 'is-active' : ''}`}
              aria-pressed={flagFilter === 'all'}
              onClick={() => onChangeFlagFilter('all')}
            >
              {t('strip.all')}
            </button>
            <button
              type="button"
              className={`filter-pill ${flagFilter === 'picked' ? 'is-active' : ''}`}
              aria-pressed={flagFilter === 'picked'}
              onClick={() => onChangeFlagFilter(flagFilter === 'picked' ? 'all' : 'picked')}
              title={t('strip.pickedTip')}
            >
              <Flag size={11} /> {t('strip.picked')}
            </button>
            <button
              type="button"
              className={`filter-pill ${flagFilter === 'rejected' ? 'is-active' : ''}`}
              aria-pressed={flagFilter === 'rejected'}
              onClick={() => onChangeFlagFilter(flagFilter === 'rejected' ? 'all' : 'rejected')}
              title={t('strip.rejectedTip')}
            >
              <XCircle size={11} /> {t('strip.rejected')}
            </button>
          </div>

          <div className="star-filter" title={t('strip.starTip')}>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                aria-label={`≥ ${star} ★`}
                aria-pressed={minRatingFilter >= star}
                className={`star-btn ${minRatingFilter >= star ? 'is-lit' : ''}`}
                onClick={() => onChangeRatingFilter(minRatingFilter === star ? 0 : star)}
              >
                <Star size={13} fill={minRatingFilter >= star ? 'currentColor' : 'none'} />
              </button>
            ))}
          </div>

          <div className="tag-filter">
            <button
              ref={tagBtnRef}
              type="button"
              className={`filter-pill ${tagFilter !== 'all' ? 'is-active' : ''}`}
              aria-pressed={tagFilter !== 'all'}
              aria-haspopup="listbox"
              aria-expanded={tagMenuOpen}
              title={t('strip.tagFilter')}
              onClick={openTagMenu}
            >
              <Tag size={11} />
              {tagFilter === 'all' ? t('strip.tagFilter') : tags.find((x) => x.id === tagFilter)?.name ?? t('strip.tagFilter')}
            </button>
            {tagMenuOpen &&
              tagMenuAt &&
              createPortal(
              <div
                ref={tagPopRef}
                className="tag-filter-pop"
                role="listbox"
                aria-label={t('strip.tagFilter')}
                style={{ left: tagMenuAt.left, bottom: tagMenuAt.bottom }}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={tagFilter === 'all'}
                  className={`tag-filter-option ${tagFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => {
                    onChangeTagFilter('all');
                    closeTagMenu(true);
                  }}
                >
                  {t('strip.anyTag')}
                </button>
                {tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    role="option"
                    aria-selected={tagFilter === tag.id}
                    className={`tag-filter-option ${tagFilter === tag.id ? 'is-active' : ''}`}
                    onClick={() => {
                      onChangeTagFilter(tag.id);
                      closeTagMenu(true);
                    }}
                  >
                    <span className="ctx-tag-dot" style={{ backgroundColor: `color-mix(in srgb, ${tag.color} 70%, transparent)` }} />
                    {tag.name}
                  </button>
                ))}
                {!tags.length && <span className="tag-filter-empty">{t('ctx.noTags')}</span>}
              </div>,
                document.body
              )}
          </div>

          <div className="color-filter">
            {COLOR_LABELS.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={colorFilter === c.key}
                aria-label={t('strip.labelFilter', { label: t(c.label) })}
                className={`color-dot-btn ${colorFilter === c.key ? 'is-active' : ''}`}
                style={{ backgroundColor: c.hex }}
                title={t('strip.labelFilter', { label: t(c.label) })}
                onClick={() => onChangeColorFilter(colorFilter === c.key ? 'all' : c.key)}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="filmstrip-scroll" ref={stripRef} {...guideAnchor('strip-photos')}>
        {photoStore.get().length > 0 && filteredPhotos.length === 0 && hasActiveFilter ? (
          <div className="filmstrip-empty-filter" role="status">
            <span>{t('strip.noMatches')}</span>
            <Button size="sm" variant="secondary" onPress={clearStripFilters}>
              {t('strip.clearFilters')}
            </Button>
          </div>
        ) : (
        <div style={{ position: 'relative', flexShrink: 0, width: Math.max(0, filteredPhotos.length * 122 - 10), height: 110 }}>
        {filteredPhotos.slice(start, end).map((photo, offset) => {
          const idx = start + offset;
          const isCurrent = photo.id === currentPhotoId;
          const labelMeta = COLOR_LABELS.find((c) => c.key === photo.colorLabel);
          return (
            <div
              key={photo.id}
              tabIndex={0}
              role="button"
              aria-pressed={isCurrent}
              aria-label={photo.name}
              style={{ position: 'absolute', left: idx * 122, top: 0 }}
              className={`film-card ${isCurrent ? 'is-current' : ''} ${photo.flag === 'rejected' ? 'is-rejected' : ''}`}
              onClick={() => onSelectPhoto(photo.id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectPhoto(photo.id);
                } else if (e.key === 'ArrowRight' && idx + 1 < filteredPhotos.length) {
                  e.preventDefault();
                  onSelectPhoto(filteredPhotos[idx + 1].id);
                } else if (e.key === 'ArrowLeft' && idx > 0) {
                  e.preventDefault();
                  onSelectPhoto(filteredPhotos[idx - 1].id);
                }
              }}
              onContextMenu={(e) => onContextMenu(e, photo.id)}
            >
              <div className="film-thumb">
                <img src={photo.thumbUrl ?? photo.url} alt={photo.name} loading="lazy" decoding="async" />
                <span className="film-index">{idx + 1}</span>
                {labelMeta && <span className="film-color-tag" style={{ backgroundColor: labelMeta.hex }} />}
                {!!(photo.tags ?? []).length && (
                  <div className="film-tags">
                    {(photo.tags ?? []).map((id) => {
                      const tag = tags.find((x) => x.id === id);
                      return tag ? (
                        <span
                          key={id}
                          className="film-tag"
                          style={{ backgroundColor: `color-mix(in srgb, ${tag.color} 70%, transparent)` }}
                          title={tag.name}
                        />
                      ) : null;
                    })}
                  </div>
                )}
                <FilmstripEditBadge photoStore={photoStore} id={photo.id} />
              </div>
              <div className="film-meta" onClick={(e) => e.stopPropagation()}>
                <div className="film-stars">
                  {[1, 2, 3, 4, 5].map((st) => (
                    <button
                      key={st}
                      type="button"
                      aria-label={`${st} ★`}
                      className={`thumb-star ${photo.rating >= st ? 'is-lit' : ''}`}
                      onClick={() => onUpdatePhotoMeta(photo.id, { rating: photo.rating === st ? 0 : st })}
                    >
                      <Star size={10} fill={photo.rating >= st ? 'currentColor' : 'none'} />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`thumb-flag-btn ${photo.flag === 'picked' ? 'is-picked' : ''}`}
                  title={t('strip.pickTip')}
                  aria-label={t('strip.pickTip')}
                  aria-pressed={photo.flag === 'picked'}
                  onClick={() => onUpdatePhotoMeta(photo.id, { flag: photo.flag === 'picked' ? 'none' : 'picked' })}
                >
                  <Check size={11} />
                </button>
              </div>
              <div className="film-filename" title={photo.name}>
                {photo.name}
              </div>
            </div>
          );
        })}
        </div>
        )}
      </div>
    </footer>
  );
});
