import type { RefObject } from 'react';
import type { toast } from '@heroui/react';
import { loadOverlayAssets } from '../../engine/overlays';
import type { WebGLPhotoEngine } from '../../engine/WebGLEngine';
import { encodeCanvas, scaleCanvas } from '../../export/canvasEncode';
import { buildExportName, fillWatermark, splitName } from '../../export/exportUtils';
import { getLocale, LOCALE_TAG, t } from '../../i18n';
import { buildLutExport, type LutExportOptions } from '../../lut/exportLut';
import { ensureLutAssets, saveLutExportFile, serializePresetParams } from '../../lut/lutStore';
import { getSettings, updateSettings, type ExportSettings } from '../../settings/settings';
import type { DevelopParams, ModuleMode, PhotoItem, XSplitSettings } from '../../types/editor';
import { rps } from '../../workspace/workspace';

interface ExportActionsOptions {
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  currentPhoto: PhotoItem;
  hasPhoto: boolean;
  params: DevelopParams;
  xSplit: XSplitSettings | null;
  moduleMode: ModuleMode;
  setModuleMode: (mode: ModuleMode) => void;
  openExport: (forX: boolean) => void;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
}

interface ExportActions {
  handleExportCurrentImage: (opts?: ExportSettings, extra?: { forX?: boolean }) => Promise<number>;
  handleRunExport: (opts: ExportSettings, remember: boolean, forX: boolean) => void;
  handleExportForX: () => void;
  handleExportPresetJson: () => void;
  handleExportLut: (opts: LutExportOptions) => Promise<'written' | 'canceled' | 'failed'>;
}

export function useExportActions({
  engineRef, loadedPhotoIdRef, currentPhoto, hasPhoto, params, xSplit, moduleMode, setModuleMode, openExport, showToast,
}: ExportActionsOptions): ExportActions {
  /**
   * 按导出设置渲染并写出当前照片：原始分辨率渲染 → 水印 → （X 分割）→ 缩放 → 编码。
   * 返回写出的文件数量。
   */
  const handleExportCurrentImage = async (
    opts: ExportSettings = getSettings().export,
    extra: { forX?: boolean } = {}
  ): Promise<number> => {
    const live = engineRef.current;
    if (!live) return 0;
    showToast(t('toast.exporting'));
    await new Promise((r) => setTimeout(r, 30));
    try {
      await loadOverlayAssets(params.overlays);
      if (loadedPhotoIdRef.current !== currentPhoto.id || engineRef.current !== live) throw new Error(t('err.render'));
      ensureLutAssets(params, live);
      const data = live.renderFull(params);
      if (!data) throw new Error(t('err.render'));
      const full = document.createElement('canvas');
      full.width = data.width;
      full.height = data.height;
      const ctx = full.getContext('2d')!;
      ctx.putImageData(data, 0, 0);

      const vrc = currentPhoto.vrc;
      const wmText = fillWatermark(opts.watermarkText, {
        world: vrc?.world,
        author: vrc?.author,
        date: (vrc?.takenAt ? new Date(vrc.takenAt) : new Date()).toLocaleDateString(LOCALE_TAG[getLocale()]),
      });
      if (opts.watermarkEnabled && wmText) {
        const fontSize = Math.max(10, Math.round((Math.min(full.width, full.height) * opts.watermarkSize) / 100));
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
        const x = pos === 'bottom-right' ? full.width - pad : pos === 'bottom-center' ? full.width / 2 : pad;
        ctx.fillText(wmText, x, full.height - pad);
        ctx.restore();
      }

      // X 分割：按顺序横向等分
      const count = xSplit ? xSplit.count : 1;
      const baseName = buildExportName(opts, currentPhoto.name);
      const written: string[] = [];
      let firstBuf: ArrayBuffer | null = null;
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
        const buf = await blob.arrayBuffer();
        if (i === 0) firstBuf = buf;
        if (rps) {
          const res = await rps.writeExport({
            name,
            data: buf,
            location: opts.location,
            customDir: opts.customDir,
            useSubfolder: opts.useSubfolder,
            subfolder: opts.subfolder,
            conflict: opts.conflict,
            // 分割导出只在最后一张后打开文件夹
            reveal: opts.afterExport === 'reveal' && i === count - 1,
          });
          if (res.status === 'canceled') {
            showToast(t('toast.exportCanceled'));
            return written.length;
          }
          if (res.status === 'skipped') {
            showToast(t('toast.exportSkipped', { name: res.name }));
            continue;
          }
          written.push(res.name);
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = name;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          written.push(name);
          if (count > 1) await new Promise((r) => setTimeout(r, 250));
        }
      }
      // “自定义文本 + 序号”命名：下次从下一个编号开始
      if (opts.naming === 'custom') updateSettings({ export: { startNumber: opts.startNumber + 1 } });
      if (!written.length) return 0;

      const openX = {
        children: t('toast.openX'),
        onPress: () => (rps ? rps.openXCompose() : window.open('https://x.com/compose/post', '_blank', 'noopener')),
      };
      if (extra.forX) {
        // 单张：放进剪贴板，打开 X 后直接粘贴
        const copied = count === 1 && rps && firstBuf ? await rps.copyImage(firstBuf).catch(() => false) : false;
        showToast(copied ? t('toast.copiedX') : t('toast.exportedX', { n: written.length }), { timeout: 9000, actionProps: openX });
      } else if (written.length > 1) {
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

  const handleRunExport = (opts: ExportSettings, remember: boolean, forX: boolean) => {
    if (remember) updateSettings({ export: opts });
    handleExportCurrentImage(opts, { forX });
  };

  /** 导出到 X：打开导出窗口并预填 X 设置，由用户确认后导出 */
  const handleExportForX = () => {
    if (!hasPhoto) return;
    if (moduleMode !== 'develop') setModuleMode('develop');
    openExport(true);
  };

  const handleExportPresetJson = () => {
    const blob = new Blob([serializePresetParams(params)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fname = `${currentPhoto.name.replace(/\.[^.]+$/, '')}.rpspreset.json`;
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


  return { handleExportCurrentImage, handleRunExport, handleExportForX, handleExportPresetJson, handleExportLut };
}
