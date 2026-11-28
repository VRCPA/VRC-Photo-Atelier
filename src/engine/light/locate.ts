import type { DevelopParams } from '../../types/editor';
import { removeLensDistortion, sourceToOutput } from '../geometry';
import type { GpuKit } from './types';

const FS_LOCATE_LUMA = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform sampler2D u_sky;
uniform sampler2D u_subject;
uniform int u_hasSky;
uniform int u_hasSubject;
uniform float u_scale;
out vec4 o;
void main() {
  vec3 c = textureLod(u_src, v_uv, 0.0).rgb;
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (u_hasSky == 1) y *= mix(1.0, 2.0, textureLod(u_sky, v_uv, 0.0).r);
  if (u_hasSubject == 1) y *= mix(1.0, 0.2, textureLod(u_subject, v_uv, 0.0).r);
  o = vec4(y * u_scale, 0.0, 0.0, 1.0);
}
`;

/**
 * 在亮度网格中查找最亮光源（返回归一化坐标 0..1，y 轴向下）。
 * 取亮度 ≥ 99.5 百分位（且接近峰值）的像素做加权质心；
 * 若最亮区域亮度 < 0.6（线性）或高亮面积 > 25%（整体过曝/均匀），返回 null。
 */
export function findBrightest(grid: Float32Array, w: number, h: number): { x: number; y: number } | null {
  const n = w * h;
  if (w <= 0 || h <= 0 || n <= 0 || grid.length < n) return null;

  let maxVal = -Infinity;
  const sorted = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = Number.isFinite(grid[i]) ? grid[i] : 0;
    sorted[i] = v;
    if (v > maxVal) maxVal = v;
  }
  if (maxVal < 0.6) return null;

  const broadThr = Math.max(0.6, maxVal * 0.85);
  let broadCount = 0;
  for (let i = 0; i < n; i++) {
    if (sorted[i] >= broadThr) broadCount++;
  }
  if (broadCount > n * 0.25) return null;

  sorted.sort();
  const p995 = sorted[Math.min(n - 1, Math.floor(0.995 * (n - 1)))];
  const thr = Math.max(p995, broadThr);

  let sx = 0;
  let sy = 0;
  let wSum = 0;
  let count = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = grid[row + x];
      if (Number.isFinite(v) && v >= thr) {
        sx += ((x + 0.5) / w) * v;
        sy += ((y + 0.5) / h) * v;
        wSum += v;
        count++;
      }
    }
  }
  if (count === 0 || count > n * 0.25 || wSum / count < 0.6) return null;
  return { x: sx / wSum, y: sy / wSum };
}

/** 从原图下采样并按天空/主体权重读回亮度网格，求最亮光源并换算到输出 UV（钳到 [-0.1, 1.1]） */
export function locateLightSource(
  kit: GpuKit,
  params: DevelopParams,
  ignoreCrop = false,
): { x: number; y: number } | null {
  const gl = kit.gl;
  const down = kit.downsampleSource(96);
  const sky = kit.aiMask('sky');
  const subject = kit.aiMask('subject');
  const prog = kit.program('lightLocateLuma', FS_LOCATE_LUMA);
  const { w, h } = down;
  const grid = new Float32Array(w * h);

  const runReadback = (kind: 'rgba16f' | 'rgba8', scale: number): boolean => {
    const target = kit.makeTex(w, h, kind);
    try {
      kit.pass(prog, [target], w, h, (b) => {
        b.tex('u_src', down);
        b.tex('u_sky', sky?.tex ?? down);
        b.tex('u_subject', subject?.tex ?? down);
        b.i('u_hasSky', sky ? 1 : 0);
        b.i('u_hasSubject', subject ? 1 : 0);
        b.f('u_scale', scale);
      });
      // Drain any prior GL error before checking readPixels support.
      while (gl.getError() !== gl.NO_ERROR) {}
      if (kind === 'rgba16f') {
        const rgba = new Float32Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, rgba);
        if (gl.getError() !== gl.NO_ERROR) return false;
        for (let i = 0; i < w * h; i++) grid[i] = rgba[i * 4];
        return true;
      }
      const rgba = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      if (gl.getError() !== gl.NO_ERROR) return false;
      const inv = 1 / (255 * scale);
      for (let i = 0; i < w * h; i++) grid[i] = rgba[i * 4] * inv;
      return true;
    } finally {
      kit.freeTex(target);
    }
  };

  try {
    const ok = runReadback('rgba16f', 1) || runReadback('rgba8', 0.5);
    if (!ok) return null;
  } finally {
    kit.freeTex(down);
  }

  const srcPt = findBrightest(grid, w, h);
  if (!srcPt) return null;
  const unwarped = removeLensDistortion(srcPt, kit.imageW, kit.imageH, params.lensDistortion);
  if (!unwarped) return null;
  const outPt = sourceToOutput(unwarped, kit.imageW, kit.imageH, params.crop, ignoreCrop);
  return {
    x: Math.max(-0.1, Math.min(1.1, outPt.x)),
    y: Math.max(-0.1, Math.min(1.1, outPt.y)),
  };
}
