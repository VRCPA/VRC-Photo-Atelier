import type { Binder, CompositeFrame, GpuKit, GpuTex, LightModule, LightPlan } from './types';

const FS_RAYS_SOURCE = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_down;
uniform sampler2D u_sky;
uniform sampler2D u_subject;
uniform int u_hasSky;
uniform int u_hasSubject;
uniform float u_thr;
out vec4 o;

void main() {
  vec3 c = max(textureLod(u_down, v_uv, 0.0).rgb, vec3(0.0));
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 tint = y > 1e-4 ? min(c / y, vec3(3.0)) : vec3(1.0);
  // 高光发光：超出阈值的部分保留原色（归一化色相避免二次衰减过暗）
  vec3 s = max(0.0, y - u_thr) * mix(c, tint * max(y, 0.5), 0.5);
  if (u_hasSky == 1) {
    float sky = textureLod(u_sky, v_uv, 0.0).r;
    vec3 skyCol = max(c, vec3(0.18));
    s += sky * 0.6 * skyCol;
  }
  if (u_hasSubject == 1) {
    float subj = textureLod(u_subject, v_uv, 0.0).r;
    s *= (1.0 - subj);
  }
  o = vec4(max(s, vec3(0.0)), 1.0);
}
`;

const FS_RAYS_RADIAL = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_in;
uniform vec2 u_lightSrc;
uniform float u_stride;
uniform float u_decay;
uniform float u_maxSpan;
uniform int u_jitter;
out vec4 o;

float raysHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 toLight = u_lightSrc - v_uv;
  float dist = length(toLight);
  float span = min(dist, u_maxSpan);
  // 3 遍 × 16 采样、步长每遍 ×4（1, 4, 16），总覆盖 ~316 个基步长
  vec2 baseStep = dist > 1e-5 ? (toLight / dist) * (span / 316.0) : vec2(0.0);
  vec2 stepVec = baseStep * u_stride;
  float jit = u_jitter == 1 ? raysHash12(gl_FragCoord.xy) : 0.0;

  vec3 acc = vec3(0.0);
  float wSum = 0.0;
  float w = 1.0;
  for (int i = 0; i < 16; i++) {
    vec2 uv = v_uv + stepVec * (float(i) + jit);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      acc += textureLod(u_in, uv, 0.0).rgb * w;
      wSum += w;
    }
    w *= u_decay;
  }
  o = vec4(acc / max(wSum, 1e-5), 1.0);
}
`;

const RAYS_GLSL = /* glsl */ `
uniform sampler2D u_raysTex;
uniform float u_raysAmount;

vec3 lightRays(vec2 suv) {
  if (u_raysAmount <= 0.0) return vec3(0.0);
  return textureLod(u_raysTex, suv, 0.0).rgb * (u_raysAmount * 1.45);
}
`;

class RaysModule implements LightModule {
  readonly glsl = RAYS_GLSL;
  private srcMap: GpuTex | null = null;
  private ping: GpuTex | null = null;
  private pong: GpuTex | null = null;
  private srcKey = '';
  private blurKey = '';

  prepare(kit: GpuKit, plan: LightPlan): boolean {
    const rays = plan.rays;
    if (!rays) {
      if (this.srcMap || this.ping || this.pong) this.reset(kit);
      return false;
    }

    const sky = kit.aiMask('sky');
    const subject = kit.aiMask('subject');
    const thr = 0.35 + rays.threshold * 0.6;
    const nextSrcKey = `${kit.source.id}|${Math.round(rays.threshold * 200)}|${sky?.version ?? -1}:${sky?.tex.id ?? 0}|${subject?.version ?? -1}:${subject?.tex.id ?? 0}`;

    // 步骤 1：构建并缓存光源图 S（key 不含光源位置，拖动光源时跳过）
    if (!this.srcMap || this.srcKey !== nextSrcKey) {
      const down = kit.downsampleSource(768);
      const { w, h } = down;
      if (!this.srcMap || this.srcMap.w !== w || this.srcMap.h !== h) {
        kit.freeTex(this.srcMap);
        kit.freeTex(this.ping);
        kit.freeTex(this.pong);
        this.srcMap = kit.makeTex(w, h, 'rgba16f');
        this.ping = kit.makeTex(w, h, 'rgba16f');
        this.pong = kit.makeTex(w, h, 'rgba16f');
      }
      const pSrc = kit.program('lightRaysSource', FS_RAYS_SOURCE);
      kit.pass(pSrc, [this.srcMap], w, h, (b) => {
        b.tex('u_down', down);
        b.tex('u_sky', sky?.tex ?? down);
        b.tex('u_subject', subject?.tex ?? down);
        b.i('u_hasSky', sky ? 1 : 0);
        b.i('u_hasSubject', subject ? 1 : 0);
        b.f('u_thr', thr);
      });
      kit.freeTex(down);
      this.srcKey = nextSrcKey;
      this.blurKey = '';
    }

    // 步骤 2：3 遍径向模糊（16 采样 × 步长 1 / 4 / 16）
    const qx = Math.round(plan.lightSrc.x * 2048);
    const qy = Math.round(plan.lightSrc.y * 2048);
    const nextBlurKey = `${this.srcKey}|${qx}|${qy}|${Math.round(rays.length * 200)}`;
    if (this.blurKey === nextBlurKey && this.pong) return true;

    const { w, h } = this.srcMap;
    const pRad = kit.program('lightRaysRadial', FS_RAYS_RADIAL);
    const maxSpan = 0.28 + rays.length * 0.67;
    const decayBase = 0.962 + rays.length * 0.034; // 0.962 .. 0.996

    const runPass = (inp: GpuTex, out: GpuTex, stride: number, jitter: boolean) => {
      const passDecay = Math.pow(decayBase, stride);
      kit.pass(pRad, [out], w, h, (b) => {
        b.tex('u_in', inp);
        b.f('u_lightSrc', plan.lightSrc.x, plan.lightSrc.y);
        b.f('u_stride', stride);
        b.f('u_decay', passDecay);
        b.f('u_maxSpan', maxSpan);
        b.i('u_jitter', jitter ? 1 : 0);
      });
    };

    runPass(this.srcMap, this.ping!, 1, true);
    runPass(this.ping!, this.pong!, 4, false);
    runPass(this.pong!, this.ping!, 16, false);
    // 交换引用使最终结果固定落在 this.pong
    const tmp = this.pong!;
    this.pong = this.ping!;
    this.ping = tmp;
    this.blurKey = nextBlurKey;
    return true;
  }

  bind(b: Binder, plan: LightPlan, frame: CompositeFrame): void {
    const rays = frame.enabled ? plan.rays : null;
    if (!rays || !this.pong) {
      b.f('u_raysAmount', 0);
      return;
    }
    b.tex('u_raysTex', this.pong);
    b.f('u_raysAmount', rays.amount);
  }

  reset(kit: GpuKit): void {
    kit.freeTex(this.srcMap);
    kit.freeTex(this.ping);
    kit.freeTex(this.pong);
    this.srcMap = null;
    this.ping = null;
    this.pong = null;
    this.srcKey = '';
    this.blurKey = '';
  }
}

export function createRaysModule(): LightModule {
  return new RaysModule();
}
