import type { RefObject } from 'react';
import type { toast } from '@heroui/react';
import { outputSize } from '../../engine/geometry';
import { loadOverlayAssets } from '../../engine/overlays';
import type { WebGLPhotoEngine } from '../../engine/WebGLEngine';
import { encodeCanvas, encodeImageBlob, scaleCanvas } from '../../export/canvasEncode';
import {
  imageDataToCanvas,
  renderCompareFullCanvas,
  type CompareExportOptions,
  type CompareLabelTexts,
} from '../../export/compareExport';
import { buildExportName, fillWatermark, splitName } from '../../export/exportUtils';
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
import type { DevelopParams, PhotoItem, XSplitSettings } from '../../types/editor';
import { vrcpa } from '../../workspace/workspace';

interface ExportActionsOptions {
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  currentPhoto: PhotoItem;
  params: DevelopParams;
  xSplit: XSplitSettings | null;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
}

interface ExportActions {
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
): Promise<{ status: 'written' | 'canceled' | 'skipped'; name: string }> {
  if (vrcpa) {
    const res = await vrcpa.writeExport({
      name,
      data: await blob.arrayBuffer(),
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
  engineRef, loadedPhotoIdRef, currentPhoto, params, xSplit, showToast,
}: ExportActionsOptions): ExportActions {
  /** 获取已就绪的引擎（修图页直接复用，图库页按需创建离屏全分辨率引擎并在使用后释放） */
  const withReadyEngine = async <T,>(
    maxWorkDim: number,
    fn: (engine: WebGLPhotoEngine) => Promise<T> | T,
  ): Promise<T> => {
    const live = engineRef.current;
    if (live && loadedPhotoIdRef.current === currentPhoto.id) {
      await loadOverlayAssets(params.overlays);
      if (loadedPhotoIdRef.current !== currentPhoto.id || engineRef.current !== live) {
        throw new Error(t('err.render'));
      }
      ensureLutAssets(params, live);
      return await fn(live);
    }
    const offscreen = await prepareTimelapseEngine(currentPhoto, params, maxWorkDim);
    try {
      return await fn(offscreen);
    } finally {
      offscreen.dispose();
    }
  };

  /**
   * 按导出设置渲染并写出当前照片：原始分辨率渲染 → 水印 → （X 分割）→ 缩放 → 编码。
   * 返回写出的文件数量。
   */
  const handleExportCurrentImage = async (
    opts: ExportSettings = getSettings().export,
  ): Promise<number> => {
    showToast(t('toast.exporting'));
    await new Promise((r) => setTimeout(r, 30));
    try {
      const full = await withReadyEngine(10240, (eng) => {
        const data = eng.renderFull(params);
        if (!data) throw new Error(t('err.render'));
        return imageDataToCanvas(data);
      });

      drawWatermarkIfEnabled(full, opts, currentPhoto);

      // X 分割：按顺序横向等分
      const count = xSplit ? xSplit.count : 1;
      const baseName = buildExportName(opts, currentPhoto.name);
      const written: string[] = [];
      let lastSize = { w: 0, h: 0 };
      for (let i = 0; i < count; i++) {
        const x0 = Math.round((i * full.width) / count);
        const x1 = Math.round(((i + 1) * full.width) / count);
        const panel = scaleCanvas(full, x0, x1 - x0, opts);
        const { blob, w, h } = await encodeCanvas(panel, opts);
        lastSize = { w, h };
        const name = splitName(baseName, i, count);
        if (opts.maxFileMB > 0 && blob.size > opts.maxFileMB * 1024 * 1024) {
          showToast(t('toast.sizeOver', { name, mb: opts.maxFileMB }));
        }
        const res = await writeExportBlob(blob, name, opts, opts.afterExport === 'reveal' && i === count - 1);
        if (res.status === 'canceled') {
          showToast(t('toast.exportCanceled'));
          return written.length;
        }
        if (res.status === 'skipped') {
          showToast(t('toast.exportSkipped', { name: res.name }));
          continue;
        }
        written.push(res.name);
        if (!vrcpa && count > 1) await new Promise((r) => setTimeout(r, 250));
      }
      full.width = full.height = 0;

      // “自定义文本 + 序号”命名：下次从下一个编号开始
      if (opts.naming === 'custom') updateSettings({ export: { startNumber: opts.startNumber + 1 } });
      if (!written.length) return 0;

      if (written.length > 1) {
        const openX = {
          children: t('toast.openX'),
          onPress: () => (vrcpa ? vrcpa.openXCompose() : window.open('https://x.com/compose/post', '_blank', 'noopener')),
        };
        showToast(t('toast.exportedX', { n: written.length }), { timeout: 6000, actionProps: openX });
      } else {
        showToast(t('toast.exported', { w: lastSize.w, h: lastSize.h, name: written[0] }));
      }
      return written.length;
    } catch (err) {
      console.error(err);
      showToast(t('toast.exportFailed', { err: (err as Error).message }));
      return 0;
    }
  };

  const handleRunExport = (opts: ExportSettings, remember: boolean) => {
    if (remember) updateSettings({ export: opts });
    void handleExportCurrentImage(opts);
  };

  /** 全分辨率导出「修改前 / 修改后」对比图 */
  const handleExportCompareImage = async (
    opts: ExportSettings,
    compareOpts: CompareExportOptions,
    texts: CompareLabelTexts,
    remember: boolean,
  ): Promise<number> => {
    if (remember) {
      // 保存位置/格式/缩放等通用设置，保留用户原本单图默认后缀不被 _compare 覆盖
      const prevSuffix = getSettings().export.suffix;
      updateSettings({ export: { ...opts, suffix: prevSuffix } });
    }
    showToast(t('toast.exporting'));
    await new Promise((r) => setTimeout(r, 30));
    try {
      const full = await withReadyEngine(10240, (eng) =>
        renderCompareFullCanvas(eng, params, compareOpts, texts),
      );
      drawWatermarkIfEnabled(full, opts, currentPhoto);
      const scaled = scaleCanvas(full, 0, full.width, opts);
      full.width = full.height = 0;
      const { blob, w, h } = await encodeCanvas(scaled, opts);
      scaled.width = scaled.height = 0;

      const name = buildExportName(opts, currentPhoto.name);
      if (opts.maxFileMB > 0 && blob.size > opts.maxFileMB * 1024 * 1024) {
        showToast(t('toast.sizeOver', { name, mb: opts.maxFileMB }));
      }
      const res = await writeExportBlob(blob, name, opts, opts.afterExport === 'reveal');
      if (res.status === 'canceled') {
        showToast(t('toast.exportCanceled'));
        return 0;
      }
      if (res.status === 'skipped') {
        showToast(t('toast.exportSkipped', { name: res.name }));
        return 0;
      }
      if (opts.naming === 'custom') updateSettings({ export: { startNumber: opts.startNumber + 1 } });
      showToast(t('toast.exported', { w, h, name: res.name }));
      return 1;
    } catch (err) {
      console.error(err);
      showToast(t('toast.exportFailed', { err: (err as Error).message }));
      return 0;
    }
  };

  /** 复制对比图到剪贴板（PNG，长边上限 4096 防止超系统剪贴板大小上限） */
  const handleCopyCompareImage = async (
    compareOpts: CompareExportOptions,
    texts: CompareLabelTexts,
  ): Promise<boolean> => {
    try {
      const canvas = await withReadyEngine(4096, (eng) => {
        const data = eng.renderPreview(params, 4096, undefined, { splitPos: compareOpts.splitPos });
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
      });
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
    try {
      const out = outputSize(currentPhoto.width || 1920, currentPhoto.height || 1080, params.crop);
      const result = await exportTimelapseVideo({
        photo: currentPhoto,
        params,
        outWidth: out.w,
        outHeight: out.h,
        options: timelapseOpts,
        resolveLabel,
        onProgress,
        signal,
      });
      signal.throwIfAborted();
      const name = buildExportName(opts, currentPhoto.name, new Date(), result.ext);
      const res = await writeExportBlob(result.blob, name, opts, opts.afterExport === 'reveal');
      if (res.status === 'canceled') {
        showToast(t('export.timelapse.canceled'));
        return 'canceled';
      }
      if (res.status === 'skipped') {
        showToast(t('toast.exportSkipped', { name: res.name }));
        return 'canceled';
      }
      if (opts.naming === 'custom') updateSettings({ export: { startNumber: opts.startNumber + 1 } });
      showToast(t('export.timelapse.exported', { w: result.width, h: result.height, name: res.name }));
      return 'written';
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        showToast(t('export.timelapse.canceled'));
        return 'canceled';
      }
      console.error('Timelapse export failed:', err);
      showToast(t('export.timelapse.failed', { err: (err as Error).message }));
      return 'failed';
    }
  };

  const handleExportPresetJson = () => {
    const blob = new Blob([serializePresetParams(params)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fname = `${currentPhoto.name.replace(/\.[^.]+$/, '')}.vrcpapreset.json`;
    a.download = fname;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(t('toast.presetJson', { name: fname }));
  };

  const handleExportLut = async (opts: LutExportOptions): Promise<'written' | 'canceled' | 'failed'> => {
    try {
      const engine = engineRef.current;
      if (!engine) throw new Error(t('err.render'));
      ensureLutAssets(params, engine);
      const { fileName, bytes, mime } = await buildLutExport(engine, params, opts);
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
    handleExportCurrentImage,
    handleRunExport,
    handleExportCompareImage,
    handleCopyCompareImage,
    handleExportTimelapse,
    handleExportPresetJson,
    handleExportLut,
  };
}
