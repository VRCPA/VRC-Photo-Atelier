import { cleanFilePart, FORMAT_EXT } from '../export/exportUtils';
import { writeImageFile } from '../export/writeImage';
import type { PhotoItem } from '../types/editor';
import { vrcpa } from '../workspace/bridge';
import { extractBorderMeta } from './meta';
import type { renderBorder } from './render';
import type {
  BorderStyleDef,
  BorderStyleState,
  CanvasRatio,
  DateFormat,
  StampState,
} from './types';

export interface BorderBatchProgress {
  done: number;
  total: number;
  currentName: string;
}

export interface BorderBatchFailure {
  photoId: string;
  name: string;
  reason: string;
}

export interface BorderBatchResult {
  status: 'done' | 'canceled';
  written: number;
  failed: BorderBatchFailure[];
  total: number;
}

export interface BorderBatchOptions {
  photos: readonly PhotoItem[];
  style: BorderStyleDef;
  state: BorderStyleState;
  ratio: CanvasRatio;
  dateFormat: DateFormat;
  stamp: StampState;
  size: 'original' | '4096' | '2048' | '1080';
  format: 'png' | 'jpeg' | 'webp';
  quality: number;
  suffix: string;
  signal?: AbortSignal;
  onProgress?: (progress: BorderBatchProgress) => void;
}

export interface BorderBatchDeps {
  loadFull: (photo: PhotoItem, signal?: AbortSignal) => Promise<{ image: CanvasImageSource; w: number; h: number; release(): void }>;
  render: typeof renderBorder;
  encode: (canvas: HTMLCanvasElement, format: 'png' | 'jpeg' | 'webp', quality?: number) => Promise<Blob>;
  chooseDirectory?: () => Promise<string | null>;
  writeFile?: (blob: Blob, filename: string, targetDir: string | null) => Promise<'written' | 'skipped' | 'canceled'>;
  yieldUi?: () => Promise<void>;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function defaultYieldUi(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

export function buildBatchFilename(
  photoName: string,
  suffix: string,
  format: 'png' | 'jpeg' | 'webp',
): string {
  const stem = cleanFilePart(photoName.replace(/\.[^.]+$/, '')) || 'photo';
  const cleanSuffix = cleanFilePart(suffix).slice(0, 40);
  const base = `${stem}${cleanSuffix}`.slice(0, 120) || 'photo';
  return `${base}.${FORMAT_EXT[format]}`;
}

async function defaultWriteFile(
  blob: Blob,
  filename: string,
  targetDir: string | null,
): Promise<'written' | 'skipped' | 'canceled'> {
  if (vrcpa && targetDir) {
    const data = await blob.arrayBuffer();
    const res = await vrcpa.writeExport({
      name: filename,
      data,
      location: 'custom',
      customDir: targetDir,
      useSubfolder: false,
      subfolder: '',
      conflict: 'rename',
      reveal: false,
    });
    return res.status;
  }
  const saved = await writeImageFile(blob, filename, 'ask');
  if (saved.status === 'canceled') return 'canceled';
  if (saved.status === 'skipped') return 'skipped';
  // Brief pause between browser downloads so multiple files are not dropped.
  await new Promise(resolve => setTimeout(resolve, 120));
  return 'written';
}

/**
 * Pure sequential batch export runner.
 * Picks target directory once (desktop), keeps peak memory to one full photo,
 * isolates per-photo failures, and supports AbortController cancellation.
 */
export async function runBorderBatchExport(
  opts: BorderBatchOptions,
  deps: BorderBatchDeps,
): Promise<BorderBatchResult> {
  const total = opts.photos.length;
  if (total === 0) return { status: 'done', written: 0, failed: [], total: 0 };

  const bridge = vrcpa;
  const chooseDir = deps.chooseDirectory ?? (bridge ? () => bridge.chooseDirectory() : undefined);

  let targetDir: string | null = null;
  if (chooseDir) {
    targetDir = await chooseDir();
    if (!targetDir) {
      return { status: 'canceled', written: 0, failed: [], total };
    }
  }

  const writeFile = deps.writeFile ?? defaultWriteFile;
  const yieldUi = deps.yieldUi ?? defaultYieldUi;
  const longEdge = opts.size === 'original' ? undefined : Number(opts.size);
  let written = 0;
  const failed: BorderBatchFailure[] = [];

  for (let i = 0; i < total; i++) {
    if (opts.signal?.aborted) {
      return { status: 'canceled', written, failed, total };
    }
    const photo = opts.photos[i];
    opts.onProgress?.({ done: i, total, currentName: photo.name });
    await yieldUi();
    if (opts.signal?.aborted) {
      return { status: 'canceled', written, failed, total };
    }

    try {
      const full = await deps.loadFull(photo, opts.signal);
      try {
        opts.signal?.throwIfAborted();
        const meta = extractBorderMeta(photo, { w: full.w, h: full.h }, opts.dateFormat);
        const rendered = await deps.render({
          style: opts.style,
          photo: full.image,
          photoW: full.w,
          photoH: full.h,
          photoId: photo.id,
          meta,
          state: opts.state,
          ratio: opts.ratio,
          stamp: opts.stamp,
          longEdge,
          quality: 'export',
        });
        let blob: Blob;
        try {
          blob = await deps.encode(rendered.canvas, opts.format, opts.quality);
        } finally {
          rendered.canvas.width = 0;
          rendered.canvas.height = 0;
        }
        opts.signal?.throwIfAborted();
        const filename = buildBatchFilename(photo.name, opts.suffix, opts.format);
        const status = await writeFile(blob, filename, targetDir);
        if (status === 'canceled') {
          return { status: 'canceled', written, failed, total };
        }
        if (status === 'written') written++;
      } finally {
        full.release();
      }
    } catch (err) {
      if (opts.signal?.aborted || isAbortError(err)) {
        return { status: 'canceled', written, failed, total };
      }
      failed.push({
        photoId: photo.id,
        name: photo.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }

    opts.onProgress?.({ done: i + 1, total, currentName: photo.name });
  }

  return { status: 'done', written, failed, total };
}
