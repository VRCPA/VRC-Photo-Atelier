import { MEDIA_SCHEME } from '../constants/brand';
import type { PhotoItem } from '../types/editor';
import type { PanelImage } from './types';

const FILE_REFERENCE_PREFIX = 'comic-file:';
export const createComicFileReferenceKey = () => FILE_REFERENCE_PREFIX + crypto.randomUUID();
export const isComicFileReference = (image: PanelImage) => image.photoId === null && image.src.startsWith(FILE_REFERENCE_PREFIX);
export const usesComicLibraryPhoto = (image: PanelImage) => image.photoId !== null || isComicFileReference(image);

export const isComicFileName = (name: unknown): name is string =>
  typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' && !/[/\\\x00]/.test(name);

/** Older library panels only stored a source URL and photo ID. */
export function comicFileReferenceName(image: PanelImage, photo?: PhotoItem): string | undefined {
  if (isComicFileName(photo?.name)) return photo.name;
  if (isComicFileName(image.fileName)) return image.fileName;
  if (!image.src.startsWith(`${MEDIA_SCHEME}://ws/`)) return undefined;
  try {
    const name = decodeURIComponent(new URL(image.src).pathname.split('/').at(-1) ?? '');
    return isComicFileName(name) ? name : undefined;
  } catch { return undefined; }
}

const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

/** Match a project reference only when the current catalog has one matching basename. */
export function comicPhotoLookup(photos: readonly PhotoItem[]) {
  const ids = new Map(photos.map(photo => [photo.id, photo]));
  let names: Map<string, PhotoItem | null> | undefined;
  return (image: PanelImage): PhotoItem | undefined => {
    if (image.photoId !== null) return ids.get(image.photoId);
    if (!isComicFileReference(image) || !image.fileName) return undefined;
    if (!names) {
      names = new Map();
      for (const photo of photos) {
        const key = nameKey(photo.name);
        names.set(key, names.has(key) ? null : photo);
      }
    }
    return names.get(nameKey(image.fileName)) ?? undefined;
  };
}
