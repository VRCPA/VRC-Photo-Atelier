import type { CropSettings } from '../types/editor';
import type { CropHandle } from './dragMode';

export interface CropBoundsContext {
  orientedW: number;
  orientedH: number;
  straighten: number;
}

export type CropRect = Pick<CropSettings, 'x' | 'y' | 'w' | 'h'>;

interface Vec2 {
  x: number;
  y: number;
}

/** 2D 半平面约束：a * x + b * y <= d */
interface HalfPlane {
  a: number;
  b: number;
  d: number;
}

const DEFAULT_CTX: CropBoundsContext = { orientedW: 1, orientedH: 1, straighten: 0 };
const MIN_CROP_UV = 0.05;
const EPS = 1e-11;

/** 拖拽点相对画面中心的角度（弧度）；cssW / cssH 为画布显示尺寸 */
export function dragAngle(u: number, v: number, cssW: number, cssH: number): number {
  return Math.atan2((v - 0.5) * cssH, (u - 0.5) * cssW);
}

/** 旋转拖拽后的拉直角度（度），范围 [-45, 45]，保留一位小数。 */
export function straightenFromDrag(startStraighten: number, startAngle: number, angle: number): number {
  let d = ((angle - startAngle) * 180) / Math.PI;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  const next = Math.max(-45, Math.min(45, Math.round((startStraighten - d) * 10) / 10));
  return next;
}

function normCtx(ctx?: CropBoundsContext): { W: number; H: number; c: number; s: number } {
  const W = ctx && ctx.orientedW > 0 ? ctx.orientedW : DEFAULT_CTX.orientedW;
  const H = ctx && ctx.orientedH > 0 ? ctx.orientedH : DEFAULT_CTX.orientedH;
  const theta = ((ctx?.straighten ?? 0) * Math.PI) / 180;
  return { W, H, c: Math.cos(theta), s: Math.sin(theta) };
}

/** 旋转后有效图像区域（同时位于可见画布 [0,1]^2 内）在居中像素坐标系下的 8 条单位法向量半平面 */
function rotatedValidHalfPlanes(W: number, H: number, c: number, s: number): HalfPlane[] {
  const hw = W / 2;
  const hh = H / 2;
  const planes: HalfPlane[] = [
    { a: 1, b: 0, d: hw },
    { a: -1, b: 0, d: hw },
    { a: 0, b: 1, d: hh },
    { a: 0, b: -1, d: hh },
  ];
  if (Math.abs(s) > 1e-12) {
    planes.push(
      { a: c, b: -s, d: hw },
      { a: -c, b: s, d: hw },
      { a: s, b: c, d: hh },
      { a: -s, b: -c, d: hh },
    );
  }
  return planes;
}

/** Sutherland-Hodgman 凸多边形裁剪：用半平面 a*x + b*y <= d 裁切逆时针顶点序列 */
function clipPolygonByHalfPlane(poly: Vec2[], hp: HalfPlane): Vec2[] {
  const n = poly.length;
  if (n === 0) return [];
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const fc = hp.a * curr.x + hp.b * curr.y - hp.d;
    const fn = hp.a * next.x + hp.b * next.y - hp.d;
    const inC = fc <= EPS;
    const inN = fn <= EPS;
    if (inC && inN) {
      out.push(next);
    } else if (inC && !inN) {
      const denom = fc - fn;
      const t = Math.abs(denom) > 1e-15 ? Math.max(0, Math.min(1, fc / denom)) : 0;
      out.push({ x: curr.x + t * (next.x - curr.x), y: curr.y + t * (next.y - curr.y) });
    } else if (!inC && inN) {
      const denom = fc - fn;
      const t = Math.abs(denom) > 1e-15 ? Math.max(0, Math.min(1, fc / denom)) : 0;
      out.push({ x: curr.x + t * (next.x - curr.x), y: curr.y + t * (next.y - curr.y) });
      out.push(next);
    }
  }
  return out;
}

/** 将点 q 精确欧氏投影到凸多边形（由初始轴对齐矩形经额外半平面裁剪得到）上 */
function projectOntoBoxClippedPolygon(
  q: Vec2,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  extraPlanes: HalfPlane[],
  fallback: Vec2,
): Vec2 {
  const insideBox = q.x >= minX - EPS && q.x <= maxX + EPS && q.y >= minY - EPS && q.y <= maxY + EPS;
  if (insideBox && extraPlanes.every((hp) => hp.a * q.x + hp.b * q.y <= hp.d + EPS)) {
    return { x: Math.max(minX, Math.min(maxX, q.x)), y: Math.max(minY, Math.min(maxY, q.y)) };
  }
  if (maxX - minX < 1e-12 && maxY - minY < 1e-12) {
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  }
  if (maxX - minX < 1e-12) {
    const x = (minX + maxX) / 2;
    let lo = minY;
    let hi = maxY;
    for (const hp of extraPlanes) {
      const rhs = hp.d - hp.a * x;
      if (hp.b > 1e-12) hi = Math.min(hi, rhs / hp.b);
      else if (hp.b < -1e-12) lo = Math.max(lo, rhs / hp.b);
    }
    return lo > hi ? fallback : { x, y: Math.max(lo, Math.min(hi, q.y)) };
  }
  if (maxY - minY < 1e-12) {
    const y = (minY + maxY) / 2;
    let lo = minX;
    let hi = maxX;
    for (const hp of extraPlanes) {
      const rhs = hp.d - hp.b * y;
      if (hp.a > 1e-12) hi = Math.min(hi, rhs / hp.a);
      else if (hp.a < -1e-12) lo = Math.max(lo, rhs / hp.a);
    }
    return lo > hi ? fallback : { x: Math.max(lo, Math.min(hi, q.x)), y };
  }

  let poly: Vec2[] = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
  for (const hp of extraPlanes) {
    poly = clipPolygonByHalfPlane(poly, hp);
    if (poly.length === 0) return fallback;
  }
  if (poly.length === 1) return poly[0];

  let best = poly[0];
  let bestDist2 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-18 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2)) : 0;
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const d2 = (q.x - px) * (q.x - px) + (q.y - py) * (q.y - py);
    if (d2 < bestDist2) {
      bestDist2 = d2;
      best = { x: px, y: py };
    }
  }
  return best;
}

function clampRect01(l: number, t: number, r: number, b: number): CropRect {
  const nl = Math.max(0, Math.min(1, l));
  const nt = Math.max(0, Math.min(1, t));
  const nr = Math.max(nl, Math.min(1, r));
  const nb = Math.max(nt, Math.min(1, b));
  return { x: nl, y: nt, w: nr - nl, h: nb - nt };
}

/** 将旧版 straightenScale 空间的裁剪框无跳变转换为旋转画布 UV 空间（已为 canvas 空间时原样返回）。 */
export function toCanvasCropRect(crop: CropSettings, orientedW: number, orientedH: number): CropRect {
  if (crop.space === 'canvas' || Math.abs(crop.straighten) < 1e-9) {
    return { x: crop.x, y: crop.y, w: crop.w, h: crop.h };
  }
  const theta = (crop.straighten * Math.PI) / 180;
  const c = Math.abs(Math.cos(theta));
  const s = Math.abs(Math.sin(theta));
  const oW = Math.max(1, orientedW);
  const oH = Math.max(1, orientedH);
  const k = Math.max(c + (oH / oW) * s, (oW / oH) * s + c);
  return {
    x: 0.5 + (crop.x - 0.5) / k,
    y: 0.5 + (crop.y - 0.5) / k,
    w: crop.w / k,
    h: crop.h / k,
  };
}

/** 计算给定像素宽高比（targetAspect = w_px / h_px）在旋转后有效图像内的最大居中裁剪框（canvas UV 空间）。 */
export function maxCenteredCropRect(targetAspect: number, ctx: CropBoundsContext): CropRect {
  const { W, H, c, s } = normCtx(ctx);
  const ac = Math.abs(c);
  const as = Math.abs(s);
  const A = Math.max(1e-6, targetAspect);
  const hy = Math.min(
    W / (2 * A),
    H / 2,
    W / (2 * (ac * A + as)),
    H / (2 * (as * A + ac)),
  );
  const w = Math.min(1, (2 * A * hy) / W);
  const h = Math.min(1, (2 * hy) / H);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** 拉直角度或 90° 旋转变化后，将 canvas 空间裁剪框按需最小幅度移回/内收至旋转有效图像内（无黑边）。 */
export function fitCropToRotatedBounds(rect: CropRect, ctx: CropBoundsContext): CropRect {
  const { W, H, c, s } = normCtx(ctx);
  const ac = Math.abs(c);
  const as = Math.abs(s);
  const hw = W / 2;
  const hh = H / 2;
  let hx = (rect.w * W) / 2;
  let hy = (rect.h * H) / 2;
  const sFit = Math.min(
    1,
    hx > 1e-12 ? hw / hx : 1,
    hy > 1e-12 ? hh / hy : 1,
    ac * hx + as * hy > 1e-12 ? hw / (ac * hx + as * hy) : 1,
    as * hx + ac * hy > 1e-12 ? hh / (as * hx + ac * hy) : 1,
  );
  const shrunk = sFit < 1 - EPS;
  if (shrunk) {
    hx *= sFit;
    hy *= sFit;
  }

  const cx0 = (rect.x + rect.w / 2 - 0.5) * W;
  const cy0 = (rect.y + rect.h / 2 - 0.5) * H;
  const maxCx = Math.max(0, hw - hx);
  const maxCy = Math.max(0, hh - hy);
  const extra: HalfPlane[] = [];
  if (Math.abs(s) > 1e-12) {
    const dRotX = Math.max(0, hw - (ac * hx + as * hy));
    const dRotY = Math.max(0, hh - (as * hx + ac * hy));
    extra.push(
      { a: c, b: -s, d: dRotX },
      { a: -c, b: s, d: dRotX },
      { a: s, b: c, d: dRotY },
      { a: -s, b: -c, d: dRotY },
    );
  }
  const p = projectOntoBoxClippedPolygon({ x: cx0, y: cy0 }, -maxCx, maxCx, -maxCy, maxCy, extra, { x: 0, y: 0 });
  if (!shrunk && Math.abs(p.x - cx0) <= EPS && Math.abs(p.y - cy0) <= EPS) {
    return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  }
  const nw = (2 * hx) / W;
  const nh = (2 * hy) / H;
  const nx = p.x / W + 0.5 - nw / 2;
  const ny = p.y / H + 0.5 - nh / 2;
  return clampRect01(nx, ny, nx + nw, ny + nh);
}

/**
 * 锁定比例拖动单边句柄（e/w 或 n/s）：
 * 保持锚点边固定，主轴按鼠标增量缩放，副轴尽量对称扩展；一侧贴到旋转图像边界时向另一侧顺滑滑移，两侧均顶死时精确限位。
 */
function solveLockedEdgeDrag(
  planes: HalfPlane[],
  horizontal: boolean,
  anchorPos: number,
  sign: 1 | -1,
  perpCenter0: number,
  W0: number,
  H0: number,
  desiredT: number,
  tMin: number,
): { t: number; perpCenter: number } {
  const main0 = horizontal ? W0 : H0;
  const perp0 = horizontal ? H0 : W0;
  let tMax = Infinity;
  const lowers: Array<{ c0: number; c1: number }> = [];
  const uppers: Array<{ c0: number; c1: number }> = [];

  for (const hp of planes) {
    const aMain = horizontal ? hp.a : hp.b;
    const aPerp = horizontal ? hp.b : hp.a;
    const r = hp.d - aMain * anchorPos;
    const g = Math.max(0, aMain * sign) * main0 + Math.abs(aPerp) * (perp0 / 2);
    if (aPerp > 1e-12) {
      uppers.push({ c0: r / aPerp, c1: -g / aPerp });
    } else if (aPerp < -1e-12) {
      lowers.push({ c0: r / aPerp, c1: -g / aPerp });
    } else if (g > 1e-12) {
      tMax = Math.min(tMax, r / g);
    }
  }

  for (const lo of lowers) {
    for (const hi of uppers) {
      const denom = lo.c1 - hi.c1;
      if (denom > 1e-12) {
        tMax = Math.min(tMax, (hi.c0 - lo.c0) / denom);
      }
    }
  }

  const clampedMax = Math.max(tMin, tMax);
  const t = Math.max(tMin, Math.min(clampedMax, desiredT));
  let loBound = -Infinity;
  let hiBound = Infinity;
  for (const lo of lowers) loBound = Math.max(loBound, lo.c0 + lo.c1 * t);
  for (const hi of uppers) hiBound = Math.min(hiBound, hi.c0 + hi.c1 * t);
  const perpCenter = loBound <= hiBound
    ? Math.max(loBound, Math.min(hiBound, perpCenter0))
    : (loBound + hiBound) / 2;
  return { t, perpCenter };
}

/**
 * 移动 / 缩放裁剪框（在 canvas UV 空间计算）。
 * - 移动：精确欧氏投影到旋转有效图像凸多边形内，贴斜边顺滑滑动，绝不出黑边。
 * - 锁定比例四角缩放：像素空间正交投影到对角线射线，同时响应水平与垂直鼠标移动。
 * - 锁定比例四边缩放：一侧贴边时自动向另一侧滑移扩展，不再锁死。
 * - 自由比例缩放：按旋转有效图像边界精确限位并贴斜边滑移。
 */
export function dragCropRect(
  mode: CropHandle,
  c0: CropSettings,
  du: number,
  dv: number,
  ctx?: CropBoundsContext,
): CropRect | null {
  if (du === 0 && dv === 0) return { x: c0.x, y: c0.y, w: c0.w, h: c0.h };

  const { W, H, c, s } = normCtx(ctx);
  const ac = Math.abs(c);
  const as = Math.abs(s);
  const hw = W / 2;
  const hh = H / 2;
  const lockAspect = c0.aspectRatio !== 'free' && !(c0.aspectRatio === 'x' && c0.xSplit?.ratio === 'auto');

  const l0 = (c0.x - 0.5) * W;
  const t0 = (c0.y - 0.5) * H;
  const r0 = (c0.x + c0.w - 0.5) * W;
  const b0 = (c0.y + c0.h - 0.5) * H;
  const W0 = r0 - l0;
  const H0 = b0 - t0;
  const dpx = du * W;
  const dpy = dv * H;

  if (mode === 'crop-move') {
    if (Math.abs(s) <= 1e-12) {
      return {
        x: Math.max(0, Math.min(1 - c0.w, c0.x + du)),
        y: Math.max(0, Math.min(1 - c0.h, c0.y + dv)),
        w: c0.w,
        h: c0.h,
      };
    }
    const hx = W0 / 2;
    const hy = H0 / 2;
    const cx0 = (l0 + r0) / 2;
    const cy0 = (t0 + b0) / 2;
    const maxCx = Math.max(0, hw - hx);
    const maxCy = Math.max(0, hh - hy);
    const extra: HalfPlane[] = [];
    if (Math.abs(s) > 1e-12) {
      const dRotX = Math.max(0, hw - (ac * hx + as * hy));
      const dRotY = Math.max(0, hh - (as * hx + ac * hy));
      extra.push(
        { a: c, b: -s, d: dRotX },
        { a: -c, b: s, d: dRotX },
        { a: s, b: c, d: dRotY },
        { a: -s, b: -c, d: dRotY },
      );
    }
    const nextC = projectOntoBoxClippedPolygon(
      { x: cx0 + dpx, y: cy0 + dpy },
      -maxCx,
      maxCx,
      -maxCy,
      maxCy,
      extra,
      { x: cx0, y: cy0 },
    );
    const nx = nextC.x / W + 0.5 - c0.w / 2;
    const ny = nextC.y / H + 0.5 - c0.h / 2;
    return {
      x: Math.max(0, Math.min(1 - c0.w, nx)),
      y: Math.max(0, Math.min(1 - c0.h, ny)),
      w: c0.w,
      h: c0.h,
    };
  }

  const planes = rotatedValidHalfPlanes(W, H, c, s);
  const minW = Math.min(W0, MIN_CROP_UV * W);
  const minH = Math.min(H0, MIN_CROP_UV * H);
  const tMin = Math.min(1, Math.max(W0 > 1e-12 ? minW / W0 : 1, H0 > 1e-12 ? minH / H0 : 1));

  const isE = mode === 'crop-e';
  const isW = mode === 'crop-w';
  const isN = mode === 'crop-n';
  const isS = mode === 'crop-s';

  // 单边拖动（e / w / n / s）
  if (isE || isW || isN || isS) {
    const horizontal = isE || isW;
    const sign: 1 | -1 = isE || isS ? 1 : -1;
    const anchorPos = isE ? l0 : isW ? r0 : isS ? t0 : b0;
    const desiredMain = (horizontal ? W0 : H0) + sign * (horizontal ? dpx : dpy);

    if (!lockAspect) {
      let maxMain = Infinity;
      const p1 = horizontal ? t0 : l0;
      const p2 = horizontal ? b0 : r0;
      for (const hp of planes) {
        const aMain = horizontal ? hp.a : hp.b;
        const aPerp = horizontal ? hp.b : hp.a;
        const coeff = aMain * sign;
        if (coeff > 1e-12) {
          const perpMax = Math.max(aPerp * p1, aPerp * p2);
          maxMain = Math.min(maxMain, (hp.d - aMain * anchorPos - perpMax) / coeff);
        }
      }
      const minMain = horizontal ? minW : minH;
      const clampedMax = Math.max(minMain, maxMain);
      const nextMain = Math.max(minMain, Math.min(clampedMax, desiredMain));
      if (horizontal) {
        const nl = sign > 0 ? l0 : r0 - nextMain;
        const nr = sign > 0 ? l0 + nextMain : r0;
        return clampRect01(nl / W + 0.5, c0.y, nr / W + 0.5, c0.y + c0.h);
      }
      const nt = sign > 0 ? t0 : b0 - nextMain;
      const nb = sign > 0 ? t0 + nextMain : b0;
      return clampRect01(c0.x, nt / H + 0.5, c0.x + c0.w, nb / H + 0.5);
    }

    const perpCenter0 = horizontal ? (t0 + b0) / 2 : (l0 + r0) / 2;
    const main0 = horizontal ? W0 : H0;
    const { t, perpCenter } = solveLockedEdgeDrag(
      planes,
      horizontal,
      anchorPos,
      sign,
      perpCenter0,
      W0,
      H0,
      main0 > 1e-12 ? desiredMain / main0 : 1,
      tMin,
    );
    const nw = t * W0;
    const nh = t * H0;
    if (horizontal) {
      const nl = sign > 0 ? l0 : r0 - nw;
      const nr = sign > 0 ? l0 + nw : r0;
      const nt = perpCenter - nh / 2;
      const nb = perpCenter + nh / 2;
      return clampRect01(nl / W + 0.5, nt / H + 0.5, nr / W + 0.5, nb / H + 0.5);
    }
    const nl = perpCenter - nw / 2;
    const nr = perpCenter + nw / 2;
    const nt = sign > 0 ? t0 : b0 - nh;
    const nb = sign > 0 ? t0 + nh : b0;
    return clampRect01(nl / W + 0.5, nt / H + 0.5, nr / W + 0.5, nb / H + 0.5);
  }

  // 四角拖动（nw / ne / sw / se）
  const sx: 1 | -1 = mode.includes('e') ? 1 : -1;
  const sy: 1 | -1 = mode.includes('s') ? 1 : -1;
  const ax = sx > 0 ? l0 : r0;
  const ay = sy > 0 ? t0 : b0;
  const qx = W0 + sx * dpx;
  const qy = H0 + sy * dpy;

  if (lockAspect) {
    // 像素空间正交投影到对角线射线 (W0, H0)：水平/垂直/斜向拖动均平滑跟手
    const denom = W0 * W0 + H0 * H0;
    const tRaw = denom > 1e-12 ? (qx * W0 + qy * H0) / denom : 1;
    let tMax = Infinity;
    for (const hp of planes) {
      const m = Math.max(0, hp.d - (hp.a * ax + hp.b * ay));
      const gamma = Math.max(0, hp.a * sx) * W0 + Math.max(0, hp.b * sy) * H0;
      if (gamma > 1e-12) tMax = Math.min(tMax, m / gamma);
    }
    const clampedMax = Math.max(tMin, tMax);
    const t = Math.max(tMin, Math.min(clampedMax, tRaw));
    const nw = t * W0;
    const nh = t * H0;
    const nl = sx > 0 ? ax : ax - nw;
    const nr = sx > 0 ? ax + nw : ax;
    const nt = sy > 0 ? ay : ay - nh;
    const nb = sy > 0 ? ay + nh : ay;
    return clampRect01(nl / W + 0.5, nt / H + 0.5, nr / W + 0.5, nb / H + 0.5);
  }

  // 自由比例四角拖动：投影到有效 (w_p, h_p) 凸多边形
  const maxBoxW = sx > 0 ? Math.max(minW, hw - ax) : Math.max(minW, ax + hw);
  const maxBoxH = sy > 0 ? Math.max(minH, hh - ay) : Math.max(minH, ay + hh);
  const extra: HalfPlane[] = [];
  for (let i = 4; i < planes.length; i++) {
    const hp = planes[i];
    const alpha = Math.max(0, hp.a * sx);
    const beta = Math.max(0, hp.b * sy);
    if (alpha > 1e-12 || beta > 1e-12) {
      const m = Math.max(0, hp.d - (hp.a * ax + hp.b * ay));
      extra.push({ a: alpha, b: beta, d: m });
    }
  }
  const nextSize = projectOntoBoxClippedPolygon(
    { x: qx, y: qy },
    minW,
    maxBoxW,
    minH,
    maxBoxH,
    extra,
    { x: W0, y: H0 },
  );
  const nl = sx > 0 ? ax : ax - nextSize.x;
  const nr = sx > 0 ? ax + nextSize.x : ax;
  const nt = sy > 0 ? ay : ay - nextSize.y;
  const nb = sy > 0 ? ay + nextSize.y : ay;
  return clampRect01(nl / W + 0.5, nt / H + 0.5, nr / W + 0.5, nb / H + 0.5);
}
