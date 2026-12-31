import { ensureModels, modelInstalled, requireMask, activeSceneModel, activeFaceParseModel, modelPrefersGpu, modelsInSlot } from './optionalModels';
import { vrcpa } from '../platform/bridge';
import {
  buildFaceGeometryMasks,
  measureFaceBox,
  type CircleSpec,
  type FaceRasterOps,
  type OptionalFaceRefiner,
} from './faceGeometryMasks';
/**
 * AI 蒙版服务（选择主体 / 天空 / 背景 / 人物 / 风景）
 *  - 主体/背景：BRIA RMBG-1.4（1024² 显著目标抠图，发丝级 alpha）
 *  - 天空/风景：ADE20K 150 类语义分割（天空/植被/水体/山地/建筑/地面）
 *  - 人物部件：MediaPipe Selfie Multiclass（头发/面部皮肤/身体皮肤/衣服）
 *             + Face Landmarker 478 点几何蒙版（眼白/虹膜/眉毛/嘴唇/牙齿，及瘦脸液化）
 * MediaPipe 随包提供，人物与五官蒙版开箱即用；可选 ONNX 模型从用户数据目录读取，仅在确认下载并校验后可用。
 */
import type { AiMaskKind } from '../types/editor';
import type { FaceGeometry, RawMask } from '../engine/WebGLEngine';
import { t } from '../i18n';
import { getSettings, subscribeSettings } from '../settings/settings';
import { getMemoryProfile } from '../settings/memoryProfile';
import { adviseSceneModel } from './hardwareAdvisor';
import { getHardwareInfo, webGpuAvailable } from './gpuSupport';
import { createAiMaskCache, type AiCacheGroup } from './maskCache';
export { aiCacheKey } from './maskCache';

/* --------------------------- ORT worker RPC --------------------------- */

/** 推理后端：CPU（多线程 WASM）或 GPU 加速（WebGPU），各用一个独立 worker */
type Backend = 'cpu' | 'gpu';

interface PendingReq {
  done: Promise<void>;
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
  threads?: boolean;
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
const memoryProfile = () => getMemoryProfile(getSettings().lowMemoryMode);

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
  // WASM config is fixed for a worker's lifetime. Retire an old CPU heap once
  // its active requests finish, before accepting a different thread policy.
  if (slot.backend === 'cpu' && slot.threads !== (crashCount === 0 && !memoryProfile().aiForceSingleThread)) {
    releaseIfIdle(slot);
    return;
  }
  // 已关闭 GPU 加速：GPU worker 用完立即结束，归还显存
  const delay = slot.backend === 'gpu' && !getSettings().aiGpu ? 0 : memoryProfile().aiWorkerIdleMs;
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
    void vrcpa?.aiOrt?.reset('gpu').catch(() => {});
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

function getWorker(slot: WorkerSlot, threads: boolean): Worker {
  if (slot.worker) return slot.worker;
  const w = createWorker(slot.backend);
  slot.worker = w;
  slot.threads = threads;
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

const NATIVE_CRASH_RE = /worker-crash:|worker (closed|crashed|stopped|pipe|broken)/i;
const MODEL_LOAD_RE = /not installed|fetch|404|Failed to load|model-load/i;

async function sendViaNativeOrt(
  ort: NonNullable<NonNullable<typeof vrcpa>['aiOrt']>,
  model: string,
  input: Float32Array,
  dims: number[],
  retries: number,
  backend: Backend,
): Promise<{ data: Float32Array; dims: number[] }> {
  const threads = crashCount === 0 && !memoryProfile().aiForceSingleThread;
  try {
    const res = await ort.run({ model, input, dims, preferGpu: backend === 'gpu', threads });
    if (res.ms) {
      const load = res.ms.load >= 1 ? ` (load ${Math.round(res.ms.load)}ms)` : '';
      console.info(`[AI] ${model} · NATIVE-${backend.toUpperCase()} · ${Math.round(res.ms.run)}ms${load}`);
    }
    return { data: res.data, dims: res.dims };
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    const isCrash = NATIVE_CRASH_RE.test(msg);
    if (backend === 'gpu') {
      if (isCrash) {
        gpuBroken = true;
        console.warn('[AI] 原生 GPU 推理子进程异常退出，改用 CPU', msg);
      } else {
        gpuFailed.add(model);
        console.warn(`[AI] 原生 GPU 加速失败，改用 CPU 重试：${model}`, msg);
      }
      return sendViaNativeOrt(ort, model, input, dims, retries, 'cpu');
    }
    if (isCrash && retries < 1) {
      crashCount++;
      console.warn(`原生 AI 子进程崩溃，改用单线程 CPU 重试 ${model}`);
      return sendViaNativeOrt(ort, model, input, dims, retries + 1, 'cpu');
    }
    throw new Error(MODEL_LOAD_RE.test(msg) ? t('err.modelLoad', { model, msg }) : msg);
  }
}

function send(model: string, input: Float32Array, dims: number[], retries: number, backend: Backend): Promise<{ data: Float32Array; dims: number[] }> {
  if (vrcpa?.aiOrt) {
    return sendViaNativeOrt(vrcpa.aiOrt, model, input, dims, retries, backend);
  }
  const slot = slots[backend];
  const threads = crashCount === 0 && !memoryProfile().aiForceSingleThread;
  if (backend === 'cpu' && slot.worker && slot.threads !== threads) {
    if (slot.pending.size) {
      return Promise.all([...slot.pending.values()].map(request => request.done))
        .then(() => send(model, input, dims, retries, backend));
    }
    releaseIfIdle(slot);
  }
  return new Promise<{ data: Float32Array; dims: number[] }>((resolve, reject) => {
    cancelIdleRelease(slot);
    const id = rpcId++;
    let finish!: () => void;
    const done = new Promise<void>(yes => { finish = yes; });
    slot.pending.set(id, {
      resolve: value => { finish(); resolve(value); },
      reject: error => { finish(); reject(error); },
      done, model, input, dims, retries,
    });
    try {
      // 传副本给 worker（原数组保留用于崩溃重试）
      const copy = input.slice();
      getWorker(slot, threads).postMessage(
        { id, model, desktop: !!vrcpa, appOrigin: vrcpa?.mediaOrigin?.app, input: copy, dims, threads },
        [copy.buffer],
      );
    } catch (error) {
      // A failed construction/transfer must not leave a phantom active request
      // that would block a later thread-policy transition forever.
      slot.pending.delete(id);
      finish();
      reject(error);
      if (slot.pending.size === 0) releaseIfIdle(slot);
    }
  });
}

/** 开启 GPU 加速且显卡支持时，preferGpu 中的模型用 GPU；其余情况用 CPU */
async function pickBackend(model: string): Promise<Backend> {
  if (!getSettings().aiGpu || !modelPrefersGpu(model) || gpuBroken || gpuFailed.has(model)) return 'cpu';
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

const maskEdge = () => memoryProfile().aiMaskEdge;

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
  const { w, h } = fitSize(src.width, src.height, maskEdge());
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

// RGB input contracts; model artifacts must match the catalog and export validation.
export const SCENE_MODEL_SPECS: Record<string, { size: number; mean: number[]; std: number[] }> = {
  scene: { size: 512, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] },
  'scene-lite': { size: 512, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] },
  'scene-hq': { size: 512, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] },
};
let recommendedSceneTier: 'lite' | 'hq' = 'lite';
async function updateSceneAdvice() {
  if (memoryProfile().aiPreferLiteScene) {
    recommendedSceneTier = 'lite';
  } else {
    const [hardware, webGpu] = await Promise.all([getHardwareInfo(), webGpuAvailable()]);
    // The setting may have changed while the hardware probe was pending.
    recommendedSceneTier = memoryProfile().aiPreferLiteScene ? 'lite'
      : adviseSceneModel({ hardware, webGpuAvailable: webGpu, aiGpuEnabled: getSettings().aiGpu }).recommendedSceneTier;
  }
  invalidateModelCaches();
}
async function runScene(src: HTMLCanvasElement): Promise<Record<string, RawMask>> {
  const model = activeSceneModel(getSettings().sceneModel, recommendedSceneTier);
  if (!model) throw new Error(t('extra.unavailable'));
  const spec = SCENE_MODEL_SPECS[model.id];
  if (!spec) throw new Error(`Unknown scene contract: ${model.id}`);
  const S = spec.size;
  const input = canvasToTensor(src, S, spec.mean, spec.std);
  const { data, dims } = await infer(model.id, input, [1, 3, S, S]);
  if (dims.length !== 4 || dims[0] !== 1 || dims[1] !== 150 || data.length !== dims[1] * dims[2] * dims[3]) throw new Error('Invalid ADE20K logits');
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
  const { w, h } = fitSize(src.width, src.height, maskEdge());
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
let mediapipeActive = 0;
let mediapipeIdleTimer: ReturnType<typeof setTimeout> | null = null;

function cancelMediapipeIdleRelease() {
  if (mediapipeIdleTimer !== null) clearTimeout(mediapipeIdleTimer);
  mediapipeIdleTimer = null;
}

function releaseMediapipeIfIdle() {
  cancelMediapipeIdleRelease();
  if (mediapipeActive !== 0) return;
  const instances = [segmenterP, landmarkerP];
  segmenterP = landmarkerP = null;
  for (const pending of instances) {
    void pending?.then(instance => instance?.close?.()).catch(() => {});
  }
}

function scheduleMediapipeIdleRelease() {
  cancelMediapipeIdleRelease();
  mediapipeIdleTimer = setTimeout(releaseMediapipeIfIdle, memoryProfile().mediapipeIdleMs);
}

/** Count loading as active too; an idle release cannot detach an awaited instance. */
async function withMediapipe<T>(run: () => Promise<T>): Promise<T> {
  cancelMediapipeIdleRelease();
  mediapipeActive++;
  try {
    return await run();
  } finally {
    mediapipeActive--;
    if (mediapipeActive === 0) scheduleMediapipeIdleRelease();
  }
}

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
    const pending = segmenterP;
    pending.catch(() => { if (segmenterP === pending) segmenterP = null; });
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
    const pending = landmarkerP;
    pending.catch(() => { if (landmarkerP === pending) landmarkerP = null; });
  }
  return landmarkerP;
}

// 0 背景 1 头发 2 身体皮肤 3 面部皮肤 4 衣服 5 配饰
async function segmentMulticlass(canvas: HTMLCanvasElement): Promise<{ masks: Float32Array[]; w: number; h: number }> {
  return withMediapipe(async () => {
    const seg = await getSegmenter();
    const res = seg.segment(canvas);
    try {
      const cms = res.confidenceMasks ?? [];
      const w = cms[0]?.width ?? canvas.width;
      const h = cms[0]?.height ?? canvas.height;
      const masks = cms.map((m: any) => new Float32Array(m.getAsFloat32Array()));
      return { masks, w, h };
    } finally {
      res.close?.();
    }
  });
}

async function detectFaces(canvas: HTMLCanvasElement): Promise<FaceGeometry[]> {
  return withMediapipe(async () => {
    const lm = await getLandmarker();
    const r = lm.detect(canvas);
    return (r.faceLandmarks ?? []).map((pts: Array<{ x: number; y: number }>) => ({
      landmarks: pts.map(p => ({ x: p.x, y: p.y })),
    }));
  });
}

/**
 * 浏览器端 Canvas 2D 光栅化实现（抗锯齿与高斯羽化），注入到 faceGeometryMasks.ts。
 */
const CANVAS_FACE_RASTER: FaceRasterOps = {
  fillPolygons(polygons, w, h) {
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    for (const poly of polygons) {
      if (poly.length < 3) continue;
      ctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]);
        else ctx.lineTo(poly[i][0], poly[i][1]);
      }
      ctx.closePath();
      ctx.fill();
    }
    return readGray(c);
  },
  fillCircles(circles: ReadonlyArray<CircleSpec>, w, h) {
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    for (const { cx, cy, r } of circles) {
      if (!(r > 0)) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return readGray(c);
  },
  blur: blurF,
};

/** 可选的人脸蒙版细化覆盖接口；未注册时按已安装模型选择细化路径。 */
let optionalFaceRefiner: OptionalFaceRefiner | null = null;
export function setOptionalFaceRefiner(refiner: OptionalFaceRefiner | null) {
  optionalFaceRefiner = refiner;
}

/** EasyPortrait FP BiSeNet-V2 contract; class 7 is native teeth probability. */
async function refineEasyPortrait(src: HTMLCanvasElement, faces: Parameters<OptionalFaceRefiner['refine']>[0], masks: Parameters<OptionalFaceRefiner['refine']>[1], w: number, h: number) {
  const model = activeFaceParseModel();
  if (!model) return;
  const covered = new Uint8Array(w * h);
  const refiner: OptionalFaceRefiner = { refine: async (faceList, targets) => {
    for (const face of faceList.slice(0, 6)) {
      try {
        const box = measureFaceBox(face.landmarks, w, h);
        if (!box) continue;
        const pts = face.landmarks.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
        const margin = box.size * 0.15;
        const x = Math.max(0, Math.floor(Math.min(...pts.map(p => p.x)) * w - margin));
        const y = Math.max(0, Math.floor(Math.min(...pts.map(p => p.y)) * h - margin));
        const right = Math.min(w, Math.ceil(Math.max(...pts.map(p => p.x)) * w + margin));
        const bottom = Math.min(h, Math.ceil(Math.max(...pts.map(p => p.y)) * h + margin));
        const cw = right - x, ch = bottom - y;
        if (cw <= 0 || ch <= 0) continue;
        const crop = makeCanvas(cw, ch);
        crop.getContext('2d')!.drawImage(src, x, y, cw, ch, 0, 0, cw, ch);
        const S = 384;
        const input = canvasToTensor(crop, S,
          [143.55267075, 132.96705975, 126.94924335].map(v => v / 255),
          [60.2625333, 60.32740275, 59.30988645].map(v => v / 255));
        const { data, dims } = await infer(model.id, input, [1, 3, S, S]);
        if (dims.length !== 4 || dims[0] !== 1 || dims[1] !== 8 || data.length !== 8 * dims[2] * dims[3] || !data.every(Number.isFinite)) throw new Error('Invalid EasyPortrait 8-class logits');
        const pn = dims[2] * dims[3];
        const groups = [[1], [2, 3], [4, 5], [6], [7]];
        const probs = groups.map(() => new Float32Array(pn));
        for (let i = 0; i < pn; i++) {
          let mx = -Infinity;
          for (let c = 0; c < 8; c++) mx = Math.max(mx, data[c * pn + i]);
          let sum = 0;
          for (let c = 0; c < 8; c++) sum += Math.exp(data[c * pn + i] - mx);
          groups.forEach((classes, g) => { for (const c of classes) probs[g][i] += Math.exp(data[c * pn + i] - mx) / sum; });
        }
        // Prepare all arrays before mutating masks, so failed inference is atomic per face.
        const refined = probs.map(p => resizeGray(p, dims[3], dims[2], cw, ch, true));
        const arrays = [targets.faceSkin, targets.eyebrows, targets.eyes, targets.lips, targets.teeth];
        for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
          const dst = (y + j) * w + x + i;
          const alpha = Math.min(1, Math.min(i, j, cw - 1 - i, ch - 1 - j) / Math.max(1, margin));
          arrays.forEach((target, g) => {
            const value = refined[g][j * cw + i] / 255 * alpha;
            target[dst] = covered[dst] ? Math.max(target[dst], value) : target[dst] * (1 - alpha) + value;
          });
          if (alpha > 0) covered[dst] = 1;
          targets.iris[dst] = Math.min(targets.iris[dst], targets.eyes[dst]);
          targets.sclera[dst] = Math.max(0, targets.eyes[dst] - targets.iris[dst]);
        }
      } catch (error) { console.warn('EasyPortrait crop failed; using geometry', error); }
    }
  } };
  await refiner.refine(faces, masks);
}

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

async function runPeople(src: HTMLCanvasElement, matteRaw: RawMask | null): Promise<PeopleResult> {
  const { w, h } = fitSize(src.width, src.height, maskEdge());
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
    const fs = fitSize(src.width, src.height, 1600);
    const fc = makeCanvas(fs.w, fs.h);
    fc.getContext('2d')!.drawImage(src, 0, 0, fc.width, fc.height);
    faces = await detectFaces(fc);
  } catch (e) {
    console.warn('Face landmarker failed', e);
  }

  // ---------- 5. 内置人脸几何蒙版（MediaPipe 478 点 + 头发刘海遮挡扣减） ----------
  const px = fctx.getImageData(0, 0, w, h).data;
  const geom = buildFaceGeometryMasks({
    faces,
    width: w,
    height: h,
    rgba: px,
    hairMask: hair,
    raster: CANVAS_FACE_RASTER,
  });

  // 在几何蒙版上应用已注册的细化器；默认路径仅在可选模型可用时执行。
  const faceRefiner: OptionalFaceRefiner = optionalFaceRefiner ?? {
    refine: (faceList, masks) => refineEasyPortrait(full, faceList, masks, w, h),
  };
  if (faces.length) {
    try {
      await faceRefiner.refine(faces, { ...geom, faceSkin });
    } catch (e) {
      console.warn('Optional face refinement failed, falling back to geometric masks', e);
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
      eyebrows: toRaw(geom.eyebrows),
      sclera: toRaw(geom.sclera),
      iris: toRaw(geom.iris),
      lips: toRaw(geom.lips),
      teeth: toRaw(geom.teeth),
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

const cache = createAiMaskCache<RawMask, Record<string, RawMask>, PeopleResult>({
  maxBytes: memoryProfile().aiCacheMaxBytes,
  measureSubject: mask => mask.data.byteLength,
  measureScene: masks => Object.values(masks).reduce((bytes, mask) => bytes + mask.data.byteLength, 0),
  measurePeople: result => Object.values(result.masks).reduce((bytes, mask) => bytes + (mask?.data.byteLength ?? 0), 0),
});

export const pinAiCache = cache.pin;
export const getAiCacheStats = cache.stats;
type AiCacheValues = { subject: RawMask; scene: Record<string, RawMask>; people: PeopleResult };
interface MaskPreparation {
  key: string;
  group: AiCacheGroup;
  valid: boolean;
  preparing: boolean;
  promise?: Promise<AiCacheValues[AiCacheGroup]>;
}
const preparations = new Set<MaskPreparation>();

export function clearAiCacheGroup(cacheKey: string, group: AiCacheGroup) {
  for (const pending of preparations) {
    if (pending.key === cacheKey && pending.group === group) pending.valid = false;
  }
  cache.clearGroup(cacheKey, group);
}

function snapshot(src: HTMLCanvasElement): HTMLCanvasElement {
  const { w, h } = fitSize(src.width, src.height, maskEdge());
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

/** Capture pixels before model discovery can yield while a reusable engine canvas changes photos. */
async function preparedMask<G extends AiCacheGroup>(
  key: string,
  group: G,
  source: HTMLCanvasElement,
  prepare: () => Promise<void>,
  producer: (snap: HTMLCanvasElement) => Promise<AiCacheValues[G]>,
) {
  if (cache.has(key, group)) {
    return cache.getOrCompute(key, group, () => { throw new Error('Missing cached AI mask'); });
  }
  for (const pending of preparations) {
    // Only preparation is shared here. Inference belongs to the cache, whose
    // invalidation may already have detached an older in-flight result.
    if (pending.key === key && pending.group === group && pending.valid && pending.preparing && pending.promise) {
      return pending.promise as Promise<AiCacheValues[G]>;
    }
  }
  const snap = snapshot(source);
  const pending: MaskPreparation = { key, group, valid: true, preparing: true };
  const promise = Promise.resolve().then(prepare).then(() => {
    pending.preparing = false;
    if (!pending.valid) throw new DOMException('AI mask request was cleared', 'AbortError');
    // Advice/model discovery may invalidate model groups; register only after that preparation.
    return cache.getOrCompute(key, group, () => {
      if (!pending.valid) throw new DOMException('AI mask request was cleared', 'AbortError');
      return producer(snap);
    });
  }).finally(() => {
    preparations.delete(pending);
  });
  pending.promise = promise;
  preparations.add(pending);
  return promise;
}

export function aiGroupOf(kind: AiMaskKind): AiCacheGroup {
  if (kind === 'subject' || kind === 'background') return 'subject';
  if (SCENE_KINDS.includes(kind)) return 'scene';
  return 'people';
}

export function isAiCached(cacheKey: string, kind: AiMaskKind) {
  return cache.has(cacheKey, aiGroupOf(kind));
}

export async function getPeople(cacheKey: string, src: HTMLCanvasElement): Promise<PeopleResult> {
  return preparedMask(cacheKey, 'people', src, ensureModels, async snap => {
    // 先取高分辨率主体抠图（与“主体/背景”共用缓存）
    let matte: RawMask | null = null;
    try {
      if (modelInstalled('subject')) matte = await getAiMask(cacheKey, snap, 'subject');
    } catch (err) {
      console.warn('subject matte failed, fallback to multiclass only', err);
    }
    return runPeople(snap, matte);
  });
}

export async function getAiMask(cacheKey: string, src: HTMLCanvasElement, kind: AiMaskKind): Promise<RawMask | null> {
  const g = aiGroupOf(kind);
  if (g === 'subject') {
    const m = await preparedMask(cacheKey, g, src, () => requireMask(kind), runSubject);
    if (kind === 'background') {
      const inv = new Uint8Array(m.data.length);
      for (let i = 0; i < inv.length; i++) inv[i] = 255 - m.data[i];
      return { data: inv, width: m.width, height: m.height };
    }
    return m;
  }
  if (g === 'scene') {
    const all = await preparedMask(cacheKey, g, src, async () => {
      await requireMask(kind);
      await updateSceneAdvice();
    }, runScene);
    return all[kind] ?? null;
  }
  const p = await getPeople(cacheKey, src);
  return p.masks[kind] ?? null;
}

export function clearAiCache(target?: string) {
  for (const pending of preparations) {
    if (target === undefined || (target.includes('@') ? pending.key === target
      : pending.key === target || pending.key.startsWith(target + '@'))) pending.valid = false;
  }
  cache.clear(target);
  if (target === undefined) {
    for (const slot of Object.values(slots)) slot.worker?.postMessage({ action: 'reset' });
    void vrcpa?.aiOrt?.reset('all').catch(() => {});
    releaseMediapipeIfIdle();
  }
}

export { PEOPLE_KINDS, SCENE_KINDS };

let sceneSignature = '';
let faceSignature = '';
let subjectSignature = '';
function invalidateModelCaches() {
  const scene = activeSceneModel(getSettings().sceneModel, recommendedSceneTier);
  const nextScene = scene ? `${scene.id}:${scene.revision}` : '';
  const face = activeFaceParseModel();
  const nextFace = face ? `${face.id}:${face.revision}` : '';
  const subjectModel = modelsInSlot('subject').find(model => model.installed);
  const subject = subjectModel ? `${subjectModel.id}:${subjectModel.revision}` : '';
  const changedScene = nextScene !== sceneSignature;
  const changedPeople = nextFace !== faceSignature || subject !== subjectSignature;
  if (changedScene || changedPeople) {
    // Detach pending promises: late completion cannot reinsert an old result.
    cache.invalidateGroups({
      subject: subject !== subjectSignature,
      scene: changedScene,
      people: changedPeople,
    });
    for (const slot of Object.values(slots)) slot.worker?.postMessage({ action: 'reset' });
    void vrcpa?.aiOrt?.reset('all').catch(() => {});
  }
  sceneSignature = nextScene;
  faceSignature = nextFace;
  subjectSignature = subject;
}
if (typeof window !== 'undefined') window.addEventListener('vrcpa-models-changed', invalidateModelCaches);
let lastAiGpu = getSettings().aiGpu;
let lastSceneModelPref = getSettings().sceneModel;
let lastMemoryProfile = memoryProfile();
subscribeSettings(() => {
  const s = getSettings();
  const profile = memoryProfile();
  const memoryChanged = profile !== lastMemoryProfile;
  if (s.aiGpu === lastAiGpu && s.sceneModel === lastSceneModelPref && !memoryChanged) return;
  const gpuChanged = s.aiGpu !== lastAiGpu;
  if (memoryChanged) {
    cache.setMaxBytes(profile.aiCacheMaxBytes);
    if (profile.aiMaskEdge !== lastMemoryProfile.aiMaskEdge) {
      for (const pending of preparations) pending.valid = false;
      cache.invalidateGroups({ subject: true, scene: true, people: true });
    }
    lastMemoryProfile = profile;
    for (const slot of Object.values(slots)) {
      if (slot.pending.size === 0) {
        if (profile.lowMemory) releaseIfIdle(slot);
        else if (slot.worker) scheduleIdleRelease(slot);
      }
    }
    if (mediapipeActive === 0) {
      if (profile.lowMemory) releaseMediapipeIfIdle();
      else if (segmenterP || landmarkerP) scheduleMediapipeIdleRelease();
    }
  }
  lastAiGpu = s.aiGpu;
  lastSceneModelPref = s.sceneModel;
  // Auto advice updates asynchronously. Detach scene results now so the next
  // request waits for the new tier instead of restoring the previous texture.
  if (gpuChanged) cache.invalidateGroups({ scene: true });
  invalidateModelCaches();
  if (gpuChanged || memoryChanged) void updateSceneAdvice();
});
