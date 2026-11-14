#!/usr/bin/env node
/**
 * 重建 public/ 下的运行时资源（ort / mediapipe 的 wasm + AI 模型）。
 * 这些文件不进 git（单文件超 GitHub 100MB 上限），靠本脚本按 scripts/assets.manifest.json 恢复。
 *
 *   node scripts/fetch-assets.mjs            缺失或校验失败时才复制/下载
 *   node scripts/fetch-assets.mjs --check    只校验现有文件，不写盘（退出码 1 表示有缺失）
 *   node scripts/fetch-assets.mjs --force    无视现有文件，全部重建
 *   node scripts/fetch-assets.mjs --quiet    只输出结果，不打印进度
 */
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'scripts', 'assets.manifest.json');
const argv = new Set(process.argv.slice(2));
const CHECK = argv.has('--check');
const FORCE = argv.has('--force');
const QUIET = argv.has('--quiet') || CHECK;

const abs = (p) => path.join(ROOT, ...p.split('/'));
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

function hashOf(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

/** 返回文件的 sha256；不存在/不可读返回 null */
async function existingHash(file) {
  try {
    const st = await fs.stat(file);
    if (!st.isFile()) return null;
    return await hashOf(file);
  } catch {
    return null;
  }
}

function progress(label, done, total) {
  if (QUIET || !total) return;
  const pct = ((done / total) * 100).toFixed(1).padStart(5);
  process.stdout.write(`\r  ${pct}%  ${mb(done)} / ${mb(total)}  ${label}   `);
}

const TLS_CODES = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

let curlAvailable = null;
function hasCurl() {
  if (curlAvailable === null) {
    const r = spawnSync('curl', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' });
    curlAvailable = r.status === 0;
  }
  return curlAvailable;
}

async function viaFetch({ url, size, dest }, tmp) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get('content-length')) || size || 0;
  const handle = await fs.open(tmp, 'w');
  let done = 0;
  let lastTick = 0;
  try {
    for await (const chunk of res.body) {
      await handle.write(chunk);
      done += chunk.length;
      const now = Date.now();
      if (now - lastTick >= 250) {
        lastTick = now;
        progress(path.basename(dest), done, total);
      }
    }
  } finally {
    await handle.close();
    if (!QUIET) process.stdout.write('\n');
  }
}

/** 本机有 HTTPS 拦截（企业代理 / 杀软）时 fetch 会报证书错误，改用系统 curl（同样走系统信任库） */
function viaCurl({ url }, tmp) {
  return new Promise((resolve, reject) => {
    const args = ['--fail', '--location', '--retry', '3', '--retry-delay', '2', '--no-progress-meter', '--output', tmp];
    if (QUIET) args.unshift('--silent', '--show-error');
    args.push(url);
    const child = spawn('curl', args, { stdio: ['ignore', 'ignore', QUIET ? 'ignore' : 'inherit'], shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`curl 退出码 ${code}`))));
  });
}

async function download(entry) {
  const out = abs(entry.dest);
  await fs.mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.part`;

  try {
    await viaFetch(entry, tmp);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    const code = err.cause?.code || err.code;
    if (TLS_CODES.has(code) && hasCurl()) {
      console.log(`  ! TLS 校验失败（本机有 HTTPS 拦截），改用系统 curl 下载`);
      await viaCurl(entry, tmp);
    } else if (TLS_CODES.has(code)) {
      throw new Error(`${err.cause.message}；本机存在 HTTPS 拦截，可试 NODE_OPTIONS=--use-system-ca 或设置 NODE_EXTRA_CA_CERTS`);
    } else {
      throw err;
    }
  }

  const got = await hashOf(tmp).catch(() => null);
  if (got !== entry.sha256) {
    await fs.rm(tmp, { force: true });
    throw new Error(`校验失败：期望 ${entry.sha256}，实际 ${got || '（无文件）'}`);
  }
  await fs.rm(out, { force: true });
  await fs.rename(tmp, out);
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  const failures = [];
  let restored = 0;
  let intact = 0;

  // 1) 从 node_modules 复制 wasm（随依赖版本自动更新）
  if (!QUIET) console.log('\n[1/2] wasm 运行时（来自 node_modules）');
  for (const entry of manifest.copy) {
    const dest = abs(entry.dest);
    const src = path.join(ROOT, 'node_modules', ...entry.from.split('/'));
    const current = FORCE ? null : await existingHash(dest);

    if (current === entry.sha256) {
      intact++;
      if (!QUIET) console.log(`  ✓ ${entry.dest}`);
      continue;
    }
    if (CHECK) {
      failures.push(`${entry.dest}（${current ? '校验不符' : '缺失'}）`);
      if (!QUIET) console.log(`  ✗ ${entry.dest}`);
      continue;
    }

    const srcHash = await existingHash(src);
    if (!srcHash) {
      failures.push(`${entry.dest}（缺少来源 ${entry.from}，先运行 npm install）`);
      console.log(`  ✗ ${entry.dest}  缺少 ${entry.from}，先运行 npm install`);
      continue;
    }
    if (srcHash !== entry.sha256) {
      console.log(`  ! ${entry.dest}  依赖版本已变，按 node_modules 现有文件复制（清单中的 sha256 需更新）`);
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(src, dest);
    restored++;
    if (!QUIET) console.log(`  + ${entry.dest}`);
  }

  // 2) 下载模型
  const totalSize = manifest.download.reduce((a, e) => a + (e.size || 0), 0);
  if (!QUIET) console.log(`\n[2/2] AI 模型（共 ${mb(totalSize)}）`);
  for (const entry of manifest.download) {
    const dest = abs(entry.dest);
    const current = FORCE ? null : await existingHash(dest);

    if (current === entry.sha256) {
      intact++;
      if (!QUIET) console.log(`  ✓ ${entry.dest}`);
      continue;
    }
    if (CHECK) {
      failures.push(`${entry.dest}（${current ? '校验不符' : '缺失'}）`);
      if (!QUIET) console.log(`  ✗ ${entry.dest}`);
      continue;
    }

    if (!QUIET) console.log(`  ↓ ${entry.dest}  ${mb(entry.size || 0)}${entry.note ? `  — ${entry.note}` : ''}`);
    try {
      await download(entry);
      restored++;
    } catch (err) {
      failures.push(`${entry.dest}（${err.message}）`);
      console.log(`  ✗ ${entry.dest}  下载失败：${err.message}`);
    }
  }

  // 汇总
  const total = manifest.copy.length + manifest.download.length;
  const summary = `${intact}/${total} 个文件已就绪` + (restored ? `，本次重建 ${restored} 个` : '');
  if (failures.length) {
    console.log(`\n✗ ${summary}，${failures.length} 个未解决：`);
    for (const f of failures) console.log(`   · ${f}`);
    process.exit(1);
  }
  console.log(`\n✓ ${summary}${CHECK ? '（--check 模式，未写盘）' : ''}`);
}

main().catch((err) => {
  console.error(`\n✗ ${err.message}`);
  process.exit(1);
});
