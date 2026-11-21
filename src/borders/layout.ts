/**
 * 纪念边框通用布局工具（todo-70 §6）。纯函数，可在 Node 测试中运行。
 */
import type { AspectClass, BorderLayout, CanvasRatio, Rect } from './types';

export const MAX_OUTPUT_SIDE = 16384;
export const MAX_OUTPUT_AREA = 100_000_000;

/** 比例单位：u = min(sqrt(w*h), min(w,h)*1.6) / 100 */
export function borderUnit(w: number, h: number): number {
  return Math.min(Math.sqrt(w * h), Math.min(w, h) * 1.6) / 100;
}

export function aspectClass(w: number, h: number): AspectClass {
  const r = w / h;
  if (r >= 2.2) return 'ultraWide';
  if (r >= 1.25) return 'landscape';
  if (r > 0.8) return 'square';
  if (r > 0.45) return 'portrait';
  return 'ultraTall';
}

export const RATIO_VALUES: Record<Exclude<CanvasRatio, 'auto'>, number> = {
  '1:1': 1, '4:5': 4 / 5, '3:4': 3 / 4, '9:16': 9 / 16, '16:9': 16 / 9,
};

const move = (r: Rect, dx: number, dy: number): Rect => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });

/** 在自然画布外对称补边到指定比例（只补短的那一维），平移全部 rect；偏移取整，保证照片落在整数像素上 */
export function applyCanvasRatio(layout: BorderLayout, ratio: CanvasRatio): { canvas: Rect; layout: BorderLayout } {
  const { width: w, height: h } = layout;
  if (ratio === 'auto' || !(ratio in RATIO_VALUES)) return { canvas: { x: 0, y: 0, w, h }, layout };
  const r = RATIO_VALUES[ratio];
  let W = w, H = h;
  if (w / h > r) H = Math.round(w / r);
  else W = Math.round(h * r);
  W = Math.max(W, w); H = Math.max(H, h);
  const dx = Math.floor((W - w) / 2), dy = Math.floor((H - h) / 2);
  if (!dx && !dy && W === w && H === h) return { canvas: { x: 0, y: 0, w, h }, layout };
  const boxes: Record<string, Rect> = {};
  for (const [k, b] of Object.entries(layout.boxes)) boxes[k] = move(b, dx, dy);
  return {
    canvas: { x: 0, y: 0, w: W, h: H },
    layout: {
      ...layout,
      width: W, height: H,
      photo: move(layout.photo, dx, dy),
      boxes,
      stampAnchorRect: move(layout.stampAnchorRect, dx, dy),
    },
  };
}

/** 输出缩放：按长边缩放，再按尺寸/面积上限钳制 */
export function computeOutputScale(canvasW: number, canvasH: number, longEdge?: number): { scale: number; clamped: boolean } {
  let scale = longEdge && longEdge > 0 ? longEdge / Math.max(canvasW, canvasH) : 1;
  let clamped = false;
  const sideLimit = MAX_OUTPUT_SIDE / Math.max(canvasW, canvasH);
  const areaLimit = Math.sqrt(MAX_OUTPUT_AREA / (canvasW * canvasH));
  const limit = Math.min(sideLimit, areaLimit);
  if (scale > limit) { scale = limit; clamped = true; }
  return { scale, clamped };
}

export function outputPixels(canvasW: number, canvasH: number, scale: number): { w: number; h: number } {
  return { w: Math.max(1, Math.round(canvasW * scale)), h: Math.max(1, Math.round(canvasH * scale)) };
}

const EPS = 0.5;
const inside = (r: Rect, W: number, H: number) =>
  r.x >= -EPS && r.y >= -EPS && r.x + r.w <= W + EPS && r.y + r.h <= H + EPS;
const overlaps = (a: Rect, b: Rect) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > EPS
  && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > EPS;
const finite = (r: Rect) => [r.x, r.y, r.w, r.h].every(Number.isFinite);

/** 返回违反 todo-70 §6 的问题；空数组 = 合格 */
export function validateLayout(layout: BorderLayout, photoW: number, photoH: number): string[] {
  const issues: string[] = [];
  const { width: W, height: H, photo } = layout;
  if (!(W > 0 && H > 0 && Number.isFinite(W) && Number.isFinite(H))) return [`invalid canvas ${W}×${H}`];
  if (!finite(photo)) return ['photo rect is not finite'];
  if (photo.w !== photoW || photo.h !== photoH) issues.push(`photo is ${photo.w}×${photo.h}, expected ${photoW}×${photoH}`);
  if (photo.x !== Math.round(photo.x) || photo.y !== Math.round(photo.y)) issues.push(`photo position (${photo.x}, ${photo.y}) is not integer`);
  if (!inside(photo, W, H)) issues.push('photo is outside the canvas');
  if (layout.photoRadius < 0 || layout.photoRadius > Math.min(photoW, photoH) * 0.02 + 1e-6) issues.push(`photoRadius ${layout.photoRadius} exceeds 2% of the short side`);
  const boxes = Object.entries(layout.boxes).filter(([, b]) => b.w > 0 && b.h > 0);
  for (const [k, b] of boxes) {
    if (!finite(b)) { issues.push(`box ${k} is not finite`); continue; }
    if (!inside(b, W, H)) issues.push(`box ${k} is outside the canvas`);
    if (!k.startsWith('_') && overlaps(b, photo)) issues.push(`box ${k} overlaps the photo`);
  }
  const content = boxes.filter(([k]) => !k.startsWith('_'));
  for (let i = 0; i < content.length; i++) {
    for (let j = i + 1; j < content.length; j++) {
      if (overlaps(content[i][1], content[j][1])) issues.push(`boxes ${content[i][0]} and ${content[j][0]} overlap`);
    }
  }
  return issues;
}
