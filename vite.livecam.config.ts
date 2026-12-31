import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/**
 * Slim Vite build config for the standalone Windows Electron LiveCam Helper (`dist-livecam/`).
 * Explicitly strips browser ONNX/MediaPipe runtimes, bundled AI models, comic/border/card modules,
 * and full CJK variable fonts. AI privacy redaction (`livecam_get_preview`) calls Tauri's native
 * Rust `VRCPA --ort-worker` over the authenticated local bridge (`vrcpa.aiOrt`).
 */
function stripHeavyAiRuntimes(): Plugin {
  const STUB_PREFIX = '\0livecam-stub:';
  const BLOCKED = new Set([
    '@mediapipe/tasks-vision',
    'onnxruntime-web',
    'onnxruntime-web/webgpu',
  ]);
  const WORKER_STUB_RE = /ortWorker(?:Gpu)?(?:\.ts)?$/;

  return {
    name: 'vrcpa-livecam-strip-heavy-ai',
    enforce: 'pre',
    resolveId(source) {
      if (BLOCKED.has(source) || WORKER_STUB_RE.test(source)) {
        return `${STUB_PREFIX}${source}`;
      }
      return null;
    },
    load(id) {
      if (!id.startsWith(STUB_PREFIX)) return null;
      return `
        export default {};
        export const FilesetResolver = { forVisionTasks: async () => { throw new Error('MediaPipe is not bundled in LiveCam helper'); } };
        export const ImageSegmenter = { createFromOptions: async () => { throw new Error('MediaPipe is not bundled in LiveCam helper'); } };
        export const FaceLandmarker = { createFromOptions: async () => { throw new Error('MediaPipe is not bundled in LiveCam helper'); } };
        export const InferenceSession = { create: async () => { throw new Error('Browser ORT is not bundled in LiveCam helper'); } };
        export const Tensor = function () { throw new Error('Browser ORT is not bundled in LiveCam helper'); };
        export const env = { wasm: {} };
      `;
    },
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [stripHeavyAiRuntimes(), react(), tailwindcss()],
  worker: {
    format: 'es',
    plugins: () => [stripHeavyAiRuntimes()],
  },
  build: {
    outDir: 'dist-livecam',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        livecam: path.resolve(__dirname, 'livecam.html'),
      },
    },
  },
});
