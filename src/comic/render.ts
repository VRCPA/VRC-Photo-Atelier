import { loadImageElement } from '../engine/imageLoader';
import { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { t } from '../i18n';
import type { PhotoItem } from '../types/editor';
import { clampImageOffset, computePanels, coverTransform, findSplitHandles, panelBounds } from './geometry';
import { loadComicImage } from './storage';
import type { ComicProject, ComicTextItem, PanelImage, PanelImageSize, Vec2 } from './types';
import { loadComicPhoto, renderComicPhoto } from './editedPhoto';
import { comicPhotoLookup, usesComicLibraryPhoto } from './photoReferences';
import { drawTextItem } from './text/draw';
import { loadComicFonts } from './text/layout';
import { FORMAT_MIME } from '../export/exportUtils';

/** Injection point for the text module. Both preview and export use the same registered drawer. */
export type ComicTextDrawer = (ctx: CanvasRenderingContext2D, item: ComicTextItem) => unknown;
let textDrawer: ComicTextDrawer | undefined;
export function registerComicTextDrawer(draw: ComicTextDrawer): () => void {
  textDrawer = draw;
  return () => { if (textDrawer === draw) textDrawer = undefined; };
}

export interface ComicRenderOptions {
  scale: number;
  images: ReadonlyMap<string, CanvasImageSource>;
  selection?: { panelId?: string | null; color?: string };
  showGuides?: boolean;
  drawTextItem?: ComicTextDrawer;
  missingLabel?: string;
}

function trace(ctx: CanvasRenderingContext2D, poly: readonly Vec2[]) {
  ctx.beginPath();
  poly.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath();
}

function missing(ctx: CanvasRenderingContext2D, poly: Vec2[], label: string) {
  const b = panelBounds(poly);
  ctx.save(); trace(ctx, poly); ctx.clip();
  ctx.strokeStyle = '#999999'; ctx.lineWidth = 1;
  const step = Math.max(16, Math.max(b.width, b.height) / 80);
  ctx.beginPath();
  for (let x = b.x - b.height; x < b.x + b.width; x += step) { ctx.moveTo(x, b.y); ctx.lineTo(x + b.height, b.y + b.height); }
  ctx.stroke();
  ctx.fillStyle = '#555555'; ctx.font = `${Math.max(10, Math.min(32, b.width / 15))}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, b.x + b.width / 2, b.y + b.height / 2, b.width * .85);
  ctx.restore();
}

/** Distinct library entries can reference identical bytes and have different edits. */
export const comicImageKey = (image: PanelImage) => image.photoId === null ? image.src : `photo:${image.photoId}`;

/** Shared page renderer. Scale maps design pixels to canvas pixels; edit decorations are opt-in. */
export function renderComic(ctx: CanvasRenderingContext2D, project: ComicProject, opts: ComicRenderOptions): void {
  if (!Number.isFinite(opts.scale) || opts.scale <= 0) throw new Error('Invalid comic render scale');
  const polys = computePanels(project.page, project.layout);
  const drawText = opts.drawTextItem ?? textDrawer ?? drawTextItem;
  if (project.texts.length && !drawText) throw new Error('Comic text renderer has not been registered');
  ctx.save();
  try {
    ctx.setTransform(opts.scale, 0, 0, opts.scale, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, project.page.width, project.page.height);
    ctx.fillStyle = project.page.background; ctx.fillRect(0, 0, project.page.width, project.page.height);
    for (const [id, poly] of polys) {
      const panel = project.panels[id];
      ctx.save();
      try {
        trace(ctx, poly); ctx.clip();
        ctx.fillStyle = panel?.fill ?? '#ffffff';
        const b = panelBounds(poly); ctx.fillRect(b.x, b.y, b.width, b.height);
        const image = panel?.image;
        const source = image ? opts.images.get(comicImageKey(image)) ?? opts.images.get(image.src) : undefined;
        if (image && source) {
          const offset = clampImageOffset(image, poly);
          const tr = coverTransform({ ...image, offset }, b);
          ctx.translate(tr.center.x, tr.center.y); ctx.rotate(tr.rotation);
          ctx.scale(tr.flipX ? -1 : 1, 1);
          ctx.drawImage(source, -tr.width / 2, -tr.height / 2, tr.width, tr.height);
        } else if (image) missing(ctx, poly, opts.missingLabel ?? t('comic.imageMissing'));
      } finally { ctx.restore(); }
    }
    ctx.lineJoin = 'miter'; ctx.miterLimit = 4;
    ctx.strokeStyle = project.page.border.color; ctx.lineWidth = Math.max(0, project.page.border.width);
    if (project.page.border.width > 0) for (const poly of polys.values()) { trace(ctx, poly); ctx.stroke(); }
    for (const item of project.texts) { ctx.save(); try { drawText!(ctx, item); } finally { ctx.restore(); } }
    if (opts.showGuides) {
      ctx.save(); ctx.strokeStyle = '#808080'; ctx.lineWidth = 1 / opts.scale; ctx.setLineDash([6 / opts.scale, 4 / opts.scale]);
      for (const handle of findSplitHandles(project.page, project.layout)) {
        ctx.beginPath(); ctx.moveTo(handle.start.x, handle.start.y); ctx.lineTo(handle.end.x, handle.end.y); ctx.stroke();
      }
      ctx.restore();
    }
    const selected = opts.selection?.panelId && polys.get(opts.selection.panelId);
    if (selected) { ctx.strokeStyle = opts.selection?.color ?? '#007aff'; ctx.lineWidth = 3 / opts.scale; trace(ctx, selected); ctx.stroke(); }
  } finally { ctx.restore(); }
}

export const COMIC_MAX_EXPORT_SIDE = 16384;

/** Conservative Chromium limit: no side above 16384, no bitmap above 64 million pixels. */
export function comicExportSize(project: ComicProject, scale = 1): { width: number; height: number; scale: number } {
  const { width, height } = project.page;
  if (![width, height].every(n => Number.isFinite(n) && n >= 1) || !Number.isFinite(scale) || scale <= 0) throw new Error('Invalid comic export size');
  const safe = Math.min(scale, COMIC_MAX_EXPORT_SIDE / width, COMIC_MAX_EXPORT_SIDE / height, Math.sqrt(64 * 1024 * 1024 / width / height));
  return { width: Math.max(1, Math.floor(width * safe + 1e-8)), height: Math.max(1, Math.floor(height * safe + 1e-8)), scale: safe };
}

export type ComicImageFormat = keyof typeof FORMAT_MIME;

export function encodeComicCanvas(canvas: HTMLCanvasElement, format: ComicImageFormat = 'png', quality = 92): Promise<Blob> {
  const mime = FORMAT_MIME[format];
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (!blob || blob.type !== mime) reject(new Error('Cannot encode comic image'));
    else resolve(blob);
  }, mime, format === 'png' ? undefined : Math.max(1, Math.min(100, quality)) / 100));
}

/** Export through the same renderer with all selection and guides disabled. */
export async function exportComicImage(project: ComicProject, images: ReadonlyMap<string, CanvasImageSource>, scale: number, format: ComicImageFormat, quality?: number): Promise<Blob> {
  await loadComicFonts(project.texts.map(item => item.style));
  const size = comicExportSize(project, scale), canvas = document.createElement('canvas');
  canvas.width = size.width; canvas.height = size.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Cannot allocate comic export canvas');
    renderComic(ctx, project, { scale: size.scale, images });
    if (format === 'jpeg') {
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return await encodeComicCanvas(canvas, format, quality);
  } finally { canvas.width = canvas.height = 1; }
}

export const exportComicPng = (project: ComicProject, images: ReadonlyMap<string, CanvasImageSource>, scale = 1) =>
  exportComicImage(project, images, scale, 'png');

/** Set preview backing pixels for high DPI; pass the returned scale into renderComic. */
export function resizeComicPreview(canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number, pageWidth: number, dpr = window.devicePixelRatio || 1): number {
  if (![cssWidth, cssHeight, pageWidth, dpr].every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid comic preview size');
  const safeDpr = Math.min(dpr, 16384 / cssWidth, 16384 / cssHeight, Math.sqrt(64 * 1024 * 1024 / cssWidth / cssHeight));
  canvas.width = Math.max(1, Math.floor(cssWidth * safeDpr)); canvas.height = Math.max(1, Math.floor(cssHeight * safeDpr));
  canvas.style.width = `${cssWidth}px`; canvas.style.height = `${cssHeight}px`;
  return canvas.width / pageWidth;
}

/** Use developed image dimensions for cover and offset limits even on older documents. */
export function withComicImageSizes(project: ComicProject, sizes: ReadonlyMap<string, PanelImageSize>): ComicProject {
  let panels = project.panels;
  for (const [id, panel] of Object.entries(project.panels)) {
    const image = panel.image;
    if (!image) continue;
    const size = sizes.get(comicImageKey(image));
    if (!size || (image.naturalWidth === size.naturalWidth && image.naturalHeight === size.naturalHeight)) continue;
    if (panels === project.panels) panels = { ...panels };
    panels[id] = { ...panel, image: { ...image, ...size } };
  }
  return panels === project.panels ? project : { ...project, panels };
}

/** Resolve live photo edits by library ID or a portable filename reference. */
export async function loadComicImages(project: ComicProject, photos: readonly PhotoItem[], options: { maxSide?: number; signal?: AbortSignal } = {}) {
  const findPhoto = comicPhotoLookup(photos);
  const images = new Map<string, HTMLImageElement | HTMLCanvasElement>();
  const sizes = new Map<string, PanelImageSize>();
  const missingSources = new Set<string>();
  const unique = new Map(Object.values(project.panels).flatMap(panel => panel.image ? [[comicImageKey(panel.image), panel.image] as const] : []));
  let engine: WebGLPhotoEngine | undefined;
  try {
    for (const [key, image] of unique) {
      const { src } = image;
      options.signal?.throwIfAborted();
      let objectUrl: string | undefined;
      try {
        if (usesComicLibraryPhoto(image)) {
          const photo = findPhoto(image);
          if (!photo) { missingSources.add(src); continue; }
          const input = await loadComicPhoto(photo);
          options.signal?.throwIfAborted();
          if (input.edited) {
            engine ??= new WebGLPhotoEngine(document.createElement('canvas'));
            const { canvas, size } = await renderComicPhoto(engine, input, options.maxSide, options.signal);
            images.set(key, canvas);
            sizes.set(key, { naturalWidth: size.w, naturalHeight: size.h });
          } else {
            images.set(key, input.original);
            sizes.set(key, { naturalWidth: input.size.w, naturalHeight: input.size.h });
          }
        } else if (src.startsWith('comic-blob:')) {
          const blob = await loadComicImage(src);
          if (!blob) { missingSources.add(src); continue; }
          objectUrl = URL.createObjectURL(blob);
          images.set(src, await loadImageElement(objectUrl));
        } else images.set(src, await loadImageElement(src));
      } catch {
        options.signal?.throwIfAborted();
        missingSources.add(src);
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    }
  } finally {
    engine?.dispose();
  }
  return { images, sizes, missingSources };
}
