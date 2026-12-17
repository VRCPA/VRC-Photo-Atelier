import { useEffect, useRef, useState } from 'react';
import type { PhotoItem } from '../../types/editor';
import type { PanelImage } from '../../comic/types';
import { loadImageElement } from '../../engine/imageLoader';
import { loadEditedPhoto } from '../../pipeline/editedPhoto';
import { isComicFileName } from '../../comic/photoReferences';
import { beginComicImageAttachment, saveComicImage } from '../../comic/storage';
import { useT } from '../../i18n';
import { LibraryPhotoPickerModal } from '../LibraryPhotoPickerModal';

export const COMIC_PHOTO_DRAG = 'application/x-vrcpa-comic-photo';

/** Link the library photo and use its developed crop for the initial cover geometry. */
export async function panelImageFromPhoto(photo: PhotoItem): Promise<PanelImage> {
  const { size } = await loadEditedPhoto(photo);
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

export interface PanelPickerProps {
  open: boolean;
  photos: PhotoItem[];
  onClose: () => void;
  onSelect: (image: PanelImage) => void;
  onDragPhoto?: (photo: PhotoItem) => void;
}

/** Single-choice comic panel photo picker built on the shared LibraryPhotoPickerModal. */
export function PanelPicker({ open, photos, onClose, onSelect, onDragPhoto }: PanelPickerProps) {
  const t = useT();
  const busyRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const choose = async (load: () => Promise<PanelImage>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    const finishAttachment = beginComicImageAttachment();
    try {
      const image = await load();
      onSelect(image);
      onClose();
    } catch {
      setError(t('comic.imageError'));
    } finally {
      finishAttachment();
      busyRef.current = false;
      setLoading(false);
    }
  };

  return (
    <LibraryPhotoPickerModal
      open={open}
      photos={photos}
      title={t('comic.pickImage')}
      loading={loading}
      error={error}
      dragMimeType={COMIC_PHOTO_DRAG}
      onDragPhoto={onDragPhoto}
      onSelectPhoto={photo => { void choose(() => panelImageFromPhoto(photo)); }}
      onUploadFile={file => { void choose(() => panelImageFromFile(file)); }}
      onClose={onClose}
    />
  );
}
