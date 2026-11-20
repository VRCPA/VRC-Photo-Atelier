import { refreshModels } from '../src/ai/optionalModels';
import { classifyRating, detectCensors } from '../src/ai/aiPrivacy/detect';
import { AIP_PARAMS, padBox } from '../src/ai/aiPrivacy/pure';
import type { CensorBox } from '../src/ai/aiPrivacy/types';

interface EvalFile {
  index: number;
  name: string;
}

interface EvalConfig {
  mode: keyof typeof AIP_PARAMS;
  files: EvalFile[];
}

interface EvalRow {
  name: string;
  width: number;
  height: number;
  boxCount: number;
  maxScore: number;
  r18Before: number;
  r18After: number;
  withheld: boolean;
  detectMs: number;
  ratingBeforeMs: number;
  ratingAfterMs: number;
}

const resultEl = document.querySelector('#result')!;

function fitDimensions(w: number, h: number, maxSide: number): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= maxSide) return { w, h };
  const s = maxSide / long;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** 53 合并前本地实现的平均色遮挡（与 todo-50 §4.3 规格一致） */
function redactWithMeanColor(
  src: ImageData,
  boxes: CensorBox[],
  pad: number,
  padMin: number,
): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  if (boxes.length === 0) return out;
  const { width: w, height: h, data: srcData } = src;
  const dstData = out.data;
  const aspect = w / h;

  for (const box of boxes) {
    // 1. 取外扩前区域的平均色
    const sx0 = Math.max(0, Math.floor(box.x * w));
    const sy0 = Math.max(0, Math.floor(box.y * h));
    const sx1 = Math.min(w, Math.max(sx0 + 1, Math.ceil((box.x + box.w) * w)));
    const sy1 = Math.min(h, Math.max(sy0 + 1, Math.ceil((box.y + box.h) * h)));
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let y = sy0; y < sy1; y++) {
      let off = (y * w + sx0) * 4;
      for (let x = sx0; x < sx1; x++, off += 4) {
        sr += srcData[off];
        sg += srcData[off + 1];
        sb += srcData[off + 2];
        cnt++;
      }
    }
    const mr = cnt > 0 ? Math.round(sr / cnt) : 128;
    const mg = cnt > 0 ? Math.round(sg / cnt) : 128;
    const mb = cnt > 0 ? Math.round(sb / cnt) : 128;

    // 2. 用外扩后矩形不透明纯色填充
    const padded = padBox(box, pad, padMin, aspect);
    const dx0 = Math.max(0, Math.floor(padded.x * w));
    const dy0 = Math.max(0, Math.floor(padded.y * h));
    const dx1 = Math.min(w, Math.ceil((padded.x + padded.w) * w));
    const dy1 = Math.min(h, Math.ceil((padded.y + padded.h) * h));
    for (let y = dy0; y < dy1; y++) {
      let off = (y * w + dx0) * 4;
      for (let x = dx0; x < dx1; x++, off += 4) {
        dstData[off] = mr;
        dstData[off + 1] = mg;
        dstData[off + 2] = mb;
        dstData[off + 3] = 255;
      }
    }
  }
  return out;
}

async function decodeAtMaxSide(blob: Blob, maxSide: number): Promise<ImageData> {
  const bmp = await createImageBitmap(blob);
  try {
    const { w, h } = fitDimensions(bmp.width, bmp.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  } finally {
    bmp.close();
  }
}

async function encodeThumbPng(img: ImageData, maxSide: number): Promise<ArrayBuffer> {
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.width;
  srcCanvas.height = img.height;
  srcCanvas.getContext('2d')!.putImageData(img, 0, 0);

  const { w, h } = fitDimensions(img.width, img.height, maxSide);
  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const ctx = dstCanvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, w, h);

  const blob = await new Promise<Blob>((resolve, reject) =>
    dstCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
  );
  return blob.arrayBuffer();
}

async function run() {
  await refreshModels();
  const cfg = (await (await fetch('/__eval/list')).json()) as EvalConfig;
  const params = AIP_PARAMS[cfg.mode];
  const rows: EvalRow[] = [];

  for (const file of cfg.files) {
    const resp = await fetch(`/__eval/img/${file.index}`);
    if (!resp.ok) throw new Error(`Failed to read ${file.name}: HTTP ${resp.status}`);
    const blob = await resp.blob();
    const img = await decodeAtMaxSide(blob, 1024);

    const tDetect0 = performance.now();
    const boxes = await detectCensors(img, params.detect);
    const detectMs = performance.now() - tDetect0;

    const tRateBefore0 = performance.now();
    const ratingBefore = await classifyRating(img);
    const ratingBeforeMs = performance.now() - tRateBefore0;

    const redacted = redactWithMeanColor(img, boxes, params.pad, params.padMin);
    let ratingAfter = ratingBefore;
    let ratingAfterMs = 0;
    if (boxes.length > 0) {
      const tRateAfter0 = performance.now();
      ratingAfter = await classifyRating(redacted);
      ratingAfterMs = performance.now() - tRateAfter0;
    }

    const thumbBuf = await encodeThumbPng(redacted, 512);
    await fetch(`/__eval/thumb/${file.index}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: thumbBuf,
    });

    const maxScore = boxes.reduce((m, b) => (b.score > m ? b.score : m), 0);
    rows.push({
      name: file.name,
      width: img.width,
      height: img.height,
      boxCount: boxes.length,
      maxScore,
      r18Before: ratingBefore.r18,
      r18After: ratingAfter.r18,
      withheld: ratingAfter.r18 >= params.r18 || (boxes.length > 0 && ratingBefore.r18 >= params.r18Pre),
      detectMs,
      ratingBeforeMs,
      ratingAfterMs,
    });
  }

  return { mode: cfg.mode, params, rows };
}

run()
  .then((value) => {
    resultEl.textContent = JSON.stringify(value);
  })
  .catch((err) => {
    resultEl.textContent = JSON.stringify({ error: String((err as Error)?.stack || err) });
  });
