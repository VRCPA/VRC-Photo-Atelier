import { COMIC_FORMAT } from '../constants/brand';
import { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { loadImageElement } from '../engine/imageLoader';
import type { PhotoItem } from '../types/editor';
import { loadEditedPhoto, renderEditedPhoto } from '../pipeline/editedPhoto';
import { comicFileReferenceName, comicPhotoLookup, createComicFileReferenceKey, isComicFileName, usesComicLibraryPhoto } from './photoReferences';
import { comicImageKey, encodeComicCanvas } from './render';
import { createComicImageKey, loadComicImage, migrateComicTimeline } from './storage';
import type { ComicTimeline } from './timeline';
import type { PanelImage } from './types';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const HEADER_BYTES = 4;

/** A length-prefixed JSON manifest with optional binary image payloads. */
export async function createComicArchive(timeline: ComicTimeline, photos: readonly PhotoItem[], includeImages = true): Promise<Blob> {
  const portable = structuredClone(timeline);
  const imageIndices = new Map<string, number>();
  const references: PanelImage[] = [];
  const findPhoto = comicPhotoLookup(photos);
  const uploaded = new Map<string, Blob | null>();
  const loadUpload = async (key: string) => {
    if (!uploaded.has(key)) uploaded.set(key, await loadComicImage(key));
    return uploaded.get(key);
  };
  for (const { project } of portable.snapshots) for (const { image } of Object.values(project.panels)) {
    if (!image) continue;
    const key = comicImageKey(image);
    let index = imageIndices.get(key);
    if (index === undefined) {
      index = references.length;
      imageIndices.set(key, index);
      references.push({ ...image });
    }
    let fileName = comicFileReferenceName(image, findPhoto(image));
    if (!fileName && image.photoId === null && image.src.startsWith('comic-blob:')) {
      const stored = await loadUpload(image.src);
      if (stored instanceof File && isComicFileName(stored.name)) fileName = stored.name;
    }
    if (fileName) image.fileName = fileName;
    else delete image.fileName;
    image.src = String(index);
    image.photoId = null;
  }

  const blobs: Blob[] = [];
  let engine: WebGLPhotoEngine | undefined;
  try {
    for (const image of includeImages ? references : []) {
      if (image.photoId === null && image.src.startsWith('comic-blob:')) {
        const blob = await loadUpload(image.src);
        if (!blob) throw new Error('Comic image unavailable');
        blobs.push(blob);
        continue;
      }
      let canvas: HTMLCanvasElement | undefined;
      try {
        let original: HTMLImageElement;
        if (usesComicLibraryPhoto(image)) {
          const photo = findPhoto(image);
          if (!photo) throw new Error('Library photo unavailable');
          const input = await loadEditedPhoto(photo);
          original = input.original;
          if (input.edited) {
            engine ??= new WebGLPhotoEngine(document.createElement('canvas'));
            canvas = (await renderEditedPhoto(engine, input)).canvas;
          }
        } else original = await loadImageElement(image.src);
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.width = original.naturalWidth;
          canvas.height = original.naturalHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Cannot rasterize comic image');
          ctx.drawImage(original, 0, 0);
        }
        blobs.push(await encodeComicCanvas(canvas));
      } finally {
        if (canvas) canvas.width = canvas.height = 1;
      }
    }
  } finally { engine?.dispose(); }

  const manifest = new Blob([JSON.stringify({
    format: COMIC_FORMAT, version: includeImages ? 1 : 2, timeline: portable,
    images: includeImages ? blobs.map(blob => ({ type: blob.type, size: blob.size })) : references.map(() => null),
  })]);
  if (manifest.size > 0xffffffff) throw new Error('Comic manifest exceeds its length field');
  const header = new DataView(new ArrayBuffer(HEADER_BYTES));
  header.setUint32(0, manifest.size);
  return new Blob([header.buffer, manifest, ...blobs], { type: 'application/octet-stream' });
}

/** Validate the complete archive before handing the document and assets to a single write transaction. */
export async function readComicArchive(file: Blob) {
  const header = new DataView(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const end = HEADER_BYTES + header.getUint32(0);
  if (end > file.size) throw new Error('Truncated comic manifest');
  const manifest = JSON.parse(await file.slice(HEADER_BYTES, end).text());
  if (manifest?.format !== COMIC_FORMAT || ![1, 2].includes(manifest.version) || !Array.isArray(manifest.images)) throw new Error('Unsupported comic archive');
  const timeline = migrateComicTimeline(manifest.timeline);
  const id = crypto.randomUUID();
  const keys = new Map<number, string>();
  for (const { project } of timeline.snapshots) {
    project.id = id;
    for (const { image } of Object.values(project.panels)) {
      if (!image) continue;
      const index = Number(image.src);
      if (image.photoId !== null || String(index) !== image.src || !Number.isSafeInteger(index) || index < 0 || index >= manifest.images.length) throw new Error('Invalid archive image reference');
      if (!keys.has(index)) keys.set(index, manifest.version === 2 && manifest.images[index] === null
        ? createComicFileReferenceKey() : createComicImageKey());
      image.src = keys.get(index)!;
    }
  }
  if (keys.size !== manifest.images.length) throw new Error('Unreferenced archive images');
  const images = new Map<string, Blob>();
  const sizes = new Map<string, { naturalWidth: number; naturalHeight: number }>();
  let offset = end;
  for (let i = 0; i < manifest.images.length; i++) {
    const entry = manifest.images[i];
    if (entry === null && manifest.version === 2) continue;
    if (!entry || !IMAGE_TYPES.includes(entry.type) || !Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > file.size - offset) {
      throw new Error('Invalid comic image data');
    }
    const blob = file.slice(offset, offset + entry.size, entry.type);
    const bitmap = await createImageBitmap(blob);
    const key = keys.get(i)!;
    sizes.set(key, { naturalWidth: bitmap.width, naturalHeight: bitmap.height });
    bitmap.close();
    images.set(key, blob);
    offset += entry.size;
  }
  if (offset !== file.size) throw new Error('Unexpected data after comic archive');
  for (const { project } of timeline.snapshots) for (const panel of Object.values(project.panels)) {
    if (panel.image) Object.assign(panel.image, sizes.get(panel.image.src));
  }
  return { project: timeline.snapshots[timeline.index].project, timeline, images };
}
