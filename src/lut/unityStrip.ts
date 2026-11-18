import { LutData } from './types';

function clamp01(v: number): number {
  if (v <= 0 || Number.isNaN(v)) return 0;
  if (v >= 1) return 1;
  return v;
}

export function toUnityStrip(lut: LutData): {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
} {
  const n = lut.size;
  if (n !== 16 && n !== 32) {
    throw new Error('unity strip needs size 16 or 32');
  }

  const width = n * n;
  const height = n;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const src = lut.data;

  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      const py = n - 1 - g;
      for (let r = 0; r < n; r++) {
        const px = b * n + r;
        const srcIdx = ((b * n + g) * n + r) * 3;
        const dstIdx = (py * width + px) * 4;
        rgba[dstIdx] = Math.round(clamp01(src[srcIdx]) * 255);
        rgba[dstIdx + 1] = Math.round(clamp01(src[srcIdx + 1]) * 255);
        rgba[dstIdx + 2] = Math.round(clamp01(src[srcIdx + 2]) * 255);
        rgba[dstIdx + 3] = 255;
      }
    }
  }

  return { width, height, rgba };
}
