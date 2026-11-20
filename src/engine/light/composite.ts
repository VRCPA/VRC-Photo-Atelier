import { COMMON, GLSL_MAP_TO_SOURCE } from '../shaders';
import type { LightModule } from './types';

export function buildCompositeShader(modules: readonly LightModule[]): string {
  return `#version 300 es
${COMMON}
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_base;
uniform sampler2D u_subject;
uniform int u_hasSubject;
uniform vec2 u_light;     // 输出 UV
uniform vec2 u_lightSrc;  // 原图 UV
uniform int u_bypass;
uniform float u_split;
uniform int u_showClip;
uniform float u_seed;

${GLSL_MAP_TO_SOURCE}
${modules.map((m) => m.glsl).join('\n')}

void main() {
  vec4 baseSample = textureLod(u_base, v_uv, 0.0);
  vec2 ouv = u_view.xy + v_uv * u_view.zw;
  if (any(lessThan(ouv, vec2(0.0))) || any(greaterThan(ouv, vec2(1.0)))) {
    outColor = vec4(0.0);
    return;
  }
  if (u_bypass == 1 || (u_split >= 0.0 && ouv.x < u_split)) {
    outColor = baseSample;
    return;
  }
  vec2 suv = mapToSource(ouv);
  bool outside = any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)));
  if (outside) {
    outColor = baseSample;
    return;
  }
  float behind = u_hasSubject == 1 ? 1.0 - 0.85 * textureLod(u_subject, suv, 0.0).r : 1.0;
  vec3 lin = toLin(baseSample.rgb);
  vec3 add = lightRays(suv) * behind
           + lightStreaks(suv)
           + lightFlare(ouv)
           + lightLeak(ouv)
           + lightRim(suv);
  lin = 1.0 - (1.0 - clamp(lin, 0.0, 1.0)) * exp(-max(add, vec3(0.0)));
  vec3 per = clamp(toSrgb(lin), 0.0, 1.0);
  if (u_showClip == 1) {
    if (max(per.r, max(per.g, per.b)) >= 0.996) per = vec3(1.0, 0.1, 0.1);
    else if (min(per.r, min(per.g, per.b)) <= 0.004) per = vec3(0.1, 0.45, 1.0);
  }
  vec2 q = gl_FragCoord.xy + u_seed * 13.0;
  per += (hash12(q) + hash12(q + 71.3) - 1.0) / 255.0;
  outColor = vec4(per, 1.0);
}
`;
}
