/**
 * 推流画面构图线（纯函数）：只画在预览上，不进照片。
 * 所有坐标都是像素，原点在构图区左上角；构图区 = 画面按所选画幅居中裁出的部分。
 */
import type { LiveGuideAspect, LiveGuideStyle } from '../settings/settings';

export type Point = [number, number];
/** 一条折线；closed = 首尾相连 */
export interface GuideStroke { points: Point[]; closed?: boolean; dashed?: boolean }
export interface Rect { x: number; y: number; w: number; h: number }

const PHI = (1 + Math.sqrt(5)) / 2;
const INV_PHI = 1 / PHI; // 0.618

const ASPECT_VALUE: Record<Exclude<LiveGuideAspect, 'original'>, number> = {
  '1:1': 1,
  '4:5': 4 / 5,
  '9:16': 9 / 16,
  '2.39:1': 2.39,
};

/** 画幅比例（宽 / 高）；原始画幅返回 null */
export function aspectValue(aspect: LiveGuideAspect): number | null {
  return aspect === 'original' ? null : ASPECT_VALUE[aspect];
}

/** 在 w×h 的画面中居中放入指定画幅，返回构图区 */
export function aspectRect(w: number, h: number, aspect: LiveGuideAspect): Rect {
  const r = aspectValue(aspect);
  if (!r || !(w > 0) || !(h > 0)) return { x: 0, y: 0, w: Math.max(0, w), h: Math.max(0, h) };
  if (w / h > r) {
    const cw = h * r;
    return { x: (w - cw) / 2, y: 0, w: cw, h };
  }
  const ch = w / r;
  return { x: 0, y: (h - ch) / 2, w, h: ch };
}

const line = (a: Point, b: Point): GuideStroke => ({ points: [a, b] });
const rect = (x: number, y: number, w: number, h: number, dashed = false): GuideStroke => ({
  points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true, dashed,
});

/** 点 p 到直线 ab 的垂足 */
function foot(p: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy || 1;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  return [a[0] + t * dx, a[1] + t * dy];
}

function grid(w: number, h: number, xs: number[], ys: number[]): GuideStroke[] {
  return [
    ...xs.map((f) => line([w * f, 0], [w * f, h])),
    ...ys.map((f) => line([0, h * f], [w, h * f])),
  ];
}

/**
 * 黄金螺旋（单位正方形坐标）：在 φ:1 的黄金矩形里画 4 段以上的四分之一圆弧，
 * 再按宽高拉伸。返回螺旋线与分割矩形的分隔线。
 */
function spiralUnit(): GuideStroke[] {
  // 黄金矩形坐标：宽 PHI、高 1；依次切出正方形，圆弧圆心在正方形内角
  const strokes: GuideStroke[] = [];
  const pts: Point[] = [];
  let x = 0;
  let y = 0;
  let w = PHI;
  let h = 1;
  const arcs = 10;
  for (let i = 0; i < arcs; i++) {
    const dir = i % 4;
    let cx: number;
    let cy: number;
    let r: number;
    let a0: number;
    if (dir === 0) { // 左侧正方形，边长 h；圆心右下角
      r = h; cx = x + r; cy = y + r; a0 = Math.PI;
      strokes.push(line([(x + r) / PHI, y], [(x + r) / PHI, y + h]));
      x += r; w -= r;
    } else if (dir === 1) { // 上方正方形，边长 w；圆心左下角
      r = w; cx = x; cy = y + r; a0 = -Math.PI / 2;
      strokes.push(line([x / PHI, y + r], [(x + w) / PHI, y + r]));
      y += r; h -= r;
    } else if (dir === 2) { // 右侧正方形，边长 h；圆心左上角
      r = h; cx = x + w - r; cy = y; a0 = 0;
      strokes.push(line([(x + w - r) / PHI, y], [(x + w - r) / PHI, y + h]));
      w -= r;
    } else { // 下方正方形，边长 w；圆心右上角
      r = w; cx = x + w; cy = y + h - r; a0 = Math.PI / 2;
      strokes.push(line([x / PHI, y + h - r], [(x + w) / PHI, y + h - r]));
      h -= r;
    }
    const steps = 24;
    for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
      const a = a0 + (s / steps) * (Math.PI / 2);
      pts.push([(cx + r * Math.cos(a)) / PHI, cy + r * Math.sin(a)]);
    }
  }
  return [{ points: pts }, ...strokes];
}

/** 在单位正方形内旋转 k×90°（绕中心）并可水平翻转 */
function orientUnit(p: Point, k: number, flip: boolean): Point {
  let [u, v] = p;
  if (flip) u = 1 - u;
  for (let i = 0; i < k; i++) [u, v] = [1 - v, u];
  return [u, v];
}

/**
 * 构图线几何。w/h 为构图区尺寸（像素）。
 * orientation/flip 只影响黄金螺旋与黄金三角。
 */
export function guideStrokes(style: LiveGuideStyle, w: number, h: number, orientation = 0, flip = false): GuideStroke[] {
  if (!(w > 0) || !(h > 0)) return [];
  const k = ((Math.round(orientation) % 4) + 4) % 4;
  switch (style) {
    case 'none':
      return [];
    case 'thirds':
      return grid(w, h, [1 / 3, 2 / 3], [1 / 3, 2 / 3]);
    case 'phi':
      return grid(w, h, [1 - INV_PHI, INV_PHI], [1 - INV_PHI, INV_PHI]);
    case 'grid64':
      return grid(w, h, [1, 2, 3, 4, 5].map((i) => i / 6), [1, 2, 3].map((i) => i / 4));
    case 'center': {
      const bw = w * 0.2;
      const bh = h * 0.2;
      return [line([w / 2, 0], [w / 2, h]), line([0, h / 2], [w, h / 2]), rect((w - bw) / 2, (h - bh) / 2, bw, bh)];
    }
    case 'diagonal': {
      // 对角线法：从四个角各引一条 45° 线（取短边长度）
      const s = Math.min(w, h);
      return [
        line([0, 0], [s, s]), line([w, 0], [w - s, s]),
        line([0, h], [s, h - s]), line([w, h], [w - s, h - s]),
      ];
    }
    case 'triangle': {
      // 黄金三角：一条对角线 + 另两个角到对角线的垂线；旋转 / 翻转在 4 种中切换
      const variant = (k + (flip ? 1 : 0)) % 2;
      const a: Point = variant === 0 ? [0, 0] : [w, 0];
      const b: Point = variant === 0 ? [w, h] : [0, h];
      const c1: Point = variant === 0 ? [w, 0] : [0, 0];
      const c2: Point = variant === 0 ? [0, h] : [w, h];
      return [line(a, b), line(c1, foot(c1, a, b)), line(c2, foot(c2, a, b))];
    }
    case 'spiral':
      return spiralUnit().map((s) => ({
        ...s,
        points: s.points.map((p) => {
          const [u, v] = orientUnit(p, k, flip);
          return [u * w, v * h] as Point;
        }),
      }));
  }
}

/** 安全框：动作安全 90%（虚线）+ 字幕安全 80% */
export function safeFrameStrokes(w: number, h: number): GuideStroke[] {
  if (!(w > 0) || !(h > 0)) return [];
  return [
    rect(w * 0.05, h * 0.05, w * 0.9, h * 0.9, true),
    rect(w * 0.1, h * 0.1, w * 0.8, h * 0.8),
  ];
}

/** 折线 → SVG path d */
export function strokePath(s: GuideStroke, ox = 0, oy = 0): string {
  if (s.points.length === 0) return '';
  const f = (n: number) => (Math.round(n * 10) / 10).toString();
  const [first, ...rest] = s.points;
  return `M${f(first[0] + ox)} ${f(first[1] + oy)}` + rest.map((p) => `L${f(p[0] + ox)} ${f(p[1] + oy)}`).join('') + (s.closed ? 'Z' : '');
}

/** 拍后裁切：在 photoW×photoH 的照片上居中裁出画幅，返回归一化裁切框 */
export function centerCrop(photoW: number, photoH: number, aspect: LiveGuideAspect): Rect | null {
  if (aspect === 'original' || !(photoW > 0) || !(photoH > 0)) return null;
  const r = aspectRect(photoW, photoH, aspect);
  return { x: r.x / photoW, y: r.y / photoH, w: r.w / photoW, h: r.h / photoH };
}
