import { useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { toast } from '@heroui/react';
import { aiCacheKey, pinAiCache } from '../../ai/segmentation';
import { outputSize } from '../../engine/geometry';
import { loadOverlayAssets } from '../../engine/overlays';
import type { WebGLPhotoEngine } from '../../engine/WebGLEngine';
import { encodeCanvas, encodeImageBlob, scaleCanvas } from '../../export/canvasEncode';
import {
  imageDataToCanvas,
  renderCompareFullCanvasAsync,
  type CompareExportOptions,
  type CompareLabelTexts,
} from '../../export/compareExport';
import { buildExportName, fillWatermark, splitName } from '../../export/exportUtils';
import { createExportTaskRunner, type ExportTaskState } from '../../export/exportTask';
import { drawCompareChrome } from '../../export/liquidGlass';
import {
  exportTimelapseVideo,
  prepareTimelapseEngine,
  type StageLabelResolver,
  type TimelapseExportProgress,
} from '../../export/timelapseEncode';
import type { TimelapseOptions } from '../../export/timelapsePlan';
import { copyImageBlob } from '../../export/writeImage';
import { getLocale, LOCALE_TAG, t } from '../../i18n';
import { buildLutExport, type LutExportOptions } from '../../lut/exportLut';
import { ensureLutAssets, saveLutExportFile, serializePresetParams } from '../../lut/lutStore';
import { getSettings, updateSettings, type ExportSettings } from '../../settings/settings';
import { getMemoryProfile } from '../../settings/memoryProfile';
import type { DevelopParams, PhotoItem, XSplitSettings } from '../../types/editor';
import { vrcpa } from '../../platform/bridge';

interface ExportActionsOptions {
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  currentPhoto: PhotoItem;
  params: DevelopParams;
  xSplit: XSplitSettings | null;
  workspace: string | null;
  ensureHydrated?: (id: string) => Promise<PhotoItem>;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
}

interface ExportActions {
  exportTask: ExportTaskState | null;
  cancelExportTask: () => void;
  retryExportTask: () => void;
  dismissExportTask: () => void;
  handleExportCurrentImage: (opts?: ExportSettings) => Promise<number>;
  handleRunExport: (opts: ExportSettings, remember: boolean) => void;
  handleExportCompareImage: (
    opts: ExportSettings,
    compareOpts: CompareExportOptions,
    texts: CompareLabelTexts,
    remember: boolean,
  ) => Promise<number>;
  handleCopyCompareImage: (compareOpts: CompareExportOptions, texts: CompareLabelTexts) => Promise<boolean>;
  handleExportTimelapse: (
    opts: ExportSettings,
    timelapseOpts: TimelapseOptions,
    resolveLabel: StageLabelResolver,
    onProgress: (p: TimelapseExportProgress) => void,
    signal: AbortSignal,
  ) => Promise<'written' | 'canceled' | 'failed'>;
  handleExportPresetJson: () => void;
  handleExportLut: (opts: LutExportOptions) => Promise<'written' | 'canceled' | 'failed'>;
}

const isAbortError = (err: unknown): boolean =>
  Boolean(err && typeof err === 'object' && 'name' in err && err.name === 'AbortError');

function drawWatermarkIfEnabled(canvas: HTMLCanvasElement, opts: ExportSettings, photo: PhotoItem): void {
  const vrc = photo.vrc;
  const wmText = fillWatermark(opts.watermarkText, {
    world: vrc?.world,
    author: vrc?.author,
    date: (vrc?.takenAt ? new Date(vrc.takenAt) : new Date()).toLocaleDateString(LOCALE_TAG[getLocale()]),
  });
  if (!opts.watermarkEnabled || !wmText) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const fontSize = Math.max(10, Math.round((Math.min(canvas.width, canvas.height) * opts.watermarkSize) / 100));
  ctx.save();
  ctx.font = `500 ${fontSize}px "Inter Variable", "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", system-ui, sans-serif`;
  ctx.globalAlpha = opts.watermarkOpacity / 100;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = Math.max(2, fontSize * 0.25);
  const pad = Math.round(fontSize * 1.2);
  const pos = opts.watermarkPos;
  ctx.textAlign = pos === 'bottom-right' ? 'right' : pos === 'bottom-center' ? 'center' : 'left';
  ctx.textBaseline = 'alphabetic';
  const x = pos === 'bottom-right' ? canvas.width - pad : pos === 'bottom-center' ? canvas.width / 2 : pad;
  ctx.fillText(wmText, x, canvas.height - pad);
  ctx.restore();
}

async function writeExportBlob(
  blob: Blob,
  name: string,
  opts: ExportSettings,
  reveal: boolean,
  signal?: AbortSignal,
): Promise<{ status: 'written' | 'canceled' | 'skipped'; name: string }> {
  signal?.throwIfAborted();
  if (vrcpa) {
    const data = await blob.arrayBuffer();
    signal?.throwIfAborted();
    const res = await vrcpa.writeExport({
      name,
      data,
      location: opts.location,
      customDir: opts.customDir,
      useSubfolder: opts.useSubfolder,
      subfolder: opts.subfolder,
      conflict: opts.conflict,
      reveal,
    });
    if (res.status === 'canceled') return { status: 'canceled', name };
    if (res.status === 'skipped') return { status: 'skipped', name: res.name };
    return { status: 'written', name: res.name };
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { status: 'written', name };
}

export function useExportActions({
  engineRef, loadedPhotoIdRef, currentPhoto, params, xSplit, workspace, ensureHydrated, showToast,
}: ExportActionsOptions): ExportActions {
  const runnerRef = useRef<ReturnType<typeof createExportTaskRunner> | null>(null);
  if (!runnerRef.current) runnerRef.current = createExportTaskRunner();
  const runner = runnerRef.current;
  const silentCancelRef = useRef(false);
  const [exportTask, setExportTask] = useState<ExportTaskState | null>(runner.getState());
  useEffect(() => {
    const unsubscribe = runner.subscribe(setExportTask);
    setExportTask(runner.getState());
    return () => { unsubscribe(); silentCancelRef.current = true; runner.cancel(); };
  }, [runner]);
  const workspaceRef = useRef(workspace);
  useEffect(() => {
    if (workspaceRef.current === workspace) return;
    workspaceRef.current = workspace;
    // ws URL 与默认写入目录都相对于工作区；切目录后不能再消费旧任务或重试。
    silentCancelRef.current = true;
    runner.cancel();
    runner.dismiss();
  }, [runner, workspace]);

  const busy = (): boolean => {
    if (!runner.isBusy()) return false;
    showToast(t('export.busy'));
    return true;
  };
  const resolveExportPhoto = async (): Promise<PhotoItem | null> => {
    if (currentPhoto.sidecarState !== 'summary') return currentPhoto;
    if (!ensureHydrated) return null;
    try {
      return await ensureHydrated(currentPhoto.id);
    } catch {
      return null;
    }
  };

  /** 获取已就绪的引擎（修图页直接复用，图库页按需创建离屏全分辨率引擎并在使用后释放） */
  const withReadyEngine = async <T,>(
    maxWorkDim: number,
    fn: (engine: WebGLPhotoEngine) => Promise<T> | T,
    targetPhoto: PhotoItem = currentPhoto,
    targetParams: DevelopParams = targetPhoto.params,
  ): Promise<T> => {
    const live = engineRef.current;
    if (live && loadedPhotoIdRef.current === targetPhoto.id && targetPhoto.sidecarState !== 'summary') {
      await loadOverlayAssets(targetParams.overlays);
      if (loadedPhotoIdRef.current !== targetPhoto.id || engineRef.current !== live) {
        throw new Error(t('err.render'));
      }
      ensureLutAssets(targetParams, live);
      return await fn(live);
    }
    const offscreen = await prepareTimelapseEngine(targetPhoto, targetParams, maxWorkDim);
    try {
      return await fn(offscreen);
    } finally {
      offscreen.dispose();
    }
  };

  /** 提交时冻结内容和命名，失败重试继续使用同一份快照。 */
  const runImageExport = async (
    opts: ExportSettings,
    compare?: { options: CompareExportOptions; texts: CompareLabelTexts },
  ): Promise<number> => {
    if (busy()) return 0;
    let readyPhoto = currentPhoto;
    let readyParams = params;
    let readyXSplit = xSplit;
    if (currentPhoto.sidecarState === 'summary') {
      const hydrated = await resolveExportPhoto();
      if (!hydrated) return 0;
      readyPhoto = hydrated;
      readyParams = hydrated.params;
      readyXSplit = readyParams.crop.aspectRatio === 'x' ? readyParams.crop.xSplit ?? null : null;
    }
    const snapParams = structuredClone(readyParams);
    const photo = { ...readyPhoto, params: snapParams, vrc: readyPhoto.vrc ? { ...readyPhoto.vrc } : readyPhoto.vrc };
    const snapOpts = { ...opts };
    const snapXSplit = readyXSplit ? { ...readyXSplit } : null;
    const snapCompare = compare ? structuredClone(compare) : null;
    const exportDate = new Date();
    let writtenCount = 0;
    const result = await runner.run({ kind: snapCompare ? 'compare' : 'image', photoName: photo.name }, async ({ signal, setStage }) => {
      silentCancelRef.current = false;
      writtenCount = 0;
      const unpin = pinAiCache(aiCacheKey(photo));
      let engine: WebGLPhotoEngine | null = null;
      let full: HTMLCanvasElement | null = null;
      const encoded: { blob: Blob; name: string; w: number; h: number }[] = [];
      let notifiedCancel = false;
      try {
        // Pin first, then commit the running state and Develop cleanup before
        // allocating any offscreen engine (even with a synchronously cached image).
        if (getMemoryProfile(getSettings().lowMemoryMode).suspendDevelopDuringExport) {
          flushSync(() => setStage('prepare', 0.05));
        } else setStage('prepare', 0.05);
        signal.throwIfAborted();
        // 专用引擎隔离分块让出期间的切图、调参与 AI 纹理更新。
        engine = await prepareTimelapseEngine(photo, snapParams, 10240, signal);
        signal.throwIfAborted();
        setStage('render', 0.10);
        const hooks = { signal, onProgress: (done: number, total: number) => setStage('render', 0.10 + 0.68 * done / total) };
        full = snapCompare
          ? await renderCompareFullCanvasAsync(engine, snapParams, snapCompare.options, snapCompare.texts, hooks)
          : imageDataToCanvas(await engine.renderFullAsync(snapParams, {}, hooks));
        signal.throwIfAborted();
        engine.dispose();
        engine = null;
        drawWatermarkIfEnabled(full, snapOpts, photo);
        const count = snapCompare ? 1 : (snapXSplit?.count ?? 1);
        const baseName = buildExportName(snapOpts, photo.name, exportDate);
        for (let i = 0; i < count; i++) {
          signal.throwIfAborted();
          setStage('encode', 0.80 + 0.12 * i / count);
          const x0 = Math.round(i * full.width / count);
          const x1 = Math.round((i + 1) * full.width / count);
          const panel = scaleCanvas(full, x0, x1 - x0, snapOpts);
          try {
            const { blob, w, h } = await encodeCanvas(panel, snapOpts, signal);
            signal.throwIfAborted();
            const name = splitName(baseName, i, count);
            if (snapOpts.maxFileMB > 0 && blob.size > snapOpts.maxFileMB * 1024 * 1024) {
              showToast(t('toast.sizeOver', { name, mb: snapOpts.maxFileMB }));
            }
            encoded.push({ blob, w, h, name });
          } finally {
            panel.width = panel.height = 0;
          }
        }
        setStage('encode', 0.92);
        full.width = full.height = 0;
        full = null;
        // 全部编码完成后再写出，编码期间取消不会留下部分分割图。
        const written: string[] = [];
        let lastSize = { w: 0, h: 0 };
        for (let i = 0; i < encoded.length; i++) {
          signal.throwIfAborted();
          setStage('write', 0.95 + 0.04 * i / encoded.length);
          const { blob, name, w, h } = encoded[i];
          const res = await writeExportBlob(blob, name, snapOpts, snapOpts.afterExport === 'reveal' && i === encoded.length - 1, signal);
          if (res.status === 'written') {
            written.push(res.name);
            writtenCount = written.length;
            lastSize = { w, h };
          }
          signal.throwIfAborted();
          if (res.status === 'canceled') {
            notifiedCancel = true;
            showToast(t('toast.exportCanceled'));
            return 'canceled';
          }
          if (res.status === 'skipped') {
            showToast(t('toast.exportSkipped', { name: res.name }));
            continue;
          }
          if (!vrcpa && count > 1 && i < encoded.length - 1) await new Promise((r) => setTimeout(r, 250));
        }
        signal.throwIfAborted();
        if (written.length && snapOpts.naming === 'custom') {
          updateSettings({ export: { startNumber: snapOpts.startNumber + 1 } });
        }
        if (written.length > 1) {
          const openX = {
            children: t('toast.openX'),
            onPress: () => (vrcpa ? vrcpa.openXCompose() : window.open('https://x.com/compose/post', '_blank', 'noopener')),
          };
          showToast(t('toast.exportedX', { n: written.length }), { timeout: 6000, actionProps: openX });
        } else if (written.length) {
          showToast(t('toast.exported', { w: lastSize.w, h: lastSize.h, name: written[0] }));
        }
        return 'done';
      } catch (err) {
        if ((signal.aborted || isAbortError(err)) && !notifiedCancel && !silentCancelRef.current) {
          showToast(t('toast.exportCanceled'));
        }
        throw err;
      } finally {
        if (full) full.width = full.height = 0;
        encoded.length = 0;
        try { engine?.dispose(); } finally { unpin(); }
      }
    });
    if (!result.started || result.status === 'failed') return 0;
    return writtenCount;
  };

  const handleExportCurrentImage = (opts: ExportSettings = getSettings().export): Promise<number> => runImageExport(opts);

  const handleRunExport = (opts: ExportSettings, remember: boolean) => {
    if (busy()) return;
    if (remember) updateSettings({ export: { ...opts } });
    void handleExportCurrentImage(opts);
  };

  const handleExportCompareImage = async (
    opts: ExportSettings,
    compareOpts: CompareExportOptions,
    texts: CompareLabelTexts,
    remember: boolean,
  ): Promise<number> => {
    if (busy()) return 0;
    if (remember) {
      const prevSuffix = getSettings().export.suffix;
      updateSettings({ export: { ...opts, suffix: prevSuffix } });
    }
    return runImageExport(opts, { options: compareOpts, texts });
  };

  /** 复制对比图到剪贴板（PNG，长边上限 4096 防止超系统剪贴板大小上限） */
  const handleCopyCompareImage = async (
    compareOpts: CompareExportOptions,
    texts: CompareLabelTexts,
  ): Promise<boolean> => {
    if (busy()) return false;
    let readyPhoto = currentPhoto;
    let readyParams = params;
    if (currentPhoto.sidecarState === 'summary') {
      const hydrated = await resolveExportPhoto();
      if (!hydrated) return false;
      readyPhoto = hydrated;
      readyParams = hydrated.params;
    }
    try {
      const canvas = await withReadyEngine(4096, (eng) => {
        const data = eng.renderPreview(readyParams, 4096, undefined, { splitPos: compareOpts.splitPos });
        const c = imageDataToCanvas(data);
        const ctx = c.getContext('2d');
        if (ctx) {
          drawCompareChrome(ctx, c.width, c.height, {
            splitPos: compareOpts.splitPos,
            lineWidth: compareOpts.lineWidth,
            lineStyle: compareOpts.lineStyle,
            badgeStyle: compareOpts.badgeStyle,
            showHandle: compareOpts.showHandle,
            showLabels: compareOpts.showLabels,
            labelPosition: compareOpts.labelPosition,
            beforeText: texts.before,
            afterText: texts.after,
            quality: 'export',
          });
        }
        return c;
      }, readyPhoto, readyParams);
      const blob = await encodeImageBlob(canvas, 'png');
      canvas.width = canvas.height = 0;
      const ok = await copyImageBlob(blob);
      showToast(t(ok ? 'export.compare.copied' : 'export.compare.copyFailed'));
      return ok;
    } catch (err) {
      console.error(err);
      showToast(t('export.compare.copyFailed'));
      return false;
    }
  };

  /** 离屏逐帧导出修图过程视频（WebCodecs H.264 MP4 / WebM 兜底） */
  const handleExportTimelapse = async (
    opts: ExportSettings,
    timelapseOpts: TimelapseOptions,
    resolveLabel: StageLabelResolver,
    onProgress: (p: TimelapseExportProgress) => void,
    signal: AbortSignal,
  ): Promise<'written' | 'canceled' | 'failed'> => {
    if (busy()) return 'canceled';
    let readyPhoto = currentPhoto;
    let readyParams = params;
    if (currentPhoto.sidecarState === 'summary') {
      const hydrated = await resolveExportPhoto();
      if (!hydrated) return 'failed';
      readyPhoto = hydrated;
      readyParams = hydrated.params;
    }
    const snapParams = structuredClone(readyParams);
    const photo = { ...readyPhoto, params: snapParams, vrc: readyPhoto.vrc ? { ...readyPhoto.vrc } : readyPhoto.vrc };
    const snapOpts = { ...opts };
    const snapTimelapse = structuredClone(timelapseOpts);
    const exportDate = new Date();
    let outcome: 'written' | 'canceled' = 'canceled';
    let firstAttempt = true;
    const result = await runner.run({ kind: 'timelapse', photoName: photo.name }, async (ctx) => {
      silentCancelRef.current = false;
      outcome = 'canceled';
      // 初次执行接入弹窗取消，重试不继承已关闭弹窗的 signal。
      const useModalSignal = firstAttempt;
      firstAttempt = false;
      const abort = () => runner.cancel();
      if (useModalSignal) {
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      }
      const unpin = pinAiCache(aiCacheKey(photo));
      let notifiedCancel = false;
      try {
        ctx.signal.throwIfAborted();
        if (getMemoryProfile(getSettings().lowMemoryMode).suspendDevelopDuringExport) {
          flushSync(() => ctx.setStage('prepare', 0.05));
        } else ctx.setStage('prepare', 0.05);
        const out = outputSize(photo.width || 1920, photo.height || 1080, snapParams.crop);
        const video = await exportTimelapseVideo({
          photo,
          params: snapParams,
          outWidth: out.w,
          outHeight: out.h,
          options: snapTimelapse,
          resolveLabel,
          onProgress: (p) => {
            ctx.setStage('encode', 0.10 + 0.82 * p.percent / 100);
            if (useModalSignal && !signal.aborted) onProgress(p);
          },
          signal: ctx.signal,
        });
        ctx.signal.throwIfAborted();
        ctx.setStage('write', 0.95);
        const name = buildExportName(snapOpts, photo.name, exportDate, video.ext);
        const res = await writeExportBlob(video.blob, name, snapOpts, snapOpts.afterExport === 'reveal', ctx.signal);
        ctx.signal.throwIfAborted();
        if (res.status === 'canceled') {
          notifiedCancel = true;
          showToast(t('export.timelapse.canceled'));
          return 'canceled';
        }
        if (res.status === 'skipped') {
          showToast(t('toast.exportSkipped', { name: res.name }));
          return 'canceled';
        }
        if (snapOpts.naming === 'custom') updateSettings({ export: { startNumber: snapOpts.startNumber + 1 } });
        showToast(t('export.timelapse.exported', { w: video.width, h: video.height, name: res.name }));
        outcome = 'written';
        return 'done';
      } catch (err) {
        if ((ctx.signal.aborted || isAbortError(err)) && !notifiedCancel && !silentCancelRef.current) {
          showToast(t('export.timelapse.canceled'));
        }
        throw err;
      } finally {
        if (useModalSignal) signal.removeEventListener('abort', abort);
        unpin();
      }
    });
    if (!result.started || result.status === 'canceled') return 'canceled';
    return result.status === 'failed' ? 'failed' : outcome;
  };

  const handleExportPresetJson = () => {
    void (async () => {
      const readyPhoto = await resolveExportPhoto();
      if (!readyPhoto) return;
      const readyParams = readyPhoto.id === currentPhoto.id && currentPhoto.sidecarState !== 'summary' ? params : readyPhoto.params;
      const blob = new Blob([serializePresetParams(readyParams)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const fname = `${readyPhoto.name.replace(/\.[^.]+$/, '')}.vrcpapreset.json`;
      a.download = fname;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(t('toast.presetJson', { name: fname }));
    })();
  };

  const handleExportLut = async (opts: LutExportOptions): Promise<'written' | 'canceled' | 'failed'> => {
    try {
      const readyPhoto = await resolveExportPhoto();
      if (!readyPhoto) return 'failed';
      const readyParams = readyPhoto.id === currentPhoto.id && currentPhoto.sidecarState !== 'summary' ? params : readyPhoto.params;
      const engine = engineRef.current;
      if (!engine) throw new Error(t('err.render'));
      ensureLutAssets(readyParams, engine);
      const { fileName, bytes, mime } = await buildLutExport(engine, readyParams, opts);
      const status = await saveLutExportFile(fileName, bytes, mime);
      if (status === 'written') showToast(t('toast.lutExported', { name: fileName }));
      return status;
    } catch (error) {
      console.error('LUT export failed', error);
      showToast(t('toast.lutExportFailed'));
      return 'failed';
    }
  };

  return {
    exportTask,
    cancelExportTask: () => runner.cancel(),
    retryExportTask: () => { void runner.retry(); },
    dismissExportTask: () => runner.dismiss(),
    handleExportCurrentImage,
    handleRunExport,
    handleExportCompareImage,
    handleCopyCompareImage,
    handleExportTimelapse,
    handleExportPresetJson,
    handleExportLut,
  };
}
