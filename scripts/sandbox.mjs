#!/usr/bin/env node
/**
 * 沙盒环境（隔离的 userData）
 *
 * 用独立的配置目录启动应用，用来在“从未启动过”的干净状态下验证启动流程
 * （首次语言选择 → 可选 AI 模型向导、可选模型下载/移除等），
 * 不会读写日常使用中的 %APPDATA%\VRC Photo Atelier。
 *
 * 用法：
 *   node scripts/sandbox.mjs                 新建/复用沙盒，构建后启动
 *   node scripts/sandbox.mjs --fresh         清空沙盒配置（模拟首次启动）
 *   node scripts/sandbox.mjs --fresh --keep-models
 *                                            清空配置但保留已下载的可选模型
 *   node scripts/sandbox.mjs --no-build      跳过构建，直接用现有 dist
 *   node scripts/sandbox.mjs --dev           连接 Vite 开发服务器热更新（可选模型无法真正加载）
 *   node scripts/sandbox.mjs --profile=test  使用另一个沙盒（默认 default）
 *   node scripts/sandbox.mjs --seed-models   复制日常配置里已下载的可选模型
 *   node scripts/sandbox.mjs --list          列出所有沙盒及其状态
 *   node scripts/sandbox.mjs --clean         删除沙盒后退出（可加 --profile=xxx）
 *
 * 沙盒目录：<仓库>/tmp/env/<profile>（tmp/ 已在 .gitignore 中）
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ENV_ROOT = path.join(ROOT, 'tmp', 'env');
const DEV_PORT = 5173;
const APP_NAME = JSON.parse(fs.readFileSync(new URL('../electron/brand.json', import.meta.url), 'utf8')).name;

const argv = process.argv.slice(2);
const has = (...names) => names.some((n) => argv.includes(n));
const option = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const colors = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (colors ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s) => paint('2', s);
const bold = (s) => paint('1', s);
const warn = (s) => paint('33', s);
const fail = (s) => paint('31', s);
const ok = (s) => paint('32', s);
const die = (msg) => {
  console.error(`\n${fail('✖')} ${msg}\n`);
  process.exit(1);
};

function usage() {
  const text = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const doc = text.slice(text.indexOf('/**') + 3, text.indexOf('*/'));
  console.log(doc.split('\n').map((l) => l.replace(/^ \* ?/, '')).join('\n').trim());
}

/* ─────────────────────────── 路径与状态 ─────────────────────────── */

const profile = option('profile', 'default');
if (!/^[A-Za-z0-9._-]+$/.test(profile)) die('--profile 只能包含字母、数字、点、下划线、短横线。');
const userData = path.join(ENV_ROOT, profile);

function assertInsideEnvRoot(target) {
  const base = path.resolve(ENV_ROOT) + path.sep;
  if (!path.resolve(target).startsWith(base)) die(`拒绝操作沙盒之外的目录：${target}`);
}

/** 日常使用的配置目录（与 Electron 的默认 userData 一致），仅用于只读复制 */
function dailyUserData() {
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), APP_NAME);
  }
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', APP_NAME);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), APP_NAME);
}

function readState(dir) {
  const configFile = path.join(dir, 'vrcpa-config.json');
  let config = null;
  try {
    config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  } catch {
    /* 还没有配置文件 = 从未保存过设置 */
  }
  const language = config?.settings?.language ?? null;
  const modelsDir = path.join(dir, 'optional-models');
  let models = [];
  try {
    models = fs.readdirSync(modelsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(modelsDir, d.name, 'receipt.json')))
      .map((d) => d.name);
  } catch {
    /* 没下载过可选模型 */
  }
  return { exists: fs.existsSync(dir), firstRun: !language, language, models, config };
}

/** 判断某个沙盒里这次启动会不会进首次向导 */
function describe(state) {
  if (state.firstRun) return '尚未启动过 · 会显示首次启动向导';
  return `已配置 language=${state.language}`;
}

/* ─────────────────────────── 子命令 ─────────────────────────── */

function listProfiles() {
  console.log(`\n${bold('沙盒目录')} ${dim(ENV_ROOT)}\n`);
  const names = fs.existsSync(ENV_ROOT)
    ? fs.readdirSync(ENV_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name)
    : [];
  if (!names.length) {
    console.log(dim('  （还没有创建过沙盒）\n'));
    return;
  }
  for (const name of names.sort()) {
    const state = readState(path.join(ENV_ROOT, name));
    const models = state.models.length ? ` · 可选模型: ${state.models.join(', ')}` : ' · 没有可选模型';
    console.log(`  ${bold(name.padEnd(12))} ${describe(state)}${dim(models)}`);
  }
  console.log(`\n${dim('  重置某个沙盒：node scripts/sandbox.mjs --fresh --profile=<名字>')}\n`);
}

function cleanProfile() {
  if (!fs.existsSync(userData)) {
    console.log(dim(`\n沙盒 ${profile} 本来就不存在。\n`));
    return;
  }
  assertInsideEnvRoot(userData);
  const state = readState(userData);
  fs.rmSync(userData, { recursive: true, force: true });
  const models = state.models.length ? dim(`（含 ${state.models.length} 个可选模型）`) : '';
  console.log(`\n${ok('✔')} 已删除沙盒 ${bold(profile)}${models}\n`);
}

/** 清空沙盒 = 回到“首次启动”，可选保留已下载的可选模型以免重新下载 */
function resetProfile() {
  assertInsideEnvRoot(userData);
  const state = readState(userData);
  const keepModels = has('--keep-models');
  const modelsDir = path.join(userData, 'optional-models');
  let stash = null;
  if (keepModels && state.models.length) {
    stash = path.join(ENV_ROOT, `.${profile}.models-stash`);
    fs.rmSync(stash, { recursive: true, force: true });
    fs.cpSync(modelsDir, stash, { recursive: true });
  }
  fs.rmSync(userData, { recursive: true, force: true });
  fs.mkdirSync(userData, { recursive: true });
  if (stash) {
    fs.cpSync(stash, modelsDir, { recursive: true });
    fs.rmSync(stash, { recursive: true, force: true });
    console.log(`${ok('✔')} 保留 ${state.models.length} 个可选模型`);
  }
  console.log(`${ok('✔')} 已重置沙盒 ${bold(profile)}（下次启动 = 首次启动）`);
}

function seedModels() {
  const from = path.join(dailyUserData(), 'optional-models');
  const to = path.join(userData, 'optional-models');
  const names = fs.existsSync(from)
    ? fs.readdirSync(from, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    : [];
  if (!names.length) {
    console.log(warn(`\n日常配置里没有已下载的可选模型（${from}），跳过。\n`));
    return;
  }
  fs.mkdirSync(to, { recursive: true });
  for (const name of names) fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true, force: true });
  console.log(`${ok('✔')} 已复制可选模型：${names.join(', ')}`);
}

/* ─────────────────────────── 启动 ─────────────────────────── */

function electronBinary() {
  let bin;
  try {
    bin = require('electron');
  } catch {
    die('找不到 electron，请先在仓库根目录执行 npm install。');
  }
  if (typeof bin !== 'string' || !fs.existsSync(bin)) die('electron 可执行文件缺失，请执行 npm install 重新安装。');
  return bin;
}

function build() {
  console.log(`\n${bold('› 构建')} ${dim('npm run build（含 tsc 类型检查与运行时资源同步）')}\n`);
  const res = spawnSync('npm run build', { cwd: ROOT, stdio: 'inherit', shell: true });
  if (res.status !== 0) die('构建失败，沙盒启动已中止。');
}

async function waitForServer(url, timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      await fetch(url, { cache: 'no-store' });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return false;
}

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  } catch {
    /* 已经退出 */
  }
}

async function launch() {
  const useDev = has('--dev');
  const electron = electronBinary();
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (useDev && !fs.existsSync(viteBin)) die('找不到 vite，请先执行 npm install。');
  if (!useDev && !has('--no-build')) build();
  if (!useDev && !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    die('dist/index.html 不存在，去掉 --no-build 让沙盒先构建。');
  }

  fs.mkdirSync(userData, { recursive: true });
  const state = readState(userData);

  console.log(`\n${bold('沙盒环境')} ${dim('（与日常使用的配置完全隔离）')}`);
  console.log(`  配置目录  ${userData}`);
  console.log(`  状态      ${state.firstRun ? warn(describe(state)) : describe(state)}`);
  console.log(`  模式      ${useDev ? '开发模式（vite dev server + electron --dev）' : '打包预览（dist + electron .）'}`);
  if (useDev) {
    console.log(warn('  注意      开发模式下 /models/ 由 Vite 提供，可选模型下载后无法真正加载；'));
    console.log(warn('            完整验证启动向导与模型流程请用默认的打包预览模式。'));
  }

  let vite = null;
  const env = { ...process.env, VRCPA_USER_DATA: userData };

  if (useDev) {
    console.log(`\n${bold('› Vite')} ${dim(`http://localhost:${DEV_PORT}/`)}\n`);
    vite = spawn(process.execPath, [viteBin, '--port', String(DEV_PORT)], { cwd: ROOT, stdio: 'inherit', env });
    const ready = await waitForServer(`http://localhost:${DEV_PORT}/`);
    if (!ready) {
      killTree(vite);
      die(`Vite 在 60 秒内没有就绪（端口 ${DEV_PORT} 可能被占用）。`);
    }
  }

  console.log(`\n${bold('› 启动应用')}\n`);
  const app = spawn(electron, ['.', ...(useDev ? ['--dev'] : [])], { cwd: ROOT, stdio: 'inherit', env });

  let shuttingDown = false;
  const shutdown = (code) => {
    if (shuttingDown) return;
    shuttingDown = true;
    killTree(vite);
    process.exit(code);
  };
  process.on('SIGINT', () => shutdown(130));
  process.on('SIGTERM', () => shutdown(143));

  app.on('exit', (code) => {
    if (vite) killTree(vite);
    console.log(`\n${ok('✔')} 应用已退出${code ? `（退出码 ${code}）` : ''}。沙盒保留在 ${dim(userData)}`);
    console.log(dim('  想再走一遍首次启动向导：node scripts/sandbox.mjs --fresh\n'));
    process.exit(code ?? 0);
  });
  app.on('error', (e) => {
    killTree(vite);
    die(`启动失败：${e.message}`);
  });
}

/* ─────────────────────────── 入口 ─────────────────────────── */

if (has('-h', '--help')) {
  usage();
  process.exit(0);
}
if (has('--list')) {
  listProfiles();
  process.exit(0);
}
if (has('--clean')) {
  cleanProfile();
  process.exit(0);
}

fs.mkdirSync(ENV_ROOT, { recursive: true });
if (has('--fresh')) resetProfile();
if (has('--seed-models')) seedModels();
await launch();
