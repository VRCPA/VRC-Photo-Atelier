import { rps, type ExportWriteResult } from '../workspace/bridge';
import { cleanFilePart, FORMAT_EXT } from '../export/exportUtils';
import type { ComicImageFormat } from './render';

export function comicFileName(value = '', date = new Date(), extension = 'png'): string {
  const part = (n: number) => String(n).padStart(2, '0');
  const fallback = `comic-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}`;
  const stem = cleanFilePart(value).replace(/\.(png|jpe?g|webp|rpscomic)$/i, '').trim().slice(0, 80) || fallback;
  return `${stem}.${extension}`;
}

/** Same restricted save flow for the UI and MCP; callers never supply filesystem paths. */
async function writeComicFile(blob: Blob, filename: string, location: 'ask' | 'workspace'): Promise<ExportWriteResult | { status: 'downloaded'; name: string }> {
  if (rps) return rps.writeExport({ name: filename, data: await blob.arrayBuffer(), location, customDir: '', useSubfolder: false, subfolder: '', conflict: 'rename', reveal: false });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { status: 'downloaded', name: filename };
}

export const writeComicPng = (blob: Blob, name: string, location: 'ask' | 'workspace' = 'ask') =>
  writeComicFile(blob, comicFileName(name), location);

export const writeComicImage = (blob: Blob, name: string, format: ComicImageFormat) =>
  writeComicFile(blob, comicFileName(name, new Date(), FORMAT_EXT[format]), 'ask');

export const writeComicArchive = (blob: Blob, name: string) =>
  writeComicFile(blob, comicFileName(name, new Date(), 'rpscomic'), 'ask');
