import React, { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { Button } from '@heroui/react';
import { AlignHorizontalSpaceAround, Copy, Sparkles } from 'lucide-react';
import { loadOverlayAssets } from '../engine/overlays';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import {
  drawCompareComposite,
  hasVisualAdjustments,
  imageDataToCanvas,
  snapSplitPosition,
  type CompareExportOptions,
  type CompareLabelLang,
  type CompareLabelPosition,
  type CompareLineStyle,
  type CompareLineWidth,
} from '../export/compareExport';
import {
  createGlassScratch,
  disposeGlassScratch,
  type BadgeSurfaceStyle,
  type GlassScratch,
} from '../export/liquidGlass';
import { prepareTimelapseEngine } from '../export/timelapseEncode';
import { tIn, useT } from '../i18n';
import { ensureLutAssets } from '../lut/lutStore';
import type { DevelopParams, PhotoItem } from '../types/editor';
import { ProSlider } from './ProSlider';
import { Segmented, Tip, Toggle } from './ui';

export function resolveCompareLabels(lang: CompareLabelLang, t: ReturnType<typeof useT>) {
  if (lang === 'en') {
    return { before: tIn('en', 'canvas.before'), after: tIn('en', 'canvas.after') };
  }
  return { before: t('canvas.before'), after: t('canvas.after') };
}

interface ComparePreviewProps {
  photo: PhotoItem;
  params: DevelopParams;
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  options: CompareExportOptions;
  onChange: (patch: Partial<CompareExportOptions>) => void;
  onCopy: () => void;
  copying: boolean;
  copyDisabled?: boolean;
}

export const ExportComparePreview: React.FC<ComparePreviewProps> = ({
  photo,
  params,
  engineRef,
  loadedPhotoIdRef,
  options,
  onChange,
  onCopy,
  copying,
  copyDisabled = false,
}) => {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buffersRef = useRef<{ before: HTMLCanvasElement; after: HTMLCanvasElement } | null>(null);
  const scratchRef = useRef<GlassScratch | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [snapped, setSnapped] = useState(false);
  const snapTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
  }, []);

  const hasEdits = useMemo(() => hasVisualAdjustments(params), [params]);
  const labels = useMemo(() => resolveCompareLabels(options.labelLang, t), [options.labelLang, t]);

  // 首次打开或照片变更时，预渲染一次高清预览缓存（before 纯净原图 + after 完整成片）
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setReady(false);
    setError(null);

    const releaseBuffers = () => {
      if (!buffersRef.current) return;
      buffersRef.current.before.width = buffersRef.current.before.height = 0;
      buffersRef.current.after.width = buffersRef.current.after.height = 0;
      buffersRef.current = null;
    };

    const run = async () => {
      const PREVIEW_MAX = 1440;
      const live = engineRef.current;
      const canUseLive = Boolean(live && loadedPhotoIdRef.current === photo.id);
      if (canUseLive && live) {
        await loadOverlayAssets(params.overlays);
        if (!active) return;
        ensureLutAssets(params, live);
        const beforeData = live.renderPreview(params, PREVIEW_MAX, undefined, { bypass: true });
        const afterData = live.renderPreview(params, PREVIEW_MAX);
        if (!active) return;
        releaseBuffers();
        buffersRef.current = {
          before: imageDataToCanvas(beforeData),
          after: imageDataToCanvas(afterData),
        };
        setReady(true);
        return;
      }

      // 回退：从图库打开导出弹窗时临时创建离屏引擎渲染预览
      const offscreen = await prepareTimelapseEngine(photo, params, 2048, controller.signal);
      try {
        if (!active) return;
        const beforeData = offscreen.renderPreview(params, PREVIEW_MAX, undefined, { bypass: true });
        const afterData = offscreen.renderPreview(params, PREVIEW_MAX);
        if (!active) return;
        releaseBuffers();
        buffersRef.current = {
          before: imageDataToCanvas(beforeData),
          after: imageDataToCanvas(afterData),
        };
        setReady(true);
      } finally {
        offscreen.dispose();
      }
    };

    void run().catch((err) => {
      if (!active || controller.signal.aborted) return;
      console.error('Compare preview failed:', err);
      setError((err as Error).message || t('err.render'));
    });

    return () => {
      active = false;
      controller.abort();
      releaseBuffers();
    };
  }, [photo, params, engineRef, loadedPhotoIdRef, t]);

  useEffect(() => {
    scratchRef.current = createGlassScratch();
    return () => {
      disposeGlassScratch(scratchRef.current);
      scratchRef.current = null;
    };
  }, []);

  // 拖动分割线或修改样式时 60fps 纯 2D 合成（零 WebGL 重绘）
  useEffect(() => {
    if (!ready || !buffersRef.current || !canvasRef.current) return;
    drawCompareComposite(
      canvasRef.current,
      buffersRef.current.before,
      buffersRef.current.after,
      options,
      labels,
      'preview',
      scratchRef.current ?? undefined,
    );
  }, [ready, options, labels]);

  const updateFromPointer = (e: PointerEvent<HTMLCanvasElement>) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const raw = (e.clientX - rect.left) / rect.width;
    const res = snapSplitPosition(raw, e.shiftKey);
    setSnapped(res.snapped);
    onChange({ splitPos: res.pos });
  };

  const leftPct = Math.round(options.splitPos * 100);
  const rightPct = 100 - leftPct;
  const isCentered = Math.abs(options.splitPos - 0.5) < 0.002;

  return (
    <div className="export-visual-pane">
      <div className={`export-preview-stage is-compare ${dragging ? 'is-dragging' : ''} ${snapped ? 'is-snapped' : ''}`}>
        {!ready && !error && (
          <div className="export-preview-status">{t('export.compare.preparing')}</div>
        )}
        {error && <div className="export-preview-status is-error">{error}</div>}
        <canvas
          ref={canvasRef}
          className="export-preview-canvas is-interactive"
          hidden={!ready}
          tabIndex={0}
          role="slider"
          aria-label={t('export.compare.splitPos')}
          aria-valuemin={2}
          aria-valuemax={98}
          aria-valuenow={leftPct}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            if (snapTimerRef.current !== null) {
              window.clearTimeout(snapTimerRef.current);
              snapTimerRef.current = null;
            }
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            updateFromPointer(e);
          }}
          onPointerMove={(e) => {
            if (!dragging || !e.isPrimary) return;
            updateFromPointer(e);
          }}
          onPointerUp={(e) => {
            if (!e.isPrimary) return;
            setDragging(false);
            setSnapped(false);
          }}
          onPointerCancel={() => {
            setDragging(false);
            setSnapped(false);
          }}
          onLostPointerCapture={() => {
            setDragging(false);
            setSnapped(false);
          }}
          onDoubleClick={() => {
            if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
            setSnapped(true);
            onChange({ splitPos: 0.5 });
            snapTimerRef.current = window.setTimeout(() => {
              snapTimerRef.current = null;
              setSnapped(false);
            }, 320);
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.05 : 0.01;
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onChange({ splitPos: snapSplitPosition(options.splitPos - step, true).pos });
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              onChange({ splitPos: snapSplitPosition(options.splitPos + step, true).pos });
            } else if (e.key === 'Home' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onChange({ splitPos: 0.5 });
            }
          }}
        />
      </div>

      <div className="export-preview-toolbar">
        <Tip tip={t('export.compare.centerTip')}>
          <Button
            size="sm"
            variant={isCentered ? 'secondary' : 'outline'}
            className={`export-pill-btn ${isCentered ? 'is-centered' : ''}`}
            onPress={() => onChange({ splitPos: 0.5 })}
          >
            <AlignHorizontalSpaceAround size={14} />
            {t('export.compare.center')}
          </Button>
        </Tip>
        <span className="export-split-readout mono">
          {t('export.compare.splitReadout', { left: leftPct, right: rightPct })}
        </span>
        <Button size="sm" variant="secondary" isDisabled={!ready || copying || copyDisabled} onPress={onCopy}>
          <Copy size={14} />
          {t('export.compare.copy')}
        </Button>
      </div>

      <p className="export-preview-hint">
        {hasEdits ? t('export.compare.dragHint') : t('export.compare.noEdits')}
      </p>
    </div>
  );
};

interface CompareControlsProps {
  options: CompareExportOptions;
  onChange: (patch: Partial<CompareExportOptions>) => void;
  onApplyXSpec: () => void;
}

export const ExportCompareControls: React.FC<CompareControlsProps> = ({ options, onChange, onApplyXSpec }) => {
  const t = useT();
  return (
    <section className="form-section">
      <div className="export-section-head">
        <h4 className="form-section-title">{t('export.compare.title')}</h4>
        <Button size="sm" variant="ghost" className="export-x-quick-btn" onPress={onApplyXSpec}>
          <Sparkles size={13} />
          {t('export.compare.applyX')}
        </Button>
      </div>

      <ProSlider
        label={t('export.compare.splitPos')}
        value={Math.round(options.splitPos * 100)}
        min={2}
        max={98}
        defaultValue={50}
        unit="%"
        onChange={(v) => onChange({ splitPos: v / 100 })}
      />

      <div className="export-compare-grid">
        <div className="export-control-row">
          <span className="export-control-label">{t('export.compare.lineWidth')}</span>
          <Segmented<CompareLineWidth>
            ariaLabel={t('export.compare.lineWidth')}
            value={options.lineWidth}
            fullWidth={false}
            onChange={(lineWidth) => onChange({ lineWidth })}
            options={[
              { id: 'none', label: t('export.compare.widthNone') },
              { id: 'thin', label: t('export.compare.widthThin') },
              { id: 'medium', label: t('export.compare.widthMedium') },
              { id: 'thick', label: t('export.compare.widthThick') },
            ]}
          />
        </div>

        {options.lineWidth !== 'none' && (
          <div className="export-control-row">
            <span className="export-control-label">{t('export.compare.lineStyle')}</span>
            <Segmented<CompareLineStyle>
              ariaLabel={t('export.compare.lineStyle')}
              value={options.lineStyle}
              fullWidth={false}
              onChange={(lineStyle) => onChange({ lineStyle })}
              options={[
                { id: 'white', label: t('export.compare.styleWhite') },
                { id: 'glass', label: t('export.compare.styleGlass') },
                { id: 'dark', label: t('export.compare.styleDark') },
              ]}
            />
          </div>
        )}

        <div className="export-toggle-pair">
          <Toggle
            isSelected={options.showHandle}
            onChange={(showHandle) => onChange({ showHandle })}
            label={t('export.compare.showHandle')}
          />
          <Toggle
            isSelected={options.showLabels}
            onChange={(showLabels) => onChange({ showLabels })}
            label={t('export.compare.showLabels')}
          />
        </div>

        {(options.showLabels || options.showHandle) && (
          <div className="export-control-row">
            <span className="export-control-label">{t('export.badgeStyle')}</span>
            <Segmented<BadgeSurfaceStyle>
              ariaLabel={t('export.badgeStyle')}
              value={options.badgeStyle}
              fullWidth={false}
              onChange={(badgeStyle) => onChange({ badgeStyle })}
              options={[
                { id: 'glass', label: t('export.badgeStyle.glass') },
                { id: 'frosted-dark', label: t('export.badgeStyle.frostedDark') },
                { id: 'frosted-light', label: t('export.badgeStyle.frostedLight') },
              ]}
            />
          </div>
        )}

        {options.showLabels && (
          <>
            <div className="export-control-row">
              <span className="export-control-label">{t('export.compare.labelPos')}</span>
              <Segmented<CompareLabelPosition>
                ariaLabel={t('export.compare.labelPos')}
                value={options.labelPosition}
                fullWidth={false}
                onChange={(labelPosition) => onChange({ labelPosition })}
                options={[
                  { id: 'top', label: t('export.compare.posTop') },
                  { id: 'bottom', label: t('export.compare.posBottom') },
                ]}
              />
            </div>

            <div className="export-control-row">
              <span className="export-control-label">{t('export.compare.labelLang')}</span>
              <Segmented<CompareLabelLang>
                ariaLabel={t('export.compare.labelLang')}
                value={options.labelLang}
                fullWidth={false}
                onChange={(labelLang) => onChange({ labelLang })}
                options={[
                  { id: 'ui', label: t('export.compare.langUi') },
                  { id: 'en', label: t('export.compare.langEn') },
                ]}
              />
            </div>
          </>
        )}
      </div>
    </section>
  );
};
