import { ensureModels, modelInstalled, requireMask } from './optionalModels';
import { vrcpa } from '../workspace/bridge';
/**
 * AI 蒙版服务（选择主体 / 天空 / 背景 / 人物 / 风景）
 *  - 主体/背景：BRIA RMBG-1.4（1024² 显著目标抠图，发丝级 alpha）
 *  - 天空/风景：SegFormer-B0 ADE20K（150 类语义分割 → 天空/植被/水体/山地/建筑/地面）
 *  - 人物部件：MediaPipe Selfie Multiclass（头发/面部皮肤/身体皮肤/衣服）
 *             + Face Landmarker 478 点（眼白/虹膜/眉毛/嘴唇/牙齿，及瘦脸液化）
 * MediaPipe 随包提供；可选 ONNX 模型从用户数据目录读取，仅在确认下载并校验后可用。
 */
import type { AiMaskKind } from '../types/editor';
import type { FaceGeometry, RawMask } from '../engine/WebGLEngine';
import { t } from '../i18n';
import { getSettings, subscribeSettings } from '../settings/settings';
import { webGpuAvailable } from './gpuSupport';

/* --------------------------- ORT worker RPC --------------------------- */

/** 推理后端：CPU（多线程 WASM）或 GPU 加速（WebGPU），各用一个独立 worker */
type Backend = 'cpu' | 'gpu';

/**
 * 开启 GPU 加速后用 GPU 的模型。实测（RTX 4080 SUPER，WebGPU，onnxruntime-web 1.22）：
 *  - subject（RMBG-1.4 FP32）：CPU ≈1700ms → GPU ≈60ms，输出与 CPU 一致（最大差 1e-5）
 *  - scene / faceparse（INT8 量化）：GPU 反而慢 2~3 倍，且 scene 输出完全错误 → 保持 CPU
 * 隐私遮挡检测（censor / rating）始终用 CPU：它按分数阈值判断，结果不应随显卡变化。
 * 新增或更换模型时，先对比 CPU / GPU 的速度和输出再加入这里。
 */
const GPU_MODELS = new Set(['subject']);

interface PendingReq {
  resolve: (v: { data: Float32Array; dims: number[] }) => void;
  reject: (e: Error) => void;
  model: string;
  input: Float32Array; // 保留副本以便崩溃后重试
  dims: number[];
  retries: number;
}

interface WorkerSlot {
  backend: Backend;
  worker: Worker | null;
  pending: Map<number, PendingReq>;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const slots: Record<Backend, WorkerSlot> = {
  cpu: { backend: 'cpu', worker: null, pending: new Map(), idleTimer: null },
  gpu: { backend: 'gpu', worker: null, pending: new Map(), idleTimer: null },
};
let rpcId = 1;
/** CPU worker 崩溃次数：第一次崩溃后改用单线程 WASM（内存占用更低、兼容性更好） */
let crashCount = 0;
/** GPU 推理出错的模型：改用 CPU，直到用户重新开启 GPU 加速或重启软件 */
const gpuFailed = new Set<string>();
/** GPU worker 崩溃过（驱动问题、显存不足等）：所有模型改用 CPU，条件同上 */
let gpuBroken = false;

/**
 * 闲置回收：onnxruntime 的 WASM 堆只增不减（release() 不会把内存还给系统），
 * 加载主体模型后会常驻约 700MB。AI 闲置一段时间后直接结束 worker 归还内存（GPU worker 同时归还显存），
 * 下次推理时再懒加载。已算出的蒙版缓存在主线程，不受影响。
 */
const WORKER_IDLE_MS = 60 * 1000;

function cancelIdleRelease(slot: WorkerSlot) {
  if (slot.idleTimer) clearTimeout(slot.idleTimer);
  slot.idleTimer = null;
}

function releaseIfIdle(slot: WorkerSlot) {
  cancelIdleRelease(slot);
  if (!slot.worker || slot.pending.size > 0) return;
  slot.worker.terminate();
  slot.worker = null;
}

function scheduleIdleRelease(slot: WorkerSlot) {
  cancelIdleRelease(slot);
  // 已关闭 GPU 加速：GPU worker 用完立即结束，归还显存
  const delay = slot.backend === 'gpu' && !getSettings().aiGpu ? 0 : WORKER_IDLE_MS;
  slot.idleTimer = setTimeout(() => releaseIfIdle(slot), delay);
}

let gpuSetting = getSettings().aiGpu;
subscribeSettings(() => {
  const on = getSettings().aiGpu;
  if (on === gpuSetting) return;
  gpuSetting = on;
  if (on) {
    // 用户重新开启：再给 GPU 一次机会
    gpuBroken = false;
    gpuFailed.clear();
  } else {
    // 关闭：空闲的 GPU worker 立即结束；正在推理的完成后结束
    releaseIfIdle(slots.gpu);
  }
});

function describeCrash(e: ErrorEvent | Event): string {
  const ee = e as ErrorEvent;
  if (ee.message) return t('err.aiWorker', { msg: `${ee.message}${ee.filename ? ` (${ee.filename}:${ee.lineno})` : ''}` });
  return t('err.aiCrashed');
}

function createWorker(backend: Backend): Worker {
  return backend === 'gpu'
    ? new Worker(new URL('./ortWorkerGpu.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('./ortWorker.ts', import.meta.url), { type: 'module' });
}

function getWorker(slot: WorkerSlot): Worker {
  if (slot.worker) return slot.worker;
  const w = createWorker(slot.backend);
  slot.worker = w;
  w.onmessage = (e) => {
    const { id, data, dims, error, code, ms } = e.data;
    const p = slot.pending.get(id);
    if (!p) return;
    slot.pending.delete(id);
    if (error && slot.backend === 'gpu') {
      // GPU 出错：该模型以后改用 CPU，并立即用 CPU 重试（模型文件本身有问题时 CPU 会给出正确的提示）
      console.warn(`[AI] GPU 加速失败，改用 CPU 重试：${p.model}`, error);
      gpuFailed.add(p.model);
      send(p.model, p.input, p.dims, p.retries, 'cpu').then(p.resolve, p.reject);
    } else if (error) {
      p.reject(new Error(code === 'model-load' ? t('err.modelLoad', { model: p.model, msg: error }) : error));
    } else {
      if (ms) {
        const load = ms.load >= 1 ? ` (load ${Math.round(ms.load)}ms)` : '';
        console.info(`[AI] ${p.model} · ${slot.backend.toUpperCase()} · ${Math.round(ms.run)}ms${load}`);
      }
      p.resolve({ data, dims });
    }
    if (slot.pending.size === 0) scheduleIdleRelease(slot);
  };
  const onCrash = (e: Event) => {
    e.preventDefault?.();
    if (slot.worker !== w) return;
    console.error(`[AI worker crash] ${slot.backend}`, e);
    w.terminate();
    slot.worker = null;
    const reqs = [...slot.pending.values()];
    slot.pending.clear();
    if (slot.backend === 'gpu') {
      gpuBroken = true;
      console.warn('[AI] GPU 加速 worker 崩溃，改用 CPU');
      for (const r of reqs) send(r.model, r.input, r.dims, r.retries, 'cpu').then(r.resolve, r.reject);
      return;
    }
    crashCount++;
    for (const r of reqs) {
      if (r.retries < 1) {
        console.warn(`AI worker 崩溃，改用单线程模式重试 ${r.model}`);
        send(r.model, r.input, r.dims, r.retries + 1, 'cpu').then(r.resolve, r.reject);
      } else {
        r.reject(new Error(describeCrash(e)));
      }
    }
  };
  w.onerror = onCrash;
  w.onmessageerror = onCrash;
  return w;
}

function send(model: string, input: Float32Array, dims: number[], retries: number, backend: Backend) {
  return new Promise<{ data: Float32Array; dims: number[] }>((resolve, reject) => {
    const slot = slots[backend];
    cancelIdleRelease(slot);
    const id = rpcId++;
    slot.pending.set(id, { resolve, reject, model, input, dims, retries });
    // 传副本给 worker（原数组保留用于崩溃重试）
    const copy = input.slice();
    getWorker(slot).postMessage({ id, model, desktop: !!vrcpa, input: copy, dims, threads: crashCount === 0 }, [copy.buffer]);
  });
}

/** 开启 GPU 加速且显卡支持时，GPU_MODELS 中的模型用 GPU；其余情况用 CPU */
async function pickBackend(model: string): Promise<Backend> {
  if (!getSettings().aiGpu || !GPU_MODELS.has(model) || gpuBroken || gpuFailed.has(model)) return 'cpu';
  return (await webGpuAvailable()) ? 'gpu' : 'cpu';
}

async function infer(model: string, input: Float32Array, dims: number[]) {
  if (!modelInstalled(model)) throw new Error(t('extra.unavailable'));
  return send(model, input, dims, 0, await pickBackend(model));
}

/** 供隐私遮挡使用：模型 id 与可选模型组 id 不同（censor / rating 都属于 aicheck）；始终用 CPU */
export function runModel(model: 'censor' | 'rating', group: 'aicheck', input: Float32Array, dims: number[]) {
  if (!modelInstalled(group)) return Promise.reject(new Error(t('extra.unavailable')));
  return send(model, input, dims, 0, 'cpu');
}

/* ----------------------------- 工具函数 ----------------------------- */

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function fitSize(w: number, h: number, longEdge: number) {
  const s = Math.min(1, longEdge / Math.max(w, h));
  return { w: Math.max(8, Math.round(w * s)), h: Math.max(8, Math.round(h * s)) };
}

/** 把任意分辨率的灰度 (0..1 float 或 0..255) 平滑缩放到目标尺寸 */
function resizeGray(src: Float32Array | Uint8Array, sw: number, sh: number, dw: number, dh: number, isFloat: boolean): Uint8Array {
  const c = makeCanvas(sw, sh);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(sw, sh);
  for (let i = 0; i < sw * sh; i++) {
    const v = isFloat ? Math.max(0, Math.min(255, Math.round((src[i] as number) * 255))) : (src[i] as number);
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const d = makeCanvas(dw, dh);
  const dctx = d.getContext('2d', { willReadFrequently: true })!;
  dctx.imageSmoothingEnabled = true;
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(c, 0, 0, dw, dh);
  const out = dctx.getImageData(0, 0, dw, dh).data;
  const r = new Uint8Array(dw * dh);
  for (let i = 0; i < dw * dh; i++) r[i] = out[i * 4];
  return r;
}

function canvasToTensor(src: CanvasImageSource, size: number, mean: number[], std: number[]) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, size, size);
  const px = ctx.getImageData(0, 0, size, size).data;
  const n = size * size;
  const t = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    t[i] = (px[i * 4] / 255 - mean[0]) / std[0];
    t[n + i] = (px[i * 4 + 1] / 255 - mean[1]) / std[1];
    t[2 * n + i] = (px[i * 4 + 2] / 255 - mean[2]) / std[2];
  }
  return t;
}

const MASK_EDGE = 2048;

/* ------------------------------ 主体识别 ------------------------------ */

async function runSubject(src: HTMLCanvasElement): Promise<RawMask> {
  const S = 1024;
  const input = canvasToTensor(src, S, [0.5, 0.5, 0.5], [1, 1, 1]);
  const { data } = await infer('subject', input, [1, 3, S, S]);
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < data.length; i++) {
    if (data[i] < mn) mn = data[i];
    if (data[i] > mx) mx = data[i];
  }
  const range = Math.max(1e-6, mx - mn);
  const f = new Float32Array(S * S);
  for (let i = 0; i < f.length; i++) f[i] = (data[i] - mn) / range;
  const { w, h } = fitSize(src.width, src.height, MASK_EDGE);
  return { data: resizeGray(f, S, S, w, h, true), width: w, height: h };
}

/* ------------------------------ 场景解析 ------------------------------ */

const SCENE_GROUPS: Record<string, number[]> = {
  sky: [2],
  vegetation: [4, 9, 17, 66, 72, 29],
  water: [21, 26, 60, 109, 113, 128],
  mountain: [16, 68, 34],
  architecture: [1, 25, 48, 84, 61, 42, 79, 0, 32, 38],
  ground: [3, 6, 11, 13, 46, 52, 91, 94, 53, 59],
};

async function runScene(src: HTMLCanvasElement): Promise<Record<string, RawMask>> {
  const S = 512;
  const input = canvasToTensor(src, S, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const { data, dims } = await infer('scene', input, [1, 3, S, S]);
  const C = dims[1];
  const H = dims[2];
  const W = dims[3];
  const n = H * W;
  const groups = Object.entries(SCENE_GROUPS);
  const probs = groups.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    let mx = -Infinity;
    for (let c = 0; c < C; c++) mx = Math.max(mx, data[c * n + i]);
    let sum = 0;
    for (let c = 0; c < C; c++) sum += Math.exp(data[c * n + i] - mx);
    groups.forEach(([, cls], gi) => {
      let p = 0;
      for (const c of cls) p += Math.exp(data[c * n + i] - mx);
      probs[gi][i] = p / sum;
    });
  }
  const { w, h } = fitSize(src.width, src.height, MASK_EDGE);
  const out: Record<string, RawMask> = {};
  groups.forEach(([name], gi) => {
    // 概率 → 稍微提升对比，减少灰色过渡
    const pr = probs[gi];
    for (let i = 0; i < n; i++) {
      const v = pr[i];
      pr[i] = Math.min(1, Math.max(0, (v - 0.25) / 0.5));
    }
    out[name] = { data: resizeGray(pr, W, H, w, h, true), width: w, height: h };
  });
  return out;
}

/* ------------------------------ 人物解析 ------------------------------ */

type Vision = typeof import('@mediapipe/tasks-vision');
let visionMod: Promise<Vision> | null = null;
let segmenterP: Promise<any> | null = null;
let landmarkerP: Promise<any> | null = null;

function loadVision() {
  if (!visionMod) visionMod = import('@mediapipe/tasks-vision');
  return visionMod;
}

async function getSegmenter() {
  if (!segmenterP) {
    segmenterP = (async () => {
      const v = await loadVision();
      const fileset = await v.FilesetResolver.forVisionTasks('/mediapipe/wasm');
      return v.ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/models/selfie_multiclass_256x256.tflite', delegate: 'CPU' },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    })();
    segmenterP.catch(() => (segmenterP = null));
  }
  return segmenterP;
}

async function getLandmarker() {
  if (!landmarkerP) {
    landmarkerP = (async () => {
      const v = await loadVision();
      const fileset = await v.FilesetResolver.forVisionTasks('/mediapipe/wasm');
      return v.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate: 'CPU' },
        runningMode: 'IMAGE',
        numFaces: 6,
        minFaceDetectionConfidence: 0.4,
        minFacePresenceConfidence: 0.4,
      });
    })();
    landmarkerP.catch(() => (landmarkerP = null));
  }
  return landmarkerP;
}

// 0 背景 1 头发 2 身体皮肤 3 面部皮肤 4 衣服 5 配饰
async function segmentMulticlass(canvas: HTMLCanvasElement): Promise<{ masks: Float32Array[]; w: number; h: number }> {
  const seg = await getSegmenter();
  const res = seg.segment(canvas);
  const cms = res.confidenceMasks ?? [];
  const w = cms[0]?.width ?? canvas.width;
  const h = cms[0]?.height ?? canvas.height;
  const masks = cms.map((m: any) => new Float32Array(m.getAsFloat32Array()));
  res.close?.();
  return { masks, w, h };
}

// 人脸关键点（仅用于虹膜圆与瘦脸；部件分割改由人脸解析模型完成）
const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];

export interface PeopleResult {
  masks: Partial<Record<AiMaskKind, RawMask>>;
  faces: FaceGeometry[];
  personFound: boolean;
}

/* ---------- Float32 灰度图工具（借助 canvas 做高质量缩放/模糊） ---------- */

function grayCanvas(f: Float32Array, w: number, h: number) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = Math.max(0, Math.min(255, Math.round(f[i] * 255)));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function readGray(c: HTMLCanvasElement): Float32Array {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  const f = new Float32Array(c.width * c.height);
  for (let i = 0; i < f.length; i++) f[i] = d[i * 4] / 255;
  return f;
}

function resizeF(f: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (sw === dw && sh === dh) return f;
  const u8 = resizeGray(f, sw, sh, dw, dh, true);
  const out = new Float32Array(dw * dh);
  for (let i = 0; i < out.length; i++) out[i] = u8[i] / 255;
  return out;
}

function blurF(f: Float32Array, w: number, h: number, px: number): Float32Array {
  if (px < 0.5) return f;
  const src = grayCanvas(f, w, h);
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.filter = `blur(${px.toFixed(1)}px)`;
  ctx.drawImage(src, 0, 0);
  return readGray(c);
}

/* ---------- 人脸解析（SegFormer-B5 · CelebAMask-HQ 19 类） ---------- */
// 0 背景 1 皮肤 2 鼻 3 眼镜 4 左眼 5 右眼 6 左眉 7 右眉 8 左耳 9 右耳 10 口腔 11 上唇 12 下唇
// 13 头发 14 帽子 15 耳环 16 项链 17 脖子 18 衣服
const FP = { skin: [1, 2, 8, 9], glasses: [3], eyes: [4, 5], brows: [6, 7], mouth: [10], lips: [11, 12], hair: [13], neck: [17], cloth: [18] };

interface FaceParse {
  x0: number;
  y0: number;
  size: number;
  maps: Record<keyof typeof FP, Float32Array>; // size×size
}

async function parseFace(src: HTMLCanvasElement, w: number, h: number, face: FaceGeometry): Promise<FaceParse | null> {
  let minX = 1,
    minY = 1,
    maxX = 0,
    maxY = 0;
  for (const p of face.landmarks) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const fw = (maxX - minX) * w;
  const fh = (maxY - minY) * h;
  if (fw < 24 || fh < 24) return null;
  // 方形裁切：脸部 ×2，包含头发与脖子（与 CelebAMask-HQ 训练分布一致）
  const size = Math.round(Math.max(fw, fh) * 2.0);
  const cx = ((minX + maxX) / 2) * w;
  const cy = ((minY + maxY) / 2) * h + fh * 0.08;
  const x0 = Math.round(cx - size / 2);
  const y0 = Math.round(cy - size / 2);
  const S = 512;
  const crop = makeCanvas(S, S);
  const ctx = crop.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  ctx.imageSmoothingQuality = 'high';
  const sx = src.width / w;
  const sy = src.height / h;
  ctx.drawImage(src, x0 * sx, y0 * sy, size * sx, size * sy, 0, 0, S, S);
  const input = canvasToTensor(crop, S, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const { data, dims } = await infer('faceparse', input, [1, 3, S, S]);
  const C = dims[1];
  const G = dims[2];
  const n = G * dims[3];
  const groups = Object.entries(FP) as Array<[keyof typeof FP, number[]]>;
  const probs = groups.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    let mx = -Infinity;
    for (let c = 0; c < C; c++) mx = Math.max(mx, data[c * n + i]);
    let sum = 0;
    const e = new Float32Array(C);
    for (let c = 0; c < C; c++) {
      e[c] = Math.exp(data[c * n + i] - mx);
      sum += e[c];
    }
    groups.forEach(([, cls], gi) => {
      let p = 0;
      for (const c of cls) p += e[c];
      probs[gi][i] = p / sum;
    });
  }
  const maps = {} as Record<keyof typeof FP, Float32Array>;
  groups.forEach(([name], gi) => {
    maps[name] = resizeF(probs[gi], G, dims[3], size, size);
  });
  return { x0, y0, size, maps };
}

async function runPeople(src: HTMLCanvasElement, matteRaw: RawMask | null): Promise<PeopleResult> {
  const { w, h } = fitSize(src.width, src.height, MASK_EDGE);
  const n = w * h;
  const empty = (): Float32Array => new Float32Array(n);
  const acc = [empty(), empty(), empty(), empty(), empty(), empty()];

  // ---------- 1. MediaPipe 多类别（两遍：整图 + 人物区域放大） ----------
  const full = makeCanvas(w, h);
  const fctx = full.getContext('2d', { willReadFrequently: true })!;
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(src, 0, 0, w, h);
  const first = await segmentMulticlass(full);
  first.masks.forEach((m, ci) => {
    if (ci > 5) return;
    acc[ci] = resizeF(m, first.w, first.h, w, h);
  });
  let minX = w,
    minY = h,
    maxX = -1,
    maxY = -1,
    count = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (1 - acc[0][y * w + x] > 0.5) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  let personFound = count > n * 0.002;
  if (personFound) {
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw * bh < n * 0.55) {
      const side = Math.min(Math.max(w, h), Math.round(Math.max(bw, bh) * 1.3));
      const cw = Math.min(side, w);
      const ch = Math.min(side, h);
      const x0 = Math.round(Math.max(0, Math.min(w - cw, (minX + maxX) / 2 - side / 2)));
      const y0 = Math.round(Math.max(0, Math.min(h - ch, (minY + maxY) / 2 - side / 2)));
      const sx = src.width / w;
      const sy = src.height / h;
      const crop = makeCanvas(768, Math.max(8, Math.round((768 * ch) / cw)));
      crop.getContext('2d')!.drawImage(src, x0 * sx, y0 * sy, cw * sx, ch * sy, 0, 0, crop.width, crop.height);
      const second = await segmentMulticlass(crop);
      second.masks.forEach((m, ci) => {
        if (ci > 5) return;
        const r = resizeF(m, second.w, second.h, cw, ch);
        const dst = acc[ci];
        for (let y = 0; y < ch; y++)
          for (let x = 0; x < cw; x++) {
            const ex = Math.min(x, cw - 1 - x) / (cw * 0.06);
            const ey = Math.min(y, ch - 1 - y) / (ch * 0.06);
            const bl = Math.max(0, Math.min(1, Math.min(ex, ey)));
            const di = (y0 + y) * w + (x0 + x);
            dst[di] = dst[di] * (1 - bl) + r[y * cw + x] * bl;
          }
      });
    }
  }

  // ---------- 2. 人物轮廓 = 高分辨率主体抠图 (RMBG 1024²) ∩ 人物区域 ----------
  const mcPerson = empty();
  for (let i = 0; i < n; i++) mcPerson[i] = 1 - acc[0][i];
  let person = mcPerson;
  if (matteRaw && personFound) {
    const matte = resizeGray(matteRaw.data, matteRaw.width, matteRaw.height, w, h, false);
    // 人物区域放宽（模糊后阈值），只用来排除非人物的“主体”，边缘细节完全来自抠图
    const gate = blurF(mcPerson, w, h, Math.max(w, h) * 0.012);
    person = empty();
    let overlap = 0;
    for (let i = 0; i < n; i++) {
      const g = Math.min(1, Math.max(0, (gate[i] - 0.12) / 0.3));
      person[i] = (matte[i] / 255) * g;
      overlap += person[i];
    }
    // 抠图与人物几乎不重叠（RMBG 选中了别的主体）→ 回退
    if (overlap < count * 0.3) person = mcPerson;
  }

  // ---------- 3. 部件比例：模糊后的类别概率决定“属于哪一部件”，轮廓由 person 决定 ----------
  const bl = Math.max(1, Math.max(w, h) * 0.003);
  const pHair = blurF(acc[1], w, h, bl);
  const pBody = blurF(acc[2], w, h, bl);
  const pFace = blurF(acc[3], w, h, bl);
  const pCloth = blurF(acc[4], w, h, bl);
  const pOther = blurF(acc[5], w, h, bl);
  const hair = empty();
  const bodySkin = empty();
  let faceSkin = empty();
  const clothes = empty();
  for (let i = 0; i < n; i++) {
    const s = pHair[i] + pBody[i] + pFace[i] + pCloth[i] + pOther[i] + 1e-3;
    hair[i] = (person[i] * pHair[i]) / s;
    bodySkin[i] = (person[i] * pBody[i]) / s;
    faceSkin[i] = (person[i] * pFace[i]) / s;
    clothes[i] = (person[i] * pCloth[i]) / s;
  }

  // ---------- 4. 人脸关键点 ----------
  let faces: FaceGeometry[] = [];
  try {
    const lm = await getLandmarker();
    const fs = fitSize(src.width, src.height, 1600);
    const fc = makeCanvas(fs.w, fs.h);
    fc.getContext('2d')!.drawImage(src, 0, 0, fc.width, fc.height);
    const r = lm.detect(fc);
    faces = (r.faceLandmarks ?? []).map((pts: Array<{ x: number; y: number }>) => ({
      landmarks: pts.map((p) => ({ x: p.x, y: p.y })),
    }));
  } catch (e) {
    console.warn('Face landmarker failed', e);
  }

  // ---------- 5. 人脸解析：逐脸 512² 精细部件，羽化融合回整图 ----------
  const brows = empty();
  const eyes = empty();
  const lips = empty();
  const mouth = empty();
  const glasses = empty();
  if (faces.length && modelInstalled('faceparse')) faceSkin = empty();
  for (const f of faces.slice(0, 4)) {
    let fp: FaceParse | null = null;
    try {
      if (modelInstalled('faceparse')) fp = await parseFace(src, w, h, f);
    } catch (e) {
      console.warn('Face parsing failed', e);
    }
    if (!fp) continue;
    const { x0, y0, size, maps } = fp;
    const feather = size * 0.1;
    for (let y = 0; y < size; y++) {
      const gy = y0 + y;
      if (gy < 0 || gy >= h) continue;
      for (let x = 0; x < size; x++) {
        const gx = x0 + x;
        if (gx < 0 || gx >= w) continue;
        const i = gy * w + gx;
        const k = y * size + x;
        const win = Math.min(1, Math.min(x, size - 1 - x, y, size - 1 - y) / feather);
        const pv = person[i];
        // 面部皮肤：皮肤+鼻+耳，去掉眼镜框；轮廓与抠图相交
        faceSkin[i] = Math.max(faceSkin[i], maps.skin[k] * (1 - maps.glasses[k]) * Math.min(1, pv * 1.4) * win);
        brows[i] = Math.max(brows[i], maps.brows[k] * win);
        eyes[i] = Math.max(eyes[i], maps.eyes[k] * win);
        lips[i] = Math.max(lips[i], maps.lips[k] * win);
        mouth[i] = Math.max(mouth[i], maps.mouth[k] * win);
        glasses[i] = Math.max(glasses[i], maps.glasses[k] * win);
        // 头发 / 脖子 / 衣服：脸部附近用高精度结果替换
        hair[i] = hair[i] * (1 - win) + Math.min(pv, maps.hair[k] * 1.15) * win;
        const neck = Math.min(pv, maps.neck[k] * 1.15);
        bodySkin[i] = Math.max(bodySkin[i] * (1 - win * (maps.skin[k] + maps.hair[k])), neck * win);
        clothes[i] = clothes[i] * (1 - win) + Math.max(clothes[i], Math.min(pv, maps.cloth[k])) * win;
      }
    }
  }

  // ---------- 6. 虹膜（关键点圆 ∩ 眼睛） / 眼白 / 牙齿 ----------
  const iris = empty();
  if (faces.length) {
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    for (const f of faces) {
      for (const [ci, ring] of [
        [468, [469, 470, 471, 472]],
        [473, [474, 475, 476, 477]],
      ] as Array<[number, number[]]>) {
        const c0 = f.landmarks[ci];
        if (!c0) continue;
        let r = 0;
        ring.forEach((k) => {
          const p = f.landmarks[k];
          if (p) r += Math.hypot((p.x - c0.x) * w, (p.y - c0.y) * h);
        });
        r /= ring.length;
        ctx.beginPath();
        ctx.arc(c0.x * w, c0.y * h, r * 1.03, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const circ = blurF(readGray(c), w, h, 0.8);
    // 眼睛区域若解析失败，用关键点眼眶多边形兜底
    let eyeSum = 0;
    for (let i = 0; i < n; i++) eyeSum += eyes[i];
    if (eyeSum < 4) {
      const pc = makeCanvas(w, h);
      const px = pc.getContext('2d', { willReadFrequently: true })!;
      px.fillStyle = '#000';
      px.fillRect(0, 0, w, h);
      px.fillStyle = '#fff';
      for (const f of faces)
        for (const idx of [EYE_L, EYE_R]) {
          px.beginPath();
          idx.forEach((k, j) => {
            const p = f.landmarks[k];
            if (!p) return;
            if (j === 0) px.moveTo(p.x * w, p.y * h);
            else px.lineTo(p.x * w, p.y * h);
          });
          px.closePath();
          px.fill();
        }
      const poly = readGray(pc);
      for (let i = 0; i < n; i++) eyes[i] = poly[i];
    }
    for (let i = 0; i < n; i++) iris[i] = circ[i] * eyes[i];
  }
  const sclera = empty();
  const teeth = empty();
  const px = fctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < n; i++) {
    sclera[i] = Math.max(0, eyes[i] - iris[i]);
    if (mouth[i] > 0.01) {
      const r = px[i * 4] / 255;
      const g = px[i * 4 + 1] / 255;
      const b = px[i * 4 + 2] / 255;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = (mx - mn) / Math.max(mx, 1e-4);
      const light = (mx + mn) / 2;
      teeth[i] = mouth[i] * Math.min(1, Math.max(0, (light - 0.3) / 0.2)) * Math.min(1, Math.max(0, (0.55 - sat) / 0.25));
    }
  }

  const toRaw = (f: Float32Array): RawMask => {
    const u = new Uint8Array(n);
    for (let i = 0; i < n; i++) u[i] = Math.max(0, Math.min(255, Math.round(f[i] * 255)));
    return { data: u, width: w, height: h };
  };
  personFound = personFound || faces.length > 0;

  return {
    personFound,
    faces,
    masks: {
      person: toRaw(person),
      hair: toRaw(hair),
      bodySkin: toRaw(bodySkin),
      faceSkin: toRaw(faceSkin),
      clothes: toRaw(clothes),
      eyebrows: toRaw(brows),
      sclera: toRaw(sclera),
      iris: toRaw(iris),
      lips: toRaw(lips),
      teeth: toRaw(teeth),
    },
  };
}

/* ------------------------------ 缓存与调度 ------------------------------ */

const PEOPLE_KINDS: AiMaskKind[] = [
  'person',
  'hair',
  'bodySkin',
  'faceSkin',
  'clothes',
  'eyebrows',
  'sclera',
  'iris',
  'lips',
  'teeth',
];
const SCENE_KINDS: AiMaskKind[] = ['sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground'];

interface PhotoAiCache {
  subject?: Promise<RawMask>;
  scene?: Promise<Record<string, RawMask>>;
  people?: Promise<PeopleResult>;
}
const cache = new Map<string, PhotoAiCache>();

function snapshot(src: HTMLCanvasElement): HTMLCanvasElement {
  const { w, h } = fitSize(src.width, src.height, 2048);
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

function entry(photoId: string) {
  let e = cache.get(photoId);
  if (!e) {
    e = {};
    cache.set(photoId, e);
  }
  return e;
}

export function aiGroupOf(kind: AiMaskKind): 'subject' | 'scene' | 'people' {
  if (kind === 'subject' || kind === 'background') return 'subject';
  if (SCENE_KINDS.includes(kind)) return 'scene';
  return 'people';
}

export function isAiCached(photoId: string, kind: AiMaskKind) {
  const e = cache.get(photoId);
  if (!e) return false;
  const g = aiGroupOf(kind);
  return !!e[g];
}

export async function getPeople(photoId: string, src: HTMLCanvasElement): Promise<PeopleResult> {
  await ensureModels();
  const e = entry(photoId);
  if (!e.people) {
    const snap = snapshot(src);
    e.people = (async () => {
      // 先取高分辨率主体抠图（与“主体/背景”共用缓存）
      let matte: RawMask | null = null;
      try {
        if (modelInstalled('subject')) matte = await getAiMask(photoId, src, 'subject');
      } catch (err) {
        console.warn('subject matte failed, fallback to multiclass only', err);
      }
      return runPeople(snap, matte);
    })();
    e.people.catch(() => (e.people = undefined));
  }
  return e.people;
}

export async function getAiMask(photoId: string, src: HTMLCanvasElement, kind: AiMaskKind): Promise<RawMask | null> {
  await requireMask(kind);
  const e = entry(photoId);
  const g = aiGroupOf(kind);
  if (g === 'subject') {
    if (!e.subject) {
      e.subject = runSubject(snapshot(src));
      e.subject.catch(() => (e.subject = undefined));
    }
    const m = await e.subject;
    if (kind === 'background') {
      const inv = new Uint8Array(m.data.length);
      for (let i = 0; i < inv.length; i++) inv[i] = 255 - m.data[i];
      return { data: inv, width: m.width, height: m.height };
    }
    return m;
  }
  if (g === 'scene') {
    if (!e.scene) {
      e.scene = runScene(snapshot(src));
      e.scene.catch(() => (e.scene = undefined));
    }
    const all = await e.scene;
    return all[kind] ?? null;
  }
  const p = await getPeople(photoId, src);
  return p.masks[kind] ?? null;
}

export function clearAiCache(photoId?: string) {
  if (photoId) cache.delete(photoId);
  else {
    cache.clear();
    for (const slot of Object.values(slots)) slot.worker?.postMessage({ action: 'reset' });
  }
}

export { PEOPLE_KINDS, SCENE_KINDS };

window.addEventListener('vrcpa-models-changed', () => clearAiCache());
