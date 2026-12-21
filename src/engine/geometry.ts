import { CropSettings } from '../types/editor';

/**
 * 几何映射（与 shader 中 mapToSource 完全一致）
 *  输出 UV  →  定向图像 UV (rotate90 + flip 之后的图)  →  拉直旋转  →  原图 UV
 * 所有 UV 均为 y 轴向下 (0,0 = 左上角)。
 */

export interface GeometryInfo {
  srcW: number;
  srcH: number;
  orientedW: number;
  orientedH: number;
  /** 拉直后为避免黑边而自动放大的倍数 */
  straightenScale: number;
  theta: number;
}

export function computeGeometry(srcW: number, srcH: number, crop: CropSettings): GeometryInfo {
  const rotated = crop.rotate90 === 90 || crop.rotate90 === 270;
  const oW = rotated ? srcH : srcW;
  const oH = rotated ? srcW : srcH;
  const theta = (crop.straighten * Math.PI) / 180;
  const c = Math.abs(Math.cos(theta));
  const s = Math.abs(Math.sin(theta));
  const k = Math.max(c + (oH / oW) * s, (oW / oH) * s + c);
  return { srcW, srcH, orientedW: oW, orientedH: oH, straightenScale: k, theta };
}

export function effectiveCropScale(g: GeometryInfo, crop: CropSettings, ignoreCrop = false): number {
  return ignoreCrop || crop.space === 'canvas' ? 1 : g.straightenScale;
}

export function outputSize(
  srcW: number,
  srcH: number,
  crop: CropSettings,
  ignoreCrop = false
): { w: number; h: number } {
  const g = computeGeometry(srcW, srcH, crop);
  const cw = ignoreCrop ? 1 : crop.w;
  const ch = ignoreCrop ? 1 : crop.h;
  return {
    w: Math.max(16, Math.round(g.orientedW * cw)),
    h: Math.max(16, Math.round(g.orientedH * ch)),
  };
}

function orientedToSource(o: { x: number; y: number }, crop: CropSettings) {
  let x = o.x;
  let y = o.y;
  if (crop.flipH) x = 1 - x;
  if (crop.flipV) y = 1 - y;
  switch (crop.rotate90) {
    case 90:
      return { x: y, y: 1 - x };
    case 180:
      return { x: 1 - x, y: 1 - y };
    case 270:
      return { x: 1 - y, y: x };
    default:
      return { x, y };
  }
}

function sourceToOriented(s: { x: number; y: number }, crop: CropSettings) {
  let o: { x: number; y: number };
  switch (crop.rotate90) {
    case 90:
      o = { x: 1 - s.y, y: s.x };
      break;
    case 180:
      o = { x: 1 - s.x, y: 1 - s.y };
      break;
    case 270:
      o = { x: s.y, y: 1 - s.x };
      break;
    default:
      o = { x: s.x, y: s.y };
  }
  if (crop.flipH) o.x = 1 - o.x;
  if (crop.flipV) o.y = 1 - o.y;
  return o;
}

/** 输出画面 UV → 原图 UV */
export function outputToSource(
  p: { x: number; y: number },
  srcW: number,
  srcH: number,
  crop: CropSettings,
  ignoreCrop = false
): { x: number; y: number } {
  const g = computeGeometry(srcW, srcH, crop);
  const cx = ignoreCrop ? 0 : crop.x;
  const cy = ignoreCrop ? 0 : crop.y;
  const cw = ignoreCrop ? 1 : crop.w;
  const ch = ignoreCrop ? 1 : crop.h;
  const ox = cx + p.x * cw;
  const oy = cy + p.y * ch;
  // 拉直旋转（像素空间）
  const Px = (ox - 0.5) * g.orientedW;
  const Py = (oy - 0.5) * g.orientedH;
  const c = Math.cos(g.theta);
  const s = Math.sin(g.theta);
  const k = effectiveCropScale(g, crop, ignoreCrop);
  const Rx = (c * Px - s * Py) / k;
  const Ry = (s * Px + c * Py) / k;
  const o = { x: Rx / g.orientedW + 0.5, y: Ry / g.orientedH + 0.5 };
  return orientedToSource(o, crop);
}

/** 原图 UV → 输出画面 UV（用于把蒙版控制点画到画布上） */
export function sourceToOutput(
  sp: { x: number; y: number },
  srcW: number,
  srcH: number,
  crop: CropSettings,
  ignoreCrop = false
): { x: number; y: number } {
  const g = computeGeometry(srcW, srcH, crop);
  const o = sourceToOriented(sp, crop);
  const k = effectiveCropScale(g, crop, ignoreCrop);
  const Rx = (o.x - 0.5) * g.orientedW * k;
  const Ry = (o.y - 0.5) * g.orientedH * k;
  const c = Math.cos(g.theta);
  const s = Math.sin(g.theta);
  // 逆旋转
  const Px = c * Rx + s * Ry;
  const Py = -s * Rx + c * Ry;
  const ox = Px / g.orientedW + 0.5;
  const oy = Py / g.orientedH + 0.5;
  const cx = ignoreCrop ? 0 : crop.x;
  const cy = ignoreCrop ? 0 : crop.y;
  const cw = ignoreCrop ? 1 : crop.w;
  const ch = ignoreCrop ? 1 : crop.h;
  return { x: (ox - cx) / cw, y: (oy - cy) / ch };
}

/** 原图 UV 径向畸变；与 GLSL_SOURCE_WARP 的镜头部分及 u_lensK 系数一致。 */
export function applyLensDistortion(
  p: { x: number; y: number }, srcW: number, srcH: number, lensDistortion: number,
): { x: number; y: number } {
  const k = lensDistortion / 100 * 0.3;
  if (Math.abs(k) <= 1e-4) return p;
  const hd = 0.5 * Math.hypot(srcW, srcH);
  const nx = (p.x - 0.5) * srcW / hd;
  const ny = (p.y - 0.5) * srcH / hd;
  const scale = (1 + k * (nx * nx + ny * ny)) / (1 + Math.max(k, 0));
  return { x: (p.x - 0.5) * scale + 0.5, y: (p.y - 0.5) * scale + 0.5 };
}

/** 逆径向畸变：取靠近光轴的单调分支；强负畸变下无法到达的源点返回 null。 */
export function removeLensDistortion(
  p: { x: number; y: number }, srcW: number, srcH: number, lensDistortion: number,
): { x: number; y: number } | null {
  const k = lensDistortion / 100 * 0.3;
  if (Math.abs(k) <= 1e-4) return p;
  const hd = 0.5 * Math.hypot(srcW, srcH);
  const rd = Math.hypot((p.x - 0.5) * srcW / hd, (p.y - 0.5) * srcH / hd);
  if (rd === 0) return p;
  const norm = 1 + Math.max(k, 0);
  const warpRadius = (r: number) => r * (1 + k * r * r) / norm;
  let lo = 0;
  let hi = k < 0 ? Math.sqrt(-1 / (3 * k)) : rd * norm;
  if (k < 0 && rd > warpRadius(hi)) return null;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (warpRadius(mid) < rd) lo = mid;
    else hi = mid;
  }
  const scale = (lo + hi) / (2 * rd);
  return { x: (p.x - 0.5) * scale + 0.5, y: (p.y - 0.5) * scale + 0.5 };
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportView {
  x: number;
  y: number;
  w: number;
  h: number;
  canvasW: number;
  canvasH: number;
}

/** 计算等比居中适应容器的显示尺寸（至少 1×1） */
export function fitContainSize(containerW: number, containerH: number, contentW: number, contentH: number): { w: number; h: number } {
  const cw = Math.max(1, containerW);
  const ch = Math.max(1, containerH);
  const iw = Math.max(1, contentW);
  const ih = Math.max(1, contentH);
  const fit = Math.min(cw / iw, ch / ih);
  return { w: Math.max(1, Math.round(iw * fit)), h: Math.max(1, Math.round(ih * fit)) };
}

/** 计算可见画布相对舞台的归一化视图与像素尺寸（修图页与推流页共用） */
export function computeViewportView(canvasRect: RectLike, stageRect: RectLike, dpr: number): ViewportView | undefined {
  if (stageRect.width < 1 || stageRect.height < 1) return undefined;
  const scale = dpr || 1;
  return {
    x: (canvasRect.left - stageRect.left) / stageRect.width,
    y: (canvasRect.top - stageRect.top) / stageRect.height,
    w: canvasRect.width / stageRect.width,
    h: canvasRect.height / stageRect.height,
    canvasW: Math.round(canvasRect.width * scale),
    canvasH: Math.round(canvasRect.height * scale),
  };
}
