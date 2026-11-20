import type { Binder, CompositeFrame, GpuKit, GpuTex, LightModule, LightPlan } from './types';

const FS_GLINT_EXTRACT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_down;
uniform sampler2D u_blur;
uniform float u_thr;
out vec4 o;

void main() {
  vec3 c = max(textureLod(u_down, v_uv, 0.0).rgb, vec3(0.0));
  vec3 b = max(textureLod(u_blur, v_uv, 0.0).rgb, vec3(0.0));
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float yb = dot(b, vec3(0.2126, 0.7152, 0.0722));
  // 局部峰值度：要求点光源亮度远高于周围均值（大块白墙边缘 yb ≈ 0.5*y 会被完全抑制）
  float peak = smoothstep(0.10, 0.36, y - yb * 1.90);
  float excess = max(0.0, y - u_thr) / max(1.0 - u_thr, 0.08);
  vec3 tint = y > 1e-4 ? min(c / y, vec3(3.0)) : vec3(1.0);
  o = vec4(tint * (excess * y * peak), 1.0);
}
`;

const FS_STAR_PASS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_in;
uniform sampler2D u_prev;
uniform int u_hasPrev;
uniform vec2 u_step;      // 单步 UV 偏移（已含 stride）
uniform float u_decay;    // 本遍每步衰减（decay^stride）
uniform float u_stride;   // 1, 4, 16
uniform float u_rainbow;  // 0..1
uniform float u_gain;
out vec4 o;

vec3 starSpectral(float distNorm) {
  // 短处偏白，随距离依次偏蓝 → 绿 → 红的柔和彩虹色散（平滑无色块断层）
  vec3 blue  = vec3(0.55, 0.85, 1.65);
  vec3 green = vec3(0.75, 1.55, 0.70);
  vec3 red   = vec3(1.65, 0.72, 0.60);
  vec3 t1 = mix(vec3(1.0), blue, smoothstep(0.02, 0.16, distNorm));
  vec3 t2 = mix(t1, green, smoothstep(0.14, 0.42, distNorm));
  return mix(t2, red, smoothstep(0.38, 0.82, distNorm));
}

void main() {
  vec3 acc = textureLod(u_in, v_uv, 0.0).rgb;
  float w = u_decay;
  for (int i = 1; i <= 4; i++) {
    vec2 off = u_step * float(i);
    float distNorm = clamp((float(i) * u_stride) / 40.0, 0.0, 1.0);
    vec3 disp = mix(vec3(1.0), starSpectral(distNorm), u_rainbow);
    vec2 uvP = v_uv + off;
    vec2 uvN = v_uv - off;
    vec3 s = vec3(0.0);
    if (uvP.x >= 0.0 && uvP.x <= 1.0 && uvP.y >= 0.0 && uvP.y <= 1.0) {
      s += textureLod(u_in, uvP, 0.0).rgb;
    }
    if (uvN.x >= 0.0 && uvN.x <= 1.0 && uvN.y >= 0.0 && uvN.y <= 1.0) {
      s += textureLod(u_in, uvN, 0.0).rgb;
    }
    acc += s * (w * disp);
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
  // 沿垂直于拉丝的方向做 4 抽头盒式降采样，避免 1px 点光源漏采
  vec3 sum = textureLod(u_in, v_uv - u_perpStep * 1.5, 0.0).rgb
           + textureLod(u_in, v_uv - u_perpStep * 0.5, 0.0).rgb
           + textureLod(u_in, v_uv + u_perpStep * 0.5, 0.0).rgb
           + textureLod(u_in, v_uv + u_perpStep * 1.5, 0.0).rgb;
  o = vec4(sum * 0.25, 1.0);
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
    col += textureLod(u_starTex, suv, 0.0).rgb * (u_starAmount * 0.85);
  }
  if (u_streakAmount > 0.0) {
    col += textureLod(u_streakTex, suv, 0.0).rgb * (u_streakAmount * 0.95);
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
    const blurred = kit.blur(down, 8.0, 'rgba16f');
    const hi = kit.makeTex(down.w, down.h, 'rgba16f');
    const prog = kit.program('lightGlintExtract', FS_GLINT_EXTRACT);
    const thr = 0.5 + threshold * 0.48;
    kit.pass(prog, [hi], down.w, down.h, (b) => {
      b.tex('u_down', down);
      b.tex('u_blur', blurred);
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

    const numAxes = star.points / 2; // 2, 3, 4
    const decayBase = 0.85 + star.length * 0.12; // 0.85 .. 0.97
    const axisNorm = 0.42 / Math.sqrt(numAxes);

    for (let i = 0; i < numAxes; i++) {
      const ang = star.angle + (i * Math.PI) / numAxes;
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

      run(hi, ping, 1, null, 0.32);
      run(ping, pong, 3, null, 0.42);
      run(pong, accB, 9, i > 0 ? accA : null, axisNorm);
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

    const ping = kit.makeTex(wS, hS, 'rgba16f');
    const pong = kit.makeTex(wS, hS, 'rgba16f');

    // 步骤 1：垂直于拉丝方向降采样 ×4
    const pDown = kit.program('lightStreakDown', FS_STREAK_DOWN);
    kit.pass(pDown, [ping], wS, hS, (b) => {
      b.tex('u_in', hi);
      b.f('u_perpStep', px / hi.w, py / hi.h);
    });

    // 步骤 2：4 遍方向性拉丝（步长 1 / 4 / 16 / 64），decay 0.95..0.995
    const pStar = kit.program('lightStarPass', FS_STAR_PASS);
    const decayBase = 0.95 + streak.length * 0.045;
    // 在原图 UV 空间中 1 像素沿 (sx, sy) 步进
    const stepX = sx / hi.w;
    const stepY = sy / hi.h;

    const run = (inp: GpuTex, out: GpuTex, stride: number, gain: number) => {
      kit.pass(pStar, [out], wS, hS, (b) => {
        b.tex('u_in', inp);
        b.tex('u_prev', inp);
        b.i('u_hasPrev', 0);
        b.f('u_step', stepX * stride, stepY * stride);
        b.f('u_decay', Math.pow(decayBase, stride));
        b.f('u_stride', stride);
        b.f('u_rainbow', 0);
        b.f('u_gain', gain);
      });
    };

    run(ping, pong, 1, 0.34);
    run(pong, ping, 3, 0.38);
    run(ping, pong, 9, 0.42);
    run(pong, ping, 27, 0.46);

    // 步骤 3：垂直轻模糊 1~2px + 色相上色（中心保留白芯）
    const pFinish = kit.program('lightStreakFinish', FS_STREAK_FINISH);
    const col = hueToStreakLinear(streak.hue);
    kit.pass(pFinish, [pong], wS, hS, (b) => {
      b.tex('u_in', ping);
      b.f('u_perpStep', (px * 1.25) / wS, (py * 1.25) / hS);
      b.f('u_color', col[0], col[1], col[2]);
    });

    kit.freeTex(ping);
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
