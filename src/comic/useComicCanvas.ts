import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PhotoItem } from '../types/editor';
import { clampImageOffset, computePanels, coverTransform, panelBounds } from './geometry';
import { loadComicImages, renderComic } from './render';
import { drawTextItem } from './text/draw';
import { loadComicFonts } from './text/layout';
import type { ComicProject, Vec2 } from './types';

export interface ComicView { zoom: number; pan: Vec2 }
export interface ComicCanvasOptions {
  project: ComicProject;
  images: ReadonlyMap<string, CanvasImageSource>;
  active: boolean;
  selectedPanelId?: string | null;
  editingPanelId?: string | null;
  onError?: (error: unknown) => void;
  onRendered?: () => void;
}

/** Fit/zoom/pan mapping and one shared-renderer redraw per animation frame. Inactive views pause all painting. */
export function useComicCanvas(options: ComicCanvasOptions) {
  const containerRef = useRef<HTMLDivElement>(null), canvasRef = useRef<HTMLCanvasElement>(null);
  const bufferRef = useRef<HTMLCanvasElement | null>(null), frame = useRef(0);
  const [size, setSize] = useState({ width: 600, height: 500 });
  const [view, setView] = useState<ComicView>({ zoom: 1, pan: { x: 0, y: 0 } });
  const fit = Math.max(.001, Math.min((size.width - 48) / options.project.page.width, (size.height - 48) / options.project.page.height));
  const scale = fit * view.zoom;
  const origin = { x: (size.width - options.project.page.width * scale) / 2 + view.pan.x, y: (size.height - options.project.page.height * scale) / 2 + view.pan.y };
  const latest = useRef({ ...options, size, view, scale, origin, fit }); latest.current = { ...options, size, view, scale, origin, fit };
  useEffect(() => { setView({ zoom: 1, pan: { x: 0, y: 0 } }); }, [options.project.id]);
  useLayoutEffect(() => {
    const el = containerRef.current; if (!el || !options.active) return;
    const measure = () => { const b = el.getBoundingClientRect(); if (b.width > 0 && b.height > 0) setSize({ width: b.width, height: b.height }); };
    const observer = new ResizeObserver(measure); observer.observe(el); measure();
    return () => observer.disconnect();
  }, [options.active]);
  const screenToPage = useCallback((point: Vec2): Vec2 => {
    const s = latest.current, rect = containerRef.current!.getBoundingClientRect();
    return { x: (point.x - rect.left - s.origin.x) / s.scale, y: (point.y - rect.top - s.origin.y) / s.scale };
  }, []);
  const pageToScreen = useCallback((point: Vec2): Vec2 => {
    const s = latest.current, rect = containerRef.current!.getBoundingClientRect();
    return { x: rect.left + s.origin.x + point.x * s.scale, y: rect.top + s.origin.y + point.y * s.scale };
  }, []);
  const redraw = useCallback(() => {
    if (frame.current || !latest.current.active) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const s = latest.current, canvas = canvasRef.current;
      if (!s.active || !canvas) return;
      try {
        const dpr = window.devicePixelRatio || 1, ctx = canvas.getContext('2d')!;
        const w = Math.max(1, Math.round(s.size.width * dpr)), h = Math.max(1, Math.round(s.size.height * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const buffer = bufferRef.current ??= document.createElement('canvas');
        const resolution = Math.min(s.scale * dpr, 4096 / Math.max(s.project.page.width, s.project.page.height));
        const bw = Math.max(1, Math.ceil(s.project.page.width * resolution)), bh = Math.max(1, Math.ceil(s.project.page.height * resolution));
        if (buffer.width !== bw || buffer.height !== bh) { buffer.width = bw; buffer.height = bh; }
        const accent = getComputedStyle(canvas).getPropertyValue('--accent').trim();
        renderComic(buffer.getContext('2d')!, s.project, { scale: resolution, images: s.images, drawTextItem, selection: { panelId: s.selectedPanelId, color: accent } });
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
        ctx.setTransform(dpr * s.scale, 0, 0, dpr * s.scale, dpr * s.origin.x, dpr * s.origin.y);
        ctx.drawImage(buffer, 0, 0, s.project.page.width, s.project.page.height);
        const id = s.editingPanelId, image = id ? s.project.panels[id]?.image : null;
        const source = image && s.images.get(image.src);
        if (image && source && id) {
          const poly = computePanels(s.project.page, s.project.layout).get(id)!;
          const tr = coverTransform({ ...image, offset: clampImageOffset(image, poly) }, panelBounds(poly));
          ctx.save(); ctx.beginPath(); ctx.rect(-1e6, -1e6, 2e6, 2e6);
          poly.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.clip('evenodd');
          ctx.globalAlpha = .3; ctx.translate(tr.center.x, tr.center.y); ctx.rotate(tr.rotation); ctx.scale(image.flipX ? -1 : 1, 1);
          ctx.drawImage(source, -tr.width / 2, -tr.height / 2, tr.width, tr.height); ctx.restore();
        }
        s.onRendered?.();
      } catch (error) { s.onError?.(error); }
    });
  }, []);
  useEffect(() => {
    if (!options.active) { cancelAnimationFrame(frame.current); frame.current = 0; return; }
    let cancelled = false;
    void loadComicFonts(options.project.texts.map(item => item.style)).then(() => { if (!cancelled) redraw(); }).catch(error => options.onError?.(error));
    return () => { cancelled = true; };
  }, [options.project, options.images, options.active, options.selectedPanelId, options.editingPanelId, size, view, redraw]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); if (bufferRef.current) bufferRef.current.width = bufferRef.current.height = 1; }, []);
  const zoomAt = (client: Vec2, factor: number) => {
    const point = screenToPage(client), s = latest.current, zoom = Math.max(.2, Math.min(20, s.view.zoom * factor));
    const rect = containerRef.current!.getBoundingClientRect(), nextScale = s.fit * zoom;
    setView({ zoom, pan: { x: client.x - rect.left - (s.size.width - s.project.page.width * nextScale) / 2 - point.x * nextScale,
      y: client.y - rect.top - (s.size.height - s.project.page.height * nextScale) / 2 - point.y * nextScale } });
  };
  return { containerRef, canvasRef, view, setView, scale, origin, size, screenToPage, pageToScreen, zoomAt, redraw,
    fit: () => setView({ zoom: 1, pan: { x: 0, y: 0 } }), actualSize: () => setView({ zoom: 1 / fit, pan: { x: 0, y: 0 } }) };
}

/** Decode originals once per source change and cache page-sized bitmaps for pointer-time painting. */
export function useComicPreviewImages(project: ComicProject, photos: readonly PhotoItem[], active: boolean) {
  const [state, setState] = useState<{ images: Map<string, CanvasImageSource>; loading: boolean; missingSources: Set<string>; error: unknown }>({ images: new Map(), loading: false, missingSources: new Set(), error: null });
  const displayed = useRef<Map<string, CanvasImageSource>>(new Map()), loadedKey = useRef<string | null>(null);
  const sources = JSON.stringify(Object.values(project.panels).flatMap(panel => panel.image ? [[panel.image.src, panel.image.photoId, photos.find(photo => photo.id === panel.image!.photoId)?.url ?? null]] : []));
  const key = JSON.stringify([sources, project.page.width, project.page.height]);
  useLayoutEffect(() => {
    const retained = new Set(state.images.values());
    for (const source of displayed.current.values()) if (source instanceof ImageBitmap && !retained.has(source)) source.close();
    displayed.current = state.images;
  }, [state.images]);
  useEffect(() => () => { for (const source of displayed.current.values()) if (source instanceof ImageBitmap) source.close(); }, []);
  useEffect(() => {
    if (!active || loadedKey.current === key) return;
    let cancelled = false, published = false;
    const bitmaps: ImageBitmap[] = [];
    setState(previous => ({ ...previous, loading: true, error: null }));
    void loadComicImages(project, photos).then(async loaded => {
      const images = new Map<string, CanvasImageSource>();
      for (const [src, element] of loaded.images) {
        if (cancelled) break;
        const ratio = Math.min(1, Math.max(project.page.width, project.page.height) / Math.max(element.naturalWidth, element.naturalHeight));
        if (ratio < 1 && typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(element, { resizeWidth: Math.max(1, Math.round(element.naturalWidth * ratio)), resizeHeight: Math.max(1, Math.round(element.naturalHeight * ratio)), resizeQuality: 'high' });
          bitmaps.push(bitmap); images.set(src, bitmap);
        } else images.set(src, element);
      }
      if (!cancelled) { published = true; loadedKey.current = key; setState({ images, loading: false, missingSources: loaded.missingSources, error: null }); }
      else bitmaps.forEach(bitmap => bitmap.close());
    }).catch(error => { if (!cancelled) setState(previous => ({ ...previous, loading: false, error })); });
    return () => { cancelled = true; if (!published) bitmaps.forEach(bitmap => bitmap.close()); };
  }, [key, active]);
  return state;
}
