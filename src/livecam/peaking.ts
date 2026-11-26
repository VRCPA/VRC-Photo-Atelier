/**
 * 峰值对焦（本地）：定时把推流画布缩小采样，用 Sobel 梯度找出高频细节最多的位置并着色。
 * VL2 的景深模糊让失焦区域缺少细节，所以高梯度区域≈合焦区域。只画在预览上。
 */

/** 计算峰值遮罩：返回每个像素是否属于前 topPercent 的强边缘（0/1） */
export function peakingMask(rgba: Uint8ClampedArray, w: number, h: number, topPercent = 6): Uint8Array {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) lum[i] = 0.2126 * rgba[j] + 0.7152 * rgba[j + 1] + 0.0722 * rgba[j + 2];
  const mag = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1] + lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1];
      const gy = -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] + lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      const m = Math.min(255, Math.sqrt(gx * gx + gy * gy) / 4);
      mag[i] = m;
      hist[m | 0]++;
    }
  }
  // 阈值取前 topPercent 的梯度，且至少 24（避免平坦画面整片噪点）
  const want = (n * topPercent) / 100;
  let acc = 0;
  let threshold = 255;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= want) { threshold = v; break; }
  }
  threshold = Math.max(24, threshold);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = mag[i] >= threshold ? 1 : 0;
  return out;
}

/**
 * 从源画布采样并在目标画布上绘制峰值点。目标画布尺寸 = 采样尺寸，由 CSS 拉伸到画面大小。
 * 返回 false 表示源画布还没有内容。
 */
export function drawPeaking(source: HTMLCanvasElement, target: HTMLCanvasElement, sampleW: number, color: [number, number, number]): boolean {
  if (!source.width || !source.height) return false;
  const w = Math.max(32, Math.round(sampleW));
  const h = Math.max(18, Math.round((w * source.height) / source.width));
  if (target.width !== w || target.height !== h) {
    target.width = w;
    target.height = h;
  }
  const ctx = target.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const mask = peakingMask(img.data, w, h);
  const d = img.data;
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
    if (mask[i]) {
      d[j] = color[0]; d[j + 1] = color[1]; d[j + 2] = color[2]; d[j + 3] = 230;
    } else {
      d[j + 3] = 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return true;
}
