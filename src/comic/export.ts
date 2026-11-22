import { COMIC_EXT } from '../constants/brand';
import { writeImageFile } from '../export/writeImage';
import { cleanFilePart, FORMAT_EXT } from '../export/exportUtils';
import type { ComicImageFormat } from './render';

const COMIC_EXT_NAME = COMIC_EXT.slice(1);
const STRIP_EXT_RE = new RegExp(`\\.(png|jpe?g|webp|${COMIC_EXT_NAME})$`, 'i');

export function comicFileName(value = '', date = new Date(), extension = 'png'): string {
  const part = (n: number) => String(n).padStart(2, '0');
  const fallback = `comic-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}`;
  const stem = cleanFilePart(value).replace(STRIP_EXT_RE, '').trim().slice(0, 80) || fallback;
  return `${stem}.${extension}`;
}

export const writeComicPng = (blob: Blob, name: string, location: 'ask' | 'workspace' = 'ask') =>
  writeImageFile(blob, comicFileName(name), location);

export const writeComicImage = (blob: Blob, name: string, format: ComicImageFormat) =>
  writeImageFile(blob, comicFileName(name, new Date(), FORMAT_EXT[format]), 'ask');

export const writeComicArchive = (blob: Blob, name: string) =>
  writeImageFile(blob, comicFileName(name, new Date(), COMIC_EXT_NAME), 'ask');
