/**
 * 纪念边框渲染入口：预览、缩略图、导出共用同一条路径（所见即所得）。
 * 不持有可变的渲染状态，可并发调用。
 */
import { createCanvasMeasure } from './draw/text';
import { hashSeed } from './draw/shapes';
import { ensureBorderFonts } from './fonts';
import { applyCanvasRatio, aspectClass, borderUnit, computeOutputScale, outputPixels, validateLayout } from './layout';
import { resolveStyleOptions } from './options';
import { isSlotHidden, resolveSlotTexts, resolveTemplate } from './template';
import type {
  AspectClass, BorderLayout, BorderOptionValue, BorderRenderRequest, BorderRenderResult, MeasureFn, Rect, StampDrawer,
} from './types';

let stampDrawer: StampDrawer | null = null;

/** 79 注入纪念章绘制函数；未注入时不画章 */
export function registerStampDrawer(fn: StampDrawer): () => void {
  stampDrawer = fn;
  return () => { if (stampDrawer === fn) stampDrawer = null; };
}

type ComposeInput = Pick<BorderRenderRequest, 'style' | 'photoW' | 'photoH' | 'meta' | 'state' | 'ratio'>;

export interface BorderComposition {
  u: number;
  aspect: AspectClass;
  texts: Record<string, string>;
  hiddenSlots: Record<string, boolean>;
  options: Record<string, BorderOptionValue>;
  natural: BorderLayout;
  layout: BorderLayout;
  canvas: Rect;
  measure: MeasureFn;
  issues: string[];
}

/** 只算布局不画（对照页、导出弹窗显示尺寸用） */
export function composeBorder(req: ComposeInput, measure: MeasureFn = createCanvasMeasure()): BorderComposition {
  const { style, photoW, photoH } = req;
  const u = borderUnit(photoW, photoH);
  const aspect = aspectClass(photoW, photoH);
  const texts = resolveSlotTexts(style, req.state, req.meta);
  const hiddenSlots: Record<string, boolean> = {};
  for (const slot of style.slots) hiddenSlots[slot.id] = isSlotHidden(slot, req.state);
  const options = resolveStyleOptions(style, req.state);
  const natural = style.layout({ photoW, photoH, u, aspect, texts, hiddenSlots, options, measure });
  const issues = validateLayout(natural, photoW, photoH);
  const { canvas, layout } = applyCanvasRatio(natural, req.ratio);
  return { u, aspect, texts, hiddenSlots, options, natural, layout, canvas, measure, issues };
}

/** 原始尺寸（scale 1，超限时已钳制）的输出像素与钳制标记 */
export function naturalBorderSize(
  req: Omit<BorderRenderRequest, 'longEdge' | 'quality' | 'photo' | 'photoId' | 'stamp'>,
): { size: { w: number; h: number }; clamped: boolean } {
  const { canvas } = composeBorder(req);
  const { scale, clamped } = computeOutputScale(canvas.w, canvas.h);
  return { size: outputPixels(canvas.w, canvas.h, scale), clamped };
}

export async function renderBorder(req: BorderRenderRequest, target?: HTMLCanvasElement): Promise<BorderRenderResult> {
  await ensureBorderFonts(req.style);
  const c = composeBorder(req);
  const { scale, clamped } = computeOutputScale(c.canvas.w, c.canvas.h, req.longEdge);
  const { w: W, h: H } = outputPixels(c.canvas.w, c.canvas.h, scale);
  const canvas = target ?? document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot allocate the border canvas');
  ctx.setTransform(W / c.canvas.w, 0, 0, H / c.canvas.h, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const seed = hashSeed(req.photoId);
  req.style.draw(ctx, {
    layout: c.layout, canvas: c.canvas,
    photo: req.photo, photoW: req.photoW, photoH: req.photoH,
    texts: c.texts, hiddenSlots: c.hiddenSlots, options: c.options, meta: req.meta,
    u: c.u, seed, quality: req.quality, measure: c.measure,
  });
  const enabled = req.stamp.enabled ?? req.style.stamp.defaultEnabled;
  if (enabled && stampDrawer) {
    ctx.save();
    stampDrawer(ctx, {
      anchorRect: c.layout.stampAnchorRect, canvas: c.canvas,
      anchor: req.stamp.anchor ?? req.style.stamp.defaultAnchor,
      shape: req.stamp.shape, size: req.stamp.size, color: req.stamp.color, rotation: req.stamp.rotation,
      ring: resolveTemplate(req.stamp.ringTemplate, req.meta),
      center: resolveTemplate(req.stamp.centerTemplate, req.meta),
      u: c.u, seed, tone: c.layout.tone ?? 'light',
    });
    ctx.restore();
  }
  return { canvas, width: W, height: H, clamped };
}
