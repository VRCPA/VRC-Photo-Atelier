/** Composite premultiplied blur layers without consuming another develop-pass sampler. */
export const FS_MASK_BLUR_COMPOSITE = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_previous, u_blur, u_coverage;
uniform float u_amount;
uniform int u_inverse;
out vec4 o;
void main() {
  vec4 previous = texture(u_previous, v_uv);
  vec4 blur = texture(u_blur, v_uv);
  float mask = texture(u_coverage, v_uv).r;
  if (u_inverse == 1) mask = 1.0 - mask;
  float weight = clamp(mask * u_amount, 0.0, 1.0) * smoothstep(0.0, 0.25, blur.a);
  vec3 color = blur.rgb / max(blur.a, 0.00001);
  o = vec4(color * weight, weight) + previous * (1.0 - weight);
}
`;

export function localBlurValue(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}
