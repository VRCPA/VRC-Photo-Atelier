/**
 * 基于 MediaPipe Face Landmarker（478 关键点）的内置人脸几何蒙版模块。
 * 纯 TypeScript、零 React / ONNX / DOM 强依赖：
 *  - 浏览器/桌面端可注入 Canvas 2D 光栅化与高斯模糊以获得最佳抗锯齿与性能；
 *  - 纯 Node 单元测试环境自动回退到内置扫描线光栅化与可分离均值模糊。
 */

export interface LandmarkPoint {
  x: number;
  y: number;
}

export interface FaceLandmarksLike {
  landmarks: LandmarkPoint[];
}

/** MediaPipe FaceMesh 标准闭合轮廓索引 */
export const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466] as const;
export const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246] as const;

export const BROW_L = [336, 296, 334, 293, 300, 276, 283, 282, 295, 285] as const;
export const BROW_R = [107, 66, 105, 63, 70, 46, 53, 52, 65, 55] as const;

export const LIPS_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146] as const;
export const LIPS_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95] as const;

export const IRIS_SPECS: ReadonlyArray<readonly [number, readonly number[]]> = [
  [468, [469, 470, 471, 472]],
  [473, [474, 475, 476, 477]],
];

export interface CircleSpec {
  cx: number;
  cy: number;
  r: number;
}

export interface FaceRasterOps {
  fillPolygons(polygons: ReadonlyArray<ReadonlyArray<[number, number]>>, w: number, h: number): Float32Array;
  fillCircles(circles: ReadonlyArray<CircleSpec>, w: number, h: number): Float32Array;
  blur(src: Float32Array, w: number, h: number, radiusPx: number): Float32Array;
}

export interface FaceGeometryMasksResult {
  eyebrows: Float32Array;
  eyes: Float32Array;
  iris: Float32Array;
  sclera: Float32Array;
  lips: Float32Array;
  mouth: Float32Array;
  teeth: Float32Array;
}

export interface FaceGeometryMaskInput {
  faces: ReadonlyArray<FaceLandmarksLike>;
  width: number;
  height: number;
  /** 整图 RGBA 像素（用于从口腔区域筛查牙齿）；缺失时 teeth 输出全 0 */
  rgba?: Uint8ClampedArray | Uint8Array | null;
  /** MediaPipe Selfie Multiclass 的头发概率图（width×height，0..1），用于扣减刘海遮挡 */
  hairMask?: Float32Array | null;
  /** 可选外部光栅化与模糊实现（浏览器端传 Canvas 2D，Node 单测自动使用内置实现） */
  raster?: FaceRasterOps;
  /** 最多处理人脸数，默认 6（与 MediaPipe FaceLandmarker 配置一致） */
  maxFaces?: number;
}

/** 供后续可选像素级人脸解析模型（如 EasyPortrait）接入的统一细化钩子 */
export interface OptionalFaceRefiner {
  refine(
    faces: ReadonlyArray<FaceLandmarksLike>,
    masks: FaceGeometryMasksResult & { faceSkin: Float32Array },
  ): Promise<void>;
}

/** 按脸部像素尺寸自适应计算羽化半径（防止小脸过糊、大脸锯齿） */
export function faceFeatherRadius(faceSizePx: number, scale = 0.014, minPx = 0.8, maxPx = 4.0): number {
  if (!Number.isFinite(faceSizePx) || faceSizePx <= 0) return minPx;
  return Math.max(minPx, Math.min(maxPx, faceSizePx * scale));
}

/** 计算单张脸的像素包围盒；过小或无效返回 null */
export function measureFaceBox(
  landmarks: ReadonlyArray<LandmarkPoint>,
  w: number,
  h: number,
  minSizePx = 24,
): { fw: number; fh: number; size: number } | null {
  if (!landmarks.length || w <= 0 || h <= 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of landmarks) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  const fw = (maxX - minX) * w;
  const fh = (maxY - minY) * h;
  if (fw < minSizePx || fh < minSizePx) return null;
  return { fw, fh, size: Math.max(fw, fh) };
}

function collectPolygon(
  landmarks: ReadonlyArray<LandmarkPoint>,
  indices: readonly number[],
  w: number,
  h: number,
): Array<[number, number]> | null {
  const pts: Array<[number, number]> = [];
  for (const idx of indices) {
    const p = landmarks[idx];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    pts.push([p.x * w, p.y * h]);
  }
  return pts.length >= 3 ? pts : null;
}

/** 用头发掩码柔和扣减刘海遮挡（返回新数组，不修改原数组） */
export function applyHairOcclusion(
  mask: Float32Array,
  hair: Float32Array | null | undefined,
  strength = 0.9,
): Float32Array {
  if (!hair || hair.length !== mask.length || strength <= 0) return mask;
  const out = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    const keep = Math.max(0, Math.min(1, 1 - hair[i] * strength));
    out[i] = mask[i] * keep;
  }
  return out;
}

/** 从口腔蒙版中按亮度与低饱和度筛查牙齿像素 */
export function extractTeethMask(
  mouth: Float32Array,
  rgba: Uint8ClampedArray | Uint8Array | null | undefined,
): Float32Array {
  const n = mouth.length;
  const teeth = new Float32Array(n);
  if (!rgba || rgba.length < n * 4) return teeth;
  for (let i = 0; i < n; i++) {
    const m = mouth[i];
    if (m <= 0.01) continue;
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = (mx - mn) / Math.max(mx, 1e-4);
    const light = (mx + mn) / 2;
    teeth[i] =
      m *
      Math.min(1, Math.max(0, (light - 0.3) / 0.2)) *
      Math.min(1, Math.max(0, (0.55 - sat) / 0.25));
  }
  return teeth;
}

/* --------------------- 内置纯 CPU 光栅化与模糊（供单测与兜底） --------------------- */

function cpuFillPolygons(
  polygons: ReadonlyArray<ReadonlyArray<[number, number]>>,
  w: number,
  h: number,
): Float32Array {
  const out = new Float32Array(w * h);
  for (const poly of polygons) {
    if (poly.length < 3) continue;
    let minY = h;
    let maxY = 0;
    for (const [, py] of poly) {
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(h - 1, Math.ceil(maxY));
    const xs: number[] = [];
    for (let y = yStart; y <= yEnd; y++) {
      const sy = y + 0.5;
      xs.length = 0;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [x1, y1] = poly[j];
        const [x2, y2] = poly[i];
        if ((y1 <= sy && y2 > sy) || (y2 <= sy && y1 > sy)) {
          xs.push(x1 + ((sy - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xEnd = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
        const row = y * w;
        for (let x = xStart; x <= xEnd; x++) out[row + x] = 1;
      }
    }
  }
  return out;
}

function cpuFillCircles(circles: ReadonlyArray<CircleSpec>, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (const { cx, cy, r } of circles) {
    if (!(r > 0)) continue;
    const r2 = r * r;
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(h - 1, Math.ceil(cy + r));
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(w - 1, Math.ceil(cx + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      const dy2 = dy * dy;
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy2 <= r2) out[row + x] = 1;
      }
    }
  }
  return out;
}

function cpuBlur(src: Float32Array, w: number, h: number, radiusPx: number): Float32Array {
  const rad = Math.round(radiusPx);
  if (rad < 1 || w <= 0 || h <= 0) return src;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(w - 1, x + rad);
      for (let xx = x0; xx <= x1; xx++) {
        sum += src[row + xx];
        cnt++;
      }
      tmp[row + x] = sum / cnt;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(h - 1, y + rad);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      for (let yy = y0; yy <= y1; yy++) {
        sum += tmp[yy * w + x];
        cnt++;
      }
      out[y * w + x] = sum / cnt;
    }
  }
  return out;
}

export const CPU_FACE_RASTER_OPS: FaceRasterOps = {
  fillPolygons: cpuFillPolygons,
  fillCircles: cpuFillCircles,
  blur: cpuBlur,
};

/** 合并多人脸几何蒙版（使用 Math.max 叠加，避免后一张脸覆盖前一张脸） */
function maxInto(dst: Float32Array, src: Float32Array) {
  for (let i = 0; i < dst.length; i++) {
    if (src[i] > dst[i]) dst[i] = src[i];
  }
}

/**
 * 基于 MediaPipe 478 关键点与头发概率图，构造全部 7 项人脸精细几何蒙版：
 * eyebrows / eyes / iris / sclera / lips / mouth / teeth
 */
export function buildFaceGeometryMasks(input: FaceGeometryMaskInput): FaceGeometryMasksResult {
  const { faces, width: w, height: h, rgba = null, hairMask = null, maxFaces = 6 } = input;
  const raster = input.raster ?? CPU_FACE_RASTER_OPS;
  const n = Math.max(0, w * h);
  const eyebrows = new Float32Array(n);
  const eyes = new Float32Array(n);
  const irisCircles = new Float32Array(n);
  const lips = new Float32Array(n);
  const mouth = new Float32Array(n);

  if (n === 0 || !faces.length) {
    return { eyebrows, eyes, iris: new Float32Array(n), sclera: new Float32Array(n), lips, mouth, teeth: new Float32Array(n) };
  }

  for (const face of faces.slice(0, maxFaces)) {
    const pts = face?.landmarks ?? [];
    const box = measureFaceBox(pts, w, h);
    if (!box) continue;

    const browFeather = faceFeatherRadius(box.size, 0.015, 0.8, 4.0);
    const eyeFeather = faceFeatherRadius(box.size, 0.008, 0.6, 2.2);
    const lipFeather = faceFeatherRadius(box.size, 0.010, 0.7, 2.8);

    // 1. 眉毛
    const browPolys: Array<Array<[number, number]>> = [];
    const bL = collectPolygon(pts, BROW_L, w, h);
    const bR = collectPolygon(pts, BROW_R, w, h);
    if (bL) browPolys.push(bL);
    if (bR) browPolys.push(bR);
    if (browPolys.length) {
      maxInto(eyebrows, raster.blur(raster.fillPolygons(browPolys, w, h), w, h, browFeather));
    }

    // 2. 眼眶与虹膜圆
    const eyePolys: Array<Array<[number, number]>> = [];
    const eL = collectPolygon(pts, EYE_L, w, h);
    const eR = collectPolygon(pts, EYE_R, w, h);
    if (eL) eyePolys.push(eL);
    if (eR) eyePolys.push(eR);
    if (eyePolys.length) {
      maxInto(eyes, raster.blur(raster.fillPolygons(eyePolys, w, h), w, h, eyeFeather));
    }

    const circles: CircleSpec[] = [];
    for (const [ci, ring] of IRIS_SPECS) {
      const c0 = pts[ci];
      if (!c0 || !Number.isFinite(c0.x) || !Number.isFinite(c0.y)) continue;
      let r = 0;
      let valid = 0;
      for (const k of ring) {
        const p = pts[k];
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        r += Math.hypot((p.x - c0.x) * w, (p.y - c0.y) * h);
        valid++;
      }
      if (valid > 0 && r > 0) {
        circles.push({ cx: c0.x * w, cy: c0.y * h, r: (r / valid) * 1.03 });
      }
    }
    if (circles.length) {
      maxInto(irisCircles, raster.blur(raster.fillCircles(circles, w, h), w, h, 0.8));
    }

    // 3. 外唇与内唇（嘴唇 = 外唇 - 内唇；口腔 = 内唇）
    const outerLip = collectPolygon(pts, LIPS_OUTER, w, h);
    const innerLip = collectPolygon(pts, LIPS_INNER, w, h);
    if (outerLip) {
      const outerMask = raster.blur(raster.fillPolygons([outerLip], w, h), w, h, lipFeather);
      const innerMask = innerLip ? raster.blur(raster.fillPolygons([innerLip], w, h), w, h, Math.max(0.6, lipFeather * 0.7)) : null;
      const faceLips = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        faceLips[i] = innerMask ? Math.max(0, outerMask[i] * (1 - innerMask[i])) : outerMask[i];
      }
      maxInto(lips, faceLips);
      if (innerMask) maxInto(mouth, innerMask);
    }
  }

  // 刘海遮挡扣减：对眉毛与眼眶做柔和扣减，避免刘海被错误调亮
  const finalBrows = applyHairOcclusion(eyebrows, hairMask, 0.9);
  const finalEyes = applyHairOcclusion(eyes, hairMask, 0.85);

  const iris = new Float32Array(n);
  const sclera = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    iris[i] = irisCircles[i] * finalEyes[i];
    sclera[i] = Math.max(0, finalEyes[i] - iris[i]);
  }
  const teeth = extractTeethMask(mouth, rgba);

  return {
    eyebrows: finalBrows,
    eyes: finalEyes,
    iris,
    sclera,
    lips,
    mouth,
    teeth,
  };
}
