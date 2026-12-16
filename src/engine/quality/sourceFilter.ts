import type { GpuKit, GpuTex } from '../light/types';

const FS_FXAA = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_invSize;
uniform float u_aa;
out vec4 o;

vec3 toSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-7)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

float fxaaLuma(vec3 srgb) {
  return dot(srgb, vec3(0.299, 0.587, 0.114));
}

vec3 sampleSrgb(vec2 uv) {
  return toSrgb(textureLod(u_src, clamp(uv, vec2(0.0), vec2(1.0)), 0.0).rgb);
}

void main() {
  vec3 rgbM = sampleSrgb(v_uv);
  float lM = fxaaLuma(rgbM);
  float lN = fxaaLuma(sampleSrgb(v_uv + vec2(0.0, -u_invSize.y)));
  float lS = fxaaLuma(sampleSrgb(v_uv + vec2(0.0,  u_invSize.y)));
  float lW = fxaaLuma(sampleSrgb(v_uv + vec2(-u_invSize.x, 0.0)));
  float lE = fxaaLuma(sampleSrgb(v_uv + vec2( u_invSize.x, 0.0)));

  float lMin = min(lM, min(min(lN, lS), min(lW, lE)));
  float lMax = max(lM, max(max(lN, lS), max(lW, lE)));
  float range = lMax - lMin;

  // 局部对比度低于阈值直接原样输出（不低于 FXAA edgeThresholdMin 0.0312）
  float edgeThrMin = mix(0.0625, 0.0312, u_aa);
  float edgeThr = mix(0.24, 0.085, u_aa);
  if (range < max(edgeThrMin, lMax * edgeThr)) {
    o = vec4(rgbM, 1.0);
    return;
  }

  float lNW = fxaaLuma(sampleSrgb(v_uv + vec2(-u_invSize.x, -u_invSize.y)));
  float lNE = fxaaLuma(sampleSrgb(v_uv + vec2( u_invSize.x, -u_invSize.y)));
  float lSW = fxaaLuma(sampleSrgb(v_uv + vec2(-u_invSize.x,  u_invSize.y)));
  float lSE = fxaaLuma(sampleSrgb(v_uv + vec2( u_invSize.x,  u_invSize.y)));

  float lNS = lN + lS;
  float lWE = lW + lE;
  float lNWSW = lNW + lSW;
  float lNENE = lNW + lNE;
  float lSESE = lSW + lSE;
  float lNESE = lNE + lSE;

  float edgeHorz = abs(-2.0 * lW + lNWSW) + abs(-2.0 * lM + lNS) * 2.0 + abs(-2.0 * lE + lNESE);
  float edgeVert = abs(-2.0 * lN + lNENE) + abs(-2.0 * lM + lWE) * 2.0 + abs(-2.0 * lS + lSESE);
  bool isHorz = edgeHorz >= edgeVert;

  float luma1 = isHorz ? lN : lW;
  float luma2 = isHorz ? lS : lE;
  float grad1 = abs(luma1 - lM);
  float grad2 = abs(luma2 - lM);
  bool is1Steeper = grad1 >= grad2;
  float gradScaled = 0.25 * max(grad1, grad2);

  float stepLen = isHorz ? u_invSize.y : u_invSize.x;
  float lumaLocalAvg;
  if (is1Steeper) {
    stepLen = -stepLen;
    lumaLocalAvg = 0.5 * (luma1 + lM);
  } else {
    lumaLocalAvg = 0.5 * (luma2 + lM);
  }

  vec2 curUv = v_uv;
  if (isHorz) curUv.y += stepLen * 0.5;
  else curUv.x += stepLen * 0.5;

  vec2 offset = isHorz ? vec2(u_invSize.x, 0.0) : vec2(0.0, u_invSize.y);
  vec2 uvN = curUv - offset;
  vec2 uvP = curUv + offset;

  float lEndN = fxaaLuma(sampleSrgb(uvN)) - lumaLocalAvg;
  float lEndP = fxaaLuma(sampleSrgb(uvP)) - lumaLocalAvg;
  bool doneN = abs(lEndN) >= gradScaled;
  bool doneP = abs(lEndP) >= gradScaled;

  // FXAA 3.11 Quality 最多 12 步端点搜索
  const float STEPS[11] = float[11](1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 2.0, 2.0, 4.0, 8.0);
  for (int i = 0; i < 11; i++) {
    if (doneN && doneP) break;
    float s = STEPS[i];
    if (!doneN) {
      uvN -= offset * s;
      lEndN = fxaaLuma(sampleSrgb(uvN)) - lumaLocalAvg;
      doneN = abs(lEndN) >= gradScaled;
    }
    if (!doneP) {
      uvP += offset * s;
      lEndP = fxaaLuma(sampleSrgb(uvP)) - lumaLocalAvg;
      doneP = abs(lEndP) >= gradScaled;
    }
  }

  float dstN = isHorz ? (v_uv.x - uvN.x) : (v_uv.y - uvN.y);
  float dstP = isHorz ? (uvP.x - v_uv.x) : (uvP.y - v_uv.y);
  bool isDirN = dstN < dstP;
  float dstMin = min(dstN, dstP);
  float spanLen = dstN + dstP;

  bool lumaMLTZero = (lM - lumaLocalAvg) < 0.0;
  bool goodSpan = isDirN ? ((lEndN < 0.0) != lumaMLTZero) : ((lEndP < 0.0) != lumaMLTZero);

  // 保护 1px 孤立细纹与文字笔画（短跨度直接跳过），禁用 subpix 低通模糊项
  float spanPx = spanLen / (isHorz ? u_invSize.x : u_invSize.y);
  float edgeBlend = (goodSpan && spanPx >= 1.5) ? max(0.0, 0.5 - dstMin / max(spanLen, 1e-6)) : 0.0;

  if (edgeBlend <= 1e-4) {
    o = vec4(rgbM, 1.0);
    return;
  }

  vec2 finalUv = v_uv;
  if (isHorz) finalUv.y += edgeBlend * stepLen;
  else finalUv.x += edgeBlend * stepLen;

  vec3 rgbAA = sampleSrgb(finalUv);
  o = vec4(mix(rgbM, rgbAA, u_aa), 1.0);
}
`;

const FS_DEBAND = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_in;
uniform int u_inputLinear; // 1 = 来自线性 srcTex，0 = 来自已 sRGB 编码的 AA 纹理
uniform vec2 u_invSize;
uniform float u_resScale;
uniform float u_deband;
out vec4 o;

vec3 toSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-7)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

float dbHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 readSrgb(vec2 uv) {
  vec3 c = textureLod(u_in, clamp(uv, vec2(0.0), vec2(1.0)), 0.0).rgb;
  return u_inputLinear == 1 ? toSrgb(c) : c;
}

void main() {
  vec3 cur = readSrgb(v_uv);
  // 4 轮 mpv / f3kdb 思路：半径递增 8 → 32 px（按 1920 缩放），对称 4 点采样均值
  const float RADII[4] = float[4](8.0, 14.0, 22.0, 32.0);
  const float THR_SCALE[4] = float[4](1.0, 1.15, 1.30, 1.45);
  float baseThr = mix(1.5 / 255.0, 4.0 / 255.0, u_deband);

  vec2 px = gl_FragCoord.xy;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float hA = dbHash(px + vec2(fi * 37.17 + 5.3, fi * 91.73 + 11.7));
    float hR = dbHash(px + vec2(fi * 53.91 + 29.1, fi * 19.41 + 67.9));
    float ang = hA * 6.2831853;
    float rad = RADII[i] * u_resScale * (0.45 + 0.55 * hR);

    vec2 d1 = vec2(cos(ang), sin(ang)) * rad * u_invSize;
    vec2 d2 = vec2(-sin(ang), cos(ang)) * rad * u_invSize;

    vec3 s0 = readSrgb(v_uv + d1);
    vec3 s1 = readSrgb(v_uv - d1);
    vec3 s2 = readSrgb(v_uv + d2);
    vec3 s3 = readSrgb(v_uv - d2);

    vec3 avg = (s0 + s1 + s2 + s3) * 0.25;
    vec3 avgDiff = abs(cur - avg);
    vec3 maxTapDiff = max(
      max(abs(s0 - cur), abs(s1 - cur)),
      max(abs(s2 - cur), abs(s3 - cur))
    );

    float thr = baseThr * THR_SCALE[i];
    // 双阈值守卫：均值差 < thr 且 4 个采样点各自差值不过大，避免跨细边误平均
    if (all(lessThan(avgDiff, vec3(thr))) && all(lessThan(maxTapDiff, vec3(thr * 2.6)))) {
      float m = max(avgDiff.r, max(avgDiff.g, avgDiff.b));
      float w = smoothstep(thr, thr * 0.35, m);
      cur = mix(cur, avg, w);
    }
  }

  o = vec4(clamp(cur, 0.0, 1.0), 1.0);
}
`;

export class SourceFilter {
  private tex: GpuTex | null = null;
  private key = '';

  /** antialias、deband 均为 0..1；都为 0 返回 null（引擎绑定原 srcTex，逐字节不变） */
  prepare(kit: GpuKit, antialias: number, deband: number): { tex: GpuTex; srgbEncoded: boolean } | null {
    const aa = antialias > 0.005 ? Math.min(1, antialias) : 0;
    const db = deband > 0.005 ? Math.min(1, deband) : 0;
    if (aa === 0 && db === 0) {
      if (this.tex) this.reset(kit);
      return null;
    }

    const nextKey = `${kit.source.id}|${Math.round(aa * 100)}|${Math.round(db * 100)}`;
    if (this.tex && this.key === nextKey) {
      return { tex: this.tex, srgbEncoded: true };
    }

    const w = kit.imageW;
    const h = kit.imageH;
    const invW = 1 / Math.max(1, w);
    const invH = 1 / Math.max(1, h);

    // 复用同尺寸输出纹理（RGB10_A2 存 sRGB 编码值 + mipmap，10bit 承载平滑梯度，满足 8K 显存预算）
    let outTex = this.tex;
    if (!outTex || outTex.w !== w || outTex.h !== h) {
      kit.freeTex(outTex);
      outTex = kit.makeTex(w, h, 'rgb10a2', { mips: true });
      this.tex = outTex;
    }

    let aaIntermediate: GpuTex | null = null;
    try {
      // 顺序：先 AA，后去色带（中间纹理用完即释放）
      if (aa > 0 && db > 0) {
        aaIntermediate = kit.makeTex(w, h, 'rgb10a2');
        const pAa = kit.program('qualityFxaa', FS_FXAA);
        kit.pass(pAa, [aaIntermediate], w, h, (b) => {
          b.tex('u_src', kit.source);
          b.f('u_invSize', invW, invH);
          b.f('u_aa', aa);
        });

        const pDb = kit.program('qualityDeband', FS_DEBAND);
        kit.pass(pDb, [outTex], w, h, (b) => {
          b.tex('u_in', aaIntermediate!);
          b.i('u_inputLinear', 0);
          b.f('u_invSize', invW, invH);
          b.f('u_resScale', Math.max(w, h) / 1920);
          b.f('u_deband', db);
        });
      } else if (aa > 0) {
        const pAa = kit.program('qualityFxaa', FS_FXAA);
        kit.pass(pAa, [outTex], w, h, (b) => {
          b.tex('u_src', kit.source);
          b.f('u_invSize', invW, invH);
          b.f('u_aa', aa);
        });
      } else {
        const pDb = kit.program('qualityDeband', FS_DEBAND);
        kit.pass(pDb, [outTex], w, h, (b) => {
          b.tex('u_in', kit.source);
          b.i('u_inputLinear', 1);
          b.f('u_invSize', invW, invH);
          b.f('u_resScale', Math.max(w, h) / 1920);
          b.f('u_deband', db);
        });
      }
    } finally {
      kit.freeTex(aaIntermediate);
    }

    const gl = kit.gl;
    gl.bindTexture(gl.TEXTURE_2D, outTex.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    this.key = nextKey;
    return { tex: outTex, srgbEncoded: true };
  }

  reset(kit: GpuKit): void {
    kit.freeTex(this.tex);
    this.tex = null;
    this.key = '';
  }
}
