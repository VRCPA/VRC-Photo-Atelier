import { rps, type ExportWriteResult } from '../workspace/bridge';

export function comicFileName(value = '', date = new Date()): string {
  const part = (n: number) => String(n).padStart(2, '0');
  const fallback = `comic-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}`;
  const base = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 80) || fallback;
  return /\.png$/i.test(base) ? base : `${base}.png`;
}

/** Same restricted save flow for the UI and MCP; callers never supply filesystem paths. */
export async function writeComicPng(blob: Blob, name: string, location: 'ask' | 'workspace' = 'ask'): Promise<ExportWriteResult | { status: 'downloaded'; name: string }> {
  const filename = comicFileName(name);
  if (rps) return rps.writeExport({ name: filename, data: await blob.arrayBuffer(), location, customDir: '', useSubfolder: false, subfolder: '', conflict: 'rename', reveal: false });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { status: 'downloaded', name: filename };
}
