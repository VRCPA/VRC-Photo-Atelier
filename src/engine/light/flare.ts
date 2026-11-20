import { hueToOklabDir } from '../colorMath';
import type { Binder, CompositeFrame, GpuKit, GpuTex, LightModule, LightPlan } from './types';

const FS_FLARE_COLOR = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_lightSrc;
uniform int u_inBounds;
out vec4 o;

void main() {
  vec3 warmWhite = vec3(1.0, 0.91, 0.78);
  if (u_inBounds == 0) {
    o = vec4(warmWhite, 1.0);
    return;
  }
  vec3 sum = vec3(0.0);
  const float STEP = 0.012;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 uv = clamp(u_lightSrc + vec2(float(dx), float(dy)) * STEP, vec2(0.002), vec2(0.998));
      sum += textureLod(u_src, uv, 3.0).rgb;
    }
  }
  vec3 avg = sum * (1.0 / 9.0);
  float mx = max(avg.r, max(avg.g, avg.b));
  vec3 norm = mx > 0.005 ? avg / mx : warmWhite;
  float conf = smoothstep(0.02, 0.18, mx);
  // 保留光源色相（如蓝色霓虹→偏蓝鬼影），暗处平滑回落暖白
  vec3 tint = mix(warmWhite, mix(vec3(1.0), norm, 0.88), conf);
  o = vec4(tint, 1.0);
}
`;

const FLARE_GLSL = /* glsl */ `
uniform sampler2D u_flareColorTex;
uniform float u_flareAmount;
uniform float u_flareRainbow;
uniform float u_flareGhosts;
uniform float u_flareSize;
uniform float u_flareDust;
uniform float u_leakAmount;
uniform vec3 u_leakColorA;
uniform vec3 u_leakColorB;

vec2 flareAspect() {
  float s = max(min(u_outSize.x, u_outSize.y), 1.0);
  return u_outSize / s;
}

float flareHexDist(vec2 q) {
  // 固定约 15° 旋转，模拟真实六叶片光圈
  vec2 p = vec2(q.x * 0.9659258 - q.y * 0.2588190, q.x * 0.2588190 + q.y * 0.9659258);
  p = abs(p);
  return max(dot(p, vec2(0.8660254, 0.5)), p.y) * 1.1547005;
}

float flareNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i + vec2(0.0, 0.0));
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 flareGhostEval(vec2 p, vec2 center, float radius, bool isHex, float rainbow, vec3 tint) {
  vec2 q = (p - center) / max(radius, 1e-4);
  float d = isHex ? flareHexDist(q) : length(q);
  if (d > 1.45) return vec3(0.0);

  float disp = rainbow * 0.085;
  float dR = d / (1.0 + disp);
  float dG = d;
  float dB = d / max(1.0 - disp, 0.5);

  // 内部很淡、边缘略亮的柔焦镜头鬼影轮廓
  vec3 fill = vec3(
    smoothstep(1.04, 0.55, dR),
    smoothstep(1.04, 0.55, dG),
    smoothstep(1.04, 0.55, dB)
  ) * 0.22;

  vec3 rim = vec3(
    exp(-pow((dR - 0.90) / 0.145, 2.0)),
    exp(-pow((dG - 0.90) / 0.145, 2.0)),
    exp(-pow((dB - 0.90) / 0.145, 2.0))
  ) * 0.78;

  // 彩虹色散增强边缘的柔和光谱偏移（rainbow = 0 时完全单色）
  vec3 spectral = vec3(
    smoothstep(0.70, 1.08, d) * smoothstep(1.22, 0.94, d),
    smoothstep(0.66, 0.96, d) * smoothstep(1.12, 0.86, d),
    smoothstep(0.58, 0.88, d) * smoothstep(1.04, 0.78, d)
  );
  vec3 profile = fill + rim;
  vec3 baseCol = profile * tint;
  vec3 rainbowCol = baseCol * mix(vec3(1.0), vec3(1.25, 1.02, 1.25), rainbow * 0.35)
                  + spectral * rainbow * 0.32 * mix(vec3(1.0), tint, 0.35);
  return mix(baseCol, rainbowCol, rainbow);
}

vec3 flareDustLayer(vec2 p, vec2 lightPos, float gridScale, float seedOffset, vec3 tint) {
  vec2 gp = p * gridScale;
  vec2 c = floor(gp);
  float h0 = hash12(c + vec2(seedOffset, 17.3));
  float h1 = hash12(c + vec2(seedOffset + 41.7, 93.1));
  float h2 = hash12(c + vec2(seedOffset + 79.2, 11.9));
  float h3 = hash12(c + vec2(seedOffset + 123.5, 57.4));

  // 圆心限制在 [0.28, 0.72]，最大截止半径 0.16 * 1.62 = 0.259 < 0.28，单格无裁切且比 3×3 邻域快 9 倍
  vec2 centerGrid = c + vec2(0.28 + 0.44 * h0, 0.28 + 0.44 * h1);
  vec2 centerP = centerGrid / gridScale;
  float distLight = length(centerP - lightPos);
  float prox = exp(-distLight * 2.0);
  // 越靠近光源，浮尘越多、越亮
  float spawnProb = mix(0.10, 0.78, prox);
  if (h2 >= spawnProb) return vec3(0.0);

  float rad = mix(0.065, 0.16, h3);
  float d = length(gp - centerGrid) / rad;
  if (d >= 1.62) return vec3(0.0);

  float softDot = exp(-d * d * 2.4) * smoothstep(1.62, 0.35, d);
  float bright = mix(0.16, 0.62, h3 * h3) * mix(0.28, 1.0, prox);
  vec3 dotTint = mix(tint, vec3(1.0, 0.94, 0.84), 0.55);
  return dotTint * (softDot * bright);
}

vec3 lightFlare(vec2 ouv) {
  if (u_flareAmount <= 0.0 && u_flareDust <= 0.0) return vec3(0.0);

  vec2 asp = flareAspect();
  vec2 p = ouv * asp;
  vec2 L = u_light * asp;
  vec2 C = vec2(0.5) * asp;
  vec2 A = C - L;
  float axisLen = length(A);
  vec3 tint = textureLod(u_flareColorTex, vec2(0.5), 0.0).rgb;
  vec3 col = vec3(0.0);

  if (u_flareAmount > 0.0) {
    float r = length(p - L);
    float size = u_flareSize;
    float rainbow = u_flareRainbow;

    // 1. 光球：核心高斯 + 外晕柔光（暖白略带光源色调）
    float s1 = mix(0.032, 0.105, size);
    float s2 = mix(0.11, 0.29, size);
    float core = exp(-(r * r) / (s1 * s1));
    float halo = (1.0 / (1.0 + (r * r) / (s2 * s2))) * exp(-r * 1.35);
    vec3 warmCore = mix(vec3(1.0, 0.96, 0.90), tint, 0.25);
    vec3 warmHalo = mix(vec3(1.0, 0.89, 0.74), tint, 0.45);
    col += (warmCore * core * 1.15 + warmHalo * halo * 0.34);

    // 2. 彩虹光环：以 L 为中心，R/G/B 径向色散
    float ringR = mix(0.34, 0.58, size);
    float ringW = mix(0.036, 0.068, size);
    float ringDisp = mix(0.003, 0.042, rainbow);
    vec3 ringProf = vec3(
      exp(-pow((r - (ringR + ringDisp)) / ringW, 2.0)),
      exp(-pow((r - ringR) / ringW, 2.0)),
      exp(-pow((r - (ringR - ringDisp)) / ringW, 2.0))
    );
    float ang = atan(p.y - L.y, p.x - L.x);
    float ringMod = 0.76 + 0.24 * cos(ang * 2.0 + 0.65);
    vec3 ringTint = mix(tint, vec3(1.05, 0.96, 1.08), rainbow * 0.75);
    col += ringProf * ringTint * (ringMod * mix(0.045, 0.165, rainbow));

    // 3. 鬼影：沿 L + A * t_i 分布（7 颗固定表，偶数六边形，奇数圆）
    float axisFade = smoothstep(0.02, 0.11, axisLen);
    if (u_flareGhosts > 0.001 && axisFade > 0.001) {
      const float T[7] = float[7](0.32, 0.56, 0.84, 1.16, 1.44, 1.80, 2.12);
      const float RAD[7] = float[7](0.056, 0.032, 0.088, 0.046, 0.126, 0.068, 0.154);
      const float THR[7] = float[7](0.00, 0.12, 0.22, 0.34, 0.48, 0.62, 0.76);
      const float WT[7] = float[7](0.115, 0.098, 0.112, 0.104, 0.095, 0.088, 0.082);

      float sizeScale = mix(0.75, 1.25, size);
      float ghostBright = mix(0.45, 1.0, u_flareGhosts) * axisFade;

      vec3 ghostSum = vec3(0.0);
      for (int i = 0; i < 7; i++) {
        float vis = smoothstep(THR[i], THR[i] + 0.22, u_flareGhosts);
        if (vis > 0.001) {
          vec2 gCenter = L + A * T[i];
          float gRad = RAD[i] * sizeScale;
          bool isHex = (i == 0 || i == 2 || i == 4 || i == 6);
          vec3 g = flareGhostEval(p, gCenter, gRad, isHex, rainbow, tint);
          // 单个鬼影在 amount=1 时最大线性增益 <= 0.12
          ghostSum += min(g * (WT[i] * vis * ghostBright), vec3(0.115));
        }
      }
      col += ghostSum;
    }

    col *= u_flareAmount;
  }

  // 4. 浮尘光点（独立强度，输出空间固定哈希）
  if (u_flareDust > 0.0) {
    vec3 dust = flareDustLayer(p, L, 9.5, 3.1, tint) * 0.70
              + flareDustLayer(p, L, 17.0, 29.7, tint) * 0.50;
    col += dust * u_flareDust * 0.85;
  }

  return col;
}

vec3 lightLeak(vec2 ouv) {
  if (u_leakAmount <= 0.0) return vec3(0.0);

  // 光源在中心附近时默认右上角 (1, 0)
  vec2 d = u_light - vec2(0.5);
  float dLen = length(d);
  vec2 dir = dLen < 0.08 ? normalize(vec2(1.0, -1.0)) : (d / dLen);

  // 找离光源最近的边与入口位置
  float maxComp = max(abs(dir.x), abs(dir.y));
  vec2 entry = vec2(0.5) + (dir / max(maxComp, 1e-4)) * 0.5;

  float inward;
  float along;
  float entryAlong;
  if (abs(dir.x) >= abs(dir.y)) {
    inward = dir.x > 0.0 ? (1.0 - ouv.x) : ouv.x;
    along = ouv.y;
    entryAlong = entry.y;
  } else {
    inward = dir.y > 0.0 ? (1.0 - ouv.y) : ouv.y;
    along = ouv.x;
    entryAlong = entry.x;
  }

  // 最远不超过画面 45%
  if (inward >= 0.45) return vec3(0.0);

  // 沿边 2~3 个大尺度低频团块（平滑噪声，固定种子）
  vec2 nCoord = vec2(along * 2.6 + 1.7, inward * 3.2 + 0.9);
  float n1 = flareNoise2D(nCoord);
  float n2 = flareNoise2D(nCoord * 1.85 + vec2(5.3, 2.1));
  float blobs = 0.55 + 0.45 * (0.65 * n1 + 0.35 * n2);

  // 2~3 个大尺度团块包络，集中在光源入口附近并沿该边柔缓展开
  float lobeA = exp(-pow((along - entryAlong) / 0.46, 2.0));
  float lobeB = 0.65 * exp(-pow((along - clamp(entryAlong + 0.32, 0.05, 0.95)) / 0.38, 2.0));
  float lobeC = 0.55 * exp(-pow((along - clamp(entryAlong - 0.30, 0.05, 0.95)) / 0.36, 2.0));
  float edgeMask = clamp(lobeA + lobeB + lobeC, 0.0, 1.25) * blobs;

  // 向画面内指数衰减，并在 45% 处平滑归零
  float depth = mix(0.11, 0.21, n1);
  float falloff = exp(-inward / depth) * smoothstep(0.45, 0.06, inward);

  // 主色 hue 与相邻色相 hue + 35° 的平滑渐变（以主色为主，相邻色相柔和提亮过渡）
  float gradT = clamp(0.28 * along + 0.45 * n2 + inward * 0.55, 0.0, 0.68);
  vec3 col = mix(u_leakColorA, u_leakColorB, gradT);

  // amount = 1 时入口处增益约 0.72（线性），配合软叠加在 50 档即呈现柔和胶片漏光
  return col * (u_leakAmount * 0.72 * falloff * min(edgeMask, 1.0));
}
`;

function hueToLeakLinear(hue01: number, chroma = 0.19, lightness = 0.78): [number, number, number] {
  // 用 Oklab 感知色相方向生成柔和胶片漏光色
  const deg = ((((hue01 % 1) + 1) % 1) * 360);
  const [da, db] = hueToOklabDir(deg);
  const a = da * chroma;
  const b = db * chroma;
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = Math.max(0, 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = Math.max(0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = Math.max(0, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  const mx = Math.max(r, g, bl, 1e-4);
  return [r / mx, g / mx, bl / mx];
}

class FlareModule implements LightModule {
  readonly glsl = FLARE_GLSL;
  private colorTex: GpuTex | null = null;
  private colorKey = '';

  prepare(kit: GpuKit, plan: LightPlan): boolean {
    if (!plan.flare && !plan.leak) return false;
    if (plan.flare) {
      const inBounds =
        plan.light.x >= 0 &&
        plan.light.x <= 1 &&
        plan.light.y >= 0 &&
        plan.light.y <= 1 &&
        plan.lightSrc.x >= 0 &&
        plan.lightSrc.x <= 1 &&
        plan.lightSrc.y >= 0 &&
        plan.lightSrc.y <= 1;
      const qx = Math.round(plan.lightSrc.x * 2048);
      const qy = Math.round(plan.lightSrc.y * 2048);
      const key = `${kit.source.id}|${inBounds ? 1 : 0}|${qx}|${qy}`;
      if (!this.colorTex || this.colorKey !== key) {
        if (!this.colorTex) this.colorTex = kit.makeTex(1, 1, 'rgba16f');
        const prog = kit.program('lightFlareColor', FS_FLARE_COLOR);
        kit.pass(prog, [this.colorTex], 1, 1, (b) => {
          b.tex('u_src', kit.source);
          b.f('u_lightSrc', plan.lightSrc.x, plan.lightSrc.y);
          b.i('u_inBounds', inBounds ? 1 : 0);
        });
        this.colorKey = key;
      }
    }
    return true;
  }

  bind(b: Binder, plan: LightPlan, frame: CompositeFrame): void {
    const flare = frame.enabled ? plan.flare : null;
    const leak = frame.enabled ? plan.leak : null;
    if (this.colorTex) {
      b.tex('u_flareColorTex', this.colorTex);
    }
    if (flare) {
      b.f('u_flareAmount', flare.amount);
      b.f('u_flareRainbow', flare.rainbow);
      b.f('u_flareGhosts', flare.ghosts);
      b.f('u_flareSize', flare.size);
      b.f('u_flareDust', flare.dust);
    } else {
      b.f('u_flareAmount', 0);
      b.f('u_flareDust', 0);
    }
    if (leak) {
      const colA = hueToLeakLinear(leak.hue, 0.19, 0.76);
      const colB = hueToLeakLinear(leak.hue + 35 / 360, 0.13, 0.86);
      b.f('u_leakAmount', leak.amount);
      b.f('u_leakColorA', colA[0], colA[1], colA[2]);
      b.f('u_leakColorB', colB[0], colB[1], colB[2]);
    } else {
      b.f('u_leakAmount', 0);
    }
  }

  reset(kit: GpuKit): void {
    kit.freeTex(this.colorTex);
    this.colorTex = null;
    this.colorKey = '';
  }
}

export function createFlareModule(): LightModule {
  return new FlareModule();
}
