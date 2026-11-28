import { createDefaultParams } from '../constants/defaults';
import type { AsyncRenderHooks, WebGLPhotoEngine } from '../engine/WebGLEngine';
import type { DevelopParams } from '../types/editor';
import { drawCompareChrome, type BadgeSurfaceStyle, type GlassScratch } from './liquidGlass';

export type CompareLineWidth = 'none' | 'thin' | 'medium' | 'thick';
export type CompareLineStyle = 'white' | 'glass' | 'dark';
export type CompareLabelPosition = 'top' | 'bottom';
export type CompareLabelLang = 'ui' | 'en';

export interface CompareExportOptions {
  splitPos: number;
  lineWidth: CompareLineWidth;
  lineStyle: CompareLineStyle;
  badgeStyle: BadgeSurfaceStyle;
  showHandle: boolean;
  showLabels: boolean;
  labelPosition: CompareLabelPosition;
  labelLang: CompareLabelLang;
}

export const DEFAULT_COMPARE_OPTIONS: CompareExportOptions = {
  splitPos: 0.5,
  lineWidth: 'thin',
  lineStyle: 'white',
  badgeStyle: 'glass',
  showHandle: true,
  showLabels: true,
  labelPosition: 'top',
  labelLang: 'ui',
};

export const SPLIT_MIN = 0.02;
export const SPLIT_MAX = 0.98;
export const SPLIT_SNAP_RADIUS = 0.016;

/** 分割线拖拽位置钳制 + 中心 50% 轻微磁吸（修图画布与导出预览共用） */
export function snapSplitPosition(raw: number, disableSnap = false): { pos: number; snapped: boolean } {
  const clamped = Math.max(SPLIT_MIN, Math.min(SPLIT_MAX, Number.isFinite(raw) ? raw : 0.5));
  if (!disableSnap && Math.abs(clamped - 0.5) <= SPLIT_SNAP_RADIUS) {
    return { pos: 0.5, snapped: true };
  }
  return { pos: clamped, snapped: false };
}

/** 将 ImageData 转为离线 HTMLCanvasElement（预览缓存用） */
export function imageDataToCanvas(data: ImageData): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = data.width;
  c.height = data.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Cannot allocate compare buffer canvas');
  ctx.putImageData(data, 0, 0);
  return c;
}

/** 检测除 crop 构图外是否存在肉眼可见的修图调整（用于未修改时的友好提示） */
export function hasVisualAdjustments(params: DevelopParams): boolean {
  const base = createDefaultParams();
  const normalized = { ...params, crop: base.crop, activePresetId: null, presetIntensity: base.presetIntensity };
  const target = { ...base, activePresetId: null, presetIntensity: base.presetIntensity };
  return JSON.stringify(normalized) !== JSON.stringify(target);
}

export interface CompareLabelTexts {
  before: string;
  after: string;
}

/** 2D 实时预览合成：左贴 before、右贴 after，再叠画分割线与液态玻璃角标 */
export function drawCompareComposite(
  target: HTMLCanvasElement,
  before: HTMLCanvasElement,
  after: HTMLCanvasElement,
  opts: CompareExportOptions,
  texts: CompareLabelTexts,
  quality: 'preview' | 'export' = 'preview',
  scratch?: GlassScratch,
): void {
  const w = after.width;
  const h = after.height;
  if (target.width !== w || target.height !== h) {
    target.width = w;
    target.height = h;
  }
  const ctx = target.getContext('2d');
  if (!ctx) return;
  const splitX = Math.max(0, Math.min(w, Math.round(w * opts.splitPos)));

  ctx.clearRect(0, 0, w, h);
  if (splitX > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, h);
    ctx.clip();
    ctx.drawImage(before, 0, 0, w, h);
    ctx.restore();
  }
  if (splitX < w) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(splitX, 0, w - splitX, h);
    ctx.clip();
    ctx.drawImage(after, 0, 0, w, h);
    ctx.restore();
  }

  drawCompareChrome(ctx, w, h, {
    splitPos: opts.splitPos,
    lineWidth: opts.lineWidth,
    lineStyle: opts.lineStyle,
    badgeStyle: opts.badgeStyle,
    showHandle: opts.showHandle,
    showLabels: opts.showLabels,
    labelPosition: opts.labelPosition,
    beforeText: texts.before,
    afterText: texts.after,
    quality,
    scratch,
  });
}

/** 全分辨率导出对比图画布（单次 WebGL 分块渲染 + 导出级材质与分割线绘制） */
export function renderCompareFullCanvas(
  engine: WebGLPhotoEngine,
  params: DevelopParams,
  opts: CompareExportOptions,
  texts: CompareLabelTexts,
): HTMLCanvasElement {
  const data = engine.renderFull(params, { splitPos: opts.splitPos });
  const canvas = imageDataToCanvas(data);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot allocate compare export canvas');
  drawCompareChrome(ctx, canvas.width, canvas.height, {
    splitPos: opts.splitPos,
    lineWidth: opts.lineWidth,
    lineStyle: opts.lineStyle,
    badgeStyle: opts.badgeStyle,
    showHandle: opts.showHandle,
    showLabels: opts.showLabels,
    labelPosition: opts.labelPosition,
    beforeText: texts.before,
    afterText: texts.after,
    quality: 'export',
  });
  return canvas;
}

/** 可取消、带分块进度的全分辨率对比图导出。 */
export async function renderCompareFullCanvasAsync(
  engine: WebGLPhotoEngine,
  params: DevelopParams,
  opts: CompareExportOptions,
  texts: CompareLabelTexts,
  hooks?: AsyncRenderHooks,
): Promise<HTMLCanvasElement> {
  const data = await engine.renderFullAsync(params, { splitPos: opts.splitPos }, hooks);
  hooks?.signal?.throwIfAborted();
  const canvas = imageDataToCanvas(data);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Cannot allocate compare export canvas');
    drawCompareChrome(ctx, canvas.width, canvas.height, {
      splitPos: opts.splitPos,
      lineWidth: opts.lineWidth,
      lineStyle: opts.lineStyle,
      badgeStyle: opts.badgeStyle,
      showHandle: opts.showHandle,
      showLabels: opts.showLabels,
      labelPosition: opts.labelPosition,
      beforeText: texts.before,
      afterText: texts.after,
      quality: 'export',
    });
    return canvas;
  } catch (err) {
    canvas.width = canvas.height = 0;
    throw err;
  }
}
