#!/usr/bin/env node
/**
 * Build frontend assets for Tauri into `dist-tauri/`, excluding `dist/ort/` WASM
 * (DG-2 = B1 uses native Rust `ort` instead of browser ONNX Runtime WASM).
 * Electron's `dist/` remains untouched so Electron dev/tests keep working side-by-side.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const TARGET = path.join(ROOT, 'dist-tauri');

if (!process.argv.includes('--skip-build')) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['run', 'build'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

fs.rmSync(TARGET, { recursive: true, force: true });
fs.mkdirSync(TARGET, { recursive: true });

for (const entry of fs.readdirSync(DIST, { withFileTypes: true })) {
  if (entry.name === 'ort') continue;
  fs.cpSync(path.join(DIST, entry.name), path.join(TARGET, entry.name), { recursive: true });
}

if (fs.existsSync(path.join(TARGET, 'ort'))) {
  throw new Error('dist-tauri/ort must not exist under DG-2 = B1');
}

const totalBytes = (() => {
  let bytes = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else bytes += fs.statSync(full).size;
    }
  };
  walk(TARGET);
  return bytes;
})();

console.log(`Prepared dist-tauri/ (${(totalBytes / 1048576).toFixed(2)} MB, dist/ort excluded).`);
