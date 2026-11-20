import type { Binder, CompositeFrame, GpuKit, GpuTex, LightModule, LightPlan } from './types';

const EDGE_GAIN = 1.6;
const SPILL_GAIN = 0.5;
const FEATHER_MIN = 0.002;
const FEATHER_SPAN = 0.018;
const WIDTH_MIN = 0.003;
const WIDTH_SPAN = 0.03;

const RIM_GLSL = /* glsl */ `
uniform sampler2D u_rimSoft;
uniform float u_rimAmount;
uniform vec2 u_rimOffset;   // 原图 UV：朝光源方向一个「宽度」
uniform vec3 u_rimColor;    // 线性 RGB

vec3 lightRim(vec2 suv) {
  if (u_rimAmount <= 0.0 || u_hasSubject == 0) return vec3(0.0);
  float m = textureLod(u_subject, suv, 0.0).r;
  float a1 = textureLod(u_rimSoft, suv + u_rimOffset * 0.5, 0.0).r;
  float a2 = textureLod(u_rimSoft, suv + u_rimOffset, 0.0).r;
  float ahead = 0.5 * (a1 + a2);
  // 主体内、朝光一侧的边缘
  float edge = smoothstep(0.02, 0.9, m * clamp(1.0 - ahead, 0.0, 1.0));
  // 主体外的溢光：身后是主体、前方空旷
  float behind = textureLod(u_rimSoft, suv - u_rimOffset * 0.35, 0.0).r;
  float spill = (1.0 - m) * behind * clamp(1.0 - a2, 0.0, 1.0);
  return u_rimColor * u_rimAmount * (edge * EDGE_GAIN + spill * SPILL_GAIN);
}
`;

class RimModule implements LightModule {
  readonly glsl = RIM_GLSL
    .replace('EDGE_GAIN', EDGE_GAIN.toFixed(3))
    .replace('SPILL_GAIN', SPILL_GAIN.toFixed(3));
  private soft: GpuTex | null = null;
  private key = '';

  prepare(kit: GpuKit, plan: LightPlan): boolean {
    const rim = plan.rim;
    const subject = kit.aiMask('subject');
    if (!rim || !subject) return false;
    const long = Math.max(subject.tex.w, subject.tex.h);
    const sigma = Math.max(0.8, (FEATHER_MIN + rim.feather * FEATHER_SPAN) * long);
    const key = `${subject.version}|${subject.tex.id}|${sigma.toFixed(2)}`;
    if (this.soft && this.key === key) return true;
    kit.freeTex(this.soft);
    this.soft = kit.blur(subject.tex, sigma, 'r8');
    this.key = key;
    return true;
  }

  bind(b: Binder, plan: LightPlan, frame: CompositeFrame): void {
    const rim = plan.rim;
    if (!frame.enabled || !rim || !this.soft) {
      b.f('u_rimAmount', 0);
      return;
    }
    // 输出空间方向：0 = 右，π/2 = 上（输出 y 轴向下，所以取负）
    const ox = Math.cos(rim.angle);
    const oy = -Math.sin(rim.angle);
    const { ax, ay } = plan.orient;
    let sx = ox * ax[0] + oy * ay[0];
    let sy = ox * ax[1] + oy * ay[1];
    const len = Math.hypot(sx, sy) || 1;
    sx /= len;
    sy /= len;
    const widthPx = (WIDTH_MIN + rim.width * WIDTH_SPAN) * Math.max(frame.srcW, frame.srcH);
    b.tex('u_rimSoft', this.soft);
    b.f('u_rimAmount', rim.amount);
    b.f('u_rimOffset', (sx * widthPx) / frame.srcW, (sy * widthPx) / frame.srcH);
    b.f('u_rimColor', rim.color[0], rim.color[1], rim.color[2]);
  }

  reset(kit: GpuKit): void {
    kit.freeTex(this.soft);
    this.soft = null;
    this.key = '';
  }
}

export function createRimModule(): LightModule {
  return new RimModule();
}
