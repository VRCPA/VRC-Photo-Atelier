import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import { collectLicenses, mitPackagesVirtual, thirdPartyNotices } from './scripts/licenses-plugin';
import assetManifest from './scripts/assets.manifest.json';

// Explicit allowlist: old optional models left in public/ must never enter a release.
function bundledRuntimeAssets(): Plugin {
  let outDir = '';
  return {
    name: 'vrcpa-bundled-runtime-assets',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    writeBundle() {
      for (const entry of [...assetManifest.copy, ...assetManifest.download]) {
        const source = path.resolve(__dirname, entry.dest);
        if (!fs.existsSync(source)) continue; // Code-only CI does not restore runtime assets.
        const target = path.join(outDir, entry.dest.replace(/^public\//, ''));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
      }
    },
  };
}

// COOP/COEP：开启 crossOriginIsolated，让 ONNX Runtime 使用多线程 WASM（AI 蒙版推理快数倍）
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/** 开发模式下原样提供 /ort/ 运行时文件（避免 Vite 给动态 import 追加 ?import 并拦截） */
function serveOrtRaw(): Plugin {
  return {
    name: 'serve-ort-raw',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        const allowed = [...assetManifest.copy, ...assetManifest.download].some(e => '/' + e.dest.replace(/^public\//, '') === url.split('?')[0]);
        if (!allowed) return next();
        const file = path.join(__dirname, 'public', decodeURIComponent(url.split('?')[0]));
        if (!fs.existsSync(file)) return next();
        const type = file.endsWith('.wasm') ? 'application/wasm' : /\.(js|mjs)$/.test(file) ? 'text/javascript' : 'application/octet-stream';
        res.setHeader('Content-Type', type);
        for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [serveOrtRaw(), react(), tailwindcss(), mitPackagesVirtual(), thirdPartyNotices(), bundledRuntimeAssets()],
  resolve: {
    // 使用 onnxruntime-web 官方外置 WASM 入口（ort.webgpu.min.mjs），避免 bundle 版把
    // 20.86 MB 的 jsep.wasm 通过 new URL(..., import.meta.url) 重复发射到 dist/assets/
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  server: {
    port: 5173,
    host: true,
    headers: isolation,
  },
  preview: {
    headers: isolation,
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web', '@mediapipe/tasks-vision'],
  },
  worker: {
    format: 'es',
    plugins: () => [collectLicenses()],
  },
});
