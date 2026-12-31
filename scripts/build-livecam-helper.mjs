#!/usr/bin/env node
/**
 * Build and optionally package the standalone Windows Electron LiveCam Helper extension
 * (`protocolVersion = 1`) for GitHub Releases distribution (DG-5 / task/todo-161.md).
 *
 * Usage:
 *   node scripts/build-livecam-helper.mjs --dist-only     # Build & audit dist-livecam/
 *   node scripts/build-livecam-helper.mjs --pack          # Build dist-livecam/ + Windows zip + manifest JSON
 *   node scripts/build-livecam-helper.mjs --skip-build --dist-only
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_LIVECAM = path.join(ROOT, 'dist-livecam');
const RELEASE_DIR = path.join(ROOT, 'release-livecam');
const PROTOCOL_VERSION = 1;

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const aboutMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'about-meta.json'), 'utf8'));

const args = new Set(process.argv.slice(2));
const skipBuild = args.has('--skip-build');
const doPack = args.has('--pack');

function runOrThrow(command, cmdArgs, extraOpts = {}) {
  const res = spawnSync(command, cmdArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    ...extraOpts,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status ?? 'signal'}): ${command} ${cmdArgs.join(' ')}`);
  }
}

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function auditDistLivecam() {
  if (!fs.existsSync(path.join(DIST_LIVECAM, 'livecam.html'))) {
    throw new Error('dist-livecam/livecam.html was not generated');
  }
  for (const forbiddenDir of ['ort', 'mediapipe', 'models']) {
    if (fs.existsSync(path.join(DIST_LIVECAM, forbiddenDir))) {
      throw new Error(`dist-livecam/${forbiddenDir} must not be bundled in LiveCam helper`);
    }
  }
  const files = walkFiles(DIST_LIVECAM);
  let totalBytes = 0;
  const violations = [];
  for (const file of files) {
    const rel = path.relative(DIST_LIVECAM, file).replace(/\\/g, '/');
    const size = fs.statSync(file).size;
    totalBytes += size;
    if (/\.(wasm|tflite|task|onnx)$/i.test(rel)) {
      violations.push(`forbidden binary runtime: ${rel}`);
    }
    if (/noto-sans/i.test(rel)) {
      violations.push(`forbidden CJK webfont: ${rel}`);
    }
  }
  if (violations.length) {
    throw new Error(`dist-livecam bloat audit failed:\n  - ${violations.join('\n  - ')}`);
  }
  return { fileCount: files.length, totalBytes };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function traceRelativeRequires(entryFiles) {
  const seen = new Set();
  const queue = entryFiles.map((f) => path.resolve(ROOT, f));
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
      let target = path.resolve(path.dirname(file), match[1]);
      if (!fs.existsSync(target) && fs.existsSync(`${target}.cjs`)) target = `${target}.cjs`;
      if (!fs.existsSync(target) && fs.existsSync(`${target}.json`)) target = `${target}.json`;
      if (!fs.existsSync(target)) {
        throw new Error(`Unresolved relative require "${match[1]}" in ${path.relative(ROOT, file)}`);
      }
      queue.push(target);
    }
  }
  return [...seen].map((f) => path.relative(ROOT, f).replace(/\\/g, '/')).sort();
}

function packWindowsExtension() {
  if (process.platform !== 'win32') {
    throw new Error('LiveCam Electron extension packaging is Windows-only.');
  }
  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  const tracedElectronFiles = traceRelativeRequires([
    'electron/livecam-helper-main.cjs',
    'electron/livecam-helper-preload.cjs',
  ]);

  const helperConfig = {
    appId: 'io.github.sukiromu52.vrcphotoatelier.livecam',
    productName: 'VRC Photo Atelier LiveCam',
    executableName: 'VRCPA-LiveCam',
    electronLanguages: ['en-US', 'ja', 'zh-CN', 'zh-TW'],
    directories: {
      output: 'release-livecam',
      buildResources: 'build',
    },
    extraMetadata: {
      main: 'electron/livecam-helper-main.cjs',
    },
    files: [
      'dist-livecam/**/*',
      ...tracedElectronFiles,
      'build/icon.png',
      'package.json',
      '!dist/**/*',
      '!dist-tauri/**/*',
      '!src/**/*',
      '!src-tauri/**/*',
      '!scripts/**/*',
    ],
    asar: true,
    asarUnpack: [
      'electron/brand.json',
      'node_modules/@napolab/texture-bridge*/**',
    ],
    npmRebuild: false,
    win: {
      target: ['dir'],
      icon: 'build/icon.png',
      extraResources: [
        {
          from: 'build/vcam/',
          to: 'vcam',
          filter: ['*.dll', '*.node'],
        },
      ],
    },
  };

  const tmpCfg = path.join(RELEASE_DIR, 'electron-builder-livecam.json');
  fs.writeFileSync(tmpCfg, JSON.stringify(helperConfig, null, 2));

  const builderBin = path.join(ROOT, 'node_modules', '.bin', 'electron-builder.cmd');
  runOrThrow(builderBin, ['--win', 'dir', '--config', tmpCfg], { shell: true });

  const unpackedDir = path.join(RELEASE_DIR, 'win-unpacked');
  if (!fs.existsSync(path.join(unpackedDir, 'VRCPA-LiveCam.exe'))) {
    throw new Error('Expected release-livecam/win-unpacked/VRCPA-LiveCam.exe after electron-builder');
  }

  const version = pkg.version;
  const assetName = `vrcpa-livecam-win-x64-v${version}.zip`;
  const zipPath = path.join(RELEASE_DIR, assetName);
  // Use .NET ZipFile (Deflate / standard ZIP headers) compatible with Rust `extract_zip_safely`
  const psScript = `
    $ErrorActionPreference = 'Stop';
    Add-Type -AssemblyName System.IO.Compression.FileSystem;
    if (Test-Path -LiteralPath $env:ZIP_OUT) { Remove-Item -LiteralPath $env:ZIP_OUT -Force };
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
      $env:ZIP_SRC,
      $env:ZIP_OUT,
      [System.IO.Compression.CompressionLevel]::Optimal,
      $false
    );
  `;
  runOrThrow('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    env: { ...process.env, ZIP_SRC: unpackedDir, ZIP_OUT: zipPath },
  });

  const size = fs.statSync(zipPath).size;
  const sha256 = sha256File(zipPath);
  const repoUrl = String(aboutMeta.repository?.url || 'https://github.com/VRCPA/VRC-Photo-Atelier').replace(/\/+$/, '');
  const tag = process.env.VRCPA_RELEASE_TAG || `v${version}`;
  const manifest = {
    protocolVersion: PROTOCOL_VERSION,
    version,
    minAppVersion: version,
    assetName,
    downloadUrl: `${repoUrl}/releases/download/${tag}/${assetName}`,
    size,
    sha256,
  };
  const manifestPath = path.join(RELEASE_DIR, 'livecam-extension-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  fs.rmSync(tmpCfg, { force: true });

  console.log(
    `Packaged Windows LiveCam Helper: ${assetName} (${(size / 1048576).toFixed(2)} MB, sha256=${sha256.slice(0, 12)}...)`,
  );
  console.log(`Manifest written: ${manifestPath}`);
}

if (!skipBuild) {
  const viteCli = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  runOrThrow(process.execPath, [viteCli, 'build', '--config', 'vite.livecam.config.ts']);
}

const { fileCount, totalBytes } = auditDistLivecam();
console.log(
  `Verified slim dist-livecam/: ${fileCount} files, ${(totalBytes / 1048576).toFixed(2)} MB (0 WASM, 0 AI models, 0 CJK webfonts).`,
);

if (doPack) {
  packWindowsExtension();
}
