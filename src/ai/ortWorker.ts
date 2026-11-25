/// <reference lib="webworker" />
/**
 * ONNX Runtime 推理 Worker · CPU（多线程 WASM）
 * 推理流程见 ortWorkerCore.ts；GPU 加速版本见 ortWorkerGpu.ts。
 */
import * as ort from 'onnxruntime-web/wasm';
import { startOrtWorker } from './ortWorkerCore';

startOrtWorker(ort, {
  executionProviders: ['wasm'],
  wasmPaths: {
    mjs: '/ort/ort-wasm-simd-threaded.mjs',
    wasm: '/ort/ort-wasm-simd-threaded.wasm',
  },
});
