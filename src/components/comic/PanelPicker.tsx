import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Chip, Dropdown, Label, Modal, Separator } from '@heroui/react';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Filter, Globe, ImagePlus, Loader2, RotateCcw, Users, X } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { PanelImage } from '../../comic/types';
import { loadImageElement } from '../../engine/imageLoader';
import { loadComicPhoto } from '../../comic/editedPhoto';
import { isComicFileName } from '../../comic/photoReferences';
import { beginComicImageAttachment, saveComicImage } from '../../comic/storage';
import { getLocale, LOCALE_TAG, useT } from '../../i18n';
import { photoFilterOptions, queryPhotos, type PhotoSortBy, type PhotoSortOrder } from '../../workspace/photoQuery';
import { Segmented, Tip } from '../ui';
import { VirtualGrid } from '../VirtualGrid';

export const COMIC_PHOTO_DRAG = 'application/x-rps-comic-photo';

/** Link the library photo and use its developed crop for the initial cover geometry. */
export async function panelImageFromPhoto(photo: PhotoItem): Promise<PanelImage> {
  const { size } = await loadComicPhoto(photo);
  return { photoId: photo.id, src: photo.url, fileName: isComicFileName(photo.name) ? photo.name : undefined, naturalWidth: size.w, naturalHeight: size.h, scale: 1, offset: { x: 0, y: 0 }, rotation: 0, flipX: false };
}

/** Store uploads by stable blob key, so project restoration does not depend on object URLs. */
export async function panelImageFromFile(file: File, maxPixels = Infinity): Promise<PanelImage> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Unsupported image');
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(url);
    if (image.naturalWidth * image.naturalHeight > maxPixels) throw new Error('Image exceeds the supported pixel limit');
    const src = await saveComicImage(file);
    return { photoId: null, src, fileName: isComicFileName(file.name) ? file.name : undefined, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, scale: 1, offset: { x: 0, y: 0 }, rotation: 0, flipX: false };
  } finally { URL.revokeObjectURL(url); }
}

export interface PanelPickerProps { open: boolean; photos: PhotoItem[]; onClose: () => void; onSelect: (image: PanelImage) => void; onDragPhoto?: (photo: PhotoItem) => void }

/** Virtualized single-choice photo picker. Selection assigns immediately and closes the modal. */
export function PanelPicker({ open, photos, onClose, onSelect, onDragPhoto }: PanelPickerProps) {
  const t = useT(), upload = useRef<HTMLInputElement>(null), busyRef = useRef(false);
  const [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [worlds, setWorlds] = useState<Set<string>>(() => new Set());
  const [friends, setFriends] = useState<Set<string>>(() => new Set());
  const [sortBy, setSortBy] = useState<PhotoSortBy>('time');
  const [sortOrder, setSortOrder] = useState<PhotoSortOrder>('desc');
  const collator = useMemo(() => new Intl.Collator(LOCALE_TAG[getLocale()] ?? undefined, { numeric: true, sensitivity: 'base' }), [open]);
  const { worlds: worldOptions, friends: friendOptions } = useMemo(() => open ? photoFilterOptions(photos, collator) : { worlds: [], friends: [] }, [open, photos, collator]);
  useEffect(() => {
    if (!open) return;
    if (photos.some(photo => photo.metaStatus !== 'ready')) return;
    const validWorlds = new Set(worldOptions.map(option => option.name));
    const validFriends = new Set(friendOptions.map(option => option.name));
    setWorlds(prev => prev.size === 0 || [...prev].every(name => validWorlds.has(name)) ? prev : new Set([...prev].filter(name => validWorlds.has(name))));
    setFriends(prev => prev.size === 0 || [...prev].every(name => validFriends.has(name)) ? prev : new Set([...prev].filter(name => validFriends.has(name))));
  }, [open, worldOptions, friendOptions, photos]);
  const visible = useMemo(() => open ? queryPhotos(photos, { text, worlds, friends, sortBy, sortOrder }, collator) : [], [open, photos, text, worlds, friends, sortBy, sortOrder, collator]);
  const activeFilterCount = worlds.size + friends.size;
  const filtering = activeFilterCount > 0 || text.trim().length > 0;
  const pendingInFilter = filtering ? photos.filter(photo => photo.metaStatus !== 'ready').length : 0;
  const clearFilters = () => { setText(''); setWorlds(new Set()); setFriends(new Set()); };
  const sortTip = t(sortBy === 'time' ? (sortOrder === 'desc' ? 'lib.sortTimeDescTip' : 'lib.sortTimeAscTip') : (sortOrder === 'desc' ? 'lib.sortNameDescTip' : 'lib.sortNameAscTip'));
  const choose = async (load: () => Promise<PanelImage>) => {
    if (busyRef.current) return; busyRef.current = true; setLoading(true); setError(null);
    const finishAttachment = beginComicImageAttachment();
    try { const image = await load(); onSelect(image); onClose(); }
    catch { setError(t('comic.imageError')); }
    finally { finishAttachment(); busyRef.current = false; setLoading(false); }
  };
  const renderPhoto = (photo: PhotoItem) => {
    const meta = [photo.vrc?.world, photo.vrc?.author].map(value => value?.trim()).filter(Boolean).join(' · ');
    return <div draggable={!loading} onDragStart={event => { event.dataTransfer.setData(COMIC_PHOTO_DRAG, photo.id); event.dataTransfer.effectAllowed = 'copy'; onDragPhoto?.(photo); }}><Button className="comic-picker-photo" variant="ghost" aria-label={meta ? `${photo.name}, ${meta}` : photo.name} isDisabled={loading} onPress={() => { void choose(() => panelImageFromPhoto(photo)); }}>
      <img loading="lazy" src={photo.thumbUrl || photo.url} alt="" draggable={false} /><span>{photo.name}</span>{meta && <span className="comic-picker-meta">{meta}</span>}
    </Button></div>;
  };
  return <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={value => { if (!value && !loading) onClose(); }}>
    <Modal.Container size="lg" scroll="inside"><Modal.Dialog className="rps-modal comic-picker">
      <Modal.CloseTrigger isDisabled={loading} /><Modal.Header><Modal.Heading>{t('comic.pickImage')}</Modal.Heading></Modal.Header>
      <Modal.Body>
        <div className="comic-picker-tools">
          <input className="comic-field comic-picker-search" value={text} placeholder={t('comic.searchPhoto')} aria-label={t('comic.searchPhoto')} onChange={event => setText(event.target.value)} />
          <Dropdown>
            <Button size="sm" variant={activeFilterCount > 0 ? 'primary' : 'secondary'} className="lib-filter-trigger" aria-label={t('lib.filterTip')}>
              <Filter size={14} /><span>{t('lib.filter')}</span>{activeFilterCount > 0 && <span className="lib-filter-count">{activeFilterCount}</span>}
            </Button>
            <Dropdown.Popover placement="bottom end" className="lib-filter-popover">
              <Dropdown.Menu aria-label={t('lib.filter')} onAction={key => { if (key === 'clear') clearFilters(); }}>
                <Dropdown.SubmenuTrigger>
                  <Dropdown.Item id="submenu-world" textValue={t('lib.filterWorld')}>
                    <Globe size={14} className="lib-menu-icon" />
                    <Label className="lib-submenu-item-label"><span>{t('lib.filterWorld')}</span>{worlds.size > 0 && <span className="lib-submenu-selected-count">{worlds.size}</span>}</Label>
                    <Dropdown.SubmenuIndicator />
                  </Dropdown.Item>
                  <Dropdown.Popover placement="left top" className="lib-filter-submenu-popover">
                    <Dropdown.Menu aria-label={t('lib.filterWorld')} selectionMode={worldOptions.length > 0 ? 'multiple' : 'none'} shouldCloseOnSelect={false} selectedKeys={worlds} onSelectionChange={keys => { if (keys !== 'all') setWorlds(new Set(Array.from(keys, String))); }}>
                      {worldOptions.length === 0 ? <Dropdown.Item id="empty-world" isDisabled textValue={t('lib.noWorldMeta')}><Label>{t('lib.noWorldMeta')}</Label></Dropdown.Item>
                        : worldOptions.map(opt => <Dropdown.Item key={opt.name} id={opt.name} textValue={opt.name}><Dropdown.ItemIndicator type="checkmark" /><Label className="lib-menu-option-label" title={opt.name}><span className="lib-menu-option-name">{opt.name}</span><span className="lib-menu-option-count">{opt.count}</span></Label></Dropdown.Item>)}
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown.SubmenuTrigger>
                <Dropdown.SubmenuTrigger>
                  <Dropdown.Item id="submenu-friend" textValue={t('lib.filterFriend')}>
                    <Users size={14} className="lib-menu-icon" />
                    <Label className="lib-submenu-item-label"><span>{t('lib.filterFriend')}</span>{friends.size > 0 && <span className="lib-submenu-selected-count">{friends.size}</span>}</Label>
                    <Dropdown.SubmenuIndicator />
                  </Dropdown.Item>
                  <Dropdown.Popover placement="left top" className="lib-filter-submenu-popover">
                    <Dropdown.Menu aria-label={t('lib.filterFriend')} selectionMode={friendOptions.length > 0 ? 'multiple' : 'none'} shouldCloseOnSelect={false} selectedKeys={friends} onSelectionChange={keys => { if (keys !== 'all') setFriends(new Set(Array.from(keys, String))); }}>
                      {friendOptions.length === 0 ? <Dropdown.Item id="empty-friend" isDisabled textValue={t('lib.noFriendMeta')}><Label>{t('lib.noFriendMeta')}</Label></Dropdown.Item>
                        : friendOptions.map(opt => <Dropdown.Item key={opt.name} id={opt.name} textValue={opt.name}><Dropdown.ItemIndicator type="checkmark" /><Label className="lib-menu-option-label" title={opt.name}><span className="lib-menu-option-name">{opt.name}</span><span className="lib-menu-option-count">{opt.count}</span></Label></Dropdown.Item>)}
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown.SubmenuTrigger>
                {activeFilterCount > 0 && <Separator />}
                {activeFilterCount > 0 && <Dropdown.Item id="clear" textValue={t('lib.clearFilter')} className="lib-menu-clear"><RotateCcw size={14} className="lib-menu-icon" /><Label>{t('lib.clearFilter')}</Label></Dropdown.Item>}
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
          <Segmented<PhotoSortBy> value={sortBy} onChange={setSortBy} ariaLabel={t('lib.sortBy')} size="sm" fullWidth={false} className="lib-sort-seg" options={[{ id: 'time', label: t('lib.sortTime') }, { id: 'name', label: t('lib.sortName') }]} />
          <Tip tip={sortTip}><Button size="sm" variant="secondary" className="lib-sort-order-btn" aria-label={sortTip} onPress={() => setSortOrder(order => order === 'desc' ? 'asc' : 'desc')}>{sortOrder === 'desc' ? <ArrowDownWideNarrow size={14} /> : <ArrowUpNarrowWide size={14} />}<span>{sortOrder === 'desc' ? t('lib.sortDesc') : t('lib.sortAsc')}</span></Button></Tip>
          <Button size="sm" variant="secondary" onPress={() => upload.current?.click()} isDisabled={loading}><ImagePlus size={16} />{t('comic.upload')}</Button>
        </div>
        <input ref={upload} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void choose(() => panelImageFromFile(file)); }} />
        {filtering && <div className="library-active-filters comic-picker-filters">
          <span className="library-filter-stat">{t('lib.filteredCount', { shown: visible.length, total: photos.length })}</span>
          {text.trim() && <Chip size="sm" variant="soft" color="accent" className="library-filter-chip"><span className="library-filter-chip-label" title={text.trim()}>{text.trim()}</span><button type="button" className="library-filter-chip-remove" aria-label={t('lib.clearFilter')} onClick={() => setText('')}><X size={11} /></button></Chip>}
          {[...worlds].map(world => <Chip key={`w:${world}`} size="sm" variant="soft" color="accent" className="library-filter-chip"><Globe size={11} /><span className="library-filter-chip-label" title={world}>{world}</span><button type="button" className="library-filter-chip-remove" aria-label={`${t('lib.clearFilter')}: ${world}`} onClick={() => setWorlds(prev => { const next = new Set(prev); next.delete(world); return next; })}><X size={11} /></button></Chip>)}
          {[...friends].map(friend => <Chip key={`f:${friend}`} size="sm" variant="soft" color="accent" className="library-filter-chip"><Users size={11} /><span className="library-filter-chip-label" title={friend}>{friend}</span><button type="button" className="library-filter-chip-remove" aria-label={`${t('lib.clearFilter')}: ${friend}`} onClick={() => setFriends(prev => { const next = new Set(prev); next.delete(friend); return next; })}><X size={11} /></button></Chip>)}
          <Button size="sm" variant="ghost" className="library-filter-clear-btn" onPress={clearFilters}><RotateCcw size={12} />{t('lib.clearFilter')}</Button>
        </div>}
        {loading && <p className="comic-status" role="status"><Loader2 size={16} className="spin" />{t('comic.loading')}</p>}
        {error && <p className="comic-error" role="alert">{error}</p>}
        {!photos.length ? <div className="comic-empty"><ImagePlus size={36} /><p>{t('comic.emptyLibrary')}</p></div>
          : !visible.length && !pendingInFilter ? <div className="comic-empty"><Filter size={36} /><p>{t('lib.noFilterMatch')}</p><Button size="sm" variant="secondary" onPress={clearFilters}><RotateCcw size={14} />{t('lib.clearFilter')}</Button></div>
          : <div className="comic-picker-scroll library-grid-view">{visible.length > 500 ? <VirtualGrid items={visible} renderItem={renderPhoto} minWidth={150} rowExtra={74} /> : <div className="comic-picker-grid">{visible.map(photo => <div key={photo.id}>{renderPhoto(photo)}</div>)}</div>}</div>}
      </Modal.Body>
    </Modal.Dialog></Modal.Container>
  </Modal.Backdrop>;
}
