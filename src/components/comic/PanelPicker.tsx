import { useRef, useState } from 'react';
import { Button, Modal } from '@heroui/react';
import { ImagePlus, Loader2 } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { PanelImage } from '../../comic/types';
import { loadPhotoSource, loadImageElement } from '../../engine/imageLoader';
import { saveComicImage } from '../../comic/storage';
import { useT } from '../../i18n';
import { VirtualGrid } from '../VirtualGrid';

export const COMIC_PHOTO_DRAG = 'application/x-rps-comic-photo';

/** Decode a selected original (including RAW embedded preview) before assigning cover geometry. */
export async function panelImageFromPhoto(photo: PhotoItem): Promise<PanelImage> {
  const image = await loadPhotoSource(photo.url, photo.name);
  return { photoId: photo.id, src: photo.url, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, scale: 1, offset: { x: 0, y: 0 }, rotation: 0, flipX: false };
}

/** Store uploads by stable blob key, so project restoration does not depend on object URLs. */
export async function panelImageFromFile(file: File): Promise<PanelImage> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Unsupported image');
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(url), src = await saveComicImage(file);
    return { photoId: null, src, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, scale: 1, offset: { x: 0, y: 0 }, rotation: 0, flipX: false };
  } finally { URL.revokeObjectURL(url); }
}

export interface PanelPickerProps { open: boolean; photos: PhotoItem[]; onClose: () => void; onSelect: (image: PanelImage) => void; onDragPhoto?: (photo: PhotoItem) => void }

/** Virtualized single-choice photo picker. Selection assigns immediately and closes the modal. */
export function PanelPicker({ open, photos, onClose, onSelect, onDragPhoto }: PanelPickerProps) {
  const t = useT(), upload = useRef<HTMLInputElement>(null), busyRef = useRef(false);
  const [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null);
  const choose = async (load: () => Promise<PanelImage>) => {
    if (busyRef.current) return; busyRef.current = true; setLoading(true); setError(null);
    try { const image = await load(); onSelect(image); onClose(); }
    catch { setError(t('comic.imageError')); }
    finally { busyRef.current = false; setLoading(false); }
  };
  const renderPhoto = (photo: PhotoItem) => <div draggable={!loading} onDragStart={event => { event.dataTransfer.setData(COMIC_PHOTO_DRAG, photo.id); event.dataTransfer.effectAllowed = 'copy'; onDragPhoto?.(photo); }}><Button className="comic-picker-photo" variant="ghost" aria-label={photo.name} isDisabled={loading} onPress={() => { void choose(() => panelImageFromPhoto(photo)); }}>
    <img loading="lazy" src={photo.thumbUrl || photo.url} alt="" draggable={false} /><span>{photo.name}</span>
  </Button></div>;
  return <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={value => { if (!value && !loading) onClose(); }}>
    <Modal.Container size="lg" scroll="inside"><Modal.Dialog className="rps-modal comic-picker">
      <Modal.CloseTrigger isDisabled={loading} /><Modal.Header><Modal.Heading>{t('comic.pickImage')}</Modal.Heading></Modal.Header>
      <Modal.Body>
        <Button variant="secondary" onPress={() => upload.current?.click()} isDisabled={loading}><ImagePlus size={16} />{t('comic.upload')}</Button>
        <input ref={upload} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void choose(() => panelImageFromFile(file)); }} />
        {loading && <p className="comic-status" role="status"><Loader2 size={16} className="spin" />{t('comic.loading')}</p>}
        {error && <p className="comic-error" role="alert">{error}</p>}
        {!photos.length ? <div className="comic-empty"><ImagePlus size={36} /><p>{t('comic.emptyLibrary')}</p></div>
          : <div className="comic-picker-scroll library-grid-view">{photos.length > 500 ? <VirtualGrid items={photos} renderItem={renderPhoto} minWidth={150} rowExtra={58} /> : <div className="comic-picker-grid">{photos.map(photo => <div key={photo.id}>{renderPhoto(photo)}</div>)}</div>}</div>}
      </Modal.Body>
    </Modal.Dialog></Modal.Container>
  </Modal.Backdrop>;
}
