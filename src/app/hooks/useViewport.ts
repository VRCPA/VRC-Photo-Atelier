import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type RefCallback, type RefObject, type SetStateAction } from 'react';
import type { BrushSettings } from '../../components/MaskingPanel';
import { outputSize } from '../../engine/geometry';
import { vrcpa } from '../../platform/bridge';
import type { DevelopParams, ModuleMode } from '../../types/editor';

interface Point {
  x: number;
  y: number;
}

interface Size {
  w: number;
  h: number;
}

interface ViewportOptions {
  moduleMode: ModuleMode;
  photoId?: string | null;
  params: DevelopParams;
  cropMode: boolean;
  workSize: Size;
  brushOn: boolean;
  setBrush: Dispatch<SetStateAction<BrushSettings>>;
}

export function clampPan(pan: Point, zoom: number, cssW: number, cssH: number, viewportSize: Size): Point {
  if (zoom <= 1) return { x: 0, y: 0 };
  const maxX = Math.max(0, (cssW * zoom - viewportSize.w) / 2);
  const maxY = Math.max(0, (cssH * zoom - viewportSize.h) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, pan.x)),
    y: Math.max(-maxY, Math.min(maxY, pan.y)),
  };
}

export function zoomAroundPoint(
  point: Point,
  currentZoom: number,
  nextZoom: number,
  currentPan: Point,
  cssW: number,
  cssH: number,
  viewportSize: Size,
): Point {
  if (nextZoom <= 1) return { x: 0, y: 0 };
  const qx = (point.x - currentPan.x) / currentZoom;
  const qy = (point.y - currentPan.y) / currentZoom;
  return clampPan({ x: point.x - qx * nextZoom, y: point.y - qy * nextZoom }, nextZoom, cssW, cssH, viewportSize);
}

interface Viewport {
  stageRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefCallback<HTMLDivElement>;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  pan: Point;
  setPan: Dispatch<SetStateAction<Point>>;
  isPanning: boolean;
  setIsPanning: Dispatch<SetStateAction<boolean>>;
  panStartRef: RefObject<Point>;
  viewportSize: Size;
  outDims: Size;
  cropDims: Size;
  cssW: number;
  cssH: number;
  dpr: number;
  zoom100: number;
  maxZoom: number;
}

export function useViewport({ moduleMode, photoId, params, cropMode, workSize, brushOn, setBrush }: ViewportOptions): Viewport {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  // Hydration and low-memory suspension can replace the DOM without changing modules.
  const [viewportElement, viewportRef] = useState<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ w: 1000, h: 700 });

  useLayoutEffect(() => {
    const el = viewportElement;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const w = Math.max(100, r.width - 40);
      const h = Math.max(100, r.height - 40);
      setViewportSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewportElement, moduleMode]);

  const outDims = useMemo(() => {
    if (!workSize.w) return { w: 1200, h: 800 };
    return outputSize(workSize.w, workSize.h, params.crop, cropMode);
  }, [workSize, params.crop, cropMode]);

  const cropDims = useMemo(() => {
    if (!workSize.w) return outDims;
    return outputSize(workSize.w, workSize.h, params.crop, false);
  }, [workSize, params.crop, outDims]);

  const fit = Math.min(viewportSize.w / outDims.w, viewportSize.h / outDims.h);
  const cssW = Math.max(1, Math.round(outDims.w * fit));
  const cssH = Math.max(1, Math.round(outDims.h * fit));
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  /** 1:1（100%）时的缩放倍数 */
  const zoom100 = Math.max(1, outDims.w / (cssW * dpr));
  const maxZoom = Math.max(8, zoom100 * 4);

  const wheelStateRef = useRef({ zoom, pan, maxZoom, brushOn: false, cssW, cssH, viewportSize });
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsPanning(false);
    wheelStateRef.current = { ...wheelStateRef.current, zoom: 1, pan: { x: 0, y: 0 } };
  }, [photoId]);
  useEffect(() => {
    setPan((prev) => {
      const next = clampPan(prev, zoom, cssW, cssH, viewportSize);
      return next.x === prev.x && next.y === prev.y ? prev : next;
    });
  }, [zoom, cssW, cssH, viewportSize]);
  useEffect(() => {
    // 全局阻止 Ctrl+滚轮 触发浏览器/Chromium 页面缩放
    const blockZoom = (e: WheelEvent) => {
      if (moduleMode !== 'more' && e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('wheel', blockZoom, { passive: false });
    return () => window.removeEventListener('wheel', blockZoom);
  }, [moduleMode]);
  useEffect(() => {
    const el = viewportElement;
    if (!el) return;
    const isMac = vrcpa?.platform === 'darwin';
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const st = wheelStateRef.current;
      if (isMac) {
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
        if (dy === 0) return;
        // macOS 触控板双指捏合由 Chromium 附带 ctrlKey（不按物理 Cmd）；画笔大小改用 Cmd+滚轮以免劫持捏合缩放
        if (st.brushOn && e.metaKey) {
          const factor = Math.exp(-dy * 0.0015);
          setBrush((b) => ({ ...b, radius: Math.max(0.003, Math.min(0.3, b.radius * factor)) }));
          return;
        }
        if (st.brushOn && e.shiftKey) {
          setBrush((b) => ({ ...b, feather: Math.max(0, Math.min(100, b.feather - dy * 0.12)) }));
          return;
        }
        const rect = el.getBoundingClientRect();
        const px = e.clientX - rect.left - rect.width / 2;
        const py = e.clientY - rect.top - rect.height / 2;
        const z0 = st.zoom;
        const factor = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0014));
        const z1 = Math.max(0.5, Math.min(st.maxZoom, z0 * factor));
        const nextPan = zoomAroundPoint({ x: px, y: py }, z0, z1, st.pan, st.cssW, st.cssH, st.viewportSize);
        wheelStateRef.current = { ...st, zoom: z1, pan: nextPan };
        setZoom(z1);
        setPan(nextPan);
        return;
      }
      const dir = e.deltaY < 0 ? 1 : -1;
      if (st.brushOn && (e.ctrlKey || e.metaKey)) {
        // Ctrl + 滚轮：画笔大小
        setBrush((b) => ({ ...b, radius: Math.max(0.003, Math.min(0.3, b.radius * (dir > 0 ? 1.12 : 1 / 1.12))) }));
        return;
      }
      if (st.brushOn && e.shiftKey) {
        // Shift + 滚轮：画笔羽化
        setBrush((b) => ({ ...b, feather: Math.max(0, Math.min(100, b.feather + dir * 5)) }));
        return;
      }
      // 以光标为中心缩放
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left - rect.width / 2;
      const py = e.clientY - rect.top - rect.height / 2;
      const z0 = st.zoom;
      const z1 = Math.max(0.5, Math.min(st.maxZoom, z0 * (dir > 0 ? 1.15 : 1 / 1.15)));
      const nextPan = zoomAroundPoint({ x: px, y: py }, z0, z1, st.pan, st.cssW, st.cssH, st.viewportSize);
      wheelStateRef.current = { ...st, zoom: z1, pan: nextPan };
      setZoom(z1);
      setPan(nextPan);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    // WebKit (macOS WKWebView) emits non-standard gesture* events for trackpad pinch zoom.
    let gestureScale = 1;
    type WebKitGestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (raw: Event) => {
      const e = raw as WebKitGestureEvent;
      e.preventDefault();
      gestureScale = typeof e.scale === 'number' && e.scale > 0 ? e.scale : 1;
    };
    const onGestureChange = (raw: Event) => {
      const e = raw as WebKitGestureEvent;
      e.preventDefault();
      const nextScale = typeof e.scale === 'number' && e.scale > 0 ? e.scale : 1;
      const factor = nextScale / gestureScale;
      gestureScale = nextScale;
      if (!Number.isFinite(factor) || Math.abs(factor - 1) < 1e-4) return;
      const st = wheelStateRef.current;
      const rect = el.getBoundingClientRect();
      const px = (Number.isFinite(e.clientX) ? e.clientX : rect.left + rect.width / 2) - rect.left - rect.width / 2;
      const py = (Number.isFinite(e.clientY) ? e.clientY : rect.top + rect.height / 2) - rect.top - rect.height / 2;
      const z0 = st.zoom;
      const z1 = Math.max(0.5, Math.min(st.maxZoom, z0 * factor));
      const nextPan = zoomAroundPoint({ x: px, y: py }, z0, z1, st.pan, st.cssW, st.cssH, st.viewportSize);
      wheelStateRef.current = { ...st, zoom: z1, pan: nextPan };
      setZoom(z1);
      setPan(nextPan);
    };
    const onGestureEnd = (raw: Event) => {
      raw.preventDefault();
      gestureScale = 1;
    };
    if (isMac) {
      el.addEventListener('gesturestart', onGestureStart, { passive: false });
      el.addEventListener('gesturechange', onGestureChange, { passive: false });
      el.addEventListener('gestureend', onGestureEnd, { passive: false });
    }
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (isMac) {
        el.removeEventListener('gesturestart', onGestureStart);
        el.removeEventListener('gesturechange', onGestureChange);
        el.removeEventListener('gestureend', onGestureEnd);
      }
    };
  }, [viewportElement, setBrush]);
  wheelStateRef.current = { zoom, pan, maxZoom, brushOn, cssW, cssH, viewportSize };

  return {
    stageRef, viewportRef, zoom, setZoom, pan, setPan, isPanning, setIsPanning, panStartRef,
    viewportSize, outDims, cropDims, cssW, cssH, dpr, zoom100, maxZoom,
  };
}
