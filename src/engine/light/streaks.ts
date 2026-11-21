import type { Binder, CompositeFrame, GpuKit, GpuTex, LightModule, LightPlan } from './types';

const FS_GLINT_EXTRACT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_down;
uniform sampler2D u_blur;
uniform vec2 u_texel;
uniform float u_thr;
out vec4 o;

float glintPerceptual(vec3 c) {
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float mx = max(c.r, max(c.g, c.b));
  // 兼顾彩色点光源（如舞台红/蓝霓虹灯）与白色高光，再转感知亮度匹配滑块直觉
  float v = mix(y, mx, 0.35);
  return pow(max(v, 0.0), 1.0 / 2.2);
}

void main() {
  vec3 c = max(textureLod(u_down, v_uv, 0.0).rgb, vec3(0.0));
  vec3 b = max(textureLod(u_blur, v_uv, 0.0).rgb, vec3(0.0));
  float p = glintPerceptual(c);
  float pb = glintPerceptual(b);

  // 8 方向大半径采样模糊图：大面积亮面（白墙/天空）的内部、边缘与角落至少有一个方向指向亮面内部（pb ≈ p），
  // 而真实灯具/太阳/反光点在模糊图上峰值较低，即使相邻两盏灯也不会互相误杀
  float ringMax = pb;
  vec2 rAxis = u_texel * 36.0;
  vec2 rDiag = u_texel * 26.0;
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2( rAxis.x, 0.0), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2(-rAxis.x, 0.0), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2(0.0,  rAxis.y), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2(0.0, -rAxis.y), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2( rDiag.x,  rDiag.y), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2(-rDiag.x,  rDiag.y), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2( rDiag.x, -rDiag.y), 0.0, 1.0), 0.0).rgb, vec3(0.0))));
  ringMax = max(ringMax, glintPerceptual(max(textureLod(u_blur, clamp(v_uv + vec2(-rDiag.x, -rDiag.y), 0.0, 1.0), 0.0).rgb, vec3(0.0))));

  float peak = smoothstep(0.06, 0.28, p - ringMax * 1.05);
  float excess = clamp((p - u_thr) / max(1.0 - u_thr, 0.08), 0.0, 1.0);
  float energy = pow(excess, 1.45) * peak;
  float mx = max(c.r, max(c.g, c.b));
  vec3 tint = mx > 1e-4 ? mix(vec3(1.0), c / mx, 0.65) : vec3(1.0);
  o = vec4(tint * energy, 1.0);
}
`;

const FS_STAR_PASS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_in;
uniform sampler2D u_prev;
uniform int u_hasPrev;
uniform vec2 u_step;      // 单向单步 UV 偏移（已含 stride）
uniform float u_decay;    // 本遍每步衰减（decay^stride）
uniform float u_stride;   // 1, 4, 16, 64（4 进制无重叠加权，精确模拟 256 抽头指数衰减）
uniform float u_rainbow;  // 0..1
uniform float u_gain;
out vec4 o;

vec3 starSpectral(float distNorm) {
  // 短处偏白，随距离依次偏蓝青 → 翠绿 → 暖红的柔和衍射色散
  vec3 blue  = vec3(0.62, 0.90, 1.55);
  vec3 green = vec3(0.80, 1.42, 0.78);
  vec3 red   = vec3(1.55, 0.78, 0.72);
  vec3 t1 = mix(vec3(1.0), blue, smoothstep(0.02, 0.14, distNorm));
  vec3 t2 = mix(t1, green, smoothstep(0.14, 0.42, distNorm));
  return mix(t2, red, smoothstep(0.42, 0.85, distNorm));
}

void main() {
  vec3 acc = textureLod(u_in, v_uv, 0.0).rgb;
  float w = u_decay;
  for (int i = 1; i <= 3; i++) {
    vec2 uv = v_uv + u_step * float(i);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      float distNorm = clamp((float(i) * u_stride) / 140.0, 0.0, 1.0);
      vec3 disp = mix(vec3(1.0), starSpectral(distNorm), u_rainbow * 0.75);
      acc += textureLod(u_in, uv, 0.0).rgb * (w * disp);
    }
    w *= u_decay;
  }
  vec3 outCol = acc * u_gain;
  if (u_hasPrev == 1) {
    outCol += textureLod(u_prev, v_uv, 0.0).rgb;
  }
  o = vec4(outCol, 1.0);
}
`;

const FS_STREAK_DOWN = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_in;
uniform vec2 u_perpStep;
out vec4 o;

void main() {
  // 沿垂直于拉丝的方向做 4 抽头降采样，兼顾均值平滑与 1px 点光源峰值保留
  vec3 s0 = textureLod(u_in, v_uv - u_perpStep * 1.5, 0.0).rgb;
  vec3 s1 = textureLod(u_in, v_uv - u_perpStep * 0.5, 0.0).rgb;
  vec3 s2 = textureLod(u_in, v_uv + u_perpStep * 0.5, 0.0).rgb;
  vec3 s3 = textureLod(u_in, v_uv + u_perpStep * 1.5, 0.0).rgb;
  vec3 avg = (s0 + s1 + s2 + s3) * 0.25;
  vec3 mx = max(max(s0, s1), max(s2, s3));
  o = vec4(mix(avg, mx, 0.5), 1.0);
}
`;

const FS_STREAK_FINISH = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_in;
uniform vec2 u_perpStep;
uniform vec3 u_color;
out vec4 o;

void main() {
  // 垂直方向轻微柔化 1~2px，消除降采样后的像素感
  vec3 c = textureLod(u_in, v_uv, 0.0).rgb * 0.50
         + (textureLod(u_in, v_uv - u_perpStep, 0.0).rgb
          + textureLod(u_in, v_uv + u_perpStep, 0.0).rgb) * 0.25;
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // 中心保留白芯，长尾呈现色相颜色
  float coreFactor = smoothstep(0.18, 0.95, y);
  vec3 tinted = mix(u_color, vec3(1.0), coreFactor * 0.72) * y;
  o = vec4(tinted, 1.0);
}
`;

const STREAKS_GLSL = /* glsl */ `
uniform sampler2D u_starTex;
uniform sampler2D u_streakTex;
uniform float u_starAmount;
uniform float u_streakAmount;

vec3 lightStreaks(vec2 suv) {
  vec3 col = vec3(0.0);
  if (u_starAmount > 0.0) {
    col += textureLod(u_starTex, suv, 0.0).rgb * (u_starAmount * 1.15);
  }
  if (u_streakAmount > 0.0) {
    col += textureLod(u_streakTex, suv, 0.0).rgb * (u_streakAmount * 1.05);
  }
  return col;
}
`;

function hueToStreakLinear(hue01: number): [number, number, number] {
  const h = (((hue01 % 1) + 1) % 1) * 6;
  const s = 0.82;
  const v = 1.0;
  const c = v * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1) [r, g, b] = [c, x, 0];
  else if (h < 2) [r, g, b] = [x, c, 0];
  else if (h < 3) [r, g, b] = [0, c, x];
  else if (h < 4) [r, g, b] = [0, x, c];
  else if (h < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toLin = (u: number) => (u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4));
  return [toLin(r + m), toLin(g + m), toLin(b + m)];
}

function orientDir(ox: number, oy: number, orient: LightPlan['orient']): [number, number] {
  const sx = ox * orient.ax[0] + oy * orient.ay[0];
  const sy = ox * orient.ax[1] + oy * orient.ay[1];
  const len = Math.hypot(sx, sy) || 1;
  return [sx / len, sy / len];
}

class StreaksModule implements LightModule {
  readonly glsl = STREAKS_GLSL;
  private hiTex: GpuTex | null = null;
  private hiKey = '';
  private starTex: GpuTex | null = null;
  private starKey = '';
  private streakTex: GpuTex | null = null;
  private streakKey = '';

  private ensureHighlight(kit: GpuKit, threshold: number): GpuTex {
    const nextKey = `${kit.source.id}|${Math.round(threshold * 200)}`;
    if (this.hiTex && this.hiKey === nextKey) return this.hiTex;

    kit.freeTex(this.hiTex);
    const down = kit.downsampleSource(1024);
    const blurred = kit.blur(down, 28.0, 'rgba16f');
    const hi = kit.makeTex(down.w, down.h, 'rgba16f');
    const prog = kit.program('lightGlintExtract', FS_GLINT_EXTRACT);
    const thr = 0.45 + threshold * 0.51;
    kit.pass(prog, [hi], down.w, down.h, (b) => {
      b.tex('u_down', down);
      b.tex('u_blur', blurred);
      b.f('u_texel', 1 / down.w, 1 / down.h);
      b.f('u_thr', thr);
    });
    kit.freeTex(blurred);
    kit.freeTex(down);

    this.hiTex = hi;
    this.hiKey = nextKey;
    this.starKey = '';
    this.streakKey = '';
    return hi;
  }

  private ensureStar(kit: GpuKit, hi: GpuTex, plan: LightPlan): void {
    const star = plan.star;
    if (!star) {
      if (this.starTex) {
        kit.freeTex(this.starTex);
        this.starTex = null;
        this.starKey = '';
      }
      return;
    }
    const o = plan.orient;
    const oKey = `${o.ax[0].toFixed(3)},${o.ax[1].toFixed(3)},${o.ay[0].toFixed(3)},${o.ay[1].toFixed(3)}`;
    const nextKey = `${this.hiKey}|${star.points}|${Math.round(star.length * 200)}|${Math.round(star.angle * 1000)}|${Math.round(star.rainbow * 200)}|${oKey}`;
    if (this.starTex && this.starKey === nextKey) return;

    const { w, h } = hi;
    const ping = kit.makeTex(w, h, 'rgba16f');
    const pong = kit.makeTex(w, h, 'rgba16f');
    let accA = kit.makeTex(w, h, 'rgba16f');
    let accB = kit.makeTex(w, h, 'rgba16f');
    const prog = kit.program('lightStarPass', FS_STAR_PASS);

    const numRays = star.points; // 4, 6, 8 条单向芒线
    const decayBase = 0.88 + star.length * 0.105; // 0.88 .. 0.985（最长覆盖 255px 单侧）
    const rayGain = 0.16 / Math.sqrt(numRays / 2);

    for (let r = 0; r < numRays; r++) {
      const ang = star.angle + (r * 2 * Math.PI) / numRays;
      // 输出空间方向：0 = 水平向右，角度逆时针（y 轴向下故取 -sin）
      const [sx, sy] = orientDir(Math.cos(ang), -Math.sin(ang), o);
      const stepX = sx / w;
      const stepY = sy / h;

      const run = (inp: GpuTex, out: GpuTex, stride: number, prev: GpuTex | null, gain: number) => {
        kit.pass(prog, [out], w, h, (b) => {
          b.tex('u_in', inp);
          b.tex('u_prev', prev ?? inp);
          b.i('u_hasPrev', prev ? 1 : 0);
          b.f('u_step', stepX * stride, stepY * stride);
          b.f('u_decay', Math.pow(decayBase, stride));
          b.f('u_stride', stride);
          b.f('u_rainbow', star.rainbow);
          b.f('u_gain', gain);
        });
      };

      run(hi, ping, 1, null, 1.0);
      run(ping, pong, 4, null, 1.0);
      run(pong, ping, 16, null, 1.0);
      run(ping, accB, 64, r > 0 ? accA : null, rayGain);
      const tmp = accA;
      accA = accB;
      accB = tmp;
    }

    kit.freeTex(ping);
    kit.freeTex(pong);
    kit.freeTex(accB);
    kit.freeTex(this.starTex);
    this.starTex = accA;
    this.starKey = nextKey;
  }

  private ensureStreak(kit: GpuKit, hi: GpuTex, plan: LightPlan): void {
    const streak = plan.streak;
    if (!streak) {
      if (this.streakTex) {
        kit.freeTex(this.streakTex);
        this.streakTex = null;
        this.streakKey = '';
      }
      return;
    }
    const o = plan.orient;
    const oKey = `${o.ax[0].toFixed(3)},${o.ax[1].toFixed(3)},${o.ay[0].toFixed(3)},${o.ay[1].toFixed(3)}`;
    const nextKey = `${this.hiKey}|${Math.round(streak.length * 200)}|${Math.round(streak.hue * 360)}|${oKey}`;
    if (this.streakTex && this.streakKey === nextKey) return;

    // 沿输出空间水平方向（orient.ax）做拉丝；垂直于拉丝方向降采样 ×4
    const [sx, sy] = orientDir(1, 0, o);
    const [px, py] = orientDir(0, 1, o);
    const horizInSrc = Math.abs(sx) >= Math.abs(sy);
    const wS = horizInSrc ? hi.w : Math.max(8, Math.round(hi.w / 4));
    const hS = horizInSrc ? Math.max(8, Math.round(hi.h / 4)) : hi.h;

    const base = kit.makeTex(wS, hS, 'rgba16f');
    const ping = kit.makeTex(wS, hS, 'rgba16f');
    const pong = kit.makeTex(wS, hS, 'rgba16f');
    const acc = kit.makeTex(wS, hS, 'rgba16f');

    // 步骤 1：垂直于拉丝方向降采样 ×4
    const pDown = kit.program('lightStreakDown', FS_STREAK_DOWN);
    kit.pass(pDown, [base], wS, hS, (b) => {
      b.tex('u_in', hi);
      b.f('u_perpStep', px / hi.w, py / hi.h);
    });

    // 步骤 2：左右双向各 4 遍单向 4 进制拉丝（步长 1 / 4 / 16 / 64），单侧覆盖 255px
    const pStar = kit.program('lightStarPass', FS_STAR_PASS);
    const decayBase = 0.955 + streak.length * 0.039; // 0.955 .. 0.994
    const stepX = sx / hi.w;
    const stepY = sy / hi.h;
    const streakGain = 0.14;

    const runDir = (dir: number, out: GpuTex, prev: GpuTex | null) => {
      const run = (inp: GpuTex, dst: GpuTex, stride: number, pTex: GpuTex | null, gain: number) => {
        kit.pass(pStar, [dst], wS, hS, (b) => {
          b.tex('u_in', inp);
          b.tex('u_prev', pTex ?? inp);
          b.i('u_hasPrev', pTex ? 1 : 0);
          b.f('u_step', dir * stepX * stride, dir * stepY * stride);
          b.f('u_decay', Math.pow(decayBase, stride));
          b.f('u_stride', stride);
          b.f('u_rainbow', 0);
          b.f('u_gain', gain);
        });
      };
      run(base, ping, 1, null, 1.0);
      run(ping, pong, 4, null, 1.0);
      run(pong, ping, 16, null, 1.0);
      run(ping, out, 64, prev, streakGain);
    };

    runDir(1, acc, null);
    runDir(-1, base, acc);

    // 步骤 3：垂直轻模糊 1~2px + 色相上色（中心保留白芯）
    const pFinish = kit.program('lightStreakFinish', FS_STREAK_FINISH);
    const col = hueToStreakLinear(streak.hue);
    kit.pass(pFinish, [pong], wS, hS, (b) => {
      b.tex('u_in', base);
      b.f('u_perpStep', (px * 1.25) / wS, (py * 1.25) / hS);
      b.f('u_color', col[0], col[1], col[2]);
    });

    kit.freeTex(base);
    kit.freeTex(ping);
    kit.freeTex(acc);
    kit.freeTex(this.streakTex);
    this.streakTex = pong;
    this.streakKey = nextKey;
  }

  prepare(kit: GpuKit, plan: LightPlan): boolean {
    if (!plan.star && !plan.streak) {
      if (this.hiTex || this.starTex || this.streakTex) this.reset(kit);
      return false;
    }
    const threshold = plan.star?.threshold ?? plan.streak!.threshold;
    const hi = this.ensureHighlight(kit, threshold);
    this.ensureStar(kit, hi, plan);
    this.ensureStreak(kit, hi, plan);
    return Boolean(this.starTex || this.streakTex);
  }

  bind(b: Binder, plan: LightPlan, frame: CompositeFrame): void {
    const star = frame.enabled ? plan.star : null;
    const streak = frame.enabled ? plan.streak : null;
    if (star && this.starTex) {
      b.tex('u_starTex', this.starTex);
      b.f('u_starAmount', star.amount);
    } else {
      b.f('u_starAmount', 0);
    }
    if (streak && this.streakTex) {
      b.tex('u_streakTex', this.streakTex);
      b.f('u_streakAmount', streak.amount);
    } else {
      b.f('u_streakAmount', 0);
    }
  }

  reset(kit: GpuKit): void {
    kit.freeTex(this.hiTex);
    kit.freeTex(this.starTex);
    kit.freeTex(this.streakTex);
    this.hiTex = null;
    this.starTex = null;
    this.streakTex = null;
    this.hiKey = '';
    this.starKey = '';
    this.streakKey = '';
  }
}

export function createStreaksModule(): LightModule {
  return new StreaksModule();
}
