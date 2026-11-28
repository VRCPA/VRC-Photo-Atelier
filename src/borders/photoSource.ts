/**
 * 纪念边框照片加载（预览 / 缩略图 / 原尺寸导出）与浏览器端批量导出入口。
 * 一律经 pipeline/editedPhoto 渲染，与修图模块视觉一致：
 *  - 预览端：限 maxWorkDim 复用单个闲置自动释放的 WebGL 引擎，且含未缓存 AI 蒙版时两段渐进出图；
 *  - 导出端：全分辨率 + 完整 AI 蒙版，用完即释放。
 */
import { rawDevelopMaskKinds } from '../ai/developMasks';
import { ensureModels, maskAvailable } from '../ai/optionalModels';
import { aiCacheKey, isAiCached } from '../ai/segmentation';
import { loadEditedPhoto, renderEditedPhoto } from '../pipeline/editedPhoto';
import { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { encodeImageBlob } from '../export/canvasEncode';
import { getSettings, subscribeSettings } from '../settings/settings';
import { getMemoryProfile } from '../settings/memoryProfile';
import type { PhotoItem } from '../types/editor';
import { isPhotoDirty } from '../workspace/workspace';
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

export interface LoadBorderPreviewOptions {
  /** Called right before background Pass-2 AI mask upgrade runs. */
  onUpgradeStart?: () => void;
  /** Called when Pass-2 completes (non-null = upgraded handle, null = no visual change needed). */
  onUpgrade?: (handle: BorderPhotoHandle | null) => void;
}

interface PreviewCacheEntry {
  url: string;
  mtime: number | undefined;
  paramsHash: number;
  fullAi: boolean;
  handle: BorderPhotoHandle;
  upgrade: Promise<BorderPhotoHandle | null> | null;
}

const PREVIEW_MAX_SIDE = 1600;
const PREVIEW_WORK_DIM = 2048;
const PREVIEW_CROP_MAX_WORK_DIM = 4096;
const THUMB_MAX_SIDE = 360;

const previewCache = new Map<string, PreviewCacheEntry>();
const inFlightCleanInputs = new Map<string, Promise<Awaited<ReturnType<typeof loadEditedPhoto>>>>();

let idlePreviewEngine: WebGLPhotoEngine | null = null;
let engineIdleTimer: ReturnType<typeof setTimeout> | null = null;

function takePreviewEngine(): WebGLPhotoEngine {
  if (engineIdleTimer !== null) {
    clearTimeout(engineIdleTimer);
    engineIdleTimer = null;
  }
  if (idlePreviewEngine) {
    const eng = idlePreviewEngine;
    idlePreviewEngine = null;
    return eng;
  }
  return new WebGLPhotoEngine(document.createElement('canvas'), { maxWorkDim: PREVIEW_WORK_DIM });
}

function returnPreviewEngine(eng: WebGLPhotoEngine): void {
  if (idlePreviewEngine) {
    eng.dispose();
    return;
  }
  idlePreviewEngine = eng;
  if (engineIdleTimer !== null) clearTimeout(engineIdleTimer);
  engineIdleTimer = setTimeout(() => {
    engineIdleTimer = null;
    idlePreviewEngine?.dispose();
    idlePreviewEngine = null;
  }, getMemoryProfile(getSettings().lowMemoryMode).borderEngineIdleMs);
}

/** Release the cached preview WebGL context immediately (e.g. when leaving the Border tab). */
export function releaseBorderPreviewEngine(): void {
  if (engineIdleTimer !== null) {
    clearTimeout(engineIdleTimer);
    engineIdleTimer = null;
  }
  idlePreviewEngine?.dispose();
  idlePreviewEngine = null;
}

function releaseHandle(handle: BorderPhotoHandle): void {
  if (handle.preview instanceof HTMLCanvasElement) {
    handle.preview.width = 0;
    handle.preview.height = 0;
  }
  handle.thumb.width = 0;
  handle.thumb.height = 0;
}

function clearPreviewCache(): void {
  for (const entry of previewCache.values()) releaseHandle(entry.handle);
  previewCache.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('vrcpa-models-changed', clearPreviewCache);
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

function buildHandle(
  photoId: string,
  preview: HTMLCanvasElement | HTMLImageElement,
  outputW: number,
  outputH: number,
): BorderPhotoHandle {
  const prevW = preview instanceof HTMLImageElement ? preview.naturalWidth : preview.width;
  const prevH = preview instanceof HTMLImageElement ? preview.naturalHeight : preview.height;
  const thumb = downscaleToCanvas(preview, prevW, prevH, THUMB_MAX_SIDE);
  return { photoId, preview, thumb, outputW, outputH };
}

function putCache(photoId: string, entry: PreviewCacheEntry): void {
  if (previewCache.has(photoId)) previewCache.delete(photoId);
  previewCache.set(photoId, entry);
  trimPreviewCache();
}

function trimPreviewCache(): void {
  const max = getMemoryProfile(getSettings().lowMemoryMode).borderPreviewCacheMax;
  // Preserve the most recent handles and let active upgrades finish safely.
  // They retry trimming on settlement, so excess entries are only temporary.
  for (const [key, entry] of [...previewCache].slice(0, -max)) {
    if (entry.upgrade) continue;
    previewCache.delete(key);
    releaseHandle(entry.handle);
  }
}

let lowMemoryMode = getSettings().lowMemoryMode;
subscribeSettings(() => {
  const next = getSettings().lowMemoryMode;
  if (next === lowMemoryMode) return;
  lowMemoryMode = next;
  trimPreviewCache();
  if (next) releaseBorderPreviewEngine();
});

function findCacheHit(photo: PhotoItem, resolvedParamsHash?: number): PreviewCacheEntry | null {
  const cached = previewCache.get(photo.id);
  if (!cached || cached.url !== photo.url || cached.mtime !== photo.mtime) return null;
  if (resolvedParamsHash !== undefined) {
    if (cached.paramsHash !== resolvedParamsHash) return null;
  } else if (photo.sidecarState !== 'summary') {
    const paramsHash = hashSeed(JSON.stringify(photo.params ?? null));
    if (cached.paramsHash !== paramsHash) return null;
  }
  previewCache.delete(photo.id);
  previewCache.set(photo.id, cached);
  return cached;
}

function desiredPreviewWorkDim(crop: { w: number; h: number }): number {
  const minCrop = Math.max(0.05, Math.min(crop.w || 1, crop.h || 1));
  return Math.min(PREVIEW_CROP_MAX_WORK_DIM, Math.max(PREVIEW_WORK_DIM, Math.ceil(PREVIEW_MAX_SIDE / minCrop)));
}

async function renderEditedPreview(
  input: Awaited<ReturnType<typeof loadEditedPhoto>>,
  signal: AbortSignal | undefined,
  skipAiMasks: boolean,
): Promise<BorderPhotoHandle> {
  const workDim = desiredPreviewWorkDim(input.photo.params.crop);
  const reusable = workDim <= PREVIEW_WORK_DIM;
  const engine = reusable
    ? takePreviewEngine()
    : new WebGLPhotoEngine(document.createElement('canvas'), { maxWorkDim: workDim });
  try {
    const rendered = await renderEditedPhoto(engine, input, PREVIEW_MAX_SIDE, signal, { skipAiMasks });
    return buildHandle(input.photo.id, rendered.canvas, rendered.size.w, rendered.size.h);
  } finally {
    if (reusable) returnPreviewEngine(engine);
    else engine.dispose();
  }
}

function loadPhotoInput(photo: PhotoItem): Promise<Awaited<ReturnType<typeof loadEditedPhoto>>> {
  // Deduplicate clean disk loads so a summary -> full hydration mid-load reuses the in-flight I/O.
  if (isPhotoDirty(photo)) return loadEditedPhoto(photo);
  const key = `${photo.id}|${photo.url}|${photo.mtime ?? 0}`;
  const existing = inFlightCleanInputs.get(key);
  if (existing) return existing;
  const promise = loadEditedPhoto(photo).finally(() => {
    if (inFlightCleanInputs.get(key) === promise) inFlightCleanInputs.delete(key);
  });
  inFlightCleanInputs.set(key, promise);
  return promise;
}

function attachUpgrade(
  entry: PreviewCacheEntry,
  signal: AbortSignal | undefined,
  opts: LoadBorderPreviewOptions | undefined,
): void {
  if (!entry.upgrade || !opts?.onUpgrade) return;
  opts.onUpgradeStart?.();
  void entry.upgrade.then(
    next => {
      if (!signal?.aborted) opts.onUpgrade?.(next);
    },
    () => {
      if (!signal?.aborted) opts.onUpgrade?.(null);
    },
  );
}

export async function loadBorderPreview(
  photo: PhotoItem,
  signal?: AbortSignal,
  opts?: LoadBorderPreviewOptions,
): Promise<BorderPhotoHandle> {
  signal?.throwIfAborted();
  const cached = findCacheHit(photo);
  if (cached) {
    if (!cached.fullAi && cached.upgrade) attachUpgrade(cached, signal, opts);
    return cached.handle;
  }

  const input = await loadPhotoInput(photo);
  signal?.throwIfAborted();

  const paramsHash = hashSeed(input.paramsJson);
  const resolvedCached = findCacheHit(photo, paramsHash);
  if (resolvedCached) {
    if (!resolvedCached.fullAi && resolvedCached.upgrade) attachUpgrade(resolvedCached, signal, opts);
    return resolvedCached.handle;
  }

  if (!input.edited) {
    const outputW = input.size.w;
    const outputH = input.size.h;
    const preview = Math.max(outputW, outputH) > PREVIEW_MAX_SIDE
      ? downscaleToCanvas(input.original, outputW, outputH, PREVIEW_MAX_SIDE)
      : input.original;
    signal?.throwIfAborted();
    const handle = buildHandle(photo.id, preview, outputW, outputH);
    putCache(photo.id, { url: photo.url, mtime: photo.mtime, paramsHash, fullAi: true, handle, upgrade: null });
    return handle;
  }

  const rawKinds = rawDevelopMaskKinds(input.photo.params);
  const needsProgressiveAi = Boolean(opts?.onUpgrade)
    && rawKinds.length > 0
    && rawKinds.some(k => !isAiCached(aiCacheKey(input.photo), k));

  const handle = await renderEditedPreview(input, signal, needsProgressiveAi);
  signal?.throwIfAborted();

  const entry: PreviewCacheEntry = {
    url: photo.url,
    mtime: photo.mtime,
    paramsHash,
    fullAi: !needsProgressiveAi,
    handle,
    upgrade: null,
  };
  putCache(photo.id, entry);

  if (needsProgressiveAi) {
    entry.upgrade = (async (): Promise<BorderPhotoHandle | null> => {
      await ensureModels();
      if (previewCache.get(photo.id) !== entry) return null;
      const needed = rawKinds.filter(maskAvailable);
      if (needed.length === 0) {
        entry.fullAi = true;
        entry.upgrade = null;
        return null;
      }
      const upgraded = await renderEditedPreview(input, undefined, false);
      if (previewCache.get(photo.id) !== entry) {
        releaseHandle(upgraded);
        return null;
      }
      releaseHandle(entry.handle);
      entry.handle = upgraded;
      entry.fullAi = true;
      return upgraded;
    })().catch(() => null).then(upgraded => {
      entry.upgrade = null;
      trimPreviewCache();
      return previewCache.get(photo.id) === entry ? upgraded : null;
    });
    attachUpgrade(entry, signal, opts);
  }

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
