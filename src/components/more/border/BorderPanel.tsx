import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, toast } from '@heroui/react';
import { Copy, Images, Upload } from 'lucide-react';
import { subscribeBorderPendingPhoto, takePendingBorderPhoto } from '../../../borders/bridge';
import { flushBorderDraft, loadBorderDraft, saveBorderDraft } from '../../../borders/draft';
import { extractBorderMeta } from '../../../borders/meta';
import { exportBorderBatch, loadBorderFull, releaseBorderPreviewEngine } from '../../../borders/photoSource';
import { getBorderStyle } from '../../../borders/registry';
import { composeBorder, naturalBorderSize, registerStampDrawer, renderBorder } from '../../../borders/render';
import { drawStamp } from '../../../borders/stamp';
import { resolveSlotTexts } from '../../../borders/template';
import type {
  BorderDraft,
  BorderOptionValue,
  BorderStyleId,
  BorderStyleState,
  CanvasRatio,
  DateFormat,
  StampState,
} from '../../../borders/types';
import { encodeImageBlob } from '../../../export/canvasEncode';
import { cleanFilePart, FORMAT_EXT } from '../../../export/exportUtils';
import { copyImageBlob, writeImageFile } from '../../../export/writeImage';
import { guideAnchor } from '../../../guide/anchors';
import { useT } from '../../../i18n';
import type { PhotoItem } from '../../../types/editor';
import { LibraryPhotoPickerModal } from '../../LibraryPhotoPickerModal';
import { BorderExportDialog, type BorderExportOptions, type BorderExportProgress } from './BorderExportDialog';
import { BorderInspector } from './BorderInspector';
import { BorderStage } from './BorderStage';
import { BorderStyleGallery } from './BorderStyleGallery';
import { useBorderRender } from './useBorderRender';

registerStampDrawer(drawStamp);

export interface BorderPanelProps {
  photos: PhotoItem[];
  active: boolean;
}

const EMPTY_STYLE_STATE: BorderStyleState = { slots: {}, options: {} };
const COPY_MAX_LONG_EDGE = 4096;

export function BorderPanel({ photos, active }: BorderPanelProps) {
  const t = useT();
  const [draft, setDraft] = useState<BorderDraft>(loadBorderDraft);
  const [busy, setBusy] = useState(false);
  const [pickerMode, setPickerMode] = useState<'single' | 'batch' | null>(null);
  const [exportMode, setExportMode] = useState<'single' | 'batch' | null>(null);
  const [batchPhotos, setBatchPhotos] = useState<PhotoItem[]>([]);
  const [batchProgress, setBatchProgress] = useState<BorderExportProgress | null>(null);
  const [batchFailed, setBatchFailed] = useState<string[]>([]);
  const [batchFailedPhotos, setBatchFailedPhotos] = useState<PhotoItem[]>([]);
  const [targetLongEdge, setTargetLongEdge] = useState(960);

  const previewRef = useRef<HTMLCanvasElement>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  // Persist draft with throttle + flush on page unload / unmount
  useEffect(() => {
    saveBorderDraft(draft);
  }, [draft]);

  useEffect(() => {
    const onUnload = () => flushBorderDraft();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flushBorderDraft();
      batchAbortRef.current?.abort();
      releaseBorderPreviewEngine();
    };
  }, []);

  useEffect(() => {
    if (!active) releaseBorderPreviewEngine();
  }, [active]);

  // Consume pending photo immediately on openBorderEditor(photoId) so activation renders the target photo on frame 1
  const consumePendingPhoto = useCallback(() => {
    const pendingId = takePendingBorderPhoto();
    if (pendingId) {
      setDraft(prev => (prev.photoId === pendingId ? prev : { ...prev, photoId: pendingId }));
    }
  }, []);

  useEffect(() => {
    if (active) consumePendingPhoto();
  }, [active, consumePendingPhoto]);

  useEffect(() => subscribeBorderPendingPhoto(consumePendingPhoto), [consumePendingPhoto]);

  const photo = useMemo(
    () => (draft.photoId ? photos.find(p => p.id === draft.photoId) ?? null : null),
    [photos, draft.photoId],
  );
  const style = getBorderStyle(draft.styleId);
  const styleState = draft.perStyle[style.id] ?? EMPTY_STYLE_STATE;
  const stampEnabled = draft.stamp.enabled ?? style.stamp.defaultEnabled;

  // Two-pass metadata: initial photo dims until activeHandle provides developed output dims
  const [handleDims, setHandleDims] = useState<{ photoId: string; w: number; h: number } | null>(null);
  const outputSize = photo && handleDims && handleDims.photoId === photo.id
    ? { w: handleDims.w, h: handleDims.h }
    : (photo?.width && photo?.height ? { w: photo.width, h: photo.height } : null);

  const meta = useMemo(
    () => extractBorderMeta(photo, outputSize, draft.dateFormat),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [photo, outputSize?.w, outputSize?.h, draft.dateFormat],
  );
  const resolvedTexts = useMemo(
    () => resolveSlotTexts(style, styleState, meta),
    [style, styleState, meta],
  );

  const { activeHandle, rendering, error, thumbs } = useBorderRender({
    active,
    photo,
    style,
    styleState,
    meta,
    draft,
    targetLongEdge,
    previewRef,
  });

  useEffect(() => {
    if (!activeHandle) return;
    setHandleDims(prev => (
      prev && prev.photoId === activeHandle.photoId && prev.w === activeHandle.outputW && prev.h === activeHandle.outputH
        ? prev
        : { photoId: activeHandle.photoId, w: activeHandle.outputW, h: activeHandle.outputH }
    ));
  }, [activeHandle]);

  const naturalInfo = useMemo(
    () => (activeHandle
      ? naturalBorderSize({ style, photoW: activeHandle.outputW, photoH: activeHandle.outputH, meta, state: styleState, ratio: draft.ratio })
      : null),
    [activeHandle, style, meta, styleState, draft.ratio],
  );

  // Minimal draft mutators (prune overrides that match schema defaults)
  const handleStyleChange = useCallback((id: BorderStyleId) => {
    setDraft(prev => (prev.styleId === id ? prev : { ...prev, styleId: id }));
  }, []);

  const handlePickPhoto = useCallback((photoId: string) => {
    setDraft(prev => (prev.photoId === photoId ? prev : { ...prev, photoId }));
  }, []);

  const updatePerStyle = useCallback(
    (updater: (cur: BorderStyleState) => BorderStyleState) => {
      setDraft(prev => {
        const nextStyle = updater(prev.perStyle[style.id] ?? EMPTY_STYLE_STATE);
        const nextPerStyle = { ...prev.perStyle };
        if (!Object.keys(nextStyle.slots).length && !Object.keys(nextStyle.options).length) {
          delete nextPerStyle[style.id];
        } else {
          nextPerStyle[style.id] = nextStyle;
        }
        return { ...prev, perStyle: nextPerStyle };
      });
    },
    [style.id],
  );

  const handleSlotChange = useCallback(
    (slotId: string, patch: { template?: string; hidden?: boolean }) => {
      const schema = style.slots.find(s => s.id === slotId);
      updatePerStyle(cur => {
        const nextSlot = { ...(cur.slots[slotId] ?? {}), ...patch };
        if (schema) {
          if (nextSlot.template === schema.defaultTemplate) delete nextSlot.template;
          if (nextSlot.hidden === (schema.defaultHidden ?? false)) delete nextSlot.hidden;
        }
        const nextSlots = { ...cur.slots };
        if (nextSlot.template === undefined && nextSlot.hidden === undefined) delete nextSlots[slotId];
        else nextSlots[slotId] = nextSlot;
        return { slots: nextSlots, options: cur.options };
      });
    },
    [style.slots, updatePerStyle],
  );

  const handleResetSlots = useCallback(() => {
    updatePerStyle(cur => (Object.keys(cur.slots).length ? { slots: {}, options: cur.options } : cur));
  }, [updatePerStyle]);

  const handleOptionChange = useCallback(
    (id: string, value: BorderOptionValue) => {
      const schema = style.options.find(o => o.id === id);
      updatePerStyle(cur => {
        const nextOptions = { ...cur.options };
        if (schema && value === schema.default) delete nextOptions[id];
        else nextOptions[id] = value;
        return { slots: cur.slots, options: nextOptions };
      });
    },
    [style.options, updatePerStyle],
  );

  const handleRatioChange = useCallback((ratio: CanvasRatio) => {
    setDraft(prev => (prev.ratio === ratio ? prev : { ...prev, ratio }));
  }, []);

  const handleDateFormatChange = useCallback((dateFormat: DateFormat) => {
    setDraft(prev => (prev.dateFormat === dateFormat ? prev : { ...prev, dateFormat }));
  }, []);

  const handleStampChange = useCallback((patch: Partial<StampState>) => {
    setDraft(prev => ({ ...prev, stamp: { ...prev.stamp, ...patch } }));
  }, []);

  // Copy to clipboard (PNG, capped at 4096 long edge)
  const copy = useCallback(async () => {
    if (!photo || busy) return;
    setBusy(true);
    try {
      const full = await loadBorderFull(photo);
      try {
        const fullMeta = extractBorderMeta(photo, { w: full.w, h: full.h }, draft.dateFormat);
        const comp = composeBorder({ style, photoW: full.w, photoH: full.h, meta: fullMeta, state: styleState, ratio: draft.ratio });
        const longEdge = Math.max(comp.canvas.w, comp.canvas.h) > COPY_MAX_LONG_EDGE ? COPY_MAX_LONG_EDGE : undefined;
        const res = await renderBorder({
          style, photo: full.image, photoW: full.w, photoH: full.h, photoId: photo.id,
          meta: fullMeta, state: styleState, ratio: draft.ratio, stamp: draft.stamp, longEdge, quality: 'export',
        });
        let blob: Blob;
        try {
          blob = await encodeImageBlob(res.canvas, 'png');
        } finally {
          res.canvas.width = 0;
          res.canvas.height = 0;
        }
        const ok = await copyImageBlob(blob);
        toast(t(ok ? 'border.copied' : 'border.copyError'), { timeout: 2800 });
      } finally {
        full.release();
      }
    } catch {
      toast(t('border.copyError'), { timeout: 3200 });
    } finally {
      setBusy(false);
    }
  }, [photo, busy, draft.dateFormat, draft.ratio, draft.stamp, style, styleState, t]);

  // Single export
  const handleSingleExport = useCallback(
    async (opts: BorderExportOptions): Promise<'done' | 'canceled'> => {
      if (!photo) throw new Error('No photo selected');
      setBusy(true);
      try {
        const full = await loadBorderFull(photo);
        try {
          const fullMeta = extractBorderMeta(photo, { w: full.w, h: full.h }, draft.dateFormat);
          const longEdge = opts.size === 'original' ? undefined : Number(opts.size);
          const res = await renderBorder({
            style, photo: full.image, photoW: full.w, photoH: full.h, photoId: photo.id,
            meta: fullMeta, state: styleState, ratio: draft.ratio, stamp: draft.stamp, longEdge, quality: 'export',
          });
          let blob: Blob;
          try {
            blob = await encodeImageBlob(res.canvas, opts.format, opts.quality);
          } finally {
            res.canvas.width = 0;
            res.canvas.height = 0;
          }
          const saved = await writeImageFile(blob, `${opts.name}.${FORMAT_EXT[opts.format]}`, 'ask');
          return saved.status === 'canceled' ? 'canceled' : 'done';
        } finally {
          full.release();
        }
      } finally {
        setBusy(false);
      }
    },
    [photo, draft.dateFormat, draft.ratio, draft.stamp, style, styleState],
  );

  // Batch export
  const handlePickBatchPhotos = useCallback((ids: string[]) => {
    const map = new Map(photos.map(p => [p.id, p]));
    const picked = ids.map(id => map.get(id)).filter((p): p is PhotoItem => Boolean(p));
    if (!picked.length) return;
    setBatchPhotos(picked);
    setBatchProgress(null);
    setBatchFailed([]);
    setBatchFailedPhotos([]);
    setExportMode('batch');
  }, [photos]);

  const handleCancelBatch = useCallback(() => {
    batchAbortRef.current?.abort();
  }, []);

  const runBatchExport = useCallback(
    async (targetPhotos: PhotoItem[], opts: BorderExportOptions): Promise<'done' | 'canceled'> => {
      if (!targetPhotos.length) return 'canceled';
      const controller = new AbortController();
      batchAbortRef.current = controller;
      setBusy(true);
      setBatchFailed([]);
      setBatchFailedPhotos([]);
      setBatchProgress({ done: 0, total: targetPhotos.length, currentName: targetPhotos[0]?.name });
      try {
        const result = await exportBorderBatch({
          photos: targetPhotos, style, state: styleState, ratio: draft.ratio,
          dateFormat: draft.dateFormat, stamp: draft.stamp, size: opts.size,
          format: opts.format, quality: opts.quality, suffix: opts.name,
          signal: controller.signal, onProgress: setBatchProgress,
        });
        const failedIds = new Set(result.failed.map(f => f.photoId));
        const failedPhotos = targetPhotos.filter(p => failedIds.has(p.id));
        if (result.status === 'canceled') {
          if (result.written > 0 || result.failed.length > 0) {
            toast(t('border.batch.canceled', { n: result.written }), { timeout: 3600 });
          }
          if (result.failed.length > 0) {
            setBatchFailed(result.failed.map(f => f.name));
            setBatchFailedPhotos(failedPhotos);
            return 'canceled';
          }
          setExportMode(null);
          return 'canceled';
        }
        if (result.failed.length > 0) {
          setBatchFailed(result.failed.map(f => f.name));
          setBatchFailedPhotos(failedPhotos);
          toast(t('border.batch.doneWithErrors', { ok: result.written, fail: result.failed.length }), { timeout: 4500 });
          return 'canceled';
        }
        toast(t('border.batch.done', { n: result.written }), { timeout: 3200 });
        return 'done';
      } finally {
        batchAbortRef.current = null;
        setBatchProgress(null);
        setBusy(false);
      }
    },
    [draft.dateFormat, draft.ratio, draft.stamp, style, styleState, t],
  );

  const handleBatchExport = useCallback(
    (opts: BorderExportOptions) => runBatchExport(batchPhotos, opts),
    [batchPhotos, runBatchExport],
  );

  const handleRetryFailedBatch = useCallback(
    (opts: BorderExportOptions) => runBatchExport(batchFailedPhotos, opts),
    [batchFailedPhotos, runBatchExport],
  );

  const ready = Boolean(photo && activeHandle && !error);
  const statusText = !photo
    ? ''
    : busy
      ? t('border.exporting')
      : rendering || !naturalInfo
        ? t('border.status.rendering')
        : naturalInfo.clamped
          ? t('border.status.clamped', naturalInfo.size)
          : t('border.status.ready', naturalInfo.size);

  const defaultExportName = useMemo(() => {
    if (!photo) return 'border';
    const stem = cleanFilePart(photo.name.replace(/\.[^.]+$/, ''));
    return `${stem || 'photo'}_border`;
  }, [photo]);

  return (
    <section className="border-panel" aria-label={t('border.title')}>
      <header className="border-bar">
        <div className="border-titles">
          <h2>{t('border.title')}</h2>
          <p title={t('border.subtitle')}>{t('border.subtitle')}</p>
        </div>
        <div className="border-bar-actions">
          <span role="status" className="border-status">{statusText}</span>
          <Button variant="secondary" size="sm" isDisabled={!ready || busy} onPress={() => { void copy(); }}>
            <Copy size={16} />{t('border.copy')}
          </Button>
          <Button {...guideAnchor('border-export')} variant="primary" size="sm" isDisabled={!ready || busy} onPress={() => setExportMode('single')}>
            <Upload size={16} />{t('border.export')}
          </Button>
          <Button variant="secondary" size="sm" isDisabled={photos.length === 0 || busy} onPress={() => setPickerMode('batch')}>
            <Images size={16} />{t('border.batch.button')}
          </Button>
        </div>
      </header>
      <div className="border-body">
        <aside className="border-gallery-col" {...guideAnchor('border-gallery')}>
          <BorderStyleGallery value={style.id} onChange={handleStyleChange} thumbs={thumbs} disabled={busy} />
        </aside>
        <BorderStage
          active={active}
          photoId={photo?.id ?? null}
          previewRef={previewRef}
          rendering={rendering}
          error={error}
          onPickPhoto={() => setPickerMode('single')}
          onTargetLongEdgeChange={setTargetLongEdge}
        />
        <aside className="border-inspector-col">
          <BorderInspector
            photo={photo}
            meta={meta}
            style={style}
            state={styleState}
            resolvedTexts={resolvedTexts}
            ratio={draft.ratio}
            dateFormat={draft.dateFormat}
            stamp={draft.stamp}
            stampEnabled={stampEnabled}
            onPickPhoto={() => setPickerMode('single')}
            onSlotChange={handleSlotChange}
            onResetSlots={handleResetSlots}
            onOptionChange={handleOptionChange}
            onRatioChange={handleRatioChange}
            onDateFormatChange={handleDateFormatChange}
            onStampChange={handleStampChange}
          />
        </aside>
      </div>
      <LibraryPhotoPickerModal
        open={pickerMode !== null}
        photos={photos}
        title={pickerMode === 'batch' ? t('border.batch.pickTitle') : t('border.picker.title')}
        currentId={pickerMode === 'single' ? (photo?.id ?? null) : null}
        multiple={pickerMode === 'batch'}
        confirmLabel={n => t('border.batch.exportBtn', { n })}
        onSelectPhoto={picked => {
          handlePickPhoto(picked.id);
          setPickerMode(null);
        }}
        onSelectMany={handlePickBatchPhotos}
        onClose={() => setPickerMode(null)}
      />
      <BorderExportDialog
        open={exportMode !== null}
        naturalSize={exportMode === 'single' ? (naturalInfo?.size ?? null) : null}
        defaultName={exportMode === 'batch' ? '_border' : defaultExportName}
        batchCount={exportMode === 'batch' ? batchPhotos.length : undefined}
        progress={exportMode === 'batch' ? batchProgress : null}
        failedNames={exportMode === 'batch' ? batchFailed : undefined}
        onRetryFailed={exportMode === 'batch' && batchFailedPhotos.length > 0 ? handleRetryFailedBatch : undefined}
        onCancelBatch={exportMode === 'batch' ? handleCancelBatch : undefined}
        onExport={exportMode === 'batch' ? handleBatchExport : handleSingleExport}
        onClose={() => setExportMode(null)}
      />
    </section>
  );
}
