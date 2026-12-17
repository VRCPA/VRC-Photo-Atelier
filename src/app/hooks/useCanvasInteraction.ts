import { useMemo, useRef, useState, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from 'react';
import type { toast } from '@heroui/react';
import type { BrushSettings } from '../../components/MaskingPanel';
import { X_PANEL_RATIOS } from '../../constants/defaults';
import type { CropHandle, DragMode, MaskHandle } from '../../develop/dragMode';
import { dragAngle, dragCropRect, straightenFromDrag } from '../../develop/cropDrag';
import { dragMaskShape, extendBrushStroke } from '../../develop/maskDrag';
import { neutralWhiteBalance } from '../../engine/autoTone';
import { computeGeometry, outputToSource, sourceToOutput } from '../../engine/geometry';
import type { WebGLPhotoEngine } from '../../engine/WebGLEngine';
import { snapSplitPosition } from '../../export/compareExport';
import { t } from '../../i18n';
import type { BrushStroke, CropSettings, DevelopParams, MaskComponent, MaskLayer, XSplitSettings } from '../../types/editor';
import { clampPan } from './useViewport';

interface Point {
  x: number;
  y: number;
}

interface Size {
  w: number;
  h: number;
}

interface UV {
  u: number;
  v: number;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

type OverlayPoint = Point & UV;
type MaskOverlay =
  | { kind: 'linear'; a: OverlayPoint; b: OverlayPoint; nx: number; ny: number; mid: OverlayPoint }
  | { kind: 'radial'; outline: string; inner: string; c: OverlayPoint; rx: OverlayPoint; ry: OverlayPoint };

interface CanvasInteractionOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  engineRef: RefObject<WebGLPhotoEngine | null>;
  spaceDownRef: RefObject<boolean>;
  panStartRef: RefObject<Point>;
  workSize: Size;
  outDims: Size;
  viewportSize: Size;
  cssW: number;
  cssH: number;
  pan: Point;
  zoom: number;
  isPanning: boolean;
  setPan: Dispatch<SetStateAction<Point>>;
  setIsPanning: Dispatch<SetStateAction<boolean>>;
  setSplitPos: (position: number) => void;
  params: DevelopParams;
  activeMask: MaskLayer | null;
  activeComp: MaskComponent | null;
  isLightMask: boolean;
  cropMode: boolean;
  maskToolOn: boolean;
  brushOn: boolean;
  brush: BrushSettings;
  wbPickerActive: boolean;
  setWbPickerActive: (active: boolean) => void;
  samplingColor: boolean;
  handleUpdateParams: (patch: Partial<DevelopParams> | ((params: DevelopParams) => Partial<DevelopParams> | null)) => void;
  handleCommitHistory: (label: string, explicitParams?: DevelopParams) => void;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
}

interface CanvasInteraction {
  cursorUv: UV | null;
  setCursorUv: (uv: UV | null) => void;
  cursorRgb: RGB | null;
  setCursorRgb: (rgb: RGB | null) => void;
  setDragMode: (mode: DragMode) => void;
  setDraggingSplit: (dragging: boolean) => void;
  cropK: number;
  overlay: MaskOverlay | null;
  brushRingPx: number;
  handleApplyAspect: (ratio: CropSettings['aspectRatio']) => void;
  handleApplyXSplit: (settings: XSplitSettings | null) => void;
  startHandleDrag: (mode: DragMode) => (event: PointerEvent) => void;
  handleCanvasPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  handleCanvasPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  handleCanvasPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
}

const ASPECTS: Record<string, number> = {
  '1:1': 1,
  '4:5': 4 / 5,
  '3:2': 3 / 2,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

export function useCanvasInteraction({
  stageRef, engineRef, spaceDownRef, panStartRef, workSize, outDims, viewportSize, cssW, cssH, pan, zoom,
  isPanning, setPan, setIsPanning, setSplitPos, params, activeMask, activeComp, isLightMask,
  cropMode, maskToolOn, brushOn, brush, wbPickerActive, setWbPickerActive, samplingColor,
  handleUpdateParams, handleCommitHistory, showToast,
}: CanvasInteractionOptions): CanvasInteraction {
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [cursorUv, setCursorUv] = useState<UV | null>(null);
  const [cursorRgb, setCursorRgb] = useState<RGB | null>(null);
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const dragStartRef = useRef<{ u: number; v: number; crop?: CropSettings; comp?: MaskComponent; angle?: number } | null>(null);
  const didMutateRef = useRef(false);

  /* ------------------------------ 裁剪 ------------------------------ */

  const orientedAspect = useMemo(() => {
    if (!workSize.w) return 1.5;
    const g = computeGeometry(workSize.w, workSize.h, params.crop);
    return g.orientedW / g.orientedH;
  }, [workSize, params.crop]);

  const handleApplyAspect = (ratio: CropSettings['aspectRatio']) => {
    const c = params.crop;
    if (ratio === 'free') {
      const next = { ...c, aspectRatio: 'free' as const };
      handleUpdateParams({ crop: next });
      handleCommitHistory(t('hist.aspect', { ratio: t('crop.free') }), { ...params, crop: next });
      return;
    }
    let target = ratio === 'original' ? orientedAspect : ASPECTS[ratio];
    if (ratio !== 'original' && orientedAspect < 1 && target > 1) target = 1 / target;
    // 在定向 UV 中：w/h (uv) = target / orientedAspect
    const r = target / orientedAspect;
    let w = 1;
    let h = 1;
    if (r > 1) h = 1 / r;
    else w = r;
    const keepSplit = c.aspectRatio === 'x' && c.xSplit?.ratio === 'auto';
    const next = { ...c, aspectRatio: keepSplit ? ('x' as const) : ratio, x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    handleUpdateParams({ crop: next });
    handleCommitHistory(t('hist.aspect', { ratio: ratio === 'original' ? t('crop.original') : ratio }), { ...params, crop: next });
  };

  /** X 分割：按 张数 × 单张比例 锁定裁剪框，尽量保持原裁剪中心 */
  const handleApplyXSplit = (xs: XSplitSettings | null) => {
    const c = params.crop;
    if (!xs) {
      const next = { ...c, aspectRatio: 'free' as const };
      handleUpdateParams({ crop: next });
      handleCommitHistory(t('hist.xSplitOff'), { ...params, crop: next });
      return;
    }
    if (xs.ratio === 'auto') {
      // 保持高度，只按宽度等分。从固定比例切换过来时恢复完整画面（固定比例会把裁剪框压扁）
      const fromFixed = c.aspectRatio === 'x' && c.xSplit && c.xSplit.ratio !== 'auto';
      const rect = fromFixed ? { x: 0, y: 0, w: 1, h: 1 } : { x: c.x, y: c.y, w: c.w, h: c.h };
      const next = { ...c, ...rect, aspectRatio: 'x' as const, xSplit: xs };
      handleUpdateParams({ crop: next });
      handleCommitHistory(t('hist.xSplit', { n: xs.count }), { ...params, crop: next });
      return;
    }
    const target = xs.count * X_PANEL_RATIOS[xs.ratio];
    const r = target / orientedAspect;
    let w = 1;
    let h = 1;
    if (r > 1) h = 1 / r;
    else w = r;
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    const x = Math.max(0, Math.min(1 - w, cx - w / 2));
    const y = Math.max(0, Math.min(1 - h, cy - h / 2));
    const next = { ...c, aspectRatio: 'x' as const, xSplit: xs, x, y, w, h };
    handleUpdateParams({ crop: next });
    handleCommitHistory(t('hist.xSplit', { n: xs.count }), { ...params, crop: next });
  };

  const cropK = workSize.w ? computeGeometry(workSize.w, workSize.h, params.crop).straightenScale : 1;
  const toSrc = (u: number, v: number) => outputToSource({ x: u, y: v }, workSize.w || 1, workSize.h || 1, params.crop, cropMode);
  const toOut = (x: number, y: number) => sourceToOutput({ x, y }, workSize.w || 1, workSize.h || 1, params.crop, cropMode);

  const getCanvasUv = (e: PointerEvent<HTMLElement>) => {
    const canvas = stageRef.current;
    if (!canvas) return { u: 0.5, v: 0.5 };
    const rect = canvas.getBoundingClientRect();
    return {
      u: (e.clientX - rect.left) / rect.width,
      v: (e.clientY - rect.top) / rect.height,
    };
  };
  const clamp01 = (p: { x: number; y: number }) => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) });

  const updateComponent = (patch: Partial<MaskComponent> | ((c: MaskComponent) => Partial<MaskComponent> | null), dragging = false) => {
    if (!activeMask || !activeComp) return;
    handleUpdateParams((live) => {
      const mask = live.masks.find((m) => m.id === activeMask.id);
      const comp = mask?.components.find((c) => c.id === activeComp.id);
      if (!mask || !comp) return null;
      const next = typeof patch === 'function' ? patch(comp) : patch;
      if (!next || !Object.keys(next).some((key) => next[key as keyof MaskComponent] !== comp[key as keyof MaskComponent])) return null;
      if (dragging) didMutateRef.current = true;
      return {
        masks: live.masks.map((m) => m === mask
          ? { ...m, components: m.components.map((c) => c === comp ? { ...c, ...next } : c) }
          : m),
      };
    });
  };

  const updateDraggedCrop = (patch: Partial<CropSettings>) => {
    handleUpdateParams((live) => {
      if (!Object.keys(patch).some((key) => patch[key as keyof CropSettings] !== live.crop[key as keyof CropSettings])) return null;
      didMutateRef.current = true;
      return { crop: { ...live.crop, ...patch } };
    });
  };

  const handleCanvasPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (e.button === 1 || (e.button === 0 && spaceDownRef.current)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      return;
    }
    const { u, v } = getCanvasUv(e);
    const s = toSrc(u, v);
    const engine = engineRef.current;

    if (wbPickerActive && engine) {
      const sc = clamp01(s);
      const px = engine.sampleSource(sc.x, sc.y, 3);
      const wb = neutralWhiteBalance(px);
      if (wb) {
        const next = { ...params, temp: wb.temp, tint: wb.tint };
        handleUpdateParams(next);
        handleCommitHistory(t('hist.wb', { temp: wb.temp, tint: wb.tint }), next);
        showToast(t('toast.wb', { temp: wb.temp, tint: wb.tint }));
      } else showToast(t('toast.wbBad'));
      setWbPickerActive(false);
      return;
    }

    if (maskToolOn && activeComp?.type === 'colorRange' && samplingColor && engine) {
      const sc = clamp01(s);
      const px = engine.sampleSource(sc.x, sc.y, 2);
      updateComponent((c) => ({
        samples: e.shiftKey ? [...(c.samples ?? []), px].slice(-5) : [px],
      }));
      handleCommitHistory(t('hist.colorSample'));
      return;
    }

    if (cropMode && e.button === 0) {
      didMutateRef.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStartRef.current = {
        u,
        v,
        crop: { ...params.crop },
        angle: dragAngle(u, v, cssW, cssH),
      };
      setDragMode('crop-rotate');
      return;
    }

    if (brushOn) {
      if (e.button !== 0) return;
      didMutateRef.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragMode(isLightMask && (brush.straight || e.shiftKey) ? 'brush-line' : 'brush');
      const stroke: BrushStroke = {
        points: [{ x: s.x, y: s.y }],
        radius: brush.radius,
        feather: brush.feather / 100,
        flow: brush.flow / 100,
        erase: brush.erase || e.altKey,
      };
      updateComponent((c) => ({ strokes: [...c.strokes, stroke] }), true);
      return;
    }

    if (zoom > 1 && e.button === 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    }
  };

  const startHandleDrag = (mode: DragMode) => (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || spaceDownRef.current) return;
    e.stopPropagation();
    didMutateRef.current = false;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const canvas = stageRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      dragStartRef.current = {
        u: (e.clientX - rect.left) / rect.width,
        v: (e.clientY - rect.top) / rect.height,
        crop: { ...params.crop },
        comp: activeComp ? { ...activeComp } : undefined,
      };
    }
    setDragMode(mode);
  };

  const handleDragMove = (u: number, v: number) => {
    if (!dragMode) return false;
    const s = toSrc(u, v);
    if (dragMode === 'brush' || dragMode === 'brush-line') {
      const line = dragMode === 'brush-line';
      updateComponent((c) => extendBrushStroke(c, s, line), true);
      return true;
    }
    if (dragMode === 'crop-rotate') {
      const st = dragStartRef.current;
      if (st?.crop) {
        const next = straightenFromDrag(st.crop.straighten, st.angle ?? 0, dragAngle(u, v, cssW, cssH));
        updateDraggedCrop({ straighten: next });
      }
    } else if (dragMode.startsWith('crop')) {
      const st = dragStartRef.current;
      if (st?.crop) {
        // 裁剪参数在“拉直放大后的定向 UV”空间；裁剪视图未放大，故屏幕位移 × k
        const du = (u - st.u) * cropK;
        const dv = (v - st.v) * cropK;
        const rect = du === 0 && dv === 0
          ? { x: st.crop.x, y: st.crop.y, w: st.crop.w, h: st.crop.h }
          : dragCropRect(dragMode as CropHandle, st.crop, du, dv);
        if (rect) updateDraggedCrop(rect);
      }
    } else {
      const st = dragStartRef.current;
      const patch = dragMaskShape(dragMode as MaskHandle, s, st ? toSrc(st.u, st.v) : null, st?.comp, activeComp);
      if (patch) updateComponent(patch, true);
    }
    return true;
  };

  const handleCanvasPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    const { u, v } = getCanvasUv(e);
    setCursorUv({ u, v });
    if (engineRef.current && !dragMode) {
      const rgb = engineRef.current.samplePixel(u, v);
      setCursorRgb(rgb);
    }
    if (draggingSplit) {
      setSplitPos(snapSplitPosition(u, e.shiftKey).pos);
      return;
    }
    if (handleDragMove(u, v)) return;
    if (isPanning) {
      setPan(clampPan({ x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y }, zoom, cssW, cssH, viewportSize));
    }
  };

  const handleCanvasPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (draggingSplit) setDraggingSplit(false);
    if (dragMode) {
      const mode = dragMode;
      if (mode === 'brush-line' && e.type === 'pointerup') {
        const { u, v } = getCanvasUv(e);
        handleDragMove(u, v);
      }
      setDragMode(null);
      dragStartRef.current = null;
      if (didMutateRef.current) handleCommitHistory(
        mode === 'brush' || mode === 'brush-line'
          ? t('hist.brush')
          : mode === 'crop-rotate'
            ? t('hist.straighten', { deg: params.crop.straighten })
            : mode.startsWith('crop')
              ? t('hist.crop')
              : t('hist.maskShape')
      );
    }
    didMutateRef.current = false;
    if (isPanning) setIsPanning(false);
  };

  /* ------------------------------ 叠加层几何 ------------------------------ */

  const overlay = useMemo(() => {
    if (!maskToolOn || !activeComp || !workSize.w) return null;
    const P = (x: number, y: number) => {
      const o = toOut(x, y);
      return { x: o.x * cssW, y: o.y * cssH, u: o.x, v: o.y };
    };
    if (activeComp.type === 'linear') {
      const a = P(activeComp.x1, activeComp.y1);
      const b = P(activeComp.x2, activeComp.y2);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * Math.max(cssW, cssH) * 1.5;
      const ny = (dx / len) * Math.max(cssW, cssH) * 1.5;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 };
      return { kind: 'linear' as const, a, b, nx, ny, mid };
    }
    if (activeComp.type === 'radial') {
      const pts: string[] = [];
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        const p = P(activeComp.cx + Math.cos(t) * activeComp.rx, activeComp.cy + Math.sin(t) * activeComp.ry);
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      const inner: string[] = [];
      const f = 1 - activeComp.feather / 100;
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        const p = P(activeComp.cx + Math.cos(t) * activeComp.rx * f, activeComp.cy + Math.sin(t) * activeComp.ry * f);
        inner.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      return {
        kind: 'radial' as const,
        outline: pts.join(' '),
        inner: inner.join(' '),
        c: P(activeComp.cx, activeComp.cy),
        rx: P(activeComp.cx + activeComp.rx, activeComp.cy),
        ry: P(activeComp.cx, activeComp.cy - activeComp.ry),
      };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maskToolOn, activeComp, workSize, params.crop, cropMode, cssW, cssH]);

  const brushRingPx = useMemo(() => {
    if (!workSize.w) return 20;
    const g = computeGeometry(workSize.w, workSize.h, params.crop);
    const longEdge = Math.max(workSize.w, workSize.h);
    const outPxW = outDims.w;
    return ((brush.radius * longEdge * g.straightenScale) / outPxW) * cssW * 2;
  }, [brush.radius, workSize, params.crop, outDims.w, cssW]);


  return {
    cursorUv, setCursorUv, cursorRgb, setCursorRgb, setDragMode, setDraggingSplit, cropK, overlay, brushRingPx,
    handleApplyAspect, handleApplyXSplit, startHandleDrag, handleCanvasPointerDown, handleCanvasPointerMove, handleCanvasPointerUp,
  };
}
