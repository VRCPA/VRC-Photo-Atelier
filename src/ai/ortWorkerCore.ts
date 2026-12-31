/// <reference lib="webworker" />
/**
 * ONNX Runtime 推理 Worker 公共逻辑（主体识别 / 场景解析 / 人脸解析 / 隐私遮挡检测）
 * CPU（ortWorker.ts）与 GPU 加速（ortWorkerGpu.ts）各自加载对应的 onnxruntime-web 包，推理流程相同。
 * 放在 Worker 中运行，推理期间不会卡住界面。
 */
import type * as Ort from 'onnxruntime-web/wasm';
import { resolveAppAssetUrl } from '../platform/mediaUrl';

const MODELS: Record<string, string> = {
  // 主体：RMBG-1.4 FP32（比 INT8 量化版边缘更干净）
  subject: '/models/rmbg-1.4-fp32.onnx',
  'scene-lite': '/models/pp-mobileseg-base.onnx',
  'scene-hq': '/models/upernet-convnext-tiny.onnx',
  'faceparse-ep': '/models/easyportrait-bisenetv2.onnx',
  // 隐私遮挡：deepghs 敏感部位检测 YOLOv8s / 整图分级 MobileNetV3（MIT）
  censor: '/models/anime-censor-v1.0s.onnx',
  rating: '/models/anime-rating-mnv3.onnx',
};

export interface OrtWorkerOptions {
  /** 例如 ['wasm'] 或 ['webgpu']；WebGPU 不支持的个别算子由 ORT 自动交给 CPU */
  executionProviders: string[];
  wasmPaths: { mjs: string; wasm: string };
}

export function startOrtWorker(ort: typeof Ort, options: OrtWorkerOptions) {
  ort.env.wasm.wasmPaths = options.wasmPaths as any;
  let configured = false;
  function configure(threads: boolean) {
    if (configured) return;
    configured = true;
    ort.env.wasm.numThreads =
      threads && (self as any).crossOriginIsolated
        ? Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 2))
        : 1;
  }

  // 未捕获的异步错误也回报给主线程，而不是让 worker 静默死掉
  self.addEventListener('unhandledrejection', (ev) => {
    console.error('[ortWorker] unhandled rejection', (ev as PromiseRejectionEvent).reason);
  });

  const sessions = new Map<string, Promise<Ort.InferenceSession>>();

  function getSession(name: string, desktop: boolean, appOrigin?: string) {
    if (!MODELS[name]) throw new Error(`Unknown model: ${name}`);
    let s = sessions.get(name);
    if (!s) {
      s = ort.InferenceSession.create(resolveAppAssetUrl(MODELS[name], desktop, appOrigin), {
        executionProviders: options.executionProviders,
        graphOptimizationLevel: 'all',
      });
      sessions.set(name, s);
      s.catch(() => sessions.delete(name));
    }
    return s;
  }

  const handleMessage = async (e: MessageEvent) => {
    if ((e.data as { action?: string })?.action === 'reset') {
      for (const s of sessions.values()) {
        await s.then((sess) => sess.release()).catch(() => {});
      }
      sessions.clear();
      return;
    }
    const { id, model, input, dims, threads, desktop, appOrigin } = e.data as {
      id: number;
      model: string;
      input: Float32Array;
      dims: number[];
      threads?: boolean;
      desktop?: boolean;
      appOrigin?: string;
    };
    configure(threads !== false);
    try {
      const t0 = performance.now();
      const session = await getSession(model, !!desktop, appOrigin);
      const t1 = performance.now();
      const feeds: Record<string, Ort.Tensor> = {
        [session.inputNames[0]]: new ort.Tensor('float32', input, dims),
      };
      const out = await session.run(feeds);
      let data: Float32Array;
      let outDims: readonly number[];
      try {
        const t = out[session.outputNames[0]];
        if (t.type !== 'float32') throw new Error(`Expected float32 output, got ${t.type}`);
        data = (t.data as Float32Array).slice();
        outDims = t.dims;
      } finally {
        for (const tensor of Object.values(out)) tensor.dispose();
      }
      // 耗时回报给主线程写日志，用于对比 CPU / GPU 加速
      const ms = { load: t1 - t0, run: performance.now() - t1 };
      (self as unknown as Worker).postMessage({ id, data, dims: outDims, ms }, [data.buffer]);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      // 模型加载失败时清掉缓存的 session，下次可重新加载
      const failed = sessions.get(model);
      sessions.delete(model);
      await failed?.then(session => session.release()).catch(() => {});
      (self as unknown as Worker).postMessage({
        id,
        error: msg,
        // 由主线程本地化提示文字
        code: /fetch|404|Failed to load/i.test(msg) ? 'model-load' : undefined,
      });
    }
  };
  // Serialize inference and resets: release never races an active session.run().
  let queue = Promise.resolve();
  self.onmessage = (e: MessageEvent) => {
    queue = queue.then(() => handleMessage(e)).catch(error => {
      console.error('[ortWorker] message failed', error);
    });
  };

}
