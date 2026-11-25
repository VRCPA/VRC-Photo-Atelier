/// <reference lib="webworker" />
/**
 * ONNX Runtime 推理 Worker · GPU 加速（WebGPU）
 * 只用 WebGPU 后端：初始化或推理失败时直接报错，由主线程改用 CPU worker 重试，
 * 不会在这里悄悄退回 CPU。WebGPU 不支持的个别算子仍由 ORT 自动交给 CPU。
 */
import * as ort from 'onnxruntime-web/webgpu';
import { startOrtWorker } from './ortWorkerCore';

// 双显卡笔记本：优先用独立显卡（系统不支持该选项时忽略）
ort.env.webgpu.powerPreference = 'high-performance';

startOrtWorker(ort, {
  executionProviders: ['webgpu'],
  wasmPaths: {
    mjs: '/ort/ort-wasm-simd-threaded.jsep.mjs',
    wasm: '/ort/ort-wasm-simd-threaded.jsep.wasm',
  },
});
