#!/usr/bin/env node
/**
 * todo-21 第一部分：性能基准脚本
 *
 * 通过 Electron 启动真实应用，打开测试相册（由 scripts/gen-test-library.mjs 生成），
 * 记录加载、缩略图、滚动和主进程响应时间，并输出 Markdown 表格。
 *
 * 用法：
 *   node scripts/bench-library.cjs --library <测试相册目录> [选项]
 *
 * 选项：
 *   --library <目录>     test library（包含 manifest.json），必填
 *   --app-root <目录>    应用根目录（默认当前仓库）
 *   --profile <目录>     Electron userData（默认 tmp/bench-profile）
 *   --runs <次数>        每种场景的次数，默认 3
 *   --seconds <秒>       自动滚动测试时长，默认 5
 *   --out-dir <目录>     Markdown 输出目录，默认 task/bench
 *   --label <文字>       写入报表的说明（例如 "改造前基线"）
 *   --build              运行前执行 npm run build
 *   --timeout <毫秒>     单次运行的等待上限，默认 300000
 *
 * 说明：
 *  - 本脚本不修改产品代码。测量点优先读取 window.__vrcpaBench（尚未接入时使用 DOM 回退）。
 *  - “主进程事件循环延迟 p95”暂用 renderer → main 的 IPC 往返延迟近似，真实值需要产品代码打点，
 *    需求见报表末尾“待产品代码接入的测量点”。
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { createRequire } = require('node:module');
const { performance } = require('node:perf_hooks');

const SCRIPT_ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
function option(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const library = option('library');
if (has('help') || argv.includes('-h')) {
  const text = fs.readFileSync(__filename, 'utf8');
  console.log(text.slice(text.indexOf('/**') + 3, text.indexOf('*/')).split('\n').map((l) => l.replace(/^ \* ?/, '')).join('\n').trim());
  process.exit(0);
}
if (!library) {
  console.error('缺少 --library <测试相册目录>。用 --help 查看用法。');
  process.exit(1);
}
const libraryDir = path.resolve(library);
const appRoot = path.resolve(option('app-root', SCRIPT_ROOT));
const profileDir = path.resolve(option('profile', path.join(SCRIPT_ROOT, 'tmp', 'bench-profile')));
const runs = Math.max(1, Number(option('runs', '3')) || 3);
const scrollSeconds = Math.max(2, Number(option('seconds', '5')) || 5);
const outDir = path.resolve(option('out-dir', path.join(SCRIPT_ROOT, 'task', 'bench')));
const label = option('label', '');
const timeoutMs = Math.max(10_000, Number(option('timeout', '300000')) || 300000);
const doBuild = has('build');

/* ─────────────────────────── 环境准备 ─────────────────────────── */

function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(libraryDir, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

const manifest = readManifest();
if (!manifest) console.warn('注意：测试相册没有 manifest.json，无法确定照片总数，将等待卡片数量稳定后继续。');

function electronBinary() {
  const req = createRequire(path.join(appRoot, 'package.json'));
  let bin;
  try {
    bin = req('electron');
  } catch {
    throw new Error(`找不到 ${appRoot} 下的 electron，请先在该目录执行 npm install。`);
  }
  if (typeof bin !== 'string' || !fs.existsSync(bin)) throw new Error('electron 可执行文件缺失。');
  return bin;
}

function electronVersion() {
  try {
    return createRequire(path.join(appRoot, 'package.json'))('electron/package.json').version;
  } catch {
    return 'unknown';
  }
}

function gitCommit(root) {
  try {
    return spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

function build() {
  console.log('构建应用：npm run build');
  const res = spawnSync('npm', ['run', 'build'], { cwd: appRoot, stdio: 'inherit', shell: true });
  if (res.status !== 0) throw new Error('构建失败。');
}

if (doBuild) build();
if (!fs.existsSync(path.join(appRoot, 'dist', 'index.html'))) {
  console.error(`找不到 ${path.join(appRoot, 'dist', 'index.html')}，请先构建（加 --build）或改用 --app-root。`);
  process.exit(1);
}

/* ─────────────────────────── 配置与缓存 ─────────────────────────── */

function seedProfile() {
  fs.mkdirSync(profileDir, { recursive: true });
  const configFile = path.join(profileDir, 'vrcpa-config.json');
  let config = {};
  try { config = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch { config = {}; }
  const key = process.platform === 'win32' ? libraryDir.toLowerCase() : libraryDir;
  config.lastWorkspace = libraryDir;
  config.recent = [libraryDir, ...(Array.isArray(config.recent) ? config.recent : []).filter((p) => p !== libraryDir)].slice(0, 8);
  config.settings = {
    ...(config.settings || {}),
    language: 'zh',
    theme: 'dark',
    openLastWorkspace: true,
    autoSaveEnabled: false,
    libraryMode: 'standard',
  };
  config.vrcWarned = [...new Set([...(Array.isArray(config.vrcWarned) ? config.vrcWarned : []), key])];
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
}

/** 冷启动：删除缩略图 / metadata 的持久缓存（todo-16 / todo-20 的目录名）。 */
function clearCaches() {
  for (const name of ['thumb-cache', 'meta-cache']) {
    fs.rmSync(path.join(profileDir, name), { recursive: true, force: true });
  }
}
function cachesExist() {
  return ['thumb-cache', 'meta-cache'].some((name) => fs.existsSync(path.join(profileDir, name)));
}

/* ─────────────────────────── CDP 客户端 ─────────────────────────── */

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        const detail = message.params?.exceptionDetails;
        this.errors.push(detail?.exception?.description || detail?.text || 'renderer exception');
      }
    });
  }

  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('CDP 连接超时')); }, 15_000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(new Cdp(ws)); });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP 连接失败')); });
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails;
      throw new Error(detail.exception?.description || detail.text || 'renderer 脚本异常');
    }
    return result.result?.value;
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

/* ─────────────────────────── 启动与采集 ─────────────────────────── */

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForPageTarget(port, deadline) {
  while (performance.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && /app:\/\/|index\.html/.test(t.url || ''));
      if (page?.webSocketDebuggerUrl) return page;
    } catch {
      /* 应用还没启动 */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`等待应用窗口超时（${Math.round((deadline - performance.now()) / 1000)}s）`);
}

function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    child.once('exit', finish);
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      /* 已退出 */
    }
    setTimeout(finish, 5000);
  });
}

/** 页面内的采集脚本：等待卡片 / 首屏缩略图 / metadata，返回 performance.now() 时间点。 */
function collectScript(expectedTotal, timeout) {
  return `(async () => {
    const expected = ${JSON.stringify(expectedTotal)};
    const deadline = performance.now() + ${timeout};
    const marks = { firstCards: null, allCards: null, firstScreenThumbs: null, metadataDone: null };
    const mark = (name) => {
      if (marks[name] != null) return;
      marks[name] = performance.now();
      try { performance.mark('vrcpa-bench:' + name); } catch { /* ignore */ }
    };
    const readHook = () => { try { return window.__vrcpaBench?.state || null; } catch { return null; } };
    const cards = () => document.querySelectorAll('.library-grid-card').length;
    const countText = () => {
      const el = document.querySelector('.library-count');
      if (!el) return 0;
      const nums = (el.textContent || '').match(/\\d[\\d,]*/g);
      return nums ? Number(nums[nums.length - 1].replace(/,/g, '')) : 0;
    };
    const visibleImagesReady = () => {
      const scroller = document.querySelector('.library-grid-view');
      if (!scroller) return false;
      const box = scroller.getBoundingClientRect();
      const imgs = [...document.querySelectorAll('.library-card-img-wrap img')].filter((img) => {
        const r = img.getBoundingClientRect();
        return r.width > 0 && r.bottom > box.top && r.top < box.bottom;
      });
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    };
    let lastCards = 0;
    let stableSince = performance.now();
    let loadedAtEnd = 0;
    while (performance.now() < deadline) {
      const hook = readHook();
      const n = cards();
      if (!marks.firstCards && (n > 0 || (hook && (hook.cardsRendered > 0 || hook.total > 0)))) {
        mark('firstCards');
      }
      const loaded = hook && typeof hook.total === 'number' && hook.total > 0
        ? hook.total
        : Math.max(countText(), n);
      if (!marks.allCards && marks.firstCards) {
        if (expected ? loaded >= expected : (n > 0 && n === lastCards && performance.now() - stableSince > 2000)) {
          mark('allCards');
          loadedAtEnd = loaded;
        }
      }
      if (n !== lastCards) { lastCards = n; stableSince = performance.now(); }
      if (!marks.firstScreenThumbs && visibleImagesReady()) mark('firstScreenThumbs');
      if (!marks.metadataDone) {
        if (hook && typeof hook.done === 'number' && typeof hook.total === 'number' && hook.total > 0 && hook.done >= hook.total) {
          mark('metadataDone');
        } else if (marks.allCards && (document.querySelector('.library-load-status.is-complete') || !document.querySelector('.library-load-status'))) {
          mark('metadataDone');
        }
      }
      if (marks.allCards && marks.firstScreenThumbs && marks.metadataDone) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const hook = readHook();
    const hookMarks = hook && hook.marks ? hook.marks : {};
    for (const key of Object.keys(marks)) {
      if (typeof hookMarks[key] === 'number') marks[key] = hookMarks[key];
    }
    return {
      marks,
      loaded: loadedAtEnd,
      expected,
      hookSeen: !!hook,
      hook: hook ? { total: hook.total, done: hook.done, errors: hook.errors } : null,
      cardsInDom: cards(),
      welcome: !!document.querySelector('.welcome-screen'),
    };
  })()`;
}

/** 页面内的滚动测试：自动滚动到底，统计每秒帧数、最长单帧和 IPC 往返延迟。 */
function scrollScript(seconds) {
  return `(async () => {
    const seconds = ${seconds};
    const scroller = document.querySelector('.library-grid-view');
    if (!scroller) return { error: '找不到 .library-grid-view' };
    const deltas = [];
    const pings = [];
    const ping = window.vrcpa && window.vrcpa.getState;
    const pingTimer = setInterval(async () => {
      if (!ping) return;
      const t = performance.now();
      try { await ping.call(window.vrcpa); pings.push(performance.now() - t); }
      catch { pings.push(-1); }
    }, 100);
    const started = performance.now();
    await new Promise((resolve) => {
      let last = started;
      const total = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const tick = (ts) => {
        deltas.push(ts - last);
        last = ts;
        const elapsed = ts - started;
        scroller.scrollTop = total * Math.min(1, elapsed / (seconds * 1000));
        if (elapsed < seconds * 1000) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    clearInterval(pingTimer);
    const fpsPerSecond = [];
    let acc = 0;
    let frames = 0;
    for (const d of deltas) {
      acc += d;
      frames++;
      if (acc >= 1000) { fpsPerSecond.push(Math.round((frames * 1000) / acc)); acc = 0; frames = 0; }
    }
    if (acc > 0 && frames > 0) fpsPerSecond.push(Math.round((frames * 1000) / acc));
    const sorted = deltas.slice(1).sort((a, b) => a - b);
    const p95 = (values) => {
      const a = values.filter((v) => v >= 0).sort((x, y) => x - y);
      return a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(a.length * 0.95))] * 10) / 10 : null;
    };
    return {
      fpsPerSecond,
      fpsAvg: Math.round((deltas.length / seconds) * 10) / 10,
      longestFrame: sorted.length ? Math.round(sorted[sorted.length - 1] * 10) / 10 : 0,
      pingP95: p95(pings),
      pings: pings.length,
      scrollHeight: scroller.scrollHeight,
    };
  })()`;
}

async function runOnce() {
  seedProfile();
  const port = await freePort();
  const electron = electronBinary();
  const child = spawn(electron, ['.', `--remote-debugging-port=${port}`], {
    cwd: appRoot,
    env: { ...process.env, VRCPA_USER_DATA: profileDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const append = (chunk) => { log = (log + chunk.toString()).slice(-8000); };
  child.stdout.on('data', append);
  child.stderr.on('data', append);

  const started = performance.now();
  let cdp = null;
  const pageDeadline = started + Math.min(timeoutMs, 60_000);
  try {
    const page = await waitForPageTarget(port, pageDeadline);
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    /** 页面可能刚好在导航，执行上下文被销毁时重试。 */
    const evaluate = async (expression) => {
      let lastError;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          return await cdp.evaluate(expression);
        } catch (error) {
          lastError = error;
          if (!/Execution context|Cannot find context|navigated/i.test(error.message)) throw error;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      throw lastError;
    };
    const collected = await evaluate(collectScript(manifest?.files?.length ?? null, timeoutMs));
    if (collected.welcome) throw new Error('应用停留在欢迎界面（没有自动打开工作目录）。');
    if (!collected.marks.firstCards) throw new Error('等待首批卡片超时。');
    // 让缩略图和滚动测量都基于稳定后的图库
    await new Promise((r) => setTimeout(r, 500));
    const scroll = await evaluate(scrollScript(scrollSeconds));
    return {
      ...collected.marks,
      loaded: collected.loaded,
      cardsInDom: collected.cardsInDom,
      hookSeen: collected.hookSeen,
      hook: collected.hook,
      scroll,
      wallSeconds: Math.round((performance.now() - started) / 100) / 10,
      rendererErrors: cdp.errors.slice(0, 20),
    };
  } catch (error) {
    throw new Error(`${error.message}\n--- Electron 输出（末尾）---\n${log}`);
  } finally {
    cdp?.close();
    await killTree(child);
  }
}

/* ─────────────────────────── 统计与输出 ─────────────────────────── */

const median = (values) => {
  const a = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : Math.round(((a[mid - 1] + a[mid]) / 2) * 10) / 10;
};

const metricRows = [
  { key: 'firstCards', label: '首批卡片出现', unit: 'ms', target: { cold: 200, hot: 200 } },
  { key: 'allCards', label: '全部卡片就绪', unit: 'ms', target: { hot: 300 } },
  { key: 'firstScreenThumbs', label: '首屏缩略图完成', unit: 'ms', target: { cold: 1500, hot: 150 } },
  { key: 'metadataDone', label: 'metadata 完成', unit: 'ms' },
  { key: 'scrollFpsAvg', label: '滚动平均帧率', unit: 'fps', higherBetter: true },
  { key: 'longestFrame', label: '最长单帧', unit: 'ms' },
  { key: 'mainLoopP95', label: '主进程响应延迟 p95（IPC 往返近似）', unit: 'ms', target: { cold: 100, hot: 100 } },
];

function rowValue(result, key) {
  if (!result || result.error) return null;
  if (key === 'scrollFpsAvg') return result.scroll?.fpsAvg ?? null;
  if (key === 'longestFrame') return result.scroll?.longestFrame ?? null;
  if (key === 'mainLoopP95') return result.scroll?.pingP95 ?? null;
  return typeof result[key] === 'number' ? result[key] : null;
}

function throughput(result) {
  if (!result || result.error || !result.metadataDone || !result.loaded) return null;
  return Math.round((result.loaded / (result.metadataDone / 1000)) * 10) / 10;
}

function renderScenario(name, results, cacheState) {
  const lines = [`### ${name}（${results.length} 次）`, '', '| 指标 | 各次结果 | 中位数 | 目标 | 达标 |', '|---|---|---|---|---|'];
  for (const row of metricRows) {
    const values = results.map((r) => rowValue(r, row.key));
    const med = median(values);
    const target = row.target?.[cacheState];
    let pass = '';
    if (target != null && med != null) pass = row.higherBetter ? (med >= target ? '✅' : '❌') : (med <= target ? '✅' : '❌');
    lines.push(`| ${row.label} | ${values.map((v) => (v == null ? '—' : v)).join(' / ')} | ${med ?? '—'} | ${target != null ? (row.higherBetter ? `≥ ${target}` : `< ${target}`) : '—'} | ${pass} |`);
  }
  const rates = results.map(throughput);
  const rateMed = median(rates);
  const ratePass = rateMed != null ? (rateMed >= 500 ? '✅' : '❌') : '';
  lines.push(`| metadata 吞吐 | ${rates.map((v) => (v == null ? '—' : `${v} 张/秒`)).join(' / ')} | ${rateMed ?? '—'} 张/秒 | ≥ 500 | ${ratePass} |`);
  lines.push('');
  const errors = results.map((r, i) => r.error ? `- 第 ${i + 1} 次失败：${String(r.error).split('\n')[0]}` : '').filter(Boolean);
  if (errors.length) { lines.push('失败：', ...errors, ''); }
  const fpsLines = results.map((r, i) => r.scroll?.fpsPerSecond ? `- 第 ${i + 1} 次每秒帧数：${r.scroll.fpsPerSecond.join(', ')}` : '').filter(Boolean);
  if (fpsLines.length) lines.push('<details><summary>滚动测试明细</summary>', '', ...fpsLines, '', '</details>', '');
  return lines.join('\n');
}

function pad(n) { return String(n).padStart(2, '0'); }
function dateStamp(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function timeStamp(d = new Date()) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }

async function main() {
  console.log(`基准开始：相册 ${libraryDir}（${manifest?.files?.length ?? '未知'} 张）`);
  console.log(`应用 ${appRoot} · Electron ${electronVersion()} · ${runs} 次 × 冷/热启动`);

  const results = { cold: [], hot: [] };
  for (const scenario of ['cold', 'hot']) {
    for (let i = 0; i < runs; i++) {
      if (scenario === 'cold') clearCaches();
      const tag = `${scenario === 'cold' ? '冷启动' : '热启动'} ${i + 1}/${runs}`;
      process.stdout.write(`  ${tag} … `);
      try {
        const result = await runOnce();
        results[scenario].push(result);
        const f = rowValue(result, 'firstCards');
        const a = rowValue(result, 'allCards');
        const t = rowValue(result, 'firstScreenThumbs');
        console.log(`首批卡片 ${f ?? '—'}ms · 全部 ${a ?? '—'}ms · 首屏缩略图 ${t ?? '—'}ms`);
      } catch (error) {
        results[scenario].push({ error: error.message });
        console.log(`失败：${String(error.message).split('\n')[0]}`);
      }
    }
  }

  const hookSeen = [...results.cold, ...results.hot].some((r) => r.hookSeen);
  const cacheAvailable = cachesExist();
  const now = new Date();
  const report = [
    `## ${dateStamp(now)} ${timeStamp(now)}${label ? ` · ${label}` : ''}`,
    '',
    `- 应用：\`${appRoot}\` · git \`${gitCommit(appRoot)}\` · Electron ${electronVersion()}`,
    `- 测试相册：\`${libraryDir}\`（${manifest?.files?.length ?? '?'} 张，大图 ${manifest?.big ?? '?'} 张）`,
    `- 次数：冷启动 ${runs} 次、热启动 ${runs} 次，取中位数；滚动测试每次 ${scrollSeconds} 秒`,
    '- 吞吐 = 已加载照片数 / metadata 完成时间（包含目录发现与首次绘制），因此是偏保守的下限值。',
    '',
    renderScenario('冷启动（删除 thumb-cache / meta-cache）', results.cold, 'cold'),
    renderScenario('热启动', results.hot, 'hot'),
    `> 说明：${cacheAvailable ? '当前存在持久缓存目录。' : '当前代码没有 disk 级的 thumb-cache / meta-cache（todo-16 / todo-20 未合并），冷/热启动结果会基本相同。'}`,
    '',
  ];

  if (!hookSeen) {
    report.push(
      '### 待产品代码接入的测量点',
      '',
      '本次运行使用 DOM 回退采集：全部卡片通过 `.library-count` 文本判断，metadata 完成通过加载状态消失判断。',
      '建议由对应任务提供以下钩子（不改变现有接口）：',
      '',
      '- `window.__vrcpaBench = { version: 1, state: { total, done, errors, cardsRendered, marks: { firstCards, allCards, firstScreenThumbs, metadataDone } } }`',
      '  - 需要 todo-12 / todo-14 / todo-18 在扫描状态合并时写入；`marks` 使用 `performance.now()`。',
      '- 主进程事件循环延迟 p95：建议 todo-14 在主进程/索引进程使用 `perf_hooks.monitorEventLoopDelay()`，通过 IPC 暴露；',
      '  当前表格中的“主进程响应延迟 p95”是 renderer 调用 `vrcpa.getState()` 的往返延迟近似值。',
      '',
    );
  }

  const raw = [
    '<details><summary>原始数据</summary>',
    '',
    '```json',
    JSON.stringify(results, null, 1),
    '```',
    '',
    '</details>',
    '',
  ];

  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `bench-${dateStamp(now)}.md`);
  const section = `${[...report, ...raw].join('\n')}\n---\n\n`;
  if (fs.existsSync(file)) fs.appendFileSync(file, section);
  else fs.writeFileSync(file, `# 图库性能基准 · ${dateStamp(now)}\n\n${section}`);

  console.log('');
  console.log(report.join('\n'));
  console.log(`已写入 ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
