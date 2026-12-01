// vite.config.ts
import { defineConfig } from "file:///I:/Coding/LR_AI/node_modules/vite/dist/node/index.js";
import react from "file:///I:/Coding/LR_AI/node_modules/@vitejs/plugin-react/dist/index.js";
import tailwindcss from "file:///I:/Coding/LR_AI/node_modules/@tailwindcss/vite/dist/index.mjs";
import fs2 from "node:fs";
import path2 from "node:path";

// scripts/licenses-plugin.ts
import fs from "node:fs";
import path from "node:path";
var __vite_injected_original_dirname = "I:\\Coding\\LR_AI\\scripts";
var ROOT = path.resolve(__vite_injected_original_dirname, "..");
var FALLBACK = {
  "onnxruntime-web": "licenses/onnxruntime-LICENSE.txt",
  "onnxruntime-common": "licenses/onnxruntime-LICENSE.txt",
  "@mediapipe/tasks-vision": "licenses/Apache-2.0.txt",
  "@napolab/texture-bridge": "licenses/texture-bridge-LICENSE.txt",
  "client-only@0.0.1": "licenses/client-only-0.0.1-MIT.txt",
  "standardwebhooks@1.1.1": "licenses/standardwebhooks-1.1.1-MIT.txt"
};
var ALWAYS = ["onnxruntime-web", "@mediapipe/tasks-vision"];
var seen = /* @__PURE__ */ new Set();
function packageRoot(id) {
  const norm = id.replace(/\\/g, "/").split("?")[0];
  const m = norm.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  return m ? m[1] : null;
}
function licenseText(dir, name) {
  const documents = [];
  const read = (folder, prefix = "") => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const label = prefix + entry.name;
      if (!prefix && !/^(licen[cs]es?|copying|notices?|third[-_]party[-_]notices?)(\.|-|_|$)/i.test(entry.name)) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) read(file, label + "/");
      else if (entry.isFile()) documents.push(`[${label}]

${fs.readFileSync(file, "utf8").trim()}`);
    }
  };
  read(dir);
  const version = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version;
  const fb = FALLBACK[`${name}@${version}`] ?? FALLBACK[name] ?? (name.startsWith("@napolab/texture-bridge-") ? FALLBACK["@napolab/texture-bridge"] : void 0);
  if (fb) documents.push(`[${fb}]

${fs.readFileSync(path.join(ROOT, fb), "utf8").trim()}`);
  return documents.length ? documents.join("\n\n") : null;
}
function collect(ids) {
  for (const id of ids) {
    const root = packageRoot(id);
    if (root) seen.add(root);
  }
}
function productionDeps() {
  const out = [];
  const visit = (name, from) => {
    for (let dir = from; ; ) {
      const cand = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(cand, "package.json"))) {
        const key = cand.replace(/\\/g, "/");
        if (out.includes(key)) return;
        out.push(key);
        const pj = JSON.parse(fs.readFileSync(path.join(cand, "package.json"), "utf8"));
        for (const d of Object.keys({ ...pj.dependencies, ...pj.optionalDependencies })) visit(d, cand);
        return;
      }
      const up = path.dirname(dir);
      if (up === dir) return;
      dir = up;
    }
  };
  const root = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  for (const d of Object.keys({ ...root.dependencies, ...root.optionalDependencies })) visit(d, ROOT);
  return out;
}
function render() {
  const rootName = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).name;
  const pkgs = /* @__PURE__ */ new Map();
  const roots = [...seen, ...ALWAYS.map((n) => path.join(ROOT, "node_modules", n).replace(/\\/g, "/")), ...productionDeps()];
  for (const root of roots) {
    const pj = path.join(root, "package.json");
    if (!fs.existsSync(pj)) continue;
    const p = JSON.parse(fs.readFileSync(pj, "utf8"));
    if (!p.name || p.name === rootName) continue;
    const key = `${p.name}@${p.version}`;
    if (pkgs.has(key)) continue;
    const license = typeof p.license === "string" ? p.license : p.license?.type ?? "UNKNOWN";
    pkgs.set(key, { name: p.name, version: p.version, license, text: licenseText(root, p.name) });
  }
  const list = [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name));
  const missing = list.filter((p) => !p.text);
  if (missing.length) throw new Error(`[licenses] no license file for: ${missing.map((p) => `${p.name}@${p.version}`).join(", ")}`);
  const rule = "=".repeat(78);
  const parts = [];
  parts.push(fs.readFileSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8").trim());
  for (const f of fs.readdirSync(path.join(ROOT, "licenses")).sort()) {
    parts.push(`${rule}
licenses/${f}
${rule}

${fs.readFileSync(path.join(ROOT, "licenses", f), "utf8").trim()}`);
  }
  parts.push(
    `${rule}
Bundled JavaScript packages (${list.length})
${rule}

` + list.map((p) => `${p.name}@${p.version}  ${p.license}`).join("\n")
  );
  for (const p of list) {
    parts.push(`${rule}
${p.name}@${p.version}  (${p.license})
${rule}

${p.text ?? `License: ${p.license} (no license file in the package)`}`);
  }
  return parts.join("\n\n\n") + "\n";
}
function collectLicenses() {
  return {
    name: "vrcpa-collect-licenses",
    apply: "build",
    generateBundle() {
      collect(this.getModuleIds());
    }
  };
}
function thirdPartyNotices() {
  return {
    name: "vrcpa-third-party-notices",
    apply: "build",
    buildStart() {
      seen.clear();
    },
    generateBundle() {
      collect(this.getModuleIds());
      this.emitFile({ type: "asset", fileName: "THIRD_PARTY_NOTICES.txt", source: render() });
    }
  };
}
var RUNTIME_GRAPH_ROOTS = [
  "react",
  "react-dom",
  "@heroui/react",
  "@heroui/styles",
  "lucide-react",
  "mp4-muxer",
  "onnxruntime-web",
  "@napolab/texture-bridge",
  "@anthropic-ai/sdk"
];
var SINGLE_RUNTIME_PKGS = ["electron", "tailwindcss"];
function normalizePackageUrl(pj) {
  let raw = typeof pj.homepage === "string" ? pj.homepage.trim() : "";
  if (!raw) {
    const repo = pj.repository;
    const repoUrl = typeof repo === "string" ? repo : repo && typeof repo === "object" && typeof repo.url === "string" ? repo.url : "";
    raw = repoUrl.trim().replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://");
    if (raw && !/^https?:\/\//.test(raw) && /^[\w.-]+\/[\w.-]+$/.test(raw)) {
      raw = `https://github.com/${raw}`;
    }
  }
  return /^https?:\/\//i.test(raw) ? raw : null;
}
function extractCopyright(dir, name) {
  const txt = licenseText(dir, name);
  if (!txt) return null;
  const match = txt.match(/^Copyright\s*(?:\(c\)|\d{4})[^\r\n]*/im);
  return match ? match[0].trim() : null;
}
function collectMitPackages() {
  const visited = /* @__PURE__ */ new Map();
  const addPkg = (dir, recurse) => {
    const pjPath = path.join(dir, "package.json");
    if (!fs.existsSync(pjPath)) return;
    const pj = JSON.parse(fs.readFileSync(pjPath, "utf8"));
    const name = typeof pj.name === "string" ? pj.name : "";
    const key = `${name}@${pj.version}`;
    if (!name || visited.has(key)) return;
    if (name.startsWith("@types/") || name === "undici-types") {
      visited.set(key, null);
      return;
    }
    const rawLic = pj.license;
    const lic = typeof rawLic === "string" ? rawLic : rawLic && typeof rawLic === "object" && typeof rawLic.type === "string" ? rawLic.type : "UNKNOWN";
    const version = typeof pj.version === "string" ? pj.version : "";
    const historicalMit = fs.existsSync(path.join(dir, "LICENSE-MIT"));
    const includesMit = lic === "MIT" || historicalMit;
    const text = includesMit ? licenseText(dir, name) : null;
    if (includesMit && !text) throw new Error(`[licenses] no MIT license file for: ${key}`);
    visited.set(
      key,
      includesMit ? {
        name,
        version,
        license: historicalMit && lic !== "MIT" ? `${lic} / MIT (prior contributions)` : "MIT",
        url: normalizePackageUrl(pj),
        copyright: extractCopyright(dir, name),
        text
      } : null
    );
    if (recurse) {
      for (const dep of Object.keys({ ...pj.dependencies, ...pj.optionalDependencies })) {
        visit(dep, dir, true);
      }
    }
  };
  const visit = (name, from, recurse) => {
    for (let dir = from; ; ) {
      const cand = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(cand, "package.json"))) {
        addPkg(cand, recurse);
        return;
      }
      const up = path.dirname(dir);
      if (up === dir) return;
      dir = up;
    }
  };
  for (const name of RUNTIME_GRAPH_ROOTS) visit(name, ROOT, true);
  for (const name of SINGLE_RUNTIME_PKGS) visit(name, ROOT, false);
  return [...visited.values()].filter((entry) => entry !== null).sort((a, b) => a.name.localeCompare(b.name));
}
var VIRTUAL_MIT_ID = "virtual:mit-packages";
var RESOLVED_VIRTUAL_MIT_ID = `\0${VIRTUAL_MIT_ID}`;
function mitPackagesVirtual() {
  return {
    name: "vrcpa-mit-packages-virtual",
    resolveId(id) {
      if (id === VIRTUAL_MIT_ID) return RESOLVED_VIRTUAL_MIT_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_MIT_ID) return null;
      return `export default ${JSON.stringify(collectMitPackages())};
`;
    }
  };
}

// scripts/assets.manifest.json
var assets_manifest_default = {
  _comment: "\u8FD0\u884C\u65F6\u8D44\u6E90\u6E05\u5355\u3002npm run fetch-assets \u4F9D\u636E\u672C\u6587\u4EF6\u91CD\u5EFA public/ \u4E0B\u7684 wasm \u4E0E\u6A21\u578B\uFF1Bsha256 \u7528\u4E8E\u6821\u9A8C\uFF0CURL \u5168\u90E8\u56FA\u5B9A\u5230\u5177\u4F53\u7248\u672C/commit\uFF0C\u4E0D\u968F\u4E0A\u6E38\u66F4\u65B0\u6F02\u79FB\u3002",
  copy: [
    {
      dest: "public/ort/ort-wasm-simd-threaded.jsep.mjs",
      from: "onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs",
      sha256: "1cbcba8f2c769c1eecbab66a1b1e55ef11704515bf4306373e3db3c37cf6dcd8"
    },
    {
      dest: "public/ort/ort-wasm-simd-threaded.jsep.wasm",
      from: "onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm",
      sha256: "b45970d0632383a057c27ca5b660b216f8e00c17cf8db9f6207b5e4abc839368"
    },
    {
      dest: "public/ort/ort-wasm-simd-threaded.mjs",
      from: "onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
      sha256: "30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8"
    },
    {
      dest: "public/ort/ort-wasm-simd-threaded.wasm",
      from: "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
      sha256: "71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4"
    },
    {
      dest: "public/mediapipe/wasm/vision_wasm_internal.js",
      from: "@mediapipe/tasks-vision/wasm/vision_wasm_internal.js",
      sha256: "4a97e2520ba506c680ecd6ba6acfb146888afa0e2746d57f205352bc6ebb82eb"
    },
    {
      dest: "public/mediapipe/wasm/vision_wasm_internal.wasm",
      from: "@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm",
      sha256: "f00ec4731faa23b3e714d00e88d4d10e2df5c0a427d3a2b4ae6e3526fdd14ef7"
    },
    {
      dest: "public/mediapipe/wasm/vision_wasm_nosimd_internal.js",
      from: "@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js",
      sha256: "927def7b465c51b86e4b3060f93646aca4e27121f4b8fc0483786e407ea9cf1f"
    },
    {
      dest: "public/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
      from: "@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm",
      sha256: "3821ea9b1f7fb8c549ef2a064ef5c85750bf375c545a49fd6eea0df44a95f1f4"
    }
  ],
  download: [
    {
      dest: "public/models/face_landmarker.task",
      url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      size: 3758596,
      sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
      note: "MediaPipe \u4EBA\u8138\u5173\u952E\u70B9"
    },
    {
      dest: "public/models/selfie_multiclass_256x256.tflite",
      url: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite",
      size: 16371837,
      sha256: "c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0",
      note: "MediaPipe \u4EBA\u7269\u591A\u7C7B\u5206\u5272"
    }
  ]
};

// vite.config.ts
var __vite_injected_original_dirname2 = "I:\\Coding\\LR_AI";
function bundledRuntimeAssets() {
  let outDir = "";
  return {
    name: "vrcpa-bundled-runtime-assets",
    configResolved(config) {
      outDir = path2.resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      for (const entry of [...assets_manifest_default.copy, ...assets_manifest_default.download]) {
        const source = path2.resolve(__vite_injected_original_dirname2, entry.dest);
        if (!fs2.existsSync(source)) continue;
        const target = path2.join(outDir, entry.dest.replace(/^public\//, ""));
        fs2.mkdirSync(path2.dirname(target), { recursive: true });
        fs2.copyFileSync(source, target);
      }
    }
  };
}
var isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp"
};
function serveOrtRaw() {
  return {
    name: "serve-ort-raw",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        const allowed = [...assets_manifest_default.copy, ...assets_manifest_default.download].some((e) => "/" + e.dest.replace(/^public\//, "") === url.split("?")[0]);
        if (!allowed) return next();
        const file = path2.join(__vite_injected_original_dirname2, "public", decodeURIComponent(url.split("?")[0]));
        if (!fs2.existsSync(file)) return next();
        const type = file.endsWith(".wasm") ? "application/wasm" : /\.(js|mjs)$/.test(file) ? "text/javascript" : "application/octet-stream";
        res.setHeader("Content-Type", type);
        for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        fs2.createReadStream(file).pipe(res);
      });
    }
  };
}
var vite_config_default = defineConfig({
  publicDir: false,
  plugins: [serveOrtRaw(), react(), tailwindcss(), mitPackagesVirtual(), thirdPartyNotices(), bundledRuntimeAssets()],
  server: {
    port: 5173,
    host: true,
    headers: isolation
  },
  preview: {
    headers: isolation
  },
  optimizeDeps: {
    exclude: ["onnxruntime-web", "@mediapipe/tasks-vision"]
  },
  worker: {
    format: "es",
    plugins: () => [collectLicenses()]
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiLCAic2NyaXB0cy9saWNlbnNlcy1wbHVnaW4udHMiLCAic2NyaXB0cy9hc3NldHMubWFuaWZlc3QuanNvbiJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIkk6XFxcXENvZGluZ1xcXFxMUl9BSVwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiSTpcXFxcQ29kaW5nXFxcXExSX0FJXFxcXHZpdGUuY29uZmlnLnRzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9JOi9Db2RpbmcvTFJfQUkvdml0ZS5jb25maWcudHNcIjtpbXBvcnQgeyBkZWZpbmVDb25maWcsIHR5cGUgUGx1Z2luIH0gZnJvbSAndml0ZSc7XHJcbmltcG9ydCByZWFjdCBmcm9tICdAdml0ZWpzL3BsdWdpbi1yZWFjdCc7XHJcbmltcG9ydCB0YWlsd2luZGNzcyBmcm9tICdAdGFpbHdpbmRjc3Mvdml0ZSc7XHJcbmltcG9ydCBmcyBmcm9tICdub2RlOmZzJztcclxuaW1wb3J0IHBhdGggZnJvbSAnbm9kZTpwYXRoJztcclxuaW1wb3J0IHsgY29sbGVjdExpY2Vuc2VzLCBtaXRQYWNrYWdlc1ZpcnR1YWwsIHRoaXJkUGFydHlOb3RpY2VzIH0gZnJvbSAnLi9zY3JpcHRzL2xpY2Vuc2VzLXBsdWdpbic7XHJcbmltcG9ydCBhc3NldE1hbmlmZXN0IGZyb20gJy4vc2NyaXB0cy9hc3NldHMubWFuaWZlc3QuanNvbic7XHJcblxyXG4vLyBFeHBsaWNpdCBhbGxvd2xpc3Q6IG9sZCBvcHRpb25hbCBtb2RlbHMgbGVmdCBpbiBwdWJsaWMvIG11c3QgbmV2ZXIgZW50ZXIgYSByZWxlYXNlLlxyXG5mdW5jdGlvbiBidW5kbGVkUnVudGltZUFzc2V0cygpOiBQbHVnaW4ge1xyXG4gIGxldCBvdXREaXIgPSAnJztcclxuICByZXR1cm4ge1xyXG4gICAgbmFtZTogJ3ZyY3BhLWJ1bmRsZWQtcnVudGltZS1hc3NldHMnLFxyXG4gICAgY29uZmlnUmVzb2x2ZWQoY29uZmlnKSB7IG91dERpciA9IHBhdGgucmVzb2x2ZShjb25maWcucm9vdCwgY29uZmlnLmJ1aWxkLm91dERpcik7IH0sXHJcbiAgICB3cml0ZUJ1bmRsZSgpIHtcclxuICAgICAgZm9yIChjb25zdCBlbnRyeSBvZiBbLi4uYXNzZXRNYW5pZmVzdC5jb3B5LCAuLi5hc3NldE1hbmlmZXN0LmRvd25sb2FkXSkge1xyXG4gICAgICAgIGNvbnN0IHNvdXJjZSA9IHBhdGgucmVzb2x2ZShfX2Rpcm5hbWUsIGVudHJ5LmRlc3QpO1xyXG4gICAgICAgIGlmICghZnMuZXhpc3RzU3luYyhzb3VyY2UpKSBjb250aW51ZTsgLy8gQ29kZS1vbmx5IENJIGRvZXMgbm90IHJlc3RvcmUgcnVudGltZSBhc3NldHMuXHJcbiAgICAgICAgY29uc3QgdGFyZ2V0ID0gcGF0aC5qb2luKG91dERpciwgZW50cnkuZGVzdC5yZXBsYWNlKC9ecHVibGljXFwvLywgJycpKTtcclxuICAgICAgICBmcy5ta2RpclN5bmMocGF0aC5kaXJuYW1lKHRhcmdldCksIHsgcmVjdXJzaXZlOiB0cnVlIH0pO1xyXG4gICAgICAgIGZzLmNvcHlGaWxlU3luYyhzb3VyY2UsIHRhcmdldCk7XHJcbiAgICAgIH1cclxuICAgIH0sXHJcbiAgfTtcclxufVxyXG5cclxuLy8gQ09PUC9DT0VQXHVGRjFBXHU1RjAwXHU1NDJGIGNyb3NzT3JpZ2luSXNvbGF0ZWRcdUZGMENcdThCQTkgT05OWCBSdW50aW1lIFx1NEY3Rlx1NzUyOFx1NTkxQVx1N0VCRlx1N0EwQiBXQVNNXHVGRjA4QUkgXHU4NDk5XHU3MjQ4XHU2M0E4XHU3NDA2XHU1RkVCXHU2NTcwXHU1MDBEXHVGRjA5XHJcbmNvbnN0IGlzb2xhdGlvbiA9IHtcclxuICAnQ3Jvc3MtT3JpZ2luLU9wZW5lci1Qb2xpY3knOiAnc2FtZS1vcmlnaW4nLFxyXG4gICdDcm9zcy1PcmlnaW4tRW1iZWRkZXItUG9saWN5JzogJ3JlcXVpcmUtY29ycCcsXHJcbn07XHJcblxyXG4vKiogXHU1RjAwXHU1M0QxXHU2QTIxXHU1RjBGXHU0RTBCXHU1MzlGXHU2ODM3XHU2M0QwXHU0RjlCIC9vcnQvIFx1OEZEMFx1ODg0Q1x1NjVGNlx1NjU4N1x1NEVGNlx1RkYwOFx1OTA3Rlx1NTE0RCBWaXRlIFx1N0VEOVx1NTJBOFx1NjAwMSBpbXBvcnQgXHU4RkZEXHU1MkEwID9pbXBvcnQgXHU1RTc2XHU2MkU2XHU2MjJBXHVGRjA5ICovXHJcbmZ1bmN0aW9uIHNlcnZlT3J0UmF3KCk6IFBsdWdpbiB7XHJcbiAgcmV0dXJuIHtcclxuICAgIG5hbWU6ICdzZXJ2ZS1vcnQtcmF3JyxcclxuICAgIGNvbmZpZ3VyZVNlcnZlcihzZXJ2ZXIpIHtcclxuICAgICAgc2VydmVyLm1pZGRsZXdhcmVzLnVzZSgocmVxLCByZXMsIG5leHQpID0+IHtcclxuICAgICAgICBjb25zdCB1cmwgPSByZXEudXJsID8/ICcnO1xyXG4gICAgICAgIGNvbnN0IGFsbG93ZWQgPSBbLi4uYXNzZXRNYW5pZmVzdC5jb3B5LCAuLi5hc3NldE1hbmlmZXN0LmRvd25sb2FkXS5zb21lKGUgPT4gJy8nICsgZS5kZXN0LnJlcGxhY2UoL15wdWJsaWNcXC8vLCAnJykgPT09IHVybC5zcGxpdCgnPycpWzBdKTtcclxuICAgICAgICBpZiAoIWFsbG93ZWQpIHJldHVybiBuZXh0KCk7XHJcbiAgICAgICAgY29uc3QgZmlsZSA9IHBhdGguam9pbihfX2Rpcm5hbWUsICdwdWJsaWMnLCBkZWNvZGVVUklDb21wb25lbnQodXJsLnNwbGl0KCc/JylbMF0pKTtcclxuICAgICAgICBpZiAoIWZzLmV4aXN0c1N5bmMoZmlsZSkpIHJldHVybiBuZXh0KCk7XHJcbiAgICAgICAgY29uc3QgdHlwZSA9IGZpbGUuZW5kc1dpdGgoJy53YXNtJykgPyAnYXBwbGljYXRpb24vd2FzbScgOiAvXFwuKGpzfG1qcykkLy50ZXN0KGZpbGUpID8gJ3RleHQvamF2YXNjcmlwdCcgOiAnYXBwbGljYXRpb24vb2N0ZXQtc3RyZWFtJztcclxuICAgICAgICByZXMuc2V0SGVhZGVyKCdDb250ZW50LVR5cGUnLCB0eXBlKTtcclxuICAgICAgICBmb3IgKGNvbnN0IFtrLCB2XSBvZiBPYmplY3QuZW50cmllcyhpc29sYXRpb24pKSByZXMuc2V0SGVhZGVyKGssIHYpO1xyXG4gICAgICAgIHJlcy5zZXRIZWFkZXIoJ0Nyb3NzLU9yaWdpbi1SZXNvdXJjZS1Qb2xpY3knLCAnc2FtZS1vcmlnaW4nKTtcclxuICAgICAgICBmcy5jcmVhdGVSZWFkU3RyZWFtKGZpbGUpLnBpcGUocmVzKTtcclxuICAgICAgfSk7XHJcbiAgICB9LFxyXG4gIH07XHJcbn1cclxuXHJcbmV4cG9ydCBkZWZhdWx0IGRlZmluZUNvbmZpZyh7XHJcbiAgcHVibGljRGlyOiBmYWxzZSxcclxuICBwbHVnaW5zOiBbc2VydmVPcnRSYXcoKSwgcmVhY3QoKSwgdGFpbHdpbmRjc3MoKSwgbWl0UGFja2FnZXNWaXJ0dWFsKCksIHRoaXJkUGFydHlOb3RpY2VzKCksIGJ1bmRsZWRSdW50aW1lQXNzZXRzKCldLFxyXG4gIHNlcnZlcjoge1xyXG4gICAgcG9ydDogNTE3MyxcclxuICAgIGhvc3Q6IHRydWUsXHJcbiAgICBoZWFkZXJzOiBpc29sYXRpb24sXHJcbiAgfSxcclxuICBwcmV2aWV3OiB7XHJcbiAgICBoZWFkZXJzOiBpc29sYXRpb24sXHJcbiAgfSxcclxuICBvcHRpbWl6ZURlcHM6IHtcclxuICAgIGV4Y2x1ZGU6IFsnb25ueHJ1bnRpbWUtd2ViJywgJ0BtZWRpYXBpcGUvdGFza3MtdmlzaW9uJ10sXHJcbiAgfSxcclxuICB3b3JrZXI6IHtcclxuICAgIGZvcm1hdDogJ2VzJyxcclxuICAgIHBsdWdpbnM6ICgpID0+IFtjb2xsZWN0TGljZW5zZXMoKV0sXHJcbiAgfSxcclxufSk7XHJcbiIsICJjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZGlybmFtZSA9IFwiSTpcXFxcQ29kaW5nXFxcXExSX0FJXFxcXHNjcmlwdHNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIkk6XFxcXENvZGluZ1xcXFxMUl9BSVxcXFxzY3JpcHRzXFxcXGxpY2Vuc2VzLXBsdWdpbi50c1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vSTovQ29kaW5nL0xSX0FJL3NjcmlwdHMvbGljZW5zZXMtcGx1Z2luLnRzXCI7aW1wb3J0IGZzIGZyb20gJ25vZGU6ZnMnO1xyXG5pbXBvcnQgcGF0aCBmcm9tICdub2RlOnBhdGgnO1xyXG5pbXBvcnQgdHlwZSB7IFBsdWdpbiB9IGZyb20gJ3ZpdGUnO1xyXG5cclxuLyoqXHJcbiAqIFx1NzUxRlx1NjIxMCBkaXN0L1RISVJEX1BBUlRZX05PVElDRVMudHh0XHVGRjFBXHJcbiAqIFx1NjcyQ1x1OTg3OVx1NzZFRVx1NzY4NFx1N0IyQ1x1NEUwOVx1NjVCOVx1NThGMFx1NjYwRVx1RkYwOFRISVJEX1BBUlRZX05PVElDRVMubWQgKyBsaWNlbnNlcy9cdUZGMDkrIFx1NUI5RVx1OTY0NVx1NjI1M1x1OEZEQlx1NTMwNVx1OTFDQ1x1NzY4NCBucG0gXHU1MzA1XHU1M0NBXHU1MTc2XHU4QkI4XHU1M0VGXHU4QkMxXHU1MTY4XHU2NTg3XHUzMDAyXHJcbiAqIFx1NEUzQlx1N0VCRlx1N0EwQlx1NEUwRSBXb3JrZXIgXHU2NjJGXHU0RTI0XHU2QjIxXHU3MkVDXHU3QUNCXHU3Njg0IFJvbGx1cCBcdTY3ODRcdTVFRkFcdUZGMENcdTZBMjFcdTU3NTcgaWQgXHU1MTQ4XHU2QzQ3XHU2MDNCXHU1MjMwIGBzZWVuYFx1RkYwQ1x1NjcwMFx1NTQwRVx1NTcyOFx1NEUzQlx1Njc4NFx1NUVGQVx1NTE5OVx1NTFGQVx1MzAwMlxyXG4gKi9cclxuXHJcbmNvbnN0IFJPT1QgPSBwYXRoLnJlc29sdmUoX19kaXJuYW1lLCAnLi4nKTtcclxuXHJcbi8qKiBcdTUzMDVcdTUxODVcdTZDQTFcdTY3MDlcdThCQjhcdTUzRUZcdThCQzFcdTY1ODdcdTRFRjZcdTY1RjZcdTRGN0ZcdTc1MjhcdTc2ODRcdTUxNjhcdTY1ODdcdUZGMDhcdTUxNzZcdTRGNTlcdTU3Mjggd2FzbSBcdTkxQ0NcdTc2ODRcdThGRDBcdTg4NENcdTY1RjZcdTRFNUZcdTc1MzFcdThGRDlcdTRFOUJcdTUzMDVcdTYzRDBcdTRGOUJcdUZGMDkgKi9cclxuY29uc3QgRkFMTEJBQ0s6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4gPSB7XHJcbiAgJ29ubnhydW50aW1lLXdlYic6ICdsaWNlbnNlcy9vbm54cnVudGltZS1MSUNFTlNFLnR4dCcsXHJcbiAgJ29ubnhydW50aW1lLWNvbW1vbic6ICdsaWNlbnNlcy9vbm54cnVudGltZS1MSUNFTlNFLnR4dCcsXHJcbiAgJ0BtZWRpYXBpcGUvdGFza3MtdmlzaW9uJzogJ2xpY2Vuc2VzL0FwYWNoZS0yLjAudHh0JyxcclxuICAnQG5hcG9sYWIvdGV4dHVyZS1icmlkZ2UnOiAnbGljZW5zZXMvdGV4dHVyZS1icmlkZ2UtTElDRU5TRS50eHQnLFxyXG4gICdjbGllbnQtb25seUAwLjAuMSc6ICdsaWNlbnNlcy9jbGllbnQtb25seS0wLjAuMS1NSVQudHh0JyxcclxuICAnc3RhbmRhcmR3ZWJob29rc0AxLjEuMSc6ICdsaWNlbnNlcy9zdGFuZGFyZHdlYmhvb2tzLTEuMS4xLU1JVC50eHQnLFxyXG59O1xyXG4vKiogXHU5MDFBXHU4RkM3XHU1OTBEXHU1MjM2IHdhc20gXHU4RkRCXHU1MTY1XHU0RUE3XHU3MjY5XHUzMDAxXHU0RTBEXHU0RTAwXHU1QjlBXHU1MUZBXHU3M0IwXHU1NzI4XHU2QTIxXHU1NzU3XHU1NkZFXHU5MUNDXHU3Njg0XHU1MzA1ICovXHJcbmNvbnN0IEFMV0FZUyA9IFsnb25ueHJ1bnRpbWUtd2ViJywgJ0BtZWRpYXBpcGUvdGFza3MtdmlzaW9uJ107XHJcblxyXG5jb25zdCBzZWVuID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcblxyXG5mdW5jdGlvbiBwYWNrYWdlUm9vdChpZDogc3RyaW5nKTogc3RyaW5nIHwgbnVsbCB7XHJcbiAgY29uc3Qgbm9ybSA9IGlkLnJlcGxhY2UoL1xcXFwvZywgJy8nKS5zcGxpdCgnPycpWzBdO1xyXG4gIGNvbnN0IG0gPSBub3JtLm1hdGNoKC9eKC4qXFwvbm9kZV9tb2R1bGVzXFwvKD86QFteL10rXFwvKT9bXi9dKylcXC8vKTtcclxuICByZXR1cm4gbSA/IG1bMV0gOiBudWxsO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gbGljZW5zZVRleHQoZGlyOiBzdHJpbmcsIG5hbWU6IHN0cmluZyk6IHN0cmluZyB8IG51bGwge1xyXG4gIGNvbnN0IGRvY3VtZW50czogc3RyaW5nW10gPSBbXTtcclxuICBjb25zdCByZWFkID0gKGZvbGRlcjogc3RyaW5nLCBwcmVmaXggPSAnJykgPT4ge1xyXG4gICAgZm9yIChjb25zdCBlbnRyeSBvZiBmcy5yZWFkZGlyU3luYyhmb2xkZXIsIHsgd2l0aEZpbGVUeXBlczogdHJ1ZSB9KS5zb3J0KChhLCBiKSA9PiBhLm5hbWUubG9jYWxlQ29tcGFyZShiLm5hbWUpKSkge1xyXG4gICAgICBjb25zdCBsYWJlbCA9IHByZWZpeCArIGVudHJ5Lm5hbWU7XHJcbiAgICAgIGlmICghcHJlZml4ICYmICEvXihsaWNlbltjc11lcz98Y29weWluZ3xub3RpY2VzP3x0aGlyZFstX11wYXJ0eVstX11ub3RpY2VzPykoXFwufC18X3wkKS9pLnRlc3QoZW50cnkubmFtZSkpIGNvbnRpbnVlO1xyXG4gICAgICBjb25zdCBmaWxlID0gcGF0aC5qb2luKGZvbGRlciwgZW50cnkubmFtZSk7XHJcbiAgICAgIGlmIChlbnRyeS5pc0RpcmVjdG9yeSgpKSByZWFkKGZpbGUsIGxhYmVsICsgJy8nKTtcclxuICAgICAgZWxzZSBpZiAoZW50cnkuaXNGaWxlKCkpIGRvY3VtZW50cy5wdXNoKGBbJHtsYWJlbH1dXFxuXFxuJHtmcy5yZWFkRmlsZVN5bmMoZmlsZSwgJ3V0ZjgnKS50cmltKCl9YCk7XHJcbiAgICB9XHJcbiAgfTtcclxuICByZWFkKGRpcik7XHJcbiAgY29uc3QgdmVyc2lvbiA9IEpTT04ucGFyc2UoZnMucmVhZEZpbGVTeW5jKHBhdGguam9pbihkaXIsICdwYWNrYWdlLmpzb24nKSwgJ3V0ZjgnKSkudmVyc2lvbjtcclxuICBjb25zdCBmYiA9IEZBTExCQUNLW2Ake25hbWV9QCR7dmVyc2lvbn1gXSA/PyBGQUxMQkFDS1tuYW1lXVxyXG4gICAgPz8gKG5hbWUuc3RhcnRzV2l0aCgnQG5hcG9sYWIvdGV4dHVyZS1icmlkZ2UtJykgPyBGQUxMQkFDS1snQG5hcG9sYWIvdGV4dHVyZS1icmlkZ2UnXSA6IHVuZGVmaW5lZCk7XHJcbiAgLy8gQSBwYWNrYWdlJ3MgVEhJUkQtUEFSVFktTk9USUNFUyBkb2VzIG5vdCByZXBsYWNlIGl0cyBvd24gbWlzc2luZyBsaWNlbnNlLlxyXG4gIGlmIChmYikgZG9jdW1lbnRzLnB1c2goYFske2ZifV1cXG5cXG4ke2ZzLnJlYWRGaWxlU3luYyhwYXRoLmpvaW4oUk9PVCwgZmIpLCAndXRmOCcpLnRyaW0oKX1gKTtcclxuICByZXR1cm4gZG9jdW1lbnRzLmxlbmd0aCA/IGRvY3VtZW50cy5qb2luKCdcXG5cXG4nKSA6IG51bGw7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbGxlY3QoaWRzOiBJdGVyYWJsZTxzdHJpbmc+KSB7XHJcbiAgZm9yIChjb25zdCBpZCBvZiBpZHMpIHtcclxuICAgIGNvbnN0IHJvb3QgPSBwYWNrYWdlUm9vdChpZCk7XHJcbiAgICBpZiAocm9vdCkgc2Vlbi5hZGQocm9vdCk7XHJcbiAgfVxyXG59XHJcblxyXG4vKiogXHU0RTNCXHU4RkRCXHU3QTBCXHU3NkY0XHU2M0E1IHJlcXVpcmUgXHU3Njg0XHU3NTFGXHU0RUE3XHU0RjlEXHU4RDU2XHVGRjA4XHU1OTgyIEBhbnRocm9waWMtYWkvc2RrXHVGRjA5XHU1M0NBXHU1MTc2XHU0RjlEXHU4RDU2XHVGRjFBXHU5NjhGIG5vZGVfbW9kdWxlcyBcdTRFMDBcdThENzdcdTYyNTNcdThGREJcdTVCODlcdTg4QzVcdTUzMDUgKi9cclxuZnVuY3Rpb24gcHJvZHVjdGlvbkRlcHMoKTogc3RyaW5nW10ge1xyXG4gIGNvbnN0IG91dDogc3RyaW5nW10gPSBbXTtcclxuICBjb25zdCB2aXNpdCA9IChuYW1lOiBzdHJpbmcsIGZyb206IHN0cmluZykgPT4ge1xyXG4gICAgLy8gXHU2MzA5IE5vZGUgXHU3Njg0XHU2N0U1XHU2MjdFXHU4OUM0XHU1MjE5XHU1NDExXHU0RTBBXHU2MjdFIG5vZGVfbW9kdWxlcy88bmFtZT5cclxuICAgIGZvciAobGV0IGRpciA9IGZyb207IDsgKSB7XHJcbiAgICAgIGNvbnN0IGNhbmQgPSBwYXRoLmpvaW4oZGlyLCAnbm9kZV9tb2R1bGVzJywgbmFtZSk7XHJcbiAgICAgIGlmIChmcy5leGlzdHNTeW5jKHBhdGguam9pbihjYW5kLCAncGFja2FnZS5qc29uJykpKSB7XHJcbiAgICAgICAgY29uc3Qga2V5ID0gY2FuZC5yZXBsYWNlKC9cXFxcL2csICcvJyk7XHJcbiAgICAgICAgaWYgKG91dC5pbmNsdWRlcyhrZXkpKSByZXR1cm47XHJcbiAgICAgICAgb3V0LnB1c2goa2V5KTtcclxuICAgICAgICBjb25zdCBwaiA9IEpTT04ucGFyc2UoZnMucmVhZEZpbGVTeW5jKHBhdGguam9pbihjYW5kLCAncGFja2FnZS5qc29uJyksICd1dGY4JykpO1xyXG4gICAgICAgIGZvciAoY29uc3QgZCBvZiBPYmplY3Qua2V5cyh7IC4uLnBqLmRlcGVuZGVuY2llcywgLi4ucGoub3B0aW9uYWxEZXBlbmRlbmNpZXMgfSkpIHZpc2l0KGQsIGNhbmQpO1xyXG4gICAgICAgIHJldHVybjtcclxuICAgICAgfVxyXG4gICAgICBjb25zdCB1cCA9IHBhdGguZGlybmFtZShkaXIpO1xyXG4gICAgICBpZiAodXAgPT09IGRpcikgcmV0dXJuO1xyXG4gICAgICBkaXIgPSB1cDtcclxuICAgIH1cclxuICB9O1xyXG4gIGNvbnN0IHJvb3QgPSBKU09OLnBhcnNlKGZzLnJlYWRGaWxlU3luYyhwYXRoLmpvaW4oUk9PVCwgJ3BhY2thZ2UuanNvbicpLCAndXRmOCcpKTtcclxuICBmb3IgKGNvbnN0IGQgb2YgT2JqZWN0LmtleXMoeyAuLi5yb290LmRlcGVuZGVuY2llcywgLi4ucm9vdC5vcHRpb25hbERlcGVuZGVuY2llcyB9KSkgdmlzaXQoZCwgUk9PVCk7XHJcbiAgcmV0dXJuIG91dDtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVuZGVyKCk6IHN0cmluZyB7XHJcbiAgY29uc3Qgcm9vdE5hbWUgPSBKU09OLnBhcnNlKGZzLnJlYWRGaWxlU3luYyhwYXRoLmpvaW4oUk9PVCwgJ3BhY2thZ2UuanNvbicpLCAndXRmOCcpKS5uYW1lO1xyXG4gIGNvbnN0IHBrZ3MgPSBuZXcgTWFwPHN0cmluZywgeyBuYW1lOiBzdHJpbmc7IHZlcnNpb246IHN0cmluZzsgbGljZW5zZTogc3RyaW5nOyB0ZXh0OiBzdHJpbmcgfCBudWxsIH0+KCk7XHJcbiAgY29uc3Qgcm9vdHMgPSBbLi4uc2VlbiwgLi4uQUxXQVlTLm1hcCgobikgPT4gcGF0aC5qb2luKFJPT1QsICdub2RlX21vZHVsZXMnLCBuKS5yZXBsYWNlKC9cXFxcL2csICcvJykpLCAuLi5wcm9kdWN0aW9uRGVwcygpXTtcclxuICBmb3IgKGNvbnN0IHJvb3Qgb2Ygcm9vdHMpIHtcclxuICAgIGNvbnN0IHBqID0gcGF0aC5qb2luKHJvb3QsICdwYWNrYWdlLmpzb24nKTtcclxuICAgIGlmICghZnMuZXhpc3RzU3luYyhwaikpIGNvbnRpbnVlO1xyXG4gICAgY29uc3QgcCA9IEpTT04ucGFyc2UoZnMucmVhZEZpbGVTeW5jKHBqLCAndXRmOCcpKTtcclxuICAgIGlmICghcC5uYW1lIHx8IHAubmFtZSA9PT0gcm9vdE5hbWUpIGNvbnRpbnVlO1xyXG4gICAgY29uc3Qga2V5ID0gYCR7cC5uYW1lfUAke3AudmVyc2lvbn1gO1xyXG4gICAgaWYgKHBrZ3MuaGFzKGtleSkpIGNvbnRpbnVlO1xyXG4gICAgY29uc3QgbGljZW5zZSA9IHR5cGVvZiBwLmxpY2Vuc2UgPT09ICdzdHJpbmcnID8gcC5saWNlbnNlIDogcC5saWNlbnNlPy50eXBlID8/ICdVTktOT1dOJztcclxuICAgIHBrZ3Muc2V0KGtleSwgeyBuYW1lOiBwLm5hbWUsIHZlcnNpb246IHAudmVyc2lvbiwgbGljZW5zZSwgdGV4dDogbGljZW5zZVRleHQocm9vdCwgcC5uYW1lKSB9KTtcclxuICB9XHJcbiAgY29uc3QgbGlzdCA9IFsuLi5wa2dzLnZhbHVlcygpXS5zb3J0KChhLCBiKSA9PiBhLm5hbWUubG9jYWxlQ29tcGFyZShiLm5hbWUpKTtcclxuICBjb25zdCBtaXNzaW5nID0gbGlzdC5maWx0ZXIoKHApID0+ICFwLnRleHQpO1xyXG4gIGlmIChtaXNzaW5nLmxlbmd0aCkgdGhyb3cgbmV3IEVycm9yKGBbbGljZW5zZXNdIG5vIGxpY2Vuc2UgZmlsZSBmb3I6ICR7bWlzc2luZy5tYXAoKHApID0+IGAke3AubmFtZX1AJHtwLnZlcnNpb259YCkuam9pbignLCAnKX1gKTtcclxuXHJcbiAgY29uc3QgcnVsZSA9ICc9Jy5yZXBlYXQoNzgpO1xyXG4gIGNvbnN0IHBhcnRzOiBzdHJpbmdbXSA9IFtdO1xyXG4gIHBhcnRzLnB1c2goZnMucmVhZEZpbGVTeW5jKHBhdGguam9pbihST09ULCAnVEhJUkRfUEFSVFlfTk9USUNFUy5tZCcpLCAndXRmOCcpLnRyaW0oKSk7XHJcbiAgZm9yIChjb25zdCBmIG9mIGZzLnJlYWRkaXJTeW5jKHBhdGguam9pbihST09ULCAnbGljZW5zZXMnKSkuc29ydCgpKSB7XHJcbiAgICBwYXJ0cy5wdXNoKGAke3J1bGV9XFxubGljZW5zZXMvJHtmfVxcbiR7cnVsZX1cXG5cXG4ke2ZzLnJlYWRGaWxlU3luYyhwYXRoLmpvaW4oUk9PVCwgJ2xpY2Vuc2VzJywgZiksICd1dGY4JykudHJpbSgpfWApO1xyXG4gIH1cclxuICBwYXJ0cy5wdXNoKFxyXG4gICAgYCR7cnVsZX1cXG5CdW5kbGVkIEphdmFTY3JpcHQgcGFja2FnZXMgKCR7bGlzdC5sZW5ndGh9KVxcbiR7cnVsZX1cXG5cXG5gICtcclxuICAgICAgbGlzdC5tYXAoKHApID0+IGAke3AubmFtZX1AJHtwLnZlcnNpb259ICAke3AubGljZW5zZX1gKS5qb2luKCdcXG4nKVxyXG4gICk7XHJcbiAgZm9yIChjb25zdCBwIG9mIGxpc3QpIHtcclxuICAgIHBhcnRzLnB1c2goYCR7cnVsZX1cXG4ke3AubmFtZX1AJHtwLnZlcnNpb259ICAoJHtwLmxpY2Vuc2V9KVxcbiR7cnVsZX1cXG5cXG4ke3AudGV4dCA/PyBgTGljZW5zZTogJHtwLmxpY2Vuc2V9IChubyBsaWNlbnNlIGZpbGUgaW4gdGhlIHBhY2thZ2UpYH1gKTtcclxuICB9XHJcbiAgcmV0dXJuIHBhcnRzLmpvaW4oJ1xcblxcblxcbicpICsgJ1xcbic7XHJcbn1cclxuXHJcbi8qKiBcdTYzMDJcdTU3Mjggd29ya2VyLnBsdWdpbnMgXHU0RTBBXHVGRjFBXHU1M0VBXHU2NTM2XHU5NkM2IFdvcmtlciBcdTY3ODRcdTVFRkFcdTc2ODRcdTZBMjFcdTU3NTcgKi9cclxuZXhwb3J0IGZ1bmN0aW9uIGNvbGxlY3RMaWNlbnNlcygpOiBQbHVnaW4ge1xyXG4gIHJldHVybiB7XHJcbiAgICBuYW1lOiAndnJjcGEtY29sbGVjdC1saWNlbnNlcycsXHJcbiAgICBhcHBseTogJ2J1aWxkJyxcclxuICAgIGdlbmVyYXRlQnVuZGxlKCkge1xyXG4gICAgICBjb2xsZWN0KHRoaXMuZ2V0TW9kdWxlSWRzKCkpO1xyXG4gICAgfSxcclxuICB9O1xyXG59XHJcblxyXG4vKiogXHU2MzAyXHU1NzI4XHU0RTNCIHBsdWdpbnMgXHU0RTBBXHVGRjFBXHU2NTM2XHU5NkM2XHU0RTNCXHU2Nzg0XHU1RUZBXHU3Njg0XHU2QTIxXHU1NzU3XHU1RTc2XHU1MTk5XHU1MUZBXHU1OEYwXHU2NjBFXHU2NTg3XHU0RUY2ICovXHJcbmV4cG9ydCBmdW5jdGlvbiB0aGlyZFBhcnR5Tm90aWNlcygpOiBQbHVnaW4ge1xyXG4gIHJldHVybiB7XHJcbiAgICBuYW1lOiAndnJjcGEtdGhpcmQtcGFydHktbm90aWNlcycsXHJcbiAgICBhcHBseTogJ2J1aWxkJyxcclxuICAgIGJ1aWxkU3RhcnQoKSB7IHNlZW4uY2xlYXIoKTsgfSxcclxuICAgIGdlbmVyYXRlQnVuZGxlKCkge1xyXG4gICAgICBjb2xsZWN0KHRoaXMuZ2V0TW9kdWxlSWRzKCkpO1xyXG4gICAgICB0aGlzLmVtaXRGaWxlKHsgdHlwZTogJ2Fzc2V0JywgZmlsZU5hbWU6ICdUSElSRF9QQVJUWV9OT1RJQ0VTLnR4dCcsIHNvdXJjZTogcmVuZGVyKCkgfSk7XHJcbiAgICB9LFxyXG4gIH07XHJcbn1cclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgTWl0UGFja2FnZUVudHJ5IHtcclxuICBuYW1lOiBzdHJpbmc7XHJcbiAgdmVyc2lvbjogc3RyaW5nO1xyXG4gIGxpY2Vuc2U6IHN0cmluZztcclxuICB1cmw6IHN0cmluZyB8IG51bGw7XHJcbiAgY29weXJpZ2h0OiBzdHJpbmcgfCBudWxsO1xyXG4gIHRleHQ6IHN0cmluZztcclxufVxyXG5cclxuY29uc3QgUlVOVElNRV9HUkFQSF9ST09UUyA9IFtcclxuICAncmVhY3QnLFxyXG4gICdyZWFjdC1kb20nLFxyXG4gICdAaGVyb3VpL3JlYWN0JyxcclxuICAnQGhlcm91aS9zdHlsZXMnLFxyXG4gICdsdWNpZGUtcmVhY3QnLFxyXG4gICdtcDQtbXV4ZXInLFxyXG4gICdvbm54cnVudGltZS13ZWInLFxyXG4gICdAbmFwb2xhYi90ZXh0dXJlLWJyaWRnZScsXHJcbiAgJ0BhbnRocm9waWMtYWkvc2RrJyxcclxuXTtcclxuY29uc3QgU0lOR0xFX1JVTlRJTUVfUEtHUyA9IFsnZWxlY3Ryb24nLCAndGFpbHdpbmRjc3MnXTtcclxuXHJcbmZ1bmN0aW9uIG5vcm1hbGl6ZVBhY2thZ2VVcmwocGo6IFJlY29yZDxzdHJpbmcsIHVua25vd24+KTogc3RyaW5nIHwgbnVsbCB7XHJcbiAgbGV0IHJhdyA9IHR5cGVvZiBwai5ob21lcGFnZSA9PT0gJ3N0cmluZycgPyBwai5ob21lcGFnZS50cmltKCkgOiAnJztcclxuICBpZiAoIXJhdykge1xyXG4gICAgY29uc3QgcmVwbyA9IHBqLnJlcG9zaXRvcnk7XHJcbiAgICBjb25zdCByZXBvVXJsID0gdHlwZW9mIHJlcG8gPT09ICdzdHJpbmcnXHJcbiAgICAgID8gcmVwb1xyXG4gICAgICA6IChyZXBvICYmIHR5cGVvZiByZXBvID09PSAnb2JqZWN0JyAmJiB0eXBlb2YgKHJlcG8gYXMgeyB1cmw/OiB1bmtub3duIH0pLnVybCA9PT0gJ3N0cmluZydcclxuICAgICAgICA/IChyZXBvIGFzIHsgdXJsOiBzdHJpbmcgfSkudXJsXHJcbiAgICAgICAgOiAnJyk7XHJcbiAgICByYXcgPSByZXBvVXJsLnRyaW0oKS5yZXBsYWNlKC9eZ2l0XFwrLywgJycpLnJlcGxhY2UoL1xcLmdpdCQvLCAnJykucmVwbGFjZSgvXmdpdDpcXC9cXC8vLCAnaHR0cHM6Ly8nKTtcclxuICAgIGlmIChyYXcgJiYgIS9eaHR0cHM/OlxcL1xcLy8udGVzdChyYXcpICYmIC9eW1xcdy4tXStcXC9bXFx3Li1dKyQvLnRlc3QocmF3KSkge1xyXG4gICAgICByYXcgPSBgaHR0cHM6Ly9naXRodWIuY29tLyR7cmF3fWA7XHJcbiAgICB9XHJcbiAgfVxyXG4gIHJldHVybiAvXmh0dHBzPzpcXC9cXC8vaS50ZXN0KHJhdykgPyByYXcgOiBudWxsO1xyXG59XHJcblxyXG5mdW5jdGlvbiBleHRyYWN0Q29weXJpZ2h0KGRpcjogc3RyaW5nLCBuYW1lOiBzdHJpbmcpOiBzdHJpbmcgfCBudWxsIHtcclxuICBjb25zdCB0eHQgPSBsaWNlbnNlVGV4dChkaXIsIG5hbWUpO1xyXG4gIGlmICghdHh0KSByZXR1cm4gbnVsbDtcclxuICBjb25zdCBtYXRjaCA9IHR4dC5tYXRjaCgvXkNvcHlyaWdodFxccyooPzpcXChjXFwpfFxcZHs0fSlbXlxcclxcbl0qL2ltKTtcclxuICByZXR1cm4gbWF0Y2ggPyBtYXRjaFswXS50cmltKCkgOiBudWxsO1xyXG59XHJcblxyXG4vKiogXHU2NTM2XHU5NkM2XHU1RTk0XHU3NTI4XHU4RkQwXHU4ODRDXHU2NUY2XHU0RTBFXHU2MjUzXHU1MzA1XHU0RUE3XHU3MjY5XHU0RTJEXHU0RjdGXHU3NTI4XHU3Njg0IE1JVCBcdTUzNEZcdThCQUVcdTdCMkNcdTRFMDlcdTY1QjlcdTUzMDUgKi9cclxuZXhwb3J0IGZ1bmN0aW9uIGNvbGxlY3RNaXRQYWNrYWdlcygpOiBNaXRQYWNrYWdlRW50cnlbXSB7XHJcbiAgY29uc3QgdmlzaXRlZCA9IG5ldyBNYXA8c3RyaW5nLCBNaXRQYWNrYWdlRW50cnkgfCBudWxsPigpO1xyXG5cclxuICBjb25zdCBhZGRQa2cgPSAoZGlyOiBzdHJpbmcsIHJlY3Vyc2U6IGJvb2xlYW4pID0+IHtcclxuICAgIGNvbnN0IHBqUGF0aCA9IHBhdGguam9pbihkaXIsICdwYWNrYWdlLmpzb24nKTtcclxuICAgIGlmICghZnMuZXhpc3RzU3luYyhwalBhdGgpKSByZXR1cm47XHJcbiAgICBjb25zdCBwaiA9IEpTT04ucGFyc2UoZnMucmVhZEZpbGVTeW5jKHBqUGF0aCwgJ3V0ZjgnKSkgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbiAgICBjb25zdCBuYW1lID0gdHlwZW9mIHBqLm5hbWUgPT09ICdzdHJpbmcnID8gcGoubmFtZSA6ICcnO1xyXG4gICAgY29uc3Qga2V5ID0gYCR7bmFtZX1AJHtwai52ZXJzaW9ufWA7XHJcbiAgICBpZiAoIW5hbWUgfHwgdmlzaXRlZC5oYXMoa2V5KSkgcmV0dXJuO1xyXG4gICAgaWYgKG5hbWUuc3RhcnRzV2l0aCgnQHR5cGVzLycpIHx8IG5hbWUgPT09ICd1bmRpY2ktdHlwZXMnKSB7XHJcbiAgICAgIHZpc2l0ZWQuc2V0KGtleSwgbnVsbCk7XHJcbiAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGNvbnN0IHJhd0xpYyA9IHBqLmxpY2Vuc2U7XHJcbiAgICBjb25zdCBsaWMgPSB0eXBlb2YgcmF3TGljID09PSAnc3RyaW5nJ1xyXG4gICAgICA/IHJhd0xpY1xyXG4gICAgICA6IChyYXdMaWMgJiYgdHlwZW9mIHJhd0xpYyA9PT0gJ29iamVjdCcgJiYgdHlwZW9mIChyYXdMaWMgYXMgeyB0eXBlPzogdW5rbm93biB9KS50eXBlID09PSAnc3RyaW5nJ1xyXG4gICAgICAgID8gKHJhd0xpYyBhcyB7IHR5cGU6IHN0cmluZyB9KS50eXBlXHJcbiAgICAgICAgOiAnVU5LTk9XTicpO1xyXG4gICAgY29uc3QgdmVyc2lvbiA9IHR5cGVvZiBwai52ZXJzaW9uID09PSAnc3RyaW5nJyA/IHBqLnZlcnNpb24gOiAnJztcclxuICAgIGNvbnN0IGhpc3RvcmljYWxNaXQgPSBmcy5leGlzdHNTeW5jKHBhdGguam9pbihkaXIsICdMSUNFTlNFLU1JVCcpKTtcclxuICAgIGNvbnN0IGluY2x1ZGVzTWl0ID0gbGljID09PSAnTUlUJyB8fCBoaXN0b3JpY2FsTWl0O1xyXG4gICAgY29uc3QgdGV4dCA9IGluY2x1ZGVzTWl0ID8gbGljZW5zZVRleHQoZGlyLCBuYW1lKSA6IG51bGw7XHJcbiAgICBpZiAoaW5jbHVkZXNNaXQgJiYgIXRleHQpIHRocm93IG5ldyBFcnJvcihgW2xpY2Vuc2VzXSBubyBNSVQgbGljZW5zZSBmaWxlIGZvcjogJHtrZXl9YCk7XHJcbiAgICB2aXNpdGVkLnNldChcclxuICAgICAga2V5LFxyXG4gICAgICBpbmNsdWRlc01pdFxyXG4gICAgICAgID8ge1xyXG4gICAgICAgICAgICBuYW1lLFxyXG4gICAgICAgICAgICB2ZXJzaW9uLFxyXG4gICAgICAgICAgICBsaWNlbnNlOiBoaXN0b3JpY2FsTWl0ICYmIGxpYyAhPT0gJ01JVCcgPyBgJHtsaWN9IC8gTUlUIChwcmlvciBjb250cmlidXRpb25zKWAgOiAnTUlUJyxcclxuICAgICAgICAgICAgdXJsOiBub3JtYWxpemVQYWNrYWdlVXJsKHBqKSxcclxuICAgICAgICAgICAgY29weXJpZ2h0OiBleHRyYWN0Q29weXJpZ2h0KGRpciwgbmFtZSksXHJcbiAgICAgICAgICAgIHRleHQ6IHRleHQhLFxyXG4gICAgICAgICAgfVxyXG4gICAgICAgIDogbnVsbCxcclxuICAgICk7XHJcbiAgICBpZiAocmVjdXJzZSkge1xyXG4gICAgICBmb3IgKGNvbnN0IGRlcCBvZiBPYmplY3Qua2V5cyh7IC4uLihwai5kZXBlbmRlbmNpZXMgYXMgb2JqZWN0KSwgLi4uKHBqLm9wdGlvbmFsRGVwZW5kZW5jaWVzIGFzIG9iamVjdCkgfSkpIHtcclxuICAgICAgICB2aXNpdChkZXAsIGRpciwgdHJ1ZSk7XHJcbiAgICAgIH1cclxuICAgIH1cclxuICB9O1xyXG5cclxuICBjb25zdCB2aXNpdCA9IChuYW1lOiBzdHJpbmcsIGZyb206IHN0cmluZywgcmVjdXJzZTogYm9vbGVhbikgPT4ge1xyXG4gICAgZm9yIChsZXQgZGlyID0gZnJvbTsgOyApIHtcclxuICAgICAgY29uc3QgY2FuZCA9IHBhdGguam9pbihkaXIsICdub2RlX21vZHVsZXMnLCBuYW1lKTtcclxuICAgICAgaWYgKGZzLmV4aXN0c1N5bmMocGF0aC5qb2luKGNhbmQsICdwYWNrYWdlLmpzb24nKSkpIHtcclxuICAgICAgICBhZGRQa2coY2FuZCwgcmVjdXJzZSk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgICB9XHJcbiAgICAgIGNvbnN0IHVwID0gcGF0aC5kaXJuYW1lKGRpcik7XHJcbiAgICAgIGlmICh1cCA9PT0gZGlyKSByZXR1cm47XHJcbiAgICAgIGRpciA9IHVwO1xyXG4gICAgfVxyXG4gIH07XHJcblxyXG4gIGZvciAoY29uc3QgbmFtZSBvZiBSVU5USU1FX0dSQVBIX1JPT1RTKSB2aXNpdChuYW1lLCBST09ULCB0cnVlKTtcclxuICBmb3IgKGNvbnN0IG5hbWUgb2YgU0lOR0xFX1JVTlRJTUVfUEtHUykgdmlzaXQobmFtZSwgUk9PVCwgZmFsc2UpO1xyXG5cclxuICByZXR1cm4gWy4uLnZpc2l0ZWQudmFsdWVzKCldXHJcbiAgICAuZmlsdGVyKChlbnRyeSk6IGVudHJ5IGlzIE1pdFBhY2thZ2VFbnRyeSA9PiBlbnRyeSAhPT0gbnVsbClcclxuICAgIC5zb3J0KChhLCBiKSA9PiBhLm5hbWUubG9jYWxlQ29tcGFyZShiLm5hbWUpKTtcclxufVxyXG5cclxuY29uc3QgVklSVFVBTF9NSVRfSUQgPSAndmlydHVhbDptaXQtcGFja2FnZXMnO1xyXG5jb25zdCBSRVNPTFZFRF9WSVJUVUFMX01JVF9JRCA9IGBcXDAke1ZJUlRVQUxfTUlUX0lEfWA7XHJcblxyXG4vKiogXHU2M0QwXHU0RjlCIHZpcnR1YWw6bWl0LXBhY2thZ2VzIFx1ODY1QVx1NjJERlx1NkEyMVx1NTc1N1x1RkYwQ1x1NEY5Qlx1MzAwQ1x1OEJCRVx1N0Y2RSBcdTIxOTIgXHU1MTczXHU0RThFXHUzMDBEXHU2Mjk4XHU1M0UwXHU1QzU1XHU3OTNBIE1JVCBcdTRGOURcdThENTZcdTUzMDUgKi9cclxuZXhwb3J0IGZ1bmN0aW9uIG1pdFBhY2thZ2VzVmlydHVhbCgpOiBQbHVnaW4ge1xyXG4gIHJldHVybiB7XHJcbiAgICBuYW1lOiAndnJjcGEtbWl0LXBhY2thZ2VzLXZpcnR1YWwnLFxyXG4gICAgcmVzb2x2ZUlkKGlkKSB7XHJcbiAgICAgIGlmIChpZCA9PT0gVklSVFVBTF9NSVRfSUQpIHJldHVybiBSRVNPTFZFRF9WSVJUVUFMX01JVF9JRDtcclxuICAgICAgcmV0dXJuIG51bGw7XHJcbiAgICB9LFxyXG4gICAgbG9hZChpZCkge1xyXG4gICAgICBpZiAoaWQgIT09IFJFU09MVkVEX1ZJUlRVQUxfTUlUX0lEKSByZXR1cm4gbnVsbDtcclxuICAgICAgcmV0dXJuIGBleHBvcnQgZGVmYXVsdCAke0pTT04uc3RyaW5naWZ5KGNvbGxlY3RNaXRQYWNrYWdlcygpKX07XFxuYDtcclxuICAgIH0sXHJcbiAgfTtcclxufVxyXG4iLCAie1xyXG4gIFwiX2NvbW1lbnRcIjogXCJcdThGRDBcdTg4NENcdTY1RjZcdThENDRcdTZFOTBcdTZFMDVcdTUzNTVcdTMwMDJucG0gcnVuIGZldGNoLWFzc2V0cyBcdTRGOURcdTYzNkVcdTY3MkNcdTY1ODdcdTRFRjZcdTkxQ0RcdTVFRkEgcHVibGljLyBcdTRFMEJcdTc2ODQgd2FzbSBcdTRFMEVcdTZBMjFcdTU3OEJcdUZGMUJzaGEyNTYgXHU3NTI4XHU0RThFXHU2ODIxXHU5QThDXHVGRjBDVVJMIFx1NTE2OFx1OTBFOFx1NTZGQVx1NUI5QVx1NTIzMFx1NTE3N1x1NEY1M1x1NzI0OFx1NjcyQy9jb21taXRcdUZGMENcdTRFMERcdTk2OEZcdTRFMEFcdTZFMzhcdTY2RjRcdTY1QjBcdTZGMDJcdTc5RkJcdTMwMDJcIixcclxuICBcImNvcHlcIjogW1xyXG4gICAge1xyXG4gICAgICBcImRlc3RcIjogXCJwdWJsaWMvb3J0L29ydC13YXNtLXNpbWQtdGhyZWFkZWQuanNlcC5tanNcIixcclxuICAgICAgXCJmcm9tXCI6IFwib25ueHJ1bnRpbWUtd2ViL2Rpc3Qvb3J0LXdhc20tc2ltZC10aHJlYWRlZC5qc2VwLm1qc1wiLFxyXG4gICAgICBcInNoYTI1NlwiOiBcIjFjYmNiYThmMmM3NjljMWVlY2JhYjY2YTFiMWU1NWVmMTE3MDQ1MTViZjQzMDYzNzNlM2RiM2MzN2NmNmRjZDhcIlxyXG4gICAgfSxcclxuICAgIHtcclxuICAgICAgXCJkZXN0XCI6IFwicHVibGljL29ydC9vcnQtd2FzbS1zaW1kLXRocmVhZGVkLmpzZXAud2FzbVwiLFxyXG4gICAgICBcImZyb21cIjogXCJvbm54cnVudGltZS13ZWIvZGlzdC9vcnQtd2FzbS1zaW1kLXRocmVhZGVkLmpzZXAud2FzbVwiLFxyXG4gICAgICBcInNoYTI1NlwiOiBcImI0NTk3MGQwNjMyMzgzYTA1N2MyN2NhNWI2NjBiMjE2ZjhlMDBjMTdjZjhkYjlmNjIwN2I1ZTRhYmM4MzkzNjhcIlxyXG4gICAgfSxcclxuICAgIHtcclxuICAgICAgXCJkZXN0XCI6IFwicHVibGljL29ydC9vcnQtd2FzbS1zaW1kLXRocmVhZGVkLm1qc1wiLFxyXG4gICAgICBcImZyb21cIjogXCJvbm54cnVudGltZS13ZWIvZGlzdC9vcnQtd2FzbS1zaW1kLXRocmVhZGVkLm1qc1wiLFxyXG4gICAgICBcInNoYTI1NlwiOiBcIjMwZGQ4NTFkOWMwMDYyMjk0MDUwMGY3MWRkZDJmZjg4MjBjNWNiNjUyNzA4MTYwODAxNzViOTU4NzA1Mzg1YThcIlxyXG4gICAgfSxcclxuICAgIHtcclxuICAgICAgXCJkZXN0XCI6IFwicHVibGljL29ydC9vcnQtd2FzbS1zaW1kLXRocmVhZGVkLndhc21cIixcclxuICAgICAgXCJmcm9tXCI6IFwib25ueHJ1bnRpbWUtd2ViL2Rpc3Qvb3J0LXdhc20tc2ltZC10aHJlYWRlZC53YXNtXCIsXHJcbiAgICAgIFwic2hhMjU2XCI6IFwiNzFhZWYwNDk1OWM1YzFiNmRlNDYxYjY1MzhlMjA1OGUzMDY2MTAwMzRhODVhYWQyNzQyZDBjN2ZkNDUzM2ZlNFwiXHJcbiAgICB9LFxyXG4gICAge1xyXG4gICAgICBcImRlc3RcIjogXCJwdWJsaWMvbWVkaWFwaXBlL3dhc20vdmlzaW9uX3dhc21faW50ZXJuYWwuanNcIixcclxuICAgICAgXCJmcm9tXCI6IFwiQG1lZGlhcGlwZS90YXNrcy12aXNpb24vd2FzbS92aXNpb25fd2FzbV9pbnRlcm5hbC5qc1wiLFxyXG4gICAgICBcInNoYTI1NlwiOiBcIjRhOTdlMjUyMGJhNTA2YzY4MGVjZDZiYTZhY2ZiMTQ2ODg4YWZhMGUyNzQ2ZDU3ZjIwNTM1MmJjNmViYjgyZWJcIlxyXG4gICAgfSxcclxuICAgIHtcclxuICAgICAgXCJkZXN0XCI6IFwicHVibGljL21lZGlhcGlwZS93YXNtL3Zpc2lvbl93YXNtX2ludGVybmFsLndhc21cIixcclxuICAgICAgXCJmcm9tXCI6IFwiQG1lZGlhcGlwZS90YXNrcy12aXNpb24vd2FzbS92aXNpb25fd2FzbV9pbnRlcm5hbC53YXNtXCIsXHJcbiAgICAgIFwic2hhMjU2XCI6IFwiZjAwZWM0NzMxZmFhMjNiM2U3MTRkMDBlODhkNGQxMGUyZGY1YzBhNDI3ZDNhMmI0YWU2ZTM1MjZmZGQxNGVmN1wiXHJcbiAgICB9LFxyXG4gICAge1xyXG4gICAgICBcImRlc3RcIjogXCJwdWJsaWMvbWVkaWFwaXBlL3dhc20vdmlzaW9uX3dhc21fbm9zaW1kX2ludGVybmFsLmpzXCIsXHJcbiAgICAgIFwiZnJvbVwiOiBcIkBtZWRpYXBpcGUvdGFza3MtdmlzaW9uL3dhc20vdmlzaW9uX3dhc21fbm9zaW1kX2ludGVybmFsLmpzXCIsXHJcbiAgICAgIFwic2hhMjU2XCI6IFwiOTI3ZGVmN2I0NjVjNTFiODZlNGIzMDYwZjkzNjQ2YWNhNGUyNzEyMWY0YjhmYzA0ODM3ODZlNDA3ZWE5Y2YxZlwiXHJcbiAgICB9LFxyXG4gICAge1xyXG4gICAgICBcImRlc3RcIjogXCJwdWJsaWMvbWVkaWFwaXBlL3dhc20vdmlzaW9uX3dhc21fbm9zaW1kX2ludGVybmFsLndhc21cIixcclxuICAgICAgXCJmcm9tXCI6IFwiQG1lZGlhcGlwZS90YXNrcy12aXNpb24vd2FzbS92aXNpb25fd2FzbV9ub3NpbWRfaW50ZXJuYWwud2FzbVwiLFxyXG4gICAgICBcInNoYTI1NlwiOiBcIjM4MjFlYTliMWY3ZmI4YzU0OWVmMmEwNjRlZjVjODU3NTBiZjM3NWM1NDVhNDlmZDZlZWEwZGY0NGE5NWYxZjRcIlxyXG4gICAgfVxyXG4gIF0sXHJcbiAgXCJkb3dubG9hZFwiOiBbXHJcbiAgICB7XHJcbiAgICAgIFwiZGVzdFwiOiBcInB1YmxpYy9tb2RlbHMvZmFjZV9sYW5kbWFya2VyLnRhc2tcIixcclxuICAgICAgXCJ1cmxcIjogXCJodHRwczovL3N0b3JhZ2UuZ29vZ2xlYXBpcy5jb20vbWVkaWFwaXBlLW1vZGVscy9mYWNlX2xhbmRtYXJrZXIvZmFjZV9sYW5kbWFya2VyL2Zsb2F0MTYvMS9mYWNlX2xhbmRtYXJrZXIudGFza1wiLFxyXG4gICAgICBcInNpemVcIjogMzc1ODU5NixcclxuICAgICAgXCJzaGEyNTZcIjogXCI2NDE4NGUyMjliMjYzMTA3YmMyYjgwNGM2NjI1ZGIxMzQxZmYyYmI3MzE4NzRiMGJjYzJmZTY1NDRlMGJjOWZmXCIsXHJcbiAgICAgIFwibm90ZVwiOiBcIk1lZGlhUGlwZSBcdTRFQkFcdTgxMzhcdTUxNzNcdTk1MkVcdTcwQjlcIlxyXG4gICAgfSxcclxuICAgIHtcclxuICAgICAgXCJkZXN0XCI6IFwicHVibGljL21vZGVscy9zZWxmaWVfbXVsdGljbGFzc18yNTZ4MjU2LnRmbGl0ZVwiLFxyXG4gICAgICBcInVybFwiOiBcImh0dHBzOi8vc3RvcmFnZS5nb29nbGVhcGlzLmNvbS9tZWRpYXBpcGUtbW9kZWxzL2ltYWdlX3NlZ21lbnRlci9zZWxmaWVfbXVsdGljbGFzc18yNTZ4MjU2L2Zsb2F0MzIvMS9zZWxmaWVfbXVsdGljbGFzc18yNTZ4MjU2LnRmbGl0ZVwiLFxyXG4gICAgICBcInNpemVcIjogMTYzNzE4MzcsXHJcbiAgICAgIFwic2hhMjU2XCI6IFwiYzY3NDhiMTI1M2E5OTA2N2VmNzFmN2UyNmNhNzEwOTZjZDQ0OWJhZWZhOGYxMDE5MDBlYTIzMDE2NTA3ZTBlMFwiLFxyXG4gICAgICBcIm5vdGVcIjogXCJNZWRpYVBpcGUgXHU0RUJBXHU3MjY5XHU1OTFBXHU3QzdCXHU1MjA2XHU1MjcyXCJcclxuICAgIH1cclxuICBdXHJcbn1cclxuIl0sCiAgIm1hcHBpbmdzIjogIjtBQUFxTyxTQUFTLG9CQUFpQztBQUMvUSxPQUFPLFdBQVc7QUFDbEIsT0FBTyxpQkFBaUI7QUFDeEIsT0FBT0EsU0FBUTtBQUNmLE9BQU9DLFdBQVU7OztBQ0pzUCxPQUFPLFFBQVE7QUFDdFIsT0FBTyxVQUFVO0FBRGpCLElBQU0sbUNBQW1DO0FBVXpDLElBQU0sT0FBTyxLQUFLLFFBQVEsa0NBQVcsSUFBSTtBQUd6QyxJQUFNLFdBQW1DO0FBQUEsRUFDdkMsbUJBQW1CO0FBQUEsRUFDbkIsc0JBQXNCO0FBQUEsRUFDdEIsMkJBQTJCO0FBQUEsRUFDM0IsMkJBQTJCO0FBQUEsRUFDM0IscUJBQXFCO0FBQUEsRUFDckIsMEJBQTBCO0FBQzVCO0FBRUEsSUFBTSxTQUFTLENBQUMsbUJBQW1CLHlCQUF5QjtBQUU1RCxJQUFNLE9BQU8sb0JBQUksSUFBWTtBQUU3QixTQUFTLFlBQVksSUFBMkI7QUFDOUMsUUFBTSxPQUFPLEdBQUcsUUFBUSxPQUFPLEdBQUcsRUFBRSxNQUFNLEdBQUcsRUFBRSxDQUFDO0FBQ2hELFFBQU0sSUFBSSxLQUFLLE1BQU0sMkNBQTJDO0FBQ2hFLFNBQU8sSUFBSSxFQUFFLENBQUMsSUFBSTtBQUNwQjtBQUVPLFNBQVMsWUFBWSxLQUFhLE1BQTZCO0FBQ3BFLFFBQU0sWUFBc0IsQ0FBQztBQUM3QixRQUFNLE9BQU8sQ0FBQyxRQUFnQixTQUFTLE9BQU87QUFDNUMsZUFBVyxTQUFTLEdBQUcsWUFBWSxRQUFRLEVBQUUsZUFBZSxLQUFLLENBQUMsRUFBRSxLQUFLLENBQUMsR0FBRyxNQUFNLEVBQUUsS0FBSyxjQUFjLEVBQUUsSUFBSSxDQUFDLEdBQUc7QUFDaEgsWUFBTSxRQUFRLFNBQVMsTUFBTTtBQUM3QixVQUFJLENBQUMsVUFBVSxDQUFDLHlFQUF5RSxLQUFLLE1BQU0sSUFBSSxFQUFHO0FBQzNHLFlBQU0sT0FBTyxLQUFLLEtBQUssUUFBUSxNQUFNLElBQUk7QUFDekMsVUFBSSxNQUFNLFlBQVksRUFBRyxNQUFLLE1BQU0sUUFBUSxHQUFHO0FBQUEsZUFDdEMsTUFBTSxPQUFPLEVBQUcsV0FBVSxLQUFLLElBQUksS0FBSztBQUFBO0FBQUEsRUFBUSxHQUFHLGFBQWEsTUFBTSxNQUFNLEVBQUUsS0FBSyxDQUFDLEVBQUU7QUFBQSxJQUNqRztBQUFBLEVBQ0Y7QUFDQSxPQUFLLEdBQUc7QUFDUixRQUFNLFVBQVUsS0FBSyxNQUFNLEdBQUcsYUFBYSxLQUFLLEtBQUssS0FBSyxjQUFjLEdBQUcsTUFBTSxDQUFDLEVBQUU7QUFDcEYsUUFBTSxLQUFLLFNBQVMsR0FBRyxJQUFJLElBQUksT0FBTyxFQUFFLEtBQUssU0FBUyxJQUFJLE1BQ3BELEtBQUssV0FBVywwQkFBMEIsSUFBSSxTQUFTLHlCQUF5QixJQUFJO0FBRTFGLE1BQUksR0FBSSxXQUFVLEtBQUssSUFBSSxFQUFFO0FBQUE7QUFBQSxFQUFRLEdBQUcsYUFBYSxLQUFLLEtBQUssTUFBTSxFQUFFLEdBQUcsTUFBTSxFQUFFLEtBQUssQ0FBQyxFQUFFO0FBQzFGLFNBQU8sVUFBVSxTQUFTLFVBQVUsS0FBSyxNQUFNLElBQUk7QUFDckQ7QUFFQSxTQUFTLFFBQVEsS0FBdUI7QUFDdEMsYUFBVyxNQUFNLEtBQUs7QUFDcEIsVUFBTSxPQUFPLFlBQVksRUFBRTtBQUMzQixRQUFJLEtBQU0sTUFBSyxJQUFJLElBQUk7QUFBQSxFQUN6QjtBQUNGO0FBR0EsU0FBUyxpQkFBMkI7QUFDbEMsUUFBTSxNQUFnQixDQUFDO0FBQ3ZCLFFBQU0sUUFBUSxDQUFDLE1BQWMsU0FBaUI7QUFFNUMsYUFBUyxNQUFNLFVBQVU7QUFDdkIsWUFBTSxPQUFPLEtBQUssS0FBSyxLQUFLLGdCQUFnQixJQUFJO0FBQ2hELFVBQUksR0FBRyxXQUFXLEtBQUssS0FBSyxNQUFNLGNBQWMsQ0FBQyxHQUFHO0FBQ2xELGNBQU0sTUFBTSxLQUFLLFFBQVEsT0FBTyxHQUFHO0FBQ25DLFlBQUksSUFBSSxTQUFTLEdBQUcsRUFBRztBQUN2QixZQUFJLEtBQUssR0FBRztBQUNaLGNBQU0sS0FBSyxLQUFLLE1BQU0sR0FBRyxhQUFhLEtBQUssS0FBSyxNQUFNLGNBQWMsR0FBRyxNQUFNLENBQUM7QUFDOUUsbUJBQVcsS0FBSyxPQUFPLEtBQUssRUFBRSxHQUFHLEdBQUcsY0FBYyxHQUFHLEdBQUcscUJBQXFCLENBQUMsRUFBRyxPQUFNLEdBQUcsSUFBSTtBQUM5RjtBQUFBLE1BQ0Y7QUFDQSxZQUFNLEtBQUssS0FBSyxRQUFRLEdBQUc7QUFDM0IsVUFBSSxPQUFPLElBQUs7QUFDaEIsWUFBTTtBQUFBLElBQ1I7QUFBQSxFQUNGO0FBQ0EsUUFBTSxPQUFPLEtBQUssTUFBTSxHQUFHLGFBQWEsS0FBSyxLQUFLLE1BQU0sY0FBYyxHQUFHLE1BQU0sQ0FBQztBQUNoRixhQUFXLEtBQUssT0FBTyxLQUFLLEVBQUUsR0FBRyxLQUFLLGNBQWMsR0FBRyxLQUFLLHFCQUFxQixDQUFDLEVBQUcsT0FBTSxHQUFHLElBQUk7QUFDbEcsU0FBTztBQUNUO0FBRUEsU0FBUyxTQUFpQjtBQUN4QixRQUFNLFdBQVcsS0FBSyxNQUFNLEdBQUcsYUFBYSxLQUFLLEtBQUssTUFBTSxjQUFjLEdBQUcsTUFBTSxDQUFDLEVBQUU7QUFDdEYsUUFBTSxPQUFPLG9CQUFJLElBQXFGO0FBQ3RHLFFBQU0sUUFBUSxDQUFDLEdBQUcsTUFBTSxHQUFHLE9BQU8sSUFBSSxDQUFDLE1BQU0sS0FBSyxLQUFLLE1BQU0sZ0JBQWdCLENBQUMsRUFBRSxRQUFRLE9BQU8sR0FBRyxDQUFDLEdBQUcsR0FBRyxlQUFlLENBQUM7QUFDekgsYUFBVyxRQUFRLE9BQU87QUFDeEIsVUFBTSxLQUFLLEtBQUssS0FBSyxNQUFNLGNBQWM7QUFDekMsUUFBSSxDQUFDLEdBQUcsV0FBVyxFQUFFLEVBQUc7QUFDeEIsVUFBTSxJQUFJLEtBQUssTUFBTSxHQUFHLGFBQWEsSUFBSSxNQUFNLENBQUM7QUFDaEQsUUFBSSxDQUFDLEVBQUUsUUFBUSxFQUFFLFNBQVMsU0FBVTtBQUNwQyxVQUFNLE1BQU0sR0FBRyxFQUFFLElBQUksSUFBSSxFQUFFLE9BQU87QUFDbEMsUUFBSSxLQUFLLElBQUksR0FBRyxFQUFHO0FBQ25CLFVBQU0sVUFBVSxPQUFPLEVBQUUsWUFBWSxXQUFXLEVBQUUsVUFBVSxFQUFFLFNBQVMsUUFBUTtBQUMvRSxTQUFLLElBQUksS0FBSyxFQUFFLE1BQU0sRUFBRSxNQUFNLFNBQVMsRUFBRSxTQUFTLFNBQVMsTUFBTSxZQUFZLE1BQU0sRUFBRSxJQUFJLEVBQUUsQ0FBQztBQUFBLEVBQzlGO0FBQ0EsUUFBTSxPQUFPLENBQUMsR0FBRyxLQUFLLE9BQU8sQ0FBQyxFQUFFLEtBQUssQ0FBQyxHQUFHLE1BQU0sRUFBRSxLQUFLLGNBQWMsRUFBRSxJQUFJLENBQUM7QUFDM0UsUUFBTSxVQUFVLEtBQUssT0FBTyxDQUFDLE1BQU0sQ0FBQyxFQUFFLElBQUk7QUFDMUMsTUFBSSxRQUFRLE9BQVEsT0FBTSxJQUFJLE1BQU0sbUNBQW1DLFFBQVEsSUFBSSxDQUFDLE1BQU0sR0FBRyxFQUFFLElBQUksSUFBSSxFQUFFLE9BQU8sRUFBRSxFQUFFLEtBQUssSUFBSSxDQUFDLEVBQUU7QUFFaEksUUFBTSxPQUFPLElBQUksT0FBTyxFQUFFO0FBQzFCLFFBQU0sUUFBa0IsQ0FBQztBQUN6QixRQUFNLEtBQUssR0FBRyxhQUFhLEtBQUssS0FBSyxNQUFNLHdCQUF3QixHQUFHLE1BQU0sRUFBRSxLQUFLLENBQUM7QUFDcEYsYUFBVyxLQUFLLEdBQUcsWUFBWSxLQUFLLEtBQUssTUFBTSxVQUFVLENBQUMsRUFBRSxLQUFLLEdBQUc7QUFDbEUsVUFBTSxLQUFLLEdBQUcsSUFBSTtBQUFBLFdBQWMsQ0FBQztBQUFBLEVBQUssSUFBSTtBQUFBO0FBQUEsRUFBTyxHQUFHLGFBQWEsS0FBSyxLQUFLLE1BQU0sWUFBWSxDQUFDLEdBQUcsTUFBTSxFQUFFLEtBQUssQ0FBQyxFQUFFO0FBQUEsRUFDbkg7QUFDQSxRQUFNO0FBQUEsSUFDSixHQUFHLElBQUk7QUFBQSwrQkFBa0MsS0FBSyxNQUFNO0FBQUEsRUFBTSxJQUFJO0FBQUE7QUFBQSxJQUM1RCxLQUFLLElBQUksQ0FBQyxNQUFNLEdBQUcsRUFBRSxJQUFJLElBQUksRUFBRSxPQUFPLEtBQUssRUFBRSxPQUFPLEVBQUUsRUFBRSxLQUFLLElBQUk7QUFBQSxFQUNyRTtBQUNBLGFBQVcsS0FBSyxNQUFNO0FBQ3BCLFVBQU0sS0FBSyxHQUFHLElBQUk7QUFBQSxFQUFLLEVBQUUsSUFBSSxJQUFJLEVBQUUsT0FBTyxNQUFNLEVBQUUsT0FBTztBQUFBLEVBQU0sSUFBSTtBQUFBO0FBQUEsRUFBTyxFQUFFLFFBQVEsWUFBWSxFQUFFLE9BQU8sbUNBQW1DLEVBQUU7QUFBQSxFQUNoSjtBQUNBLFNBQU8sTUFBTSxLQUFLLFFBQVEsSUFBSTtBQUNoQztBQUdPLFNBQVMsa0JBQTBCO0FBQ3hDLFNBQU87QUFBQSxJQUNMLE1BQU07QUFBQSxJQUNOLE9BQU87QUFBQSxJQUNQLGlCQUFpQjtBQUNmLGNBQVEsS0FBSyxhQUFhLENBQUM7QUFBQSxJQUM3QjtBQUFBLEVBQ0Y7QUFDRjtBQUdPLFNBQVMsb0JBQTRCO0FBQzFDLFNBQU87QUFBQSxJQUNMLE1BQU07QUFBQSxJQUNOLE9BQU87QUFBQSxJQUNQLGFBQWE7QUFBRSxXQUFLLE1BQU07QUFBQSxJQUFHO0FBQUEsSUFDN0IsaUJBQWlCO0FBQ2YsY0FBUSxLQUFLLGFBQWEsQ0FBQztBQUMzQixXQUFLLFNBQVMsRUFBRSxNQUFNLFNBQVMsVUFBVSwyQkFBMkIsUUFBUSxPQUFPLEVBQUUsQ0FBQztBQUFBLElBQ3hGO0FBQUEsRUFDRjtBQUNGO0FBV0EsSUFBTSxzQkFBc0I7QUFBQSxFQUMxQjtBQUFBLEVBQ0E7QUFBQSxFQUNBO0FBQUEsRUFDQTtBQUFBLEVBQ0E7QUFBQSxFQUNBO0FBQUEsRUFDQTtBQUFBLEVBQ0E7QUFBQSxFQUNBO0FBQ0Y7QUFDQSxJQUFNLHNCQUFzQixDQUFDLFlBQVksYUFBYTtBQUV0RCxTQUFTLG9CQUFvQixJQUE0QztBQUN2RSxNQUFJLE1BQU0sT0FBTyxHQUFHLGFBQWEsV0FBVyxHQUFHLFNBQVMsS0FBSyxJQUFJO0FBQ2pFLE1BQUksQ0FBQyxLQUFLO0FBQ1IsVUFBTSxPQUFPLEdBQUc7QUFDaEIsVUFBTSxVQUFVLE9BQU8sU0FBUyxXQUM1QixPQUNDLFFBQVEsT0FBTyxTQUFTLFlBQVksT0FBUSxLQUEyQixRQUFRLFdBQzdFLEtBQXlCLE1BQzFCO0FBQ04sVUFBTSxRQUFRLEtBQUssRUFBRSxRQUFRLFVBQVUsRUFBRSxFQUFFLFFBQVEsVUFBVSxFQUFFLEVBQUUsUUFBUSxhQUFhLFVBQVU7QUFDaEcsUUFBSSxPQUFPLENBQUMsZUFBZSxLQUFLLEdBQUcsS0FBSyxxQkFBcUIsS0FBSyxHQUFHLEdBQUc7QUFDdEUsWUFBTSxzQkFBc0IsR0FBRztBQUFBLElBQ2pDO0FBQUEsRUFDRjtBQUNBLFNBQU8sZ0JBQWdCLEtBQUssR0FBRyxJQUFJLE1BQU07QUFDM0M7QUFFQSxTQUFTLGlCQUFpQixLQUFhLE1BQTZCO0FBQ2xFLFFBQU0sTUFBTSxZQUFZLEtBQUssSUFBSTtBQUNqQyxNQUFJLENBQUMsSUFBSyxRQUFPO0FBQ2pCLFFBQU0sUUFBUSxJQUFJLE1BQU0sd0NBQXdDO0FBQ2hFLFNBQU8sUUFBUSxNQUFNLENBQUMsRUFBRSxLQUFLLElBQUk7QUFDbkM7QUFHTyxTQUFTLHFCQUF3QztBQUN0RCxRQUFNLFVBQVUsb0JBQUksSUFBb0M7QUFFeEQsUUFBTSxTQUFTLENBQUMsS0FBYSxZQUFxQjtBQUNoRCxVQUFNLFNBQVMsS0FBSyxLQUFLLEtBQUssY0FBYztBQUM1QyxRQUFJLENBQUMsR0FBRyxXQUFXLE1BQU0sRUFBRztBQUM1QixVQUFNLEtBQUssS0FBSyxNQUFNLEdBQUcsYUFBYSxRQUFRLE1BQU0sQ0FBQztBQUNyRCxVQUFNLE9BQU8sT0FBTyxHQUFHLFNBQVMsV0FBVyxHQUFHLE9BQU87QUFDckQsVUFBTSxNQUFNLEdBQUcsSUFBSSxJQUFJLEdBQUcsT0FBTztBQUNqQyxRQUFJLENBQUMsUUFBUSxRQUFRLElBQUksR0FBRyxFQUFHO0FBQy9CLFFBQUksS0FBSyxXQUFXLFNBQVMsS0FBSyxTQUFTLGdCQUFnQjtBQUN6RCxjQUFRLElBQUksS0FBSyxJQUFJO0FBQ3JCO0FBQUEsSUFDRjtBQUNBLFVBQU0sU0FBUyxHQUFHO0FBQ2xCLFVBQU0sTUFBTSxPQUFPLFdBQVcsV0FDMUIsU0FDQyxVQUFVLE9BQU8sV0FBVyxZQUFZLE9BQVEsT0FBOEIsU0FBUyxXQUNyRixPQUE0QixPQUM3QjtBQUNOLFVBQU0sVUFBVSxPQUFPLEdBQUcsWUFBWSxXQUFXLEdBQUcsVUFBVTtBQUM5RCxVQUFNLGdCQUFnQixHQUFHLFdBQVcsS0FBSyxLQUFLLEtBQUssYUFBYSxDQUFDO0FBQ2pFLFVBQU0sY0FBYyxRQUFRLFNBQVM7QUFDckMsVUFBTSxPQUFPLGNBQWMsWUFBWSxLQUFLLElBQUksSUFBSTtBQUNwRCxRQUFJLGVBQWUsQ0FBQyxLQUFNLE9BQU0sSUFBSSxNQUFNLHVDQUF1QyxHQUFHLEVBQUU7QUFDdEYsWUFBUTtBQUFBLE1BQ047QUFBQSxNQUNBLGNBQ0k7QUFBQSxRQUNFO0FBQUEsUUFDQTtBQUFBLFFBQ0EsU0FBUyxpQkFBaUIsUUFBUSxRQUFRLEdBQUcsR0FBRyxpQ0FBaUM7QUFBQSxRQUNqRixLQUFLLG9CQUFvQixFQUFFO0FBQUEsUUFDM0IsV0FBVyxpQkFBaUIsS0FBSyxJQUFJO0FBQUEsUUFDckM7QUFBQSxNQUNGLElBQ0E7QUFBQSxJQUNOO0FBQ0EsUUFBSSxTQUFTO0FBQ1gsaUJBQVcsT0FBTyxPQUFPLEtBQUssRUFBRSxHQUFJLEdBQUcsY0FBeUIsR0FBSSxHQUFHLHFCQUFnQyxDQUFDLEdBQUc7QUFDekcsY0FBTSxLQUFLLEtBQUssSUFBSTtBQUFBLE1BQ3RCO0FBQUEsSUFDRjtBQUFBLEVBQ0Y7QUFFQSxRQUFNLFFBQVEsQ0FBQyxNQUFjLE1BQWMsWUFBcUI7QUFDOUQsYUFBUyxNQUFNLFVBQVU7QUFDdkIsWUFBTSxPQUFPLEtBQUssS0FBSyxLQUFLLGdCQUFnQixJQUFJO0FBQ2hELFVBQUksR0FBRyxXQUFXLEtBQUssS0FBSyxNQUFNLGNBQWMsQ0FBQyxHQUFHO0FBQ2xELGVBQU8sTUFBTSxPQUFPO0FBQ3BCO0FBQUEsTUFDRjtBQUNBLFlBQU0sS0FBSyxLQUFLLFFBQVEsR0FBRztBQUMzQixVQUFJLE9BQU8sSUFBSztBQUNoQixZQUFNO0FBQUEsSUFDUjtBQUFBLEVBQ0Y7QUFFQSxhQUFXLFFBQVEsb0JBQXFCLE9BQU0sTUFBTSxNQUFNLElBQUk7QUFDOUQsYUFBVyxRQUFRLG9CQUFxQixPQUFNLE1BQU0sTUFBTSxLQUFLO0FBRS9ELFNBQU8sQ0FBQyxHQUFHLFFBQVEsT0FBTyxDQUFDLEVBQ3hCLE9BQU8sQ0FBQyxVQUFvQyxVQUFVLElBQUksRUFDMUQsS0FBSyxDQUFDLEdBQUcsTUFBTSxFQUFFLEtBQUssY0FBYyxFQUFFLElBQUksQ0FBQztBQUNoRDtBQUVBLElBQU0saUJBQWlCO0FBQ3ZCLElBQU0sMEJBQTBCLEtBQUssY0FBYztBQUc1QyxTQUFTLHFCQUE2QjtBQUMzQyxTQUFPO0FBQUEsSUFDTCxNQUFNO0FBQUEsSUFDTixVQUFVLElBQUk7QUFDWixVQUFJLE9BQU8sZUFBZ0IsUUFBTztBQUNsQyxhQUFPO0FBQUEsSUFDVDtBQUFBLElBQ0EsS0FBSyxJQUFJO0FBQ1AsVUFBSSxPQUFPLHdCQUF5QixRQUFPO0FBQzNDLGFBQU8sa0JBQWtCLEtBQUssVUFBVSxtQkFBbUIsQ0FBQyxDQUFDO0FBQUE7QUFBQSxJQUMvRDtBQUFBLEVBQ0Y7QUFDRjs7O0FDL1FBO0FBQUEsRUFDRSxVQUFZO0FBQUEsRUFDWixNQUFRO0FBQUEsSUFDTjtBQUFBLE1BQ0UsTUFBUTtBQUFBLE1BQ1IsTUFBUTtBQUFBLE1BQ1IsUUFBVTtBQUFBLElBQ1o7QUFBQSxJQUNBO0FBQUEsTUFDRSxNQUFRO0FBQUEsTUFDUixNQUFRO0FBQUEsTUFDUixRQUFVO0FBQUEsSUFDWjtBQUFBLElBQ0E7QUFBQSxNQUNFLE1BQVE7QUFBQSxNQUNSLE1BQVE7QUFBQSxNQUNSLFFBQVU7QUFBQSxJQUNaO0FBQUEsSUFDQTtBQUFBLE1BQ0UsTUFBUTtBQUFBLE1BQ1IsTUFBUTtBQUFBLE1BQ1IsUUFBVTtBQUFBLElBQ1o7QUFBQSxJQUNBO0FBQUEsTUFDRSxNQUFRO0FBQUEsTUFDUixNQUFRO0FBQUEsTUFDUixRQUFVO0FBQUEsSUFDWjtBQUFBLElBQ0E7QUFBQSxNQUNFLE1BQVE7QUFBQSxNQUNSLE1BQVE7QUFBQSxNQUNSLFFBQVU7QUFBQSxJQUNaO0FBQUEsSUFDQTtBQUFBLE1BQ0UsTUFBUTtBQUFBLE1BQ1IsTUFBUTtBQUFBLE1BQ1IsUUFBVTtBQUFBLElBQ1o7QUFBQSxJQUNBO0FBQUEsTUFDRSxNQUFRO0FBQUEsTUFDUixNQUFRO0FBQUEsTUFDUixRQUFVO0FBQUEsSUFDWjtBQUFBLEVBQ0Y7QUFBQSxFQUNBLFVBQVk7QUFBQSxJQUNWO0FBQUEsTUFDRSxNQUFRO0FBQUEsTUFDUixLQUFPO0FBQUEsTUFDUCxNQUFRO0FBQUEsTUFDUixRQUFVO0FBQUEsTUFDVixNQUFRO0FBQUEsSUFDVjtBQUFBLElBQ0E7QUFBQSxNQUNFLE1BQVE7QUFBQSxNQUNSLEtBQU87QUFBQSxNQUNQLE1BQVE7QUFBQSxNQUNSLFFBQVU7QUFBQSxNQUNWLE1BQVE7QUFBQSxJQUNWO0FBQUEsRUFDRjtBQUNGOzs7QUY1REEsSUFBTUMsb0NBQW1DO0FBU3pDLFNBQVMsdUJBQStCO0FBQ3RDLE1BQUksU0FBUztBQUNiLFNBQU87QUFBQSxJQUNMLE1BQU07QUFBQSxJQUNOLGVBQWUsUUFBUTtBQUFFLGVBQVNDLE1BQUssUUFBUSxPQUFPLE1BQU0sT0FBTyxNQUFNLE1BQU07QUFBQSxJQUFHO0FBQUEsSUFDbEYsY0FBYztBQUNaLGlCQUFXLFNBQVMsQ0FBQyxHQUFHLHdCQUFjLE1BQU0sR0FBRyx3QkFBYyxRQUFRLEdBQUc7QUFDdEUsY0FBTSxTQUFTQSxNQUFLLFFBQVFDLG1DQUFXLE1BQU0sSUFBSTtBQUNqRCxZQUFJLENBQUNDLElBQUcsV0FBVyxNQUFNLEVBQUc7QUFDNUIsY0FBTSxTQUFTRixNQUFLLEtBQUssUUFBUSxNQUFNLEtBQUssUUFBUSxhQUFhLEVBQUUsQ0FBQztBQUNwRSxRQUFBRSxJQUFHLFVBQVVGLE1BQUssUUFBUSxNQUFNLEdBQUcsRUFBRSxXQUFXLEtBQUssQ0FBQztBQUN0RCxRQUFBRSxJQUFHLGFBQWEsUUFBUSxNQUFNO0FBQUEsTUFDaEM7QUFBQSxJQUNGO0FBQUEsRUFDRjtBQUNGO0FBR0EsSUFBTSxZQUFZO0FBQUEsRUFDaEIsOEJBQThCO0FBQUEsRUFDOUIsZ0NBQWdDO0FBQ2xDO0FBR0EsU0FBUyxjQUFzQjtBQUM3QixTQUFPO0FBQUEsSUFDTCxNQUFNO0FBQUEsSUFDTixnQkFBZ0IsUUFBUTtBQUN0QixhQUFPLFlBQVksSUFBSSxDQUFDLEtBQUssS0FBSyxTQUFTO0FBQ3pDLGNBQU0sTUFBTSxJQUFJLE9BQU87QUFDdkIsY0FBTSxVQUFVLENBQUMsR0FBRyx3QkFBYyxNQUFNLEdBQUcsd0JBQWMsUUFBUSxFQUFFLEtBQUssT0FBSyxNQUFNLEVBQUUsS0FBSyxRQUFRLGFBQWEsRUFBRSxNQUFNLElBQUksTUFBTSxHQUFHLEVBQUUsQ0FBQyxDQUFDO0FBQ3hJLFlBQUksQ0FBQyxRQUFTLFFBQU8sS0FBSztBQUMxQixjQUFNLE9BQU9GLE1BQUssS0FBS0MsbUNBQVcsVUFBVSxtQkFBbUIsSUFBSSxNQUFNLEdBQUcsRUFBRSxDQUFDLENBQUMsQ0FBQztBQUNqRixZQUFJLENBQUNDLElBQUcsV0FBVyxJQUFJLEVBQUcsUUFBTyxLQUFLO0FBQ3RDLGNBQU0sT0FBTyxLQUFLLFNBQVMsT0FBTyxJQUFJLHFCQUFxQixjQUFjLEtBQUssSUFBSSxJQUFJLG9CQUFvQjtBQUMxRyxZQUFJLFVBQVUsZ0JBQWdCLElBQUk7QUFDbEMsbUJBQVcsQ0FBQyxHQUFHLENBQUMsS0FBSyxPQUFPLFFBQVEsU0FBUyxFQUFHLEtBQUksVUFBVSxHQUFHLENBQUM7QUFDbEUsWUFBSSxVQUFVLGdDQUFnQyxhQUFhO0FBQzNELFFBQUFBLElBQUcsaUJBQWlCLElBQUksRUFBRSxLQUFLLEdBQUc7QUFBQSxNQUNwQyxDQUFDO0FBQUEsSUFDSDtBQUFBLEVBQ0Y7QUFDRjtBQUVBLElBQU8sc0JBQVEsYUFBYTtBQUFBLEVBQzFCLFdBQVc7QUFBQSxFQUNYLFNBQVMsQ0FBQyxZQUFZLEdBQUcsTUFBTSxHQUFHLFlBQVksR0FBRyxtQkFBbUIsR0FBRyxrQkFBa0IsR0FBRyxxQkFBcUIsQ0FBQztBQUFBLEVBQ2xILFFBQVE7QUFBQSxJQUNOLE1BQU07QUFBQSxJQUNOLE1BQU07QUFBQSxJQUNOLFNBQVM7QUFBQSxFQUNYO0FBQUEsRUFDQSxTQUFTO0FBQUEsSUFDUCxTQUFTO0FBQUEsRUFDWDtBQUFBLEVBQ0EsY0FBYztBQUFBLElBQ1osU0FBUyxDQUFDLG1CQUFtQix5QkFBeUI7QUFBQSxFQUN4RDtBQUFBLEVBQ0EsUUFBUTtBQUFBLElBQ04sUUFBUTtBQUFBLElBQ1IsU0FBUyxNQUFNLENBQUMsZ0JBQWdCLENBQUM7QUFBQSxFQUNuQztBQUNGLENBQUM7IiwKICAibmFtZXMiOiBbImZzIiwgInBhdGgiLCAiX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUiLCAicGF0aCIsICJfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZGlybmFtZSIsICJmcyJdCn0K
