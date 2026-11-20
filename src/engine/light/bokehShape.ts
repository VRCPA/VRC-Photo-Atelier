import type { GpuKit, GpuTex, LightPlan } from './types';

type BokehShapeKind = 'circle' | 'hexagon' | 'heart';

const MAX_TAPS = 96;

interface KernelData {
  taps: Float32Array; // vec4[MAX_TAPS]: (hx, hy, weight, 0)
  count: number;
}

const kernelCache = new Map<BokehShapeKind, KernelData>();

function hexDist(x: number, y: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  return Math.max(ax * 0.8660254 + ay * 0.5, ay) / 0.8660254;
}

function heartImplicit(x: number, y: number): number {
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y;
}

function buildKernel(shape: BokehShapeKind): KernelData {
  const cached = kernelCache.get(shape);
  if (cached) return cached;

  const pts: Array<[number, number, number]> = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  if (shape === 'circle') {
    for (let i = 0; i < MAX_TAPS; i++) {
      const r = Math.sqrt((i + 0.5) / MAX_TAPS);
      const a = i * golden;
      const w = r >= 0.85 ? 1.4 : 1.0;
      pts.push([Math.cos(a) * r, Math.sin(a) * r, w]);
    }
  } else if (shape === 'hexagon') {
    // 在稍大的圆内生成 Vogel 螺旋，保留落在正六边形内的点，确保精确得到 MAX_TAPS 个均匀采样点
    const total = Math.round(MAX_TAPS * 1.24);
    for (let i = 0; i < total && pts.length < MAX_TAPS; i++) {
      const r = Math.sqrt((i + 0.5) / total) * 1.02;
      const a = i * golden;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const hd = hexDist(x, y);
      if (hd <= 1.0) {
        pts.push([x, y, hd >= 0.85 ? 1.4 : 1.0]);
      }
    }
  } else {
    // 爱心：用 R2 低差异序列在隐函数 (x²+y²-1)³ - x²y³ <= 0 内拒绝采样
    // 标准数学坐标系 +y 朝上：顶部两瓣在 y > 0，底尖在 (0, -1)
    const g1 = 0.7548776662466927;
    const g2 = 0.5698402909980532;
    const raw: Array<[number, number]> = [];
    let i = 1;
    while (raw.length < MAX_TAPS && i < 10000) {
      const u = (0.5 + i * g1) % 1;
      const v = (0.5 + i * g2) % 1;
      i++;
      const x = (u * 2 - 1) * 1.22;
      const y = -1.02 + v * 2.26; // [-1.02, 1.24]
      if (heartImplicit(x, y) <= 0) {
        raw.push([x, y]);
      }
    }
    // 归一化到单位半径并垂直居中
    const cy = 0.12;
    const normScale = 1 / 1.16;
    for (const [rx, ry] of raw) {
      // 向外扩张 1/0.85 若离开心形，则处于外缘 15% 亮边区域
      const sx = rx * 1.176;
      const sy = cy + (ry - cy) * 1.176;
      const isRim = heartImplicit(sx, sy) > 0;
      pts.push([rx * normScale, (ry - cy) * normScale, isRim ? 1.4 : 1.0]);
    }
  }

  let wSum = 0;
  for (const [, , w] of pts) wSum += w;
  const invSum = wSum > 0 ? 1 / wSum : 1;

  const taps = new Float32Array(MAX_TAPS * 4);
  for (let i = 0; i < pts.length; i++) {
    taps[i * 4] = pts[i][0];
    taps[i * 4 + 1] = pts[i][1];
    taps[i * 4 + 2] = pts[i][2] * invSum;
    taps[i * 4 + 3] = 0;
  }

  const data: KernelData = { taps, count: pts.length };
  kernelCache.set(shape, data);
  return data;
}

const FS_BOKEH_HI = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform sampler2D u_subject;
uniform float u_lod;
uniform float u_thr;
out vec4 o;

void main() {
  vec3 c = max(textureLod(u_src, v_uv, u_lod).rgb, vec3(0.0));
  float m = textureLod(u_subject, v_uv, 0.0).r;
  // 与 FS_FX_DOWN mode 0 保持完全一致的背景权重与亮点曲线
  float wBg = 1.0 - smoothstep(0.06, 0.5, m);
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 cBg = c * (1.0 + 0.5 * smoothstep(0.75, 1.0, y));
  float hiMask = clamp((y - u_thr) / max(0.16, 1.0 - u_thr), 0.0, 1.0);
  // 提取背景高光（按背景权重预乘，且不超过 cBg * wBg）
  o = vec4(cBg * (wBg * hiMask), wBg * hiMask);
}
`;

const FS_BOKEH_SHAPE = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_blurred;
uniform sampler2D u_gaussHb;
uniform sampler2D u_hb;
uniform vec2 u_axisX;   // 输出 +x 在原图 UV 中的像素缩放向量（乘以半径）
uniform vec2 u_axisY;   // 输出 +y 在原图 UV 中的像素缩放向量（乘以半径）
uniform vec4 u_taps[${MAX_TAPS}];
uniform int u_tapCount;
uniform float u_gain;
out vec4 o;

void main() {
  vec4 bk = textureLod(u_blurred, v_uv, 0.0);
  vec3 gHb = textureLod(u_gaussHb, v_uv, 0.0).rgb;

  vec3 shapeSum = vec3(0.0);
  for (int i = 0; i < ${MAX_TAPS}; i++) {
    if (i >= u_tapCount) break;
    vec4 tap = u_taps[i];
    // Gather 卷积需对输出偏移取反：输出坐标 (hx, -hy) 对应采样偏移 (-hx) * ax + (+hy) * ay
    vec2 uv = v_uv + (-tap.x) * u_axisX + tap.y * u_axisY;
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      shapeSum += textureLod(u_hb, uv, 0.0).rgb * tap.z;
    }
  }

  // 预乘 alpha 结构保持不变：替换高光的高斯晕为清晰形状光斑，光斑重叠自然相加
  vec3 baseRgb = max(bk.rgb - gHb, vec3(0.0));
  vec3 outRgb = baseRgb + shapeSum * (u_gain * clamp(bk.a, 0.0, 1.0));
  o = vec4(outRgb, bk.a);
}
`;

/**
 * 在 ensureBokeh 生成的高斯背景（预乘背景权重的 RGBA16F）上叠加形状光斑。
 * 返回新纹理（调用方替换并释放旧的）；highlights = 0 时引擎不会调用它。
 */
export function applyShapedBokeh(
  kit: GpuKit,
  blurred: GpuTex,
  subject: GpuTex,
  o: {
    shape: 'circle' | 'hexagon' | 'heart';
    highlights: number;
    radiusFrac: number;
    orient?: LightPlan['orient'];
  },
): GpuTex {
  const highlights = Math.max(0, Math.min(1, o.highlights));
  if (highlights <= 0.005) return blurred;

  // 在不低于 blurred 分辨率且长边 ≤ 896 的分辨率上做形状卷积，兼顾清晰光斑边缘与 <= 40ms 性能预算
  const srcLong = Math.max(1, kit.imageW, kit.imageH);
  const targetLong = Math.min(srcLong, Math.max(Math.max(blurred.w, blurred.h), 768), 896);
  const sc = targetLong / srcLong;
  const w = Math.max(8, Math.round(kit.imageW * sc));
  const h = Math.max(8, Math.round(kit.imageH * sc));
  const longSide = Math.max(w, h);

  // 1. 提取背景高光 Hb（thr 随 highlights 从 0.90 线性降到 0.60）
  const hb = kit.makeTex(w, h, 'rgba16f');
  const pHi = kit.program('lightBokehHi', FS_BOKEH_HI);
  const thr = 0.9 - highlights * 0.3;
  const lod = Math.max(0, Math.log2(1 / sc));
  kit.pass(pHi, [hb], w, h, (b) => {
    b.tex('u_src', kit.source);
    b.tex('u_subject', subject);
    b.f('u_lod', lod);
    b.f('u_thr', thr);
  });

  // 2. 与 blurred 相同 sigma 的 gauss(Hb)
  const sigmaPx = Math.max(0.6, o.radiusFrac * longSide);
  const gaussHb = kit.blur(hb, sigmaPx, 'rgba16f');

  // 3. 形状卷积核 + 防点光源离散化微柔化（保持清晰边缘，同时使心形/六边形内部完全均匀无颗粒）
  const kernel = buildKernel(o.shape);
  const radiusPx = Math.max(2.0, o.radiusFrac * longSide * 1.15);
  const tapSpacing = radiusPx * Math.sqrt(Math.PI / Math.max(1, kernel.count));
  const hbSmooth = tapSpacing > 1.2 ? kit.blur(hb, Math.min(5.2, tapSpacing * 0.64), 'rgba16f') : null;

  const orient = o.orient ?? { ax: [1, 0], ay: [0, 1] };
  const axisX: [number, number] = [(orient.ax[0] * radiusPx) / w, (orient.ax[1] * radiusPx) / h];
  const axisY: [number, number] = [(orient.ay[0] * radiusPx) / w, (orient.ay[1] * radiusPx) / h];

  // 4. 输出 = blurred - gauss(Hb) + shape(Hb) * gain（保持预乘 alpha）
  const out = kit.makeTex(w, h, 'rgba16f');
  const pShape = kit.program('lightBokehShape', FS_BOKEH_SHAPE);
  const gain = 1.75 + highlights * 2.25;

  kit.pass(pShape, [out], w, h, (b) => {
    b.tex('u_blurred', blurred);
    b.tex('u_gaussHb', gaussHb);
    b.tex('u_hb', hbSmooth ?? hb);
    b.f('u_axisX', axisX[0], axisX[1]);
    b.f('u_axisY', axisY[0], axisY[1]);
    b.f4v('u_taps', kernel.taps);
    b.i('u_tapCount', kernel.count);
    b.f('u_gain', gain);
  });

  kit.freeTex(hbSmooth);
  kit.freeTex(gaussHb);
  kit.freeTex(hb);
  return out;
}
