/**
 * GLSL ES 3.00 着色器集合
 * 约定：所有中间纹理都以 “行 0 = 图像顶部” 存储，v_uv.y 向下；只有最终上屏时翻转。
 * 全部使用 textureLod，避免 ANGLE/D3D11 在分支/循环中出现梯度指令编译失败。
 */

export const MAX_MASKS = 12;
export const MAX_LIQUIFY = 32;

export const VS_FULLSCREEN = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const COMMON = `
precision highp float;
precision highp int;
precision highp sampler2DArray;

vec3 toLin(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-7)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float lumaW(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
/** 色调引导图：偏移后的 log2 亮度（中灰 ≈ 0） */
float guideLog(vec3 lin) {
  return clamp(log2(lumaW(lin) + 0.0025) + 2.5, -10.0, 5.0);
}
float cbrtS(float x) {
  float ax = abs(x);
  return ax <= 0.0 ? 0.0 : sign(x) * pow(ax, 1.0 / 3.0);
}
vec3 lin2oklab(vec3 c) {
  float l = cbrtS(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b);
  float m = cbrtS(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b);
  float s = cbrtS(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
  return vec3(
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
}
vec3 oklab2lin(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return vec3(
     4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
float hueDeg(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float d = mx - mn;
  if (d < 1e-5) return 0.0;
  float h;
  if (mx == c.r) h = mod((c.g - c.b) / d, 6.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return h * 60.0;
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

/* ------------------------------------------------------------------ */
/*  导向滤波 (Guided Filter) —— 边缘保持、无光晕、无重影                  */
/* ------------------------------------------------------------------ */

const GUIDE_FN = `
uniform int u_mode;
// mode 0: I = log 亮度, p = I         (影调/清晰度/纹理 基础层)
// mode 1: I = 感知亮度, p = 感知 RGB   (磨皮、明度降噪)
// mode 2: I = 感知亮度, p = Oklab ab   (彩色降噪)
// mode 3: I = 感知亮度, p = 外部纹理 r (AI 蒙版边缘精修、去朦胧透射率)
float guideI(vec3 lin) {
  if (u_mode == 0) return guideLog(lin);
  return lumaW(toSrgb(lin));
}
`;

export const FS_GF_PREP = `#version 300 es
${COMMON}
${GUIDE_FN}
in vec2 v_uv;
uniform sampler2D u_src;
uniform sampler2D u_p;
uniform float u_lod;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  vec3 lin = textureLod(u_src, v_uv, u_lod).rgb;
  float I = guideI(lin);
  vec3 p;
  if (u_mode == 0) p = vec3(I);
  else if (u_mode == 1) p = toSrgb(lin);
  else if (u_mode == 2) p = vec3(lin2oklab(lin).yz, 0.0);
  else p = vec3(textureLod(u_p, v_uv, 0.0).r);
  o0 = vec4(I, I * I, p.x, p.y);
  o1 = vec4(p.z, I * p.x, I * p.y, I * p.z);
}
`;

export const FS_GF_COEF = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2D u_m0;
uniform sampler2D u_m1;
uniform float u_eps;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  vec4 a = textureLod(u_m0, v_uv, 0.0);
  vec4 b = textureLod(u_m1, v_uv, 0.0);
  float mI = a.x;
  float varI = max(a.y - mI * mI, 0.0);
  vec3 mP = vec3(a.z, a.w, b.x);
  vec3 cov = b.yzw - mI * mP;
  vec3 A = cov / (varI + u_eps);
  vec3 B = mP - A * mI;
  o0 = vec4(A, 1.0);
  o1 = vec4(B, 1.0);
}
`;

export const FS_GF_RESOLVE = `#version 300 es
${COMMON}
${GUIDE_FN}
in vec2 v_uv;
uniform sampler2D u_src;
uniform sampler2D u_A;
uniform sampler2D u_B;
uniform float u_lod;
uniform int u_clamp01;
out vec4 o;
void main() {
  vec3 lin = textureLod(u_src, v_uv, u_lod).rgb;
  float I = guideI(lin);
  vec3 q = textureLod(u_A, v_uv, 0.0).rgb * I + textureLod(u_B, v_uv, 0.0).rgb;
  if (u_clamp01 == 1) q = clamp(q, 0.0, 1.0);
  if (u_mode == 0 || u_mode == 3) o = vec4(q.x);
  else o = vec4(q, 1.0);
}
`;

/** 可分离高斯模糊，同时处理 2 张纹理 (MRT) */
export const FS_BLUR2 = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2D u_t0;
uniform sampler2D u_t1;
uniform vec2 u_dir;
uniform float u_sigma;
uniform int u_radius;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  vec4 s0 = textureLod(u_t0, v_uv, 0.0);
  vec4 s1 = textureLod(u_t1, v_uv, 0.0);
  float wsum = 1.0;
  float k = -0.5 / (u_sigma * u_sigma);
  for (int i = 1; i <= 48; i++) {
    if (i > u_radius) break;
    float fi = float(i);
    float w = exp(fi * fi * k);
    vec2 off = u_dir * fi;
    s0 += (textureLod(u_t0, v_uv + off, 0.0) + textureLod(u_t0, v_uv - off, 0.0)) * w;
    s1 += (textureLod(u_t1, v_uv + off, 0.0) + textureLod(u_t1, v_uv - off, 0.0)) * w;
    wsum += 2.0 * w;
  }
  o0 = s0 / wsum;
  o1 = s1 / wsum;
}
`;

export const FS_BLUR1 = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2D u_t0;
uniform vec2 u_dir;
uniform float u_sigma;
uniform int u_radius;
out vec4 o0;
void main() {
  vec4 s0 = textureLod(u_t0, v_uv, 0.0);
  float wsum = 1.0;
  float k = -0.5 / (u_sigma * u_sigma);
  for (int i = 1; i <= 48; i++) {
    if (i > u_radius) break;
    float fi = float(i);
    float w = exp(fi * fi * k);
    vec2 off = u_dir * fi;
    s0 += (textureLod(u_t0, v_uv + off, 0.0) + textureLod(u_t0, v_uv - off, 0.0)) * w;
    wsum += 2.0 * w;
  }
  o0 = s0 / wsum;
}
`;

/** Downsample the composed coverage before blurring, retaining thin strokes. */
export const FS_MASK_HALO_DOWN = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2DArray u_masks;
uniform float u_layer;
uniform vec2 u_step;
out vec4 o;
void main() {
  float coverage = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 uv = v_uv + (vec2(float(x), float(y)) - 1.5) * u_step;
      coverage += textureLod(u_masks, vec3(uv, u_layer), 0.0).r;
    }
  }
  o = vec4(coverage / 16.0);
}
`;

/**
 * 背景虚化 / 光晕的低分辨率源图
 *  mode 0（虚化）：rgb·w, a = w，w = 背景权重（1 - 主体）。模糊后 rgb/a 只含背景颜色 → 主体边缘不产生光晕
 *  mode 1（光晕）：原图线性 rgb
 */
export const FS_FX_DOWN = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2D u_src;
uniform sampler2D u_mask;
uniform float u_lod;
uniform int u_mode;
out vec4 o;
void main() {
  vec3 c = textureLod(u_src, v_uv, u_lod).rgb;
  if (u_mode == 0 || u_mode == 2) {
    float m = textureLod(u_mask, v_uv, 0.0).r;
    float w = u_mode == 2 ? smoothstep(0.06, 0.5, m) : 1.0 - smoothstep(0.06, 0.5, m);
    // 亮点稍微增强，模糊后形成光斑
    c *= 1.0 + 0.5 * smoothstep(0.75, 1.0, lumaW(c));
    o = vec4(c * w, w);
  } else {
    o = vec4(c, 1.0);
  }
}
`;

/** 感知亮度（锐化用） */
export const FS_LUMA = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2D u_src;
out vec4 o;
void main() {
  vec3 lin = textureLod(u_src, v_uv, 0.0).rgb;
  o = vec4(lumaW(toSrgb(lin)));
}
`;

/* ------------------------------------------------------------------ */
/*  蒙版组件合成                                                        */
/* ------------------------------------------------------------------ */

export const FS_MASK_COMPONENT = `#version 300 es
${COMMON}
in vec2 v_uv;
uniform sampler2D u_prev;
uniform sampler2D u_compTex;
uniform sampler2D u_src;
uniform vec2 u_srcSize;
uniform int u_type;   // 0 linear 1 radial 2 texture(brush/ai) 3 colorRange 4 lumRange 99 passthrough
uniform int u_mode;   // 0 add 1 subtract 2 intersect
uniform int u_first;
uniform int u_inv;
uniform vec4 u_g0;
uniform vec4 u_g1;    // angle(rad), feather(0..1)
uniform vec3 u_samples[5];
uniform int u_sampleCount;
uniform float u_tol;
uniform vec3 u_lum;   // min, max, feather
uniform float u_srcLod;
out vec4 o;

float component() {
  vec2 px = v_uv * u_srcSize;
  if (u_type == 0) {
    vec2 p1 = u_g0.xy * u_srcSize;
    vec2 p2 = u_g0.zw * u_srcSize;
    vec2 d = p2 - p1;
    float t = dot(px - p1, d) / max(dot(d, d), 1e-3);
    return 1.0 - smoothstep(0.0, 1.0, t);
  }
  if (u_type == 1) {
    vec2 c = u_g0.xy * u_srcSize;
    vec2 r = max(u_g0.zw * u_srcSize, vec2(1.0));
    vec2 d = px - c;
    float ca = cos(-u_g1.x), sa = sin(-u_g1.x);
    d = vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y);
    float dist = length(d / r);
    float f = clamp(u_g1.y, 0.0, 1.0);
    float inner = 1.0 - f;
    return 1.0 - smoothstep(inner, 1.0 + 0.002, dist);
  }
  if (u_type == 2) {
    return textureLod(u_compTex, v_uv, 0.0).r;
  }
  if (u_type == 3) {
    vec3 lin = textureLod(u_src, v_uv, u_srcLod).rgb;
    vec3 lab = lin2oklab(lin);
    float best = 10.0;
    for (int i = 0; i < 5; i++) {
      if (i >= u_sampleCount) break;
      vec3 d = lab - u_samples[i];
      d.x *= 0.45;
      best = min(best, length(d));
    }
    return 1.0 - smoothstep(u_tol * 0.45, u_tol, best);
  }
  if (u_type == 4) {
    float y = lumaW(toSrgb(textureLod(u_src, v_uv, u_srcLod).rgb));
    float f = max(u_lum.z, 0.002);
    return smoothstep(u_lum.x - f, u_lum.x, y) * (1.0 - smoothstep(u_lum.y, u_lum.y + f, y));
  }
  return textureLod(u_prev, v_uv, 0.0).r;
}

void main() {
  float c = clamp(component(), 0.0, 1.0);
  if (u_type == 99) {
    o = vec4(u_inv == 1 ? 1.0 - c : c, 0.0, 0.0, 1.0);
    return;
  }
  if (u_inv == 1) c = 1.0 - c;
  float prev = u_first == 1 ? (u_mode == 0 ? 0.0 : 1.0) : textureLod(u_prev, v_uv, 0.0).r;
  float w;
  if (u_mode == 0) w = max(prev, c);
  else if (u_mode == 1) w = prev * (1.0 - c);
  else w = prev * c;
  o = vec4(w);
}
`;

/* ------------------------------------------------------------------ */
/*  主冲印管线                                                         */
/* ------------------------------------------------------------------ */

export const GLSL_SOURCE_WARP = `
  if (abs(u_lensK) > 1e-4) {
    float hd = 0.5 * length(u_srcSize);
    vec2 n = (su - 0.5) * u_srcSize / hd;
    float r2 = dot(n, n);
    n *= (1.0 + u_lensK * r2) / (1.0 + max(u_lensK, 0.0));
    su = n * hd / u_srcSize + 0.5;
  }
  if (u_liqCount > 0) {
    vec2 px = su * u_srcSize;
    vec2 disp = vec2(0.0);
    float r2 = u_liqR * u_liqR;
    for (int i = 0; i < ${MAX_LIQUIFY}; i++) {
      if (i >= u_liqCount) break;
      vec4 L = u_liq[i];
      vec2 d = px - L.xy;
      disp += L.zw * exp(-dot(d, d) / r2);
    }
    su = (px - disp) / u_srcSize;
  }
`;

export const GLSL_MAP_TO_SOURCE = `
uniform vec4 u_view;           // 本次渲染覆盖的输出 UV 区域 (x0, y0, w, h)
uniform vec2 u_srcSize;
uniform vec2 u_outSize;
uniform vec4 u_crop;
uniform vec2 u_orientSize;
uniform float u_theta;
uniform float u_kStraight;
uniform int u_rot90;
uniform vec2 u_flip;
uniform float u_lensK;
uniform int u_liqCount;
uniform vec4 u_liq[${MAX_LIQUIFY}];
uniform float u_liqR;

vec2 mapToSourceCropOnly(vec2 p) {
  vec2 o = u_crop.xy + p * u_crop.zw;
  vec2 P = (o - 0.5) * u_orientSize;
  float c = cos(u_theta), s = sin(u_theta);
  vec2 R = vec2(c * P.x - s * P.y, s * P.x + c * P.y) / u_kStraight;
  o = R / u_orientSize + 0.5;
  if (u_flip.x > 0.5) o.x = 1.0 - o.x;
  if (u_flip.y > 0.5) o.y = 1.0 - o.y;
  vec2 su = o;
  if (u_rot90 == 90) su = vec2(o.y, 1.0 - o.x);
  else if (u_rot90 == 180) su = 1.0 - o;
  else if (u_rot90 == 270) su = vec2(1.0 - o.y, o.x);
  return su;
}

vec2 mapToSource(vec2 p) {
  vec2 su = mapToSourceCropOnly(p);

  ${GLSL_SOURCE_WARP}
  return su;
}
`;

export const FS_RAW_BEFORE = `#version 300 es
${COMMON}
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform float u_lod;
uniform float u_split;
${GLSL_MAP_TO_SOURCE}

vec3 sampleBicubicRaw(sampler2D tex, vec2 uv, float lod) {
  vec2 sz = vec2(textureSize(tex, int(lod)));
  vec2 sp = uv * sz;
  vec2 tc = floor(sp - 0.5) + 0.5;
  vec2 f = sp - tc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 o12 = w2 / w12;
  vec2 t0 = (tc - 1.0) / sz;
  vec2 t3 = (tc + 2.0) / sz;
  vec2 t12 = (tc + o12) / sz;
  vec3 r = vec3(0.0);
  r += textureLod(tex, vec2(t0.x, t0.y), lod).rgb * w0.x * w0.y;
  r += textureLod(tex, vec2(t12.x, t0.y), lod).rgb * w12.x * w0.y;
  r += textureLod(tex, vec2(t3.x, t0.y), lod).rgb * w3.x * w0.y;
  r += textureLod(tex, vec2(t0.x, t12.y), lod).rgb * w0.x * w12.y;
  r += textureLod(tex, vec2(t12.x, t12.y), lod).rgb * w12.x * w12.y;
  r += textureLod(tex, vec2(t3.x, t12.y), lod).rgb * w3.x * w12.y;
  r += textureLod(tex, vec2(t0.x, t3.y), lod).rgb * w0.x * w3.y;
  r += textureLod(tex, vec2(t12.x, t3.y), lod).rgb * w12.x * w3.y;
  r += textureLod(tex, vec2(t3.x, t3.y), lod).rgb * w3.x * w3.y;
  return max(r, vec3(0.0));
}

void main() {
  vec2 ouv = u_view.xy + v_uv * u_view.zw;
  if (any(lessThan(ouv, vec2(0.0))) || any(greaterThan(ouv, vec2(1.0)))) discard;
  if (u_split >= 0.0 && ouv.x >= u_split) discard;
  vec2 suv = mapToSourceCropOnly(ouv);
  bool outside = any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)));
  if (outside) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 lin = u_lod < 0.01 ? sampleBicubicRaw(u_src, suv, 0.0) : textureLod(u_src, suv, u_lod).rgb;
  outColor = vec4(toSrgb(lin), 1.0);
}
`;

export const FS_DEVELOP = `#version 300 es
${COMMON}
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_src;       // 原始分辨率 sRGB8 (带 mip) → 线性
// 导向滤波系数 (低分辨率 A/B)，在全分辨率下以 q = A·I + B 求值 → 任意缩放都保持锐利边缘
uniform sampler2D u_packA;     // r 影调 g 清晰度 b 纹理 a 去朦胧
uniform sampler2D u_packB;
uniform sampler2D u_skinA;     // 磨皮（感知 RGB）
uniform sampler2D u_skinB;
uniform sampler2D u_nrA;       // 明度降噪
uniform sampler2D u_nrB;
uniform sampler2D u_chromaAB;  // 彩色降噪 (A.ab, B.ab)
uniform sampler2D u_sharpTex;  // 锐化高斯模糊（感知亮度，带 mip）
uniform highp sampler3D u_lut3d;
uniform float u_lut3dAmount;
uniform float u_lut3dSize;
uniform sampler2DArray u_maskLut;        // 第 0 层：蒙版曲线；第 1 层末行：全局曲线
uniform sampler2D u_maskParams;// 每个蒙版一行：HSL(6 texel) + 色彩分级(4 texel)
uniform sampler2D u_portrait;  // r 皮肤 g 眼白 b 虹膜 a 牙齿
uniform sampler2DArray u_masks;
uniform sampler2D u_bokeh;     // 背景虚化（预乘背景权重）
uniform sampler2D u_glow;      // 光晕（模糊后的线性原图）
uniform int u_bake;
uniform float u_bakeN;
uniform vec2 u_bakeGrid;
uniform int u_bokehLayer;      // 主体蒙版在 u_masks 中的层（-1 = 关闭）
uniform int u_hasGlow;
uniform float u_glowSoft, u_glowBloom;
uniform int u_fxCount;         // 遮挡蒙版数量
uniform vec4 u_fx[${MAX_MASKS}]; // (蒙版层, 类型 1 光修正 / 2 马赛克, 亮度 / 格子大小, 不透明度)

uniform float u_lod;           // 原图采样 mip 级别
uniform int u_srcSrgb;
uniform int u_tpdf;
uniform float u_refScale;      // 当前分辨率 / 参考 (长边 2048)
uniform int u_hasBases;
uniform int u_hasSkin;
uniform int u_hasNr;
uniform int u_hasChroma;
uniform int u_hasSharp;
uniform int u_useCurve;
uniform float u_curveAmount;
uniform int u_portraitMode;    // 0 启发式皮肤 1 AI 解析

// geometry
${GLSL_MAP_TO_SOURCE}
uniform float u_lensVig;
uniform float u_ca;

// global
uniform float u_temp, u_tint, u_exposure, u_contrast, u_highlights, u_shadows, u_whites, u_blacks;
uniform float u_texture, u_clarity, u_dehaze, u_vibrance, u_saturation;
uniform vec3 u_airlight;
uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];
uniform vec3 u_cgS, u_cgM, u_cgH, u_cgG;
uniform float u_cgBalance, u_cgBlending;
uniform float u_skinSmooth, u_skinUnify, u_skinWhiten, u_skinRuddy, u_eyeBrighten, u_teethWhiten;
uniform float u_sharpAmt, u_sharpDetail, u_sharpMask, u_nrLum, u_nrColor;
uniform vec4 u_vig;      // amount, midpoint, roundness, feather
uniform float u_vigHi;
uniform vec4 u_grain;    // amount, size, roughness, seed

// masks
uniform int u_maskCount;
uniform vec4 u_la[${MAX_MASKS * 7}];
uniform int u_hasRimMask;
uniform vec4 u_rimA[${MAX_MASKS}]; // (amount, offsetX, offsetY, 0)
uniform vec4 u_rimB[${MAX_MASKS}]; // (colorR, colorG, colorB, 0)

// display
uniform int u_bypass;
uniform float u_split;
uniform int u_showClip;
uniform int u_overlayMask;
uniform vec3 u_overlayColor;

// Catmull-Rom 双三次采样（9 次双线性），比双线性更锐利，接近看图软件的 Lanczos 观感
vec3 sampleBicubic(sampler2D tex, vec2 uv, float lod) {
  vec2 sz = vec2(textureSize(tex, int(lod)));
  vec2 sp = uv * sz;
  vec2 tc = floor(sp - 0.5) + 0.5;
  vec2 f = sp - tc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 o12 = w2 / w12;
  vec2 t0 = (tc - 1.0) / sz;
  vec2 t3 = (tc + 2.0) / sz;
  vec2 t12 = (tc + o12) / sz;
  vec3 r = vec3(0.0);
  r += textureLod(tex, vec2(t0.x, t0.y), lod).rgb * w0.x * w0.y;
  r += textureLod(tex, vec2(t12.x, t0.y), lod).rgb * w12.x * w0.y;
  r += textureLod(tex, vec2(t3.x, t0.y), lod).rgb * w3.x * w0.y;
  r += textureLod(tex, vec2(t0.x, t12.y), lod).rgb * w0.x * w12.y;
  r += textureLod(tex, vec2(t12.x, t12.y), lod).rgb * w12.x * w12.y;
  r += textureLod(tex, vec2(t3.x, t12.y), lod).rgb * w3.x * w12.y;
  r += textureLod(tex, vec2(t0.x, t3.y), lod).rgb * w0.x * w3.y;
  r += textureLod(tex, vec2(t12.x, t3.y), lod).rgb * w12.x * w3.y;
  r += textureLod(tex, vec2(t3.x, t3.y), lod).rgb * w3.x * w3.y;
  return max(r, vec3(0.0));
}

vec3 sampleSrc(vec2 uv) {
  if (abs(u_ca) > 1e-4) {
    vec2 d = uv - 0.5;
    float r = textureLod(u_src, 0.5 + d * (1.0 + u_ca), u_lod).r;
    vec2 gb = textureLod(u_src, uv, u_lod).gb;
    float b = textureLod(u_src, 0.5 + d * (1.0 - u_ca), u_lod).b;
    return vec3(r, gb.x, b);
  }
  if (u_lod < 0.01) return sampleBicubic(u_src, uv, 0.0);
  return textureLod(u_src, uv, u_lod).rgb;
}

vec3 wbGains(float t, float tn) {
  vec3 g = vec3(exp2(t * 0.32 + tn * 0.08), exp2(-tn * 0.24), exp2(-t * 0.42 + tn * 0.08));
  return g / lumaW(g);
}

// 对比度 S 曲线（编码空间，端点固定，|a|<=1 时保证单调）
vec3 contrastCurve(vec3 x, float a) {
  vec3 xc = clamp(x, 0.0, 1.0);
  vec3 s = xc * xc * (3.0 - 2.0 * xc);
  return x + a * (s - xc);
}

const float HC0 = 0.0;
float bandCenter(int i) {
  if (i == 0) return 0.0;
  if (i == 1) return 30.0;
  if (i == 2) return 60.0;
  if (i == 3) return 120.0;
  if (i == 4) return 180.0;
  if (i == 5) return 240.0;
  if (i == 6) return 270.0;
  if (i == 7) return 300.0;
  return 360.0;
}

vec3 lutLookup(sampler2DArray lut, vec3 c, float row, float layer) {
  float lo = 0.5 / 1024.0, sc = 1023.0 / 1024.0;
  return vec3(
    textureLod(lut, vec3(lo + c.r * sc, row, layer), 0.0).r,
    textureLod(lut, vec3(lo + c.g * sc, row, layer), 0.0).g,
    textureLod(lut, vec3(lo + c.b * sc, row, layer), 0.0).b);
}

void main() {
  bool baking = u_bake == 1;
  vec2 ouv = vec2(0.0), suv = vec2(0.0), suvMask = vec2(0.0);
  bool outside = false;
  vec3 lin0, origPer;
  if (baking) {
    // One tile per blue slice, with red across columns and green across rows.
    int n = int(u_bakeN);
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    ivec2 tile = pixel / n;
    int b = tile.y * int(u_bakeGrid.x) + tile.x;
    if (b >= n || tile.y >= int(u_bakeGrid.y)) {
      outColor = vec4(0.0);
      return;
    }
    origPer = vec3(vec2(pixel - tile * n), float(b)) / (u_bakeN - 1.0);
    lin0 = toLin(origPer);
  } else {
    ouv = u_view.xy + v_uv * u_view.zw;
    if (any(lessThan(ouv, vec2(0.0))) || any(greaterThan(ouv, vec2(1.0)))) {
      outColor = vec4(0.0);
      return;
    }
    // 修改前（原图预览 / 分屏左侧）：仅保留裁剪与旋转对齐，跳过畸变、瘦脸液化、色差校正与马赛克
    if (u_bypass == 1 || (u_split >= 0.0 && ouv.x < u_split)) {
      vec2 bsuv = mapToSourceCropOnly(ouv);
      bool bOutside = any(lessThan(bsuv, vec2(0.0))) || any(greaterThan(bsuv, vec2(1.0)));
      if (bOutside) {
        outColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }
      vec3 rawLin = u_lod < 0.01 ? sampleBicubic(u_src, bsuv, 0.0) : textureLod(u_src, bsuv, u_lod).rgb;
      if (u_srcSrgb == 1) rawLin = toLin(rawLin);
      outColor = vec4(toSrgb(rawLin), 1.0);
      return;
    }
    suv = mapToSource(ouv);
    outside = any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)));
    suv = clamp(suv, vec2(0.0), vec2(1.0));

    // ---------- 马赛克：把采样坐标量化到格子中心，后续所有调整都按格子计算 ----------
    suvMask = suv;
    float mosaicLod = -1.0;
    for (int f = 0; f < ${MAX_MASKS}; f++) {
      if (f >= u_fxCount) break;
      vec4 F = u_fx[f];
      if (int(F.y + 0.5) != 2) continue;
      if (textureLod(u_masks, vec3(suvMask, F.x), 0.0).r > 0.2) {
        float cell = mix(0.008, 0.04, F.z) * max(u_srcSize.x, u_srcSize.y);
        suv = clamp((floor(suv * u_srcSize / cell) + 0.5) * cell / u_srcSize, vec2(0.0), vec2(1.0));
        mosaicLod = log2(cell);
        break;
      }
    }
    lin0 = mosaicLod >= 0.0 ? max(textureLod(u_src, suv, mosaicLod).rgb, vec3(0.0)) : sampleSrc(suv);
    if (u_srcSrgb == 1) lin0 = toLin(lin0);
    origPer = toSrgb(lin0);
  }
  float Yg = lumaW(origPer);          // 导向图（感知亮度）
  float I = guideLog(lin0);           // 导向图（log 亮度）

  // ---------- 0. 背景虚化（AI 主体之外替换为模糊背景，后续调整照常作用） ----------
  float bokehW = 0.0;
  if (u_bokehLayer >= 0 || u_bokehLayer == -2) {
    vec4 bk = textureLod(u_bokeh, suv, 0.0);
    if (bk.a > 1e-3) {
      if (u_bokehLayer == -2) bokehW = clamp(bk.a, 0.0, 1.0);
      else {
        float m = textureLod(u_masks, vec3(suv, float(u_bokehLayer)), 0.0).r;
        bokehW = (1.0 - m) * smoothstep(0.0, 0.25, bk.a);
      }
      lin0 = mix(lin0, bk.rgb / bk.a, bokehW);
      origPer = toSrgb(lin0);
      Yg = lumaW(origPer);
      I = guideLog(lin0);
    }
  }

  // ---------- 局部蒙版增量累加（局部值叠加在全局滑块上） ----------
  vec4 D0 = vec4(0.0), D1 = vec4(0.0), D2 = vec4(0.0), D3 = vec4(0.0);
  vec4 D4 = vec4(0.0), D5 = vec4(0.0);
  vec2 cTint = vec2(0.0);
  float overlayW = 0.0;
  float mw[${MAX_MASKS}];
  float vibAdj = 0.0;
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    mw[i] = 0.0;
    if (i >= u_maskCount) break;
    float w = textureLod(u_masks, vec3(suv, float(i)), 0.0).r;
    if (i == u_overlayMask) overlayW = w;
    int bi = i * 7;
    w *= u_la[bi + 4].z;
    mw[i] = w;
    if (w < 0.002) continue;
    vibAdj += u_la[bi + 4].w * w;
    D0 += u_la[bi + 0] * w;
    D1 += u_la[bi + 1] * w;
    D2 += u_la[bi + 2] * w;
    D3 += u_la[bi + 3] * w;
    cTint += u_la[bi + 4].xy * w;
    D4 += u_la[bi + 5] * w;
    D5 += u_la[bi + 6] * w;
  }
  float exposure = u_exposure + D0.x;
  float contrast = clamp(u_contrast + D0.y, -1.0, 1.0);
  float highlights = clamp(u_highlights + D0.z, -1.5, 1.5);
  float shadows = clamp(u_shadows + D0.w, -1.5, 1.5);
  float whites = u_whites + D1.x;
  float blacks = u_blacks + D1.y;
  float temp = u_temp + D1.z;
  float tint = u_tint + D1.w;
  float hueShift = D2.x;
  float satAdj = u_saturation + D2.y;
  float texAmt = u_texture + D2.z;
  float clarAmt = u_clarity + D2.w;
  float dehaze = clamp(u_dehaze + D3.x, -1.0, 1.0);
  float sharpAdj = D3.y;
  float noiseAdj = D3.z;
  float localSkin = D3.w;
  float localGlowSoft = clamp(D4.x, 0.0, 1.5);
  float localGlowBloom = clamp(D4.y, 0.0, 1.5);
  float localSkinUnify = clamp(D4.z, 0.0, 1.0);
  float localSkinWhiten = clamp(D4.w, 0.0, 1.0);
  float localSkinRuddy = clamp(D5.x, -1.5, 1.5);
  float localNoiseColor = clamp(D5.y, 0.0, 1.0);
  float localGrain = clamp(D5.z, 0.0, 1.5);

  // ---------- AI 人像蒙版 ----------
  vec4 portrait = vec4(0.0);
  if (u_portraitMode == 1) portrait = textureLod(u_portrait, suv, 0.0);

  vec3 per = origPer;
  float Yp = lumaW(per);

  // 皮肤蒙版（AI 优先，否则用肤色启发式）
  float skinM = portrait.r;
  if (u_portraitMode == 0) {
    float h = hueDeg(per);
    float mx = max(per.r, max(per.g, per.b));
    float sat = (mx - min(per.r, min(per.g, per.b))) / max(mx, 1e-4);
    float hd = min(abs(h - 22.0), 360.0 - abs(h - 22.0));
    skinM = (1.0 - smoothstep(14.0, 32.0, hd)) * smoothstep(0.10, 0.22, sat) * (1.0 - smoothstep(0.62, 0.80, sat)) * smoothstep(0.18, 0.35, mx);
  }

  // ---------- 1. 明度降噪（导向滤波，保边） ----------
  float nrAmt = clamp(u_nrLum + max(noiseAdj, 0.0), 0.0, 1.0);
  if (u_hasNr == 1 && nrAmt > 0.001) {
    vec3 q = textureLod(u_nrA, suv, 0.0).rgb * Yg + textureLod(u_nrB, suv, 0.0).rgb;
    float dy = lumaW(q) - Yp;
    per += dy * nrAmt;
    Yp += dy * nrAmt;
  }
  // ---------- 2. 彩色降噪 ----------
  float chromaAmt = clamp(u_nrColor + localNoiseColor, 0.0, 1.0);
  if (u_hasChroma == 1 && chromaAmt > 0.001) {
    vec3 lab = lin2oklab(toLin(per));
    vec4 cab = textureLod(u_chromaAB, suv, 0.0);
    vec2 ab = cab.rg * Yg + cab.ba;
    lab.yz = mix(lab.yz, ab, clamp(chromaAmt * 1.2, 0.0, 1.0));
    per = toSrgb(oklab2lin(lab));
  }

  // ---------- 3. 磨皮（频率分离：导向滤波基础层 + 保留细微毛孔） ----------
  float smoothW = clamp(skinM * u_skinSmooth + localSkin, 0.0, 1.0);
  float unifyW = clamp(skinM * u_skinUnify + localSkinUnify, 0.0, 1.0);
  if (u_hasSkin == 1 && (smoothW > 0.002 || unifyW > 0.002)) {
    vec3 base = textureLod(u_skinA, suv, 0.0).rgb * Yg + textureLod(u_skinB, suv, 0.0).rgb;
    float fine = 0.0;
    if (u_hasSharp == 1) fine = Yp - textureLod(u_sharpTex, suv, u_lod).r;
    vec3 smoothed = base + fine * 0.55;
    per = mix(per, smoothed, smoothW * 0.92);
    if (unifyW > 0.002) {
      vec3 labC = lin2oklab(toLin(per));
      vec3 labB = lin2oklab(toLin(base));
      labC.yz = mix(labC.yz, labB.yz, unifyW * 0.85);
      per = toSrgb(oklab2lin(labC));
    }
    Yp = lumaW(per);
  }

  // ---------- 4. 锐化（亮度 USM，细节/蒙版控制） ----------
  float sharp = (u_sharpAmt + sharpAdj * 0.8) * (1.0 - bokehW);
  if (u_hasSharp == 1 && abs(sharp) > 0.001) {
    float yb = textureLod(u_sharpTex, suv, u_lod).r;
    float d = Yp - yb;
    if (sharp > 0.0) {
      float halo = mix(10.0, 0.5, u_sharpDetail);
      d = d / (1.0 + abs(d) * halo);
      float m = 1.0;
      if (u_sharpMask > 0.001) {
        vec2 tx = 1.5 * exp2(u_lod) / u_srcSize;
        float gx = textureLod(u_sharpTex, suv + vec2(tx.x, 0.0), u_lod).r - textureLod(u_sharpTex, suv - vec2(tx.x, 0.0), u_lod).r;
        float gy = textureLod(u_sharpTex, suv + vec2(0.0, tx.y), u_lod).r - textureLod(u_sharpTex, suv - vec2(0.0, tx.y), u_lod).r;
        float g = length(vec2(gx, gy));
        float thr = u_sharpMask * 0.06;
        m = smoothstep(thr * 0.5, thr * 1.5 + 0.002, g);
      }
      per += d * sharp * 1.6 * m;
    } else {
      per += (yb - Yp) * min(-sharp, 1.0);
    }
  }

  vec3 lin = toLin(per);

  // ---------- 5. 白平衡（线性光） ----------
  lin *= wbGains(temp, tint);

  // ---------- 6. 曝光 ----------
  lin *= exp2(exposure);

  // ---------- 6b. 柔光 / 光晕（线性光，跟随白平衡与曝光） ----------
  float glowSoftAmt = clamp(u_glowSoft + localGlowSoft, 0.0, 1.5);
  float glowBloomAmt = clamp(u_glowBloom + localGlowBloom, 0.0, 1.5);
  if (u_hasGlow == 1) {
    vec3 g = textureLod(u_glow, suv, 0.0).rgb * wbGains(temp, tint) * exp2(exposure);
    if (glowBloomAmt > 0.001) {
      float gy = lumaW(g);
      lin += g * smoothstep(0.3, 1.0, gy) * glowBloomAmt * 1.4;
    }
    if (glowSoftAmt > 0.001) {
      vec3 a = clamp(lin, 0.0, 1.0);
      vec3 b = clamp(g, 0.0, 1.0);
      vec3 screenC = 1.0 - (1.0 - a) * (1.0 - b);
      lin = mix(lin, screenC, min(glowSoftAmt * 0.6, 0.92));
    }
  }

  // ---------- 7. 去朦胧（暗通道先验 + 导向滤波透射率） ----------
  if (abs(dehaze) > 0.001 && u_hasBases == 1) {
    vec3 A = u_airlight * wbGains(temp, tint) * exp2(exposure);
    float dark = clamp(textureLod(u_packA, suv, 0.0).a * Yg + textureLod(u_packB, suv, 0.0).a, 0.0, 1.0);
    if (dehaze > 0.0) {
      float t = max(1.0 - 0.95 * dehaze * dark, 0.10);
      lin = max((lin - A) / t + A, vec3(0.0));
      lin = mix(lin, lin * (1.0 - 0.10 * dehaze), dark);
    } else {
      float h = -dehaze * 0.65;
      lin = mix(lin, A, h * (0.4 + 0.6 * (1.0 - dark)));
    }
  }

  // ---------- 8. 局部感知影调：高光/阴影/清晰度/纹理 (log 域, 无光晕) ----------
  if (u_hasBases == 1 || baking) {
    vec4 bs = baking ? vec4(I, 0.0, 0.0, 0.0) : textureLod(u_packA, suv, 0.0) * I + textureLod(u_packB, suv, 0.0);
    float base = mix(bs.r, I, 0.25) + exposure;     // 平滑的局部亮度（以中灰为 0 的 log2），混入少量逐像素亮度避免过度“HDR 感”
    float delta = 0.0;
    if (abs(shadows) > 0.001) {
      float wS = 1.0 - smoothstep(-3.8, 0.1, base);
      wS *= smoothstep(-9.0, -5.5, base) * 0.35 + 0.65;
      delta += shadows * wS * (shadows > 0.0 ? 1.1 : 0.95);
    }
    if (abs(highlights) > 0.001) {
      float wH = smoothstep(0.6, 2.5, base);
      delta += highlights * wH * (highlights < 0.0 ? 1.05 : 0.7);
    }
    if (abs(clarAmt) > 0.001) {
      float dC = I - bs.g;
      dC = dC / (1.0 + abs(dC) * 0.9);
      float clarBase = (base + 0.2) / 2.6;
      float midW = exp(-(clarBase * clarBase));
      delta += dC * clarAmt * (clarAmt > 0.0 ? 1.05 : 0.95) * (0.35 + 0.65 * midW);
    }
    if (abs(texAmt) > 0.001) {
      float dT = I - bs.b;
      // 降噪“取芯”：极小振幅（噪点）不放大；大振幅（强边缘）衰减 → 无光晕
      if (texAmt > 0.0) dT *= smoothstep(0.01, 0.05, abs(dT));
      float protect = exp(-abs(dT) * 3.0);
      delta += dT * texAmt * (texAmt > 0.0 ? 1.4 * protect : 0.95);
    }
    lin *= exp2(delta);
  }

  // ---------- 9. 高光柔和滚降（曝光/阴影推高时避免硬裁切） ----------
  float roll = clamp(max(exposure, 0.0) * 0.8 + max(shadows, 0.0) * 0.3 - min(highlights, 0.0) * 0.6, 0.0, 1.0);
  if (roll > 0.001) {
    float m = max(lin.r, max(lin.g, lin.b));
    float t = 0.78;
    if (m > t) {
      float mc = t + (1.0 - t) * (1.0 - exp(-(m - t) / (1.0 - t)));
      vec3 rolled = lin * (mc / m);
      float wht = 1.0 - exp(-max(m - 1.0, 0.0) * 0.35);
      rolled = mix(rolled, vec3(mc), wht);
      lin = mix(lin, rolled, roll);
    }
  }

  // ---------- 10. 编码空间：白色/黑色色阶 + 对比度 + 曲线 ----------
  per = toSrgb(lin);
  if (abs(whites) > 0.001) {
    vec3 x = clamp(per, 0.0, 1.0);
    per += whites * 0.28 * x * x * x * (whites > 0.0 ? 1.0 : 0.9);
  }
  if (abs(blacks) > 0.001) {
    vec3 x = clamp(1.0 - per, 0.0, 1.0);
    vec3 x2 = x * x;
    per += blacks * 0.16 * x2 * x2;
  }
  if (abs(contrast) > 0.001) per = contrastCurve(per, contrast * 0.95);
  per = clamp(per, 0.0, 1.0);
  if (u_useCurve == 1 && u_curveAmount > 0.001) {
    vec3 curved = lutLookup(u_maskLut, per, (float(${MAX_MASKS}) - 0.5) / float(${MAX_MASKS}), 1.0);
    per = clamp(mix(per, curved, u_curveAmount), 0.0, 1.0);
  }
  // 蒙版独立曲线：按蒙版权重混合
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (i >= u_maskCount) break;
    if (mw[i] < 0.002) continue;
    if (texelFetch(u_maskParams, ivec2(7, i), 0).w < 0.5) continue;
    vec3 c2 = lutLookup(u_maskLut, per, (float(i) + 0.5) / float(${MAX_MASKS}), 0.0);
    per = mix(per, c2, clamp(mw[i], 0.0, 1.0));
  }

  // ---------- 11. 色彩：HSL 混色器 / 鲜艳度 / 饱和度 / 色彩分级 (Oklab, 无色相漂移) ----------
  {
    vec3 lab = lin2oklab(toLin(per));
    float C = length(lab.yz);
    float h = hueDeg(per);
    int seg = 7;
    for (int i = 0; i < 8; i++) {
      if (h >= bandCenter(i) && h < bandCenter(i + 1)) { seg = i; break; }
    }
    float t = (h - bandCenter(seg)) / (bandCenter(seg + 1) - bandCenter(seg));
    t = t * t * (3.0 - 2.0 * t);
    int nx = seg == 7 ? 0 : seg + 1;
    float dH = mix(u_hslHue[seg], u_hslHue[nx], t);
    float dS = mix(u_hslSat[seg], u_hslSat[nx], t);
    float dL = mix(u_hslLum[seg], u_hslLum[nx], t);
    // 蒙版独立 HSL：texel 0-1 色相 / 2-3 饱和度 / 4-5 明亮度（每 texel 4 个色带）
    vec3 cgLocal = vec3(0.0);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= u_maskCount) break;
      float w = mw[i];
      if (w < 0.002) continue;
      vec4 h0 = texelFetch(u_maskParams, ivec2(seg / 4, i), 0);
      vec4 h1 = texelFetch(u_maskParams, ivec2(nx / 4, i), 0);
      vec4 s0 = texelFetch(u_maskParams, ivec2(2 + seg / 4, i), 0);
      vec4 s1 = texelFetch(u_maskParams, ivec2(2 + nx / 4, i), 0);
      vec4 l0 = texelFetch(u_maskParams, ivec2(4 + seg / 4, i), 0);
      vec4 l1 = texelFetch(u_maskParams, ivec2(4 + nx / 4, i), 0);
      int a = seg - (seg / 4) * 4;
      int b = nx - (nx / 4) * 4;
      dH += w * mix(h0[a], h1[b], t);
      dS += w * mix(s0[a], s1[b], t);
      dL += w * mix(l0[a], l1[b], t);
    }
    float chromaW = smoothstep(0.0, 0.07, C);

    float rot = (dH * 0.52 + hueShift * 1.05) * chromaW;
    if (abs(rot) > 1e-4) {
      float cr = cos(rot), sr = sin(rot);
      lab.yz = vec2(cr * lab.y - sr * lab.z, sr * lab.y + cr * lab.z);
    }
    float satMul = max(0.0, 1.0 + dS * (dS > 0.0 ? 0.9 : 1.0));
    satMul *= max(0.0, 1.0 + satAdj);
    float vib = u_vibrance + vibAdj;
    if (abs(vib) > 0.001) {
      float hd = min(abs(h - 25.0), 360.0 - abs(h - 25.0));
      float skinP = 1.0 - (1.0 - smoothstep(10.0, 35.0, hd)) * 0.55;
      float lowSat = 1.0 - smoothstep(0.02, 0.20, C);
      float vw = vib > 0.0 ? lowSat * skinP : (0.5 + 0.5 * lowSat);
      satMul *= max(0.0, 1.0 + vib * vw * 1.1);
    }
    lab.yz *= satMul;
    lab.x *= 1.0 + dL * 0.32 * chromaW;

    // 色彩分级
    float Lr = clamp(lab.x, 0.0, 1.0);
    float pivot = clamp(0.55 + u_cgBalance * 0.25, 0.2, 0.9);
    float soft = mix(0.12, 0.45, u_cgBlending);
    float wS = 1.0 - smoothstep(pivot - 0.35 - soft * 0.4, pivot - 0.05 + soft * 0.3, Lr);
    float wHh = smoothstep(pivot - 0.05 - soft * 0.3, pivot + 0.30 + soft * 0.4, Lr);
    float wM = max(0.0, 1.0 - wS - wHh);
    lab.yz += u_cgS.xy * wS + u_cgM.xy * wM + u_cgH.xy * wHh + u_cgG.xy;
    lab.x += (u_cgS.z * wS + u_cgM.z * wM + u_cgH.z * wHh + u_cgG.z) * 0.12;

    // 蒙版独立色彩分级：texel 6 阴影 / 7 中间调 / 8 高光 / 9 全局 (a, b, 明度)；8.w 混合 9.w 平衡
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= u_maskCount) break;
      float w = mw[i];
      if (w < 0.002) continue;
      vec4 gS = texelFetch(u_maskParams, ivec2(6, i), 0);
      vec4 gM = texelFetch(u_maskParams, ivec2(7, i), 0);
      vec4 gH = texelFetch(u_maskParams, ivec2(8, i), 0);
      vec4 gG = texelFetch(u_maskParams, ivec2(9, i), 0);
      float pv = clamp(0.55 + gG.w * 0.25, 0.2, 0.9);
      float sf = mix(0.12, 0.45, gH.w);
      float ws = 1.0 - smoothstep(pv - 0.35 - sf * 0.4, pv - 0.05 + sf * 0.3, Lr);
      float wh = smoothstep(pv - 0.05 - sf * 0.3, pv + 0.30 + sf * 0.4, Lr);
      float wm = max(0.0, 1.0 - ws - wh);
      lab.yz += w * (gS.xy * ws + gM.xy * wm + gH.xy * wh + gG.xy);
      lab.x += w * (gS.z * ws + gM.z * wm + gH.z * wh + gG.z) * 0.12;
    }

    // 局部着色 (蒙版 Color)
    lab.yz += cTint;

    per = toSrgb(oklab2lin(lab));
  }

  if (u_lut3dAmount > 0.0) {
    vec3 c = clamp(per, 0.0, 1.0);
    vec3 uvw = c * ((u_lut3dSize - 1.0) / u_lut3dSize) + 0.5 / u_lut3dSize;
    vec3 g = textureLod(u_lut3d, uvw, 0.0).rgb;
    per = clamp(mix(c, g, u_lut3dAmount), 0.0, 1.0);
  }

  if (baking) {
    outColor = vec4(per, 1.0);
    return;
  }

  // ---------- 12. 人像精修（美白 / 红润 / 亮眼 / 美牙） ----------
  float whitenAmt = clamp(u_skinWhiten * skinM + localSkinWhiten, 0.0, 1.0);
  float ruddyAmt = u_skinRuddy * skinM + localSkinRuddy;
  if (whitenAmt > 0.001 || abs(ruddyAmt) > 0.001) {
    vec3 lab = lin2oklab(toLin(clamp(per, 0.0, 1.0)));
    lab.x += whitenAmt * 0.10 * (1.0 - lab.x);
    lab.yz *= 1.0 - whitenAmt * 0.22;
    lab.y += ruddyAmt * 0.022;
    lab.z -= ruddyAmt * 0.006;
    per = toSrgb(oklab2lin(lab));
  }
  if (u_portraitMode == 1 && u_eyeBrighten > 0.001) {
    float sc = portrait.g, ir = portrait.b;
    if (sc + ir > 0.002) {
      vec3 lab = lin2oklab(toLin(clamp(per, 0.0, 1.0)));
      lab.x += sc * u_eyeBrighten * 0.12 * (1.0 - lab.x);
      lab.yz *= 1.0 - sc * u_eyeBrighten * 0.55;
      float irisD = 0.0;
      if (u_hasSharp == 1) irisD = Yp - textureLod(u_sharpTex, suv, u_lod).r;
      lab.x += ir * u_eyeBrighten * (0.05 + irisD * 1.2);
      lab.yz *= 1.0 + ir * u_eyeBrighten * 0.25;
      per = toSrgb(oklab2lin(lab));
    }
  }
  if (u_portraitMode == 1 && u_teethWhiten > 0.001 && portrait.a > 0.002) {
    vec3 lab = lin2oklab(toLin(clamp(per, 0.0, 1.0)));
    float w = portrait.a * u_teethWhiten;
    lab.z = mix(lab.z, min(lab.z, 0.0) , w * 0.85);
    lab.y *= 1.0 - w * 0.6;
    lab.x += w * 0.08 * (1.0 - lab.x);
    per = toSrgb(oklab2lin(lab));
  }

  // ---------- 13. 镜头暗角校正 + 裁剪后暗角 + 颗粒 ----------
  lin = toLin(clamp(per, 0.0, 1.0));
  if (abs(u_lensVig) > 0.001) {
    vec2 n = (suv - 0.5) * u_srcSize / (0.5 * length(u_srcSize));
    float r2 = dot(n, n);
    lin *= exp2(u_lensVig * 1.2 * r2 * r2 * 0.8 + u_lensVig * 0.4 * r2);
  }
  if (abs(u_vig.x) > 0.001) {
    vec2 d = (ouv - 0.5) * 2.0;
    float aspect = u_outSize.x / u_outSize.y;
    float rnd = u_vig.z;
    if (rnd > 0.0) {
      d.x *= mix(1.0, aspect, rnd);
      d /= mix(1.0, max(aspect, 1.0), rnd);
    }
    float pw = rnd < 0.0 ? mix(2.0, 7.0, -rnd) : 2.0;
    vec2 ad = abs(d);
    float rSum = (ad.x > 0.0 ? pow(ad.x, pw) : 0.0) + (ad.y > 0.0 ? pow(ad.y, pw) : 0.0);
    float r = rSum > 0.0 ? pow(rSum, 1.0 / pw) : 0.0;
    float mid = mix(0.25, 1.35, u_vig.y);
    float fth = mix(0.04, 1.1, u_vig.w);
    float v = smoothstep(mid - fth * 0.5, mid + fth * 0.5, r);
    if (u_vig.x < 0.0) {
      float g = 1.0 + u_vig.x * v * 0.92;
      float hp = u_vigHi * smoothstep(0.45, 1.0, lumaW(lin));
      lin *= mix(g, 1.0, hp);
    } else {
      lin = mix(lin, vec3(1.0), u_vig.x * v * 0.8);
    }
  }
  if (u_hasRimMask == 1) {
    vec3 rimAdd = vec3(0.0);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= u_maskCount) break;
      vec4 ra = u_rimA[i];
      if (ra.x <= 0.001) continue;
      vec2 off = ra.yz;
      float fi = float(i);
      float m = textureLod(u_masks, vec3(suv, fi), 0.0).r;
      float a1 = textureLod(u_masks, vec3(suv + off * 0.5, fi), 0.0).g;
      float a2 = textureLod(u_masks, vec3(suv + off, fi), 0.0).g;
      float ahead = 0.5 * (a1 + a2);
      float edge = smoothstep(0.02, 0.9, m * clamp(1.0 - ahead, 0.0, 1.0));
      float behind = textureLod(u_masks, vec3(suv - off * 0.35, fi), 0.0).g;
      float spill = (1.0 - m) * behind * clamp(1.0 - a2, 0.0, 1.0);
      rimAdd += u_rimB[i].rgb * ra.x * (edge * 1.6 + spill * 0.5);
    }
    lin = 1.0 - (1.0 - clamp(lin, 0.0, 1.0)) * exp(-max(rimAdd, vec3(0.0)));
  }
  per = toSrgb(lin);

  float grainAmt = clamp(u_grain.x + localGrain, 0.0, 1.5);
  if (grainAmt > 0.001) {
    float cell = mix(0.9, 4.0, u_grain.y) * max(u_refScale, 0.25);
    vec2 gp = ouv * u_outSize / cell + u_grain.w;
    vec2 i = floor(gp), f = fract(gp);
    vec2 sm = f * f * (3.0 - 2.0 * f);
    float n0 = mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), sm.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0)), sm.x), sm.y);
    vec2 gp2 = gp * 2.13 + 17.0;
    vec2 i2 = floor(gp2), f2 = fract(gp2);
    vec2 sm2 = f2 * f2 * (3.0 - 2.0 * f2);
    float n1 = mix(mix(hash12(i2), hash12(i2 + vec2(1.0, 0.0)), sm2.x), mix(hash12(i2 + vec2(0.0, 1.0)), hash12(i2 + vec2(1.0)), sm2.x), sm2.y);
    float n = mix(n0, n1, u_grain.z * 0.6) - 0.5;
    float y = lumaW(clamp(per, 0.0, 1.0));
    float mw = 0.35 + 2.6 * y * (1.0 - y);
    per += n * grainAmt * 0.22 * mw;
  }

  per = clamp(per, 0.0, 1.0);

  // ---------- 光修正：在颗粒后合成暖白光与高斯扩散光晕 ----------
  for (int f = 0; f < ${MAX_MASKS}; f++) {
    if (f >= u_fxCount) break;
    vec4 F = u_fx[f];
    if (int(F.y + 0.5) != 1 || F.w <= 0.0) continue;
    vec2 coverage = textureLod(u_masks, vec3(suvMask, F.x), 0.0).rg;
    float core = smoothstep(0.0, 0.35, coverage.r);
    float halo = 1.0 - exp(-coverage.g * 1.6);
    vec3 light = vec3(1.0, 0.988, 0.955) * F.z;
    vec3 scattered = per + (1.0 - per) * light * halo;
    per = mix(per, mix(scattered, light, core), F.w);
  }

  if (u_overlayMask >= 0) {
    per = mix(per, u_overlayColor, overlayW * 0.55);
  }
  if (u_showClip == 1) {
    if (max(per.r, max(per.g, per.b)) >= 0.996) per = vec3(1.0, 0.1, 0.1);
    else if (min(per.r, min(per.g, per.b)) <= 0.004) per = vec3(0.1, 0.45, 1.0);
  }
  if (outside) per = vec3(0.0);
  // 抖动，避免 8bit 输出断层
  if (u_tpdf == 1) {
    vec2 q = gl_FragCoord.xy + u_grain.w * 13.0;
    per += (hash12(q) + hash12(q + 71.3) - 1.0) / 255.0;   // 三角分布 ±1 LSB
  } else {
    per += (hash12(gl_FragCoord.xy + u_grain.w * 13.0) - 0.5) / 255.0;  // 原样保留
  }
  outColor = vec4(per, 1.0);
}
`;

/** 上屏：u_ss=2 时对 2 倍超采样图做 Lanczos-2 抽取（比三线性 mip 锐利得多），u_ss=1 时 1:1 拷贝 */
export const FS_PRESENT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_img;
uniform int u_flipY;
uniform int u_ss;
out vec4 o;
void main() {
  vec2 uv = u_flipY == 1 ? vec2(v_uv.x, 1.0 - v_uv.y) : v_uv;
  if (u_ss != 2) {
    o = textureLod(u_img, uv, 0.0);
    return;
  }
  vec2 sz = vec2(textureSize(u_img, 0));
  vec2 base = floor(uv * sz - 0.5) + 0.5;   // 左上内侧采样点（高分辨率 texel 中心）
  // 输出像素中心位于 base 与 base+1 之间；8 个抽头偏移 -3..+4 → 距离 ±0.25/0.75/1.25/1.75（输出像素）
  float wts[8] = float[8](-0.0179, -0.0847, 0.2353, 0.877, 0.877, 0.2353, -0.0847, -0.0179);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      float w = wts[i] * wts[j];
      vec2 p = (base + vec2(float(i - 3), float(j - 3))) / sz;
      acc += textureLod(u_img, clamp(p, vec2(0.0), vec2(1.0)), 0.0) * w;
      wsum += w;
    }
  }
  o = clamp(acc / wsum, 0.0, 1.0);
}
`;

/** 通道拷贝（打包导向滤波系数用） */
export const FS_COPY = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_t0;
uniform int u_mode; // 0: vec4(r) 1: vec4(t0.rg, t1.rg)
uniform sampler2D u_t1;
out vec4 o;
void main() {
  vec4 a = textureLod(u_t0, v_uv, 0.0);
  if (u_mode == 0) o = vec4(a.r);
  else o = vec4(a.rg, textureLod(u_t1, v_uv, 0.0).rg);
}
`;

/** 打包 4 张单通道蒙版 → RGBA (人像：皮肤/眼白/虹膜/牙齿) */
export const FS_PACK4 = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_t0;
uniform sampler2D u_t1;
uniform sampler2D u_t2;
uniform sampler2D u_t3;
uniform sampler2D u_t4;
uniform vec4 u_has;
uniform float u_has4;
out vec4 o;
void main() {
  float skin = max(textureLod(u_t0, v_uv, 0.0).r * u_has.x, textureLod(u_t4, v_uv, 0.0).r * u_has4);
  o = vec4(skin,
           textureLod(u_t1, v_uv, 0.0).r * u_has.y,
           textureLod(u_t2, v_uv, 0.0).r * u_has.z,
           textureLod(u_t3, v_uv, 0.0).r * u_has.w);
}
`;

/** 可分离 Lanczos-2 重采样（任意整数倍缩小，单方向） */
export const FS_RESAMPLE = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_img;
uniform vec2 u_dir;
uniform float u_scale;
uniform vec2 u_dstSize;
uniform int u_flipY;
out vec4 o;
float lz(float x) {
  x = abs(x);
  if (x < 1e-4) return 1.0;
  if (x >= 2.0) return 0.0;
  float px = 3.14159265 * x;
  return 2.0 * sin(px) * sin(px * 0.5) / (px * px);
}
void main() {
  vec2 uv = u_flipY == 1 ? vec2(v_uv.x, 1.0 - v_uv.y) : v_uv;
  vec2 srcSize = vec2(textureSize(u_img, 0));
  float center = dot(uv * u_dstSize, u_dir) * u_scale;
  float support = 2.0 * max(u_scale, 1.0);
  int i0 = int(floor(center - support));
  int i1 = int(ceil(center + support));
  vec2 perp = vec2(1.0) - u_dir;
  vec2 base = perp * (uv * srcSize);
  vec4 acc = vec4(0.0);
  float ws = 0.0;
  for (int k = 0; k < 48; k++) {
    int i = i0 + k;
    if (i > i1) break;
    float w = lz((float(i) + 0.5 - center) / max(u_scale, 1.0));
    if (w == 0.0) continue;
    vec2 p = base + u_dir * (float(i) + 0.5);
    acc += textureLod(u_img, clamp(p / srcSize, vec2(0.0), vec2(1.0)), 0.0) * w;
    ws += w;
  }
  o = clamp(acc / max(ws, 1e-4), 0.0, 1.0);
}
`;
