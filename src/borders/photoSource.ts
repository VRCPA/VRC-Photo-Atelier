/**
 * 纪念边框照片加载（预览 / 缩略图 / 原尺寸导出）与浏览器端批量导出入口。
 * 一律经 engine/editedPhoto 渲染，与修图模块视觉一致；WebGL 引擎用完即释放。
 */
import { loadEditedPhoto, renderEditedPhoto } from '../engine/editedPhoto';
import { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { encodeImageBlob } from '../export/canvasEncode';
import type { PhotoItem } from '../types/editor';
import { runBorderBatchExport, type BorderBatchOptions, type BorderBatchResult } from './batch';
import { hashSeed } from './draw/shapes';
import { renderBorder } from './render';

export interface BorderPhotoHandle {
  photoId: string;
  preview: HTMLCanvasElement | HTMLImageElement;
  thumb: HTMLCanvasElement;
  outputW: number;
  outputH: number;
}

const PREVIEW_MAX_SIDE = 1600;
const THUMB_MAX_SIDE = 360;
const MAX_CACHE = 3;

const previewCache = new Map<string, BorderPhotoHandle>();

function releaseHandle(handle: BorderPhotoHandle): void {
  if (handle.preview instanceof HTMLCanvasElement) {
    handle.preview.width = 0;
    handle.preview.height = 0;
  }
  handle.thumb.width = 0;
  handle.thumb.height = 0;
}

function previewCacheKey(photo: PhotoItem): string {
  const paramsJson = JSON.stringify(photo.params ?? null);
  return `${photo.id}|${photo.historyIndex}|${photo.sidecarState}|${photo.url}|${hashSeed(paramsJson)}`;
}

function downscaleToCanvas(
  source: HTMLCanvasElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  maxSide: number,
): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(1, srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot allocate border preview canvas');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return canvas;
}

function putCache(key: string, handle: BorderPhotoHandle): void {
  if (previewCache.has(key)) previewCache.delete(key);
  previewCache.set(key, handle);
  while (previewCache.size > MAX_CACHE) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = previewCache.get(oldestKey);
    previewCache.delete(oldestKey);
    if (oldest) releaseHandle(oldest);
  }
}

export async function loadBorderPreview(photo: PhotoItem, signal?: AbortSignal): Promise<BorderPhotoHandle> {
  signal?.throwIfAborted();
  const key = previewCacheKey(photo);
  const cached = previewCache.get(key);
  if (cached) {
    previewCache.delete(key);
    previewCache.set(key, cached);
    return cached;
  }

  const input = await loadEditedPhoto(photo);
  signal?.throwIfAborted();

  let preview: HTMLCanvasElement | HTMLImageElement;
  let outputW: number;
  let outputH: number;

  if (input.edited) {
    const engine = new WebGLPhotoEngine(document.createElement('canvas'));
    try {
      const rendered = await renderEditedPhoto(engine, input, PREVIEW_MAX_SIDE, signal);
      preview = rendered.canvas;
      outputW = rendered.size.w;
      outputH = rendered.size.h;
    } finally {
      engine.dispose();
    }
  } else {
    outputW = input.size.w;
    outputH = input.size.h;
    if (Math.max(outputW, outputH) > PREVIEW_MAX_SIDE) {
      preview = downscaleToCanvas(input.original, outputW, outputH, PREVIEW_MAX_SIDE);
    } else {
      preview = input.original;
    }
  }

  signal?.throwIfAborted();
  const prevW = preview instanceof HTMLImageElement ? preview.naturalWidth : preview.width;
  const prevH = preview instanceof HTMLImageElement ? preview.naturalHeight : preview.height;
  const thumb = downscaleToCanvas(preview, prevW, prevH, THUMB_MAX_SIDE);
  const handle: BorderPhotoHandle = { photoId: photo.id, preview, thumb, outputW, outputH };
  putCache(key, handle);
  return handle;
}

export async function loadBorderFull(
  photo: PhotoItem,
  signal?: AbortSignal,
): Promise<{ image: CanvasImageSource; w: number; h: number; release(): void }> {
  signal?.throwIfAborted();
  const input = await loadEditedPhoto(photo);
  signal?.throwIfAborted();

  if (input.edited) {
    const engine = new WebGLPhotoEngine(document.createElement('canvas'));
    try {
      const { canvas, size } = await renderEditedPhoto(engine, input, undefined, signal);
      return {
        image: canvas,
        w: size.w,
        h: size.h,
        release() {
          canvas.width = 0;
          canvas.height = 0;
        },
      };
    } finally {
      engine.dispose();
    }
  }

  return {
    image: input.original,
    w: input.size.w,
    h: input.size.h,
    release() {
      // Unedited HTMLImageElement is managed by browser cache; nothing to zero.
    },
  };
}

/** 浏览器/桌面端批量导出入口（静态绑定全图加载、渲染与编码实现） */
export function exportBorderBatch(opts: BorderBatchOptions): Promise<BorderBatchResult> {
  return runBorderBatchExport(opts, {
    loadFull: loadBorderFull,
    render: renderBorder,
    encode: encodeImageBlob,
  });
}
