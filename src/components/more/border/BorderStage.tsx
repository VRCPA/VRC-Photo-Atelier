import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@heroui/react';
import { Frame, ImagePlus, Loader2, Minus, Plus, Scaling } from 'lucide-react';
import { guideAnchor } from '../../../guide/anchors';
import { useT } from '../../../i18n';
import { vrcpa } from '../../../platform/bridge';
import { IconButton, Tip } from '../../ui';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

export interface BorderStageProps {
  active: boolean;
  photoId: string | null;
  previewRef: RefObject<HTMLCanvasElement | null>;
  rendering: boolean;
  error: string;
  onPickPhoto: () => void;
  onTargetLongEdgeChange: (longEdge: number) => void;
}

/** Interactive preview viewport with cursor-anchored wheel zoom, free drag pan, and HeroUI zoom HUD. */
export function BorderStage({
  active,
  photoId,
  previewRef,
  rendering,
  error,
  onPickPhoto,
  onTargetLongEdgeChange,
}: BorderStageProps) {
  const t = useT();
  const stageRef = useRef<HTMLDivElement>(null);
  const panDragRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [stageLongEdge, setStageLongEdge] = useState(960);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [renderZoom, setRenderZoom] = useState(1);
  const [panning, setPanning] = useState(false);

  const hasPhoto = Boolean(photoId);

  // Track stage size for crisp preview resolution
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const long = Math.max(rect.width, rect.height);
      if (long > 0) setStageLongEdge(Math.round(long));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset viewport when switching to a different photo (keep zoom/pan while editing the same photo)
  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 });
    setRenderZoom(1);
    panDragRef.current = null;
    setPanning(false);
  }, [photoId]);

  // Debounce high-res canvas scale when zoomed in so wheel zoom stays 60fps
  useEffect(() => {
    const target = Math.min(2.5, Math.max(1, Math.round(view.zoom * 4) / 4));
    if (target === renderZoom) return;
    const timer = setTimeout(() => setRenderZoom(target), 140);
    return () => clearTimeout(timer);
  }, [view.zoom, renderZoom]);

  // Report desired preview backing longEdge to the renderer hook
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const cap = renderZoom > 1 ? 3200 : 1600;
    onTargetLongEdgeChange(Math.min(cap, Math.max(320, Math.round(stageLongEdge * dpr * renderZoom))));
  }, [stageLongEdge, renderZoom, onTargetLongEdgeChange]);

  // Cursor-anchored wheel zoom
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !active || !hasPhoto) return;
    const isMac = vrcpa?.platform === 'darwin';
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const dy = isMac ? (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY) : e.deltaY;
      if (isMac && dy === 0) return;
      const rect = el.getBoundingClientRect();
      const px = e.clientX - (rect.left + rect.width / 2);
      const py = e.clientY - (rect.top + rect.height / 2);
      const factor = Math.exp(-dy * (isMac && e.ctrlKey ? 0.01 : 0.0018));
      setView(prev => {
        const nextZoom = clampZoom(prev.zoom * factor);
        const k = nextZoom / prev.zoom;
        return { zoom: nextZoom, x: px - (px - prev.x) * k, y: py - (py - prev.y) * k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [active, hasPhoto]);

  const resetView = useCallback(() => {
    setView({ zoom: 1, x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback((factor: number) => {
    setView(prev => {
      const nextZoom = clampZoom(prev.zoom * factor);
      const k = nextZoom / prev.zoom;
      return { zoom: nextZoom, x: prev.x * k, y: prev.y * k };
    });
  }, []);

  const endDrag = () => {
    panDragRef.current = null;
    setPanning(false);
  };

  return (
    <div
      ref={stageRef}
      className="border-stage"
      tabIndex={hasPhoto ? 0 : -1}
      data-has-photo={hasPhoto ? 'true' : undefined}
      data-panning={panning ? 'true' : undefined}
      {...guideAnchor('border-stage')}
      onPointerDown={e => {
        if (!hasPhoto || (e.button !== 0 && e.button !== 1)) return;
        if ((e.target as HTMLElement).closest('button, .border-zoom-hud')) return;
        e.preventDefault();
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        panDragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: view.x, origY: view.y };
        setPanning(true);
      }}
      onPointerMove={e => {
        const drag = panDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        setView(prev => ({ ...prev, x: drag.origX + (e.clientX - drag.startX), y: drag.origY + (e.clientY - drag.startY) }));
      }}
      onPointerUp={e => { if (panDragRef.current?.pointerId === e.pointerId) endDrag(); }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={e => {
        if (!hasPhoto || (e.target as HTMLElement).closest('button, .border-zoom-hud')) return;
        resetView();
      }}
      onKeyDown={e => {
        if (!hasPhoto) return;
        if (e.key === '=' || e.key === '+') { e.preventDefault(); stepZoom(1.25); }
        else if (e.key === '-') { e.preventDefault(); stepZoom(1 / 1.25); }
        else if (e.key === '0') { e.preventDefault(); resetView(); }
      }}
    >
      {hasPhoto ? (
        <>
          <div
            className="border-stage-viewport"
            style={{ transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})` }}
          >
            <canvas ref={previewRef} className="border-preview" aria-label={t('border.title')} />
          </div>
          {rendering && (
            <span className="border-stage-busy">
              <Loader2 size={16} className="spin" />
            </span>
          )}
          <div className="border-zoom-hud" role="toolbar" aria-label={t('comic.fit')}>
            <IconButton
              icon={<Minus size={14} />}
              label={t('comic.zoomOut')}
              isDisabled={view.zoom <= MIN_ZOOM + 0.001}
              onPress={() => stepZoom(1 / 1.25)}
            />
            <Tip tip={t('comic.fit')}>
              <Button size="sm" variant="ghost" className="border-zoom-readout" onPress={resetView}>
                {`${Math.round(view.zoom * 100)}%`}
              </Button>
            </Tip>
            <IconButton
              icon={<Plus size={14} />}
              label={t('comic.zoomIn')}
              isDisabled={view.zoom >= MAX_ZOOM - 0.001}
              onPress={() => stepZoom(1.25)}
            />
            <IconButton
              icon={<Scaling size={14} />}
              label={t('comic.fit')}
              isDisabled={Math.abs(view.zoom - 1) < 0.001 && Math.abs(view.x) < 0.5 && Math.abs(view.y) < 0.5}
              onPress={resetView}
            />
          </div>
        </>
      ) : (
        <div className="border-empty">
          <Frame size={32} aria-hidden />
          <h3>{t('border.empty.title')}</h3>
          <p>{t('border.empty.desc')}</p>
          <Button variant="primary" onPress={onPickPhoto}>
            <ImagePlus size={16} />{t('border.pickPhoto')}
          </Button>
        </div>
      )}
      {error && <div className="border-error" role="alert">{error}</div>}
    </div>
  );
}
