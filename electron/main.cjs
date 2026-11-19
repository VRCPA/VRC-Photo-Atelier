/**
 * Rom Photo Studio (RPS) 桌面版（Electron 主进程）
 *  - app://   加载打包后的界面（附带 COOP/COEP → 多线程 AI 推理）
 *  - rps://ws/<相对路径>     读取工作目录内的照片原图
 *  - rps://thumb/<相对路径>  读取缩略图（系统缩略图 / RAW 内嵌预览）
 *  - IPC：选择/打开工作目录、扫描、导入（复制到工作目录）、写入 .rps 保存文件
 * 所有文件访问都限制在当前工作目录之内。
 */
const crypto = require('node:crypto');
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeImage, nativeTheme, net, powerMonitor, protocol, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { scanPhotos } = require('./workspace-scan.cjs');
const { registerLutIpc } = require('./luts.cjs');
const { createVrcImport, guessAlbum, TARGET: VRC_IMPORT_DIR } = require('./vrc-import.cjs');

const APP_NAME = 'Rom Photo Studio';
const DEV_URL = process.argv.includes('--dev') ? 'http://localhost:5173/' : null;
const DIST = path.join(__dirname, '..', 'dist');
const DIST_UNPACKED = DIST.replace('app.asar', 'app.asar.unpacked');
const SIDECAR_EXT = '.rps';
/** 旧版本使用的导出目录名（扫描时继续跳过） */
const LEGACY_EXPORT_DIR = '导出';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.bmp', '.gif']);
const RAW_EXTS = new Set(['.arw', '.cr2', '.cr3', '.nef', '.dng', '.orf', '.rw2', '.pef', '.raf', '.srw']);
const isPhoto = (name) => {
  const e = path.extname(name).toLowerCase();
  return IMAGE_EXTS.has(e) || RAW_EXTS.has(e);
};

app.setName(APP_NAME);
// 仅供自动化测试：使用独立的配置目录，不影响日常使用的“最近工作目录”
if (process.env.RPS_USER_DATA) app.setPath('userData', process.env.RPS_USER_DATA);
const optionalModels = require('./optional-models.cjs').createModelStore(
  path.join(app.getPath('userData'), 'optional-models'),
  (url, options) => net.fetch(url, options)
);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
  {
    scheme: 'rps',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=8192');

/* ------------------------------ 配置 ------------------------------ */

const CONFIG_FILE = () => path.join(app.getPath('userData'), 'rps-config.json');
let config = { lastWorkspace: null, recent: [], settings: null };

/** 顶栏高度与页面 .topbar 一致，系统按钮垂直居中对齐页面按钮 */
const TITLEBAR_HEIGHT = 52;
function resolveTheme(t) {
  if (t === 'light' || t === 'dark') return t;
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}
function titleBarOverlay(theme) {
  // 背景透明：透出页面的毛玻璃顶栏
  return theme === 'light'
    ? { color: '#00000000', symbolColor: '#1d1d1f', height: TITLEBAR_HEIGHT }
    : { color: '#00000000', symbolColor: '#f5f5f7', height: TITLEBAR_HEIGHT };
}
function loadConfig() {
  try {
    config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE(), 'utf8')) };
  } catch {
    /* 首次启动 */
  }
  config.recent = (config.recent || []).filter((p) => typeof p === 'string');
  config.vrcWarned = (Array.isArray(config.vrcWarned) ? config.vrcWarned : []).filter((p) => typeof p === 'string');
  if (!config.settings || typeof config.settings !== 'object') config.settings = null;
}

/* ------------------------------ 本地化（主进程对话框） ------------------------------ */

const L10N = require('./l10n.cjs');
const { createMcpServer, CALL_TIMEOUT } = require('./mcp.cjs');
const shadowban = require('./shadowban.cjs');

/* ------------------------------ MCP（AI 接入） ------------------------------ */

/** 用户协议版本：协议内容变化时加 1，旧的同意记录随之失效 */
const MCP_TERMS_VERSION = 2;
const MCP_DEFAULT_PORT = 39517;
let mcpWin = null;
const mcpPending = new Map();
let mcpSeq = 0;

function mcpSettings() {
  const m = config.settings && config.settings.mcp;
  return m && typeof m === 'object' ? m : {};
}
function mcpAllowed() {
  const m = mcpSettings();
  return m.enabled === true && Number(m.consentVersion) >= MCP_TERMS_VERSION;
}
function mcpPort() {
  const p = Number(mcpSettings().port);
  return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : MCP_DEFAULT_PORT;
}
function mcpToken() {
  if (typeof config.mcpToken !== 'string' || config.mcpToken.length < 32) {
    config.mcpToken = crypto.randomBytes(32).toString('base64url');
    saveConfig();
  }
  return config.mcpToken;
}

/** 把工具调用交给页面执行（页面持有照片、参数与渲染引擎） */
function mcpCallRenderer(name, args) {
  return new Promise((resolve, reject) => {
    // 每次调用都重新检查：用户可能刚在设置里关掉了 AI 接入
    if (!mcpAllowed()) return reject(new Error('AI Access is turned off in Rom Photo Studio.'));
    const win = mcpWin;
    if (!win || win.isDestroyed()) return reject(new Error('The Rom Photo Studio window is not open.'));
    const id = ++mcpSeq;
    const timer = setTimeout(() => {
      mcpPending.delete(id);
      reject(new Error(`Timed out waiting for the app (${name}).`));
    }, CALL_TIMEOUT);
    mcpPending.set(id, { resolve, reject, timer });
    win.webContents.send('mcp:call', { id, name, args });
  });
}

const mcp = createMcpServer({
  getToken: () => (mcpAllowed() ? mcpToken() : null),
  getDisabledTools: () => mcpSettings().disabledTools,
  callTool: mcpCallRenderer,
  version: require('../package.json').version,
});

async function syncMcp() {
  if (mcpAllowed()) await mcp.start(mcpPort());
  else await mcp.stop();
  if (mcpWin && !mcpWin.isDestroyed()) mcpWin.webContents.send('mcp:status', mcp.status());
}

function mcpBridgePath() {
  // 打包后 electron/ 在 app.asar 内；桥脚本通过 asarUnpack 放在 app.asar.unpacked，客户端可直接用路径启动
  return path.join(__dirname, 'mcp-stdio.cjs').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

function tr(key, vars) {
  const lang = config.settings && L10N[config.settings.language] ? config.settings.language : 'en';
  let s = L10N[lang][key] ?? L10N.en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** 导出子文件夹名（扫描工作目录时跳过） */
function exportSubfolder() {
  const sub = config.settings?.export?.subfolder;
  return typeof sub === 'string' && sub.trim() ? safeName(sub, 'Export') : 'Export';
}

/** 只保留可用作 Windows 文件/文件夹名的字符 */
function safeName(name, fallback) {
  const s = String(name ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 180);
  return s && !/^\.+$/.test(s) ? s : fallback;
}
function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE()), { recursive: true });
    fs.writeFileSync(CONFIG_FILE(), JSON.stringify(config, null, 2));
  } catch (e) {
    console.error('save config failed', e);
  }
}

/* ------------------------------ 工作目录 ------------------------------ */

let workspace = null; // 绝对路径

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function setWorkspace(dir) {
  const abs = path.resolve(dir);
  if (!isDir(abs)) throw new Error(tr('wsMissing', { p: abs }));
  workspace = abs;
  config.lastWorkspace = abs;
  config.recent = [abs, ...config.recent.filter((p) => path.resolve(p) !== abs)].slice(0, 8);
  saveConfig();
  for (const w of BrowserWindow.getAllWindows()) w.setTitle(`${APP_NAME} — ${abs}`);
  return abs;
}

/* ---------- VRChat 照片目录提醒 ---------- */

/** VRChat 默认把截图存在 Pictures 目录下的 VRChat 文件夹里，这些照片由 VRChat 自己管理 */
const VRC_DIR_RE = /^vrchat$/i;
const pathKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * 与目录相关的 VRChat 照片目录；不是 VRChat 目录则返回 null。
 *  - 目录自身名为 VRChat，或位于名为 VRChat 的文件夹内（如 Pictures/VRChat/2024-01）
 *  - 目录下直接含有名为 VRChat 的文件夹（把 Pictures 这类上级目录当成工作目录时）
 */
function vrcPhotoDir(dir) {
  if (typeof dir !== 'string' || !dir) return null;
  const abs = path.resolve(dir);
  if (!isDir(abs)) return null; // 不存在的目录交给 setWorkspace 报错
  for (let cur = abs; ; cur = path.dirname(cur)) {
    if (VRC_DIR_RE.test(path.basename(cur))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
  }
  try {
    for (const name of fs.readdirSync(abs)) {
      if (!VRC_DIR_RE.test(name)) continue;
      const child = path.join(abs, name);
      if (isDir(child)) return child;
    }
  } catch {
    /* 读不到目录内容时不提醒 */
  }
  return null;
}

/**
 * 工作目录探测：vrcDir 是命中的 VRChat 照片目录，acknowledged 表示之前确认过。
 * forceWarn：主动选择目录时每次都提醒；打开最近目录时不重复提醒已确认的目录。
 */
function workspacePick(dir, forceWarn) {
  if (typeof dir !== 'string' || !dir) return null;
  const abs = path.resolve(dir);
  const vrcDir = vrcPhotoDir(abs);
  const acked = Array.isArray(config.vrcWarned) ? config.vrcWarned : [];
  return { dir: abs, vrcDir, acknowledged: !!vrcDir && !forceWarn && acked.includes(pathKey(abs)) };
}

/** 把相对路径解析为工作目录内的绝对路径；越界返回 null */
function resolveInWorkspace(rel) {
  if (!workspace || typeof rel !== 'string') return null;
  const abs = path.resolve(workspace, rel);
  const root = workspace.endsWith(path.sep) ? workspace : workspace + path.sep;
  return abs.startsWith(root) ? abs : null;
}

const toRel = (abs) => path.relative(workspace, abs).split(path.sep).join('/');

/** Discovery never opens PNGs or sidecars. names comes from the directory's readdir. */
async function discoverEntry(abs, root = workspace, names = new Set(), signal) {
  signal?.throwIfAborted();
  const st = await fs.promises.stat(abs);
  signal?.throwIfAborted();
  const name = path.basename(abs);
  return { rel: path.relative(root, abs).split(path.sep).join('/'), name, size: st.size,
    mtime: st.mtimeMs, hasSidecar: names.has(name + SIDECAR_EXT) };
}

async function scanWorkspace() {
  if (!workspace) return [];
  const entries = [];
  await scanPhotos({ root: workspace, readEntry: discoverEntry, isPhoto,
    excludedRootDirs: [LEGACY_EXPORT_DIR, exportSubfolder()], deepRootDirs: [VRC_IMPORT_DIR],
    onProgress: progress => entries.push(...progress.entries),
  });
  return entries;
}

let metadataOwner = null;
const indexer = require('./indexer/index.cjs').createIndexer({ cacheDirectory: path.join(app.getPath('userData'), 'meta-cache', 'v1'), onPatches: batch => {
  const owner = metadataOwner;
  if (!owner || batch.scanId !== owner.scanId || workspace !== owner.root || owner.sender.isDestroyed()) return;
  owner.sender.send('meta:patches', batch);
} });
function cancelMetadata() {
  if (metadataOwner) indexer.cancel(metadataOwner.scanId);
  metadataOwner = null;
}

function indexImported(root, entries) {
  if (workspace !== root || metadataOwner?.root !== root || !entries.length) return;
  indexer.start(metadataOwner.scanId, root, entries);
  indexer.enqueue(entries.map(entry => entry.rel), 'visible');
}

/** 复制文件到工作目录根目录（重名自动加序号；已在工作目录内则不复制） */
async function importPaths(paths) {
  if (!workspace) throw new Error(tr('noWs'));
  const results = [];
  const root = workspace;
  const directoryNames = new Map();
  const discoverImported = async abs => {
    const dir = path.dirname(abs);
    if (!directoryNames.has(dir)) directoryNames.set(dir, new Set(await fs.promises.readdir(dir)));
    return discoverEntry(abs, root, directoryNames.get(dir));
  };
  for (const src of paths) {
    if (typeof src !== 'string' || !src) continue;
    const abs = path.resolve(src);
    let st;
    try {
      st = await fs.promises.stat(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      // 拖入文件夹：导入其中的照片（不递归子文件夹）
      const items = await fs.promises.readdir(abs);
      results.push(...(await importPaths(items.filter(isPhoto).map((n) => path.join(abs, n)))));
      continue;
    }
    if (!isPhoto(abs)) continue;
    if (resolveInWorkspace(toRel(abs)) === abs && !toRel(abs).startsWith('..')) {
      results.push(await discoverImported(abs));
      continue;
    }
    const ext = path.extname(abs);
    const base = path.basename(abs, ext);
    let dest = path.join(workspace, base + ext);
    for (let i = 1; fs.existsSync(dest); i++) {
      const ds = fs.statSync(dest);
      if (ds.size === st.size) break; // 同名同大小视为已导入
      dest = path.join(workspace, `${base} (${i})${ext}`);
    }
    if (!fs.existsSync(dest)) await fs.promises.copyFile(abs, dest, fs.constants.COPYFILE_EXCL);
    directoryNames.get(path.dirname(dest))?.add(path.basename(dest));
    results.push(await discoverImported(dest));
  }
  indexImported(root, results);
  return results;
}

/* ------------------------------ 缩略图 ------------------------------ */

const thumbnails = require('./thumbnails.cjs').createThumbnailService();

/* ------------------------------ 协议 ------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const CROSS = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-cache',
};

function resolveDist(rel) {
  for (const root of [DIST, DIST_UNPACKED]) {
    const file = path.normalize(path.join(root, rel));
    if (file.startsWith(root) && fs.existsSync(file)) return file;
  }
  return null;
}

function registerProtocols() {
  protocol.handle('app', async (request) => {
    let rel = decodeURIComponent(new URL(request.url).pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const optionalFile = rel.startsWith('/models/') ? await optionalModels.resolve(rel.slice('/models/'.length)) : undefined;
    const file = optionalFile === undefined ? resolveDist(rel) : optionalFile;
    if (!file) return new Response('Not Found', { status: 404 });
    const data = await fs.promises.readFile(file);
    return new Response(data, {
      headers: { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...ISOLATION, ...(optionalFile !== undefined ? CROSS : {}) },
    });
  });

  protocol.handle('rps', async (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname.replace(/^\//, ''));
    const abs = resolveInWorkspace(rel);
    if (!abs) return new Response('Not Found', { status: 404, headers: CROSS });
    try {
      if (url.host === 'thumb') {
        const size = Math.max(64, Math.min(1024, Number(url.searchParams.get('s')) || 360));
        const rawVersion = url.searchParams.get('v');
        const version = rawVersion !== null && Number.isFinite(Number(rawVersion)) ? Number(rawVersion) : undefined;
        const controller = new AbortController();
        const abort = () => controller.abort();
        // Electron does not reliably abort request.signal while handle() awaits a
        // response. Return headers immediately: cancelling the response body does
        // propagate Chromium's img cancellation to the scheduler.
        return new Response(new ReadableStream({
          start(stream) {
            request.signal.addEventListener('abort', abort, { once: true });
            if (request.signal.aborted) abort();
            thumbnails.get(abs, size, controller.signal, { rel, version }).then(data => {
              if (controller.signal.aborted) return;
              stream.enqueue(data); stream.close();
            }).catch(error => {
              if (!controller.signal.aborted) stream.error(error);
            }).finally(() => request.signal.removeEventListener('abort', abort));
          },
          cancel() { abort(); },
        }), { headers: { 'Content-Type': 'image/jpeg', ...CROSS } });
      }
      const data = await fs.promises.readFile(abs);
      return new Response(data, {
        headers: { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', ...CROSS },
      });
    } catch (err) {
      return new Response(String(err), { status: err.name === 'AbortError' ? 499 : err.code === 'ENOENT' ? 404 : 500, headers: CROSS });
    }
  });
}

/* ------------------------------ VRChat 自动导入 ------------------------------ */

let vrcImportOwner = null;
const vrcImport = createVrcImport({
  dbPath: path.join(app.getPath('userData'), 'vrc-import.sqlite'),
  detectSource: () => guessAlbum(app.getPath('home'), app.getPath('pictures')),
  isPhoto,
  describeEntry: discoverEntry,
  targetReserved: () => exportSubfolder().toLowerCase() === VRC_IMPORT_DIR.toLowerCase(),
  onStatus: status => sendVrcImport(status.workspace, 'vrcImport:status', status),
  onEntries: (root, entries) => {
    sendVrcImport(root, 'vrcImport:entries', { workspace: root, entries });
    indexImported(root, entries);
  },
});

function sendVrcImport(root, channel, value) {
  const sender = vrcImportOwner;
  if (root === workspace && sender && !sender.isDestroyed()) sender.send(channel, value);
}

/* ------------------------------ IPC ------------------------------ */

function registerIpc() {
  registerLutIpc(ipcMain, app);
  const scans = new Map();
  const visibility = new Map();
  const visibilitySenders = new WeakSet();
  let cacheCleanup = null;
  const storageCaller = event => {
    if (event.senderFrame !== event.sender.mainFrame || !event.sender.getURL().startsWith(DEV_URL ?? 'app://local/')) {
      throw new Error(tr('badData'));
    }
  };
  const metadataBusy = () => {
    const { total, done } = indexer.getStats();
    return scans.size > 0 || (total ?? 0) > (done ?? 0);
  };
  ipcMain.handle('storage:usage', async event => {
    storageCaller(event);
    const root = workspace;
    const [thumb, meta] = await Promise.allSettled([thumbnails.storageUsage(root), indexer.storageUsage()]);
    return { workspace: root, thumbnails: thumb.status === 'fulfilled' ? thumb.value : null,
      metadata: meta.status === 'fulfilled' ? meta.value : null, metadataBusy: metadataBusy() };
  });
  ipcMain.handle('storage:clear', async (event, targets, expectedWorkspace) => {
    storageCaller(event);
    if (!Array.isArray(targets) || !targets.length || targets.length > 2
      || targets.some(target => target !== 'thumbnails' && target !== 'metadata') || new Set(targets).size !== targets.length) {
      throw new Error(tr('badData'));
    }
    if (cacheCleanup) throw new Error('Storage cleanup in progress');
    if (targets.includes('thumbnails') && (!workspace || workspace !== expectedWorkspace)) return { results: [], workspaceChanged: true };
    const root = workspace;
    cacheCleanup = Promise.all(targets.map(async target => {
      try {
        const result = target === 'thumbnails' ? await thumbnails.clearOutside(root)
          : metadataBusy() ? { busy: true } : await indexer.clearStorage();
        if (result.busy) return { target, status: 'busy' };
        return { target, status: 'done', ...result };
      } catch { return { target, status: 'failed' }; }
    }));
    try { return { results: await cacheCleanup, workspaceChanged: false }; }
    finally { cacheCleanup = null; }
  });
  ipcMain.on('meta:retry', (event, rels) => {
    if (metadataOwner?.sender !== event.sender || !Array.isArray(rels) || rels.length > 10000) return;
    indexer.retry(rels.filter(rel => typeof rel === 'string' && resolveInWorkspace(rel)));
  });
  ipcMain.on('gallery:visible', (event, range) => {
    // Only the application renderer can reprioritize background work.
    if (!BrowserWindow.fromWebContents(event.sender) || event.sender.getURL().startsWith('file:')) return;
    if (!range || !Number.isSafeInteger(range.generation) || range.generation < 0 ||
        !Array.isArray(range.visible) || !Array.isArray(range.prefetch) ||
        range.visible.length > 10000 || range.prefetch.length > 10000 ||
        ![...range.visible, ...range.prefetch].every(rel => typeof rel === 'string' && resolveInWorkspace(rel))) return;
    const previous = visibility.get(event.sender.id);
    if (previous != null && range.generation <= previous) return;
    if (previous == null) thumbnails.resetVisible();
    if (!visibilitySenders.has(event.sender)) {
      visibilitySenders.add(event.sender);
      const clear = () => { visibility.delete(event.sender.id); thumbnails.resetVisible(); };
      event.sender.once('destroyed', clear);
      event.sender.on('did-start-navigation', clear);
    }
    visibility.set(event.sender.id, range.generation);
    thumbnails.setVisible(range);
    indexer.setVisible?.(range);
  });
  ipcMain.handle('ws:scanStream', async (event, requestId) => {
    if (!workspace) throw new Error(tr('noWs'));
    if (typeof requestId !== 'string' || requestId.length > 100 || !requestId) throw new Error('Invalid scan ID');
    const sender = event.sender;
    const senderId = sender.id;
    cancelMetadata();
    metadataOwner = { scanId: requestId, root: workspace, sender };
    const root = workspace;
    const cached = indexer.loadCache?.(requestId, root, { packed: true, limit: 10000 }) ?? Promise.resolve([]);
    let cacheDelivered = false;
    const waitingProgress = [];
    scans.get(senderId)?.controller.abort();
    const job = { requestId, controller: new AbortController() };
    scans.set(senderId, job);
    const cancel = () => {
      job.controller.abort();
      if (metadataOwner?.scanId === requestId) cancelMetadata();
    };
    sender.once('destroyed', cancel);
    sender.once('render-process-gone', cancel);
    try {
      const publish = progress => {
        if (scans.get(senderId) !== job || sender.isDestroyed()) return;
        try {
          sender.send('ws:scanProgress', { requestId, ...progress });
          if (metadataOwner?.scanId === requestId) indexer.start(requestId, root, progress.entries);
        } catch { cancel(); }
      };
      const delivery = cached.then(entries => {
        if (metadataOwner?.scanId === requestId && metadataOwner.root === root && !sender.isDestroyed() && !job.controller.signal.aborted)
          sender.send('ws:cachedEntries', { requestId, ...(typeof entries === 'string' ? { patchesJson: entries } : { entries }) });
      }).catch(() => {}).then(() => {
        cacheDelivered = true;
        for (const progress of waitingProgress.splice(0)) publish(progress);
      });
      const result = await scanPhotos({
        root, readEntry: discoverEntry, isPhoto, batchSize: 500,
        excludedRootDirs: [LEGACY_EXPORT_DIR, exportSubfolder()], deepRootDirs: [VRC_IMPORT_DIR],
        signal: job.controller.signal,
        onProgress: (progress) => {
          if (!cacheDelivered) waitingProgress.push(progress); else publish(progress);
        },
      });
      // Deliver predictions before the invoke reply so reconciliation cannot race a late cache event.
      await delivery;
      await indexer.finish?.(requestId, !result.cancelled && !result.limited && result.skipped === 0);
      return result;
    } finally {
      sender.removeListener('destroyed', cancel);
      sender.removeListener('render-process-gone', cancel);
      if (scans.get(senderId) === job) scans.delete(senderId);
    }
  });
  ipcMain.handle('ws:cancelScan', (event, requestId) => {
    const job = scans.get(event.sender.id);
    if (job?.requestId === requestId) job.controller.abort();
    if (metadataOwner?.sender === event.sender && metadataOwner.scanId === requestId) cancelMetadata();
  });
  ipcMain.handle('models:status', () => optionalModels.status());
  ipcMain.handle('models:download', (_e, id, revision, accepted) => optionalModels.download(id, revision, accepted));
  ipcMain.handle('models:remove', (_e, id) => optionalModels.remove(id));
  ipcMain.handle('models:license', (_e, id) => shell.openExternal(optionalModels.group(id).licenseUrl));
  // Enumerate installed font family names only; no caller-provided shell commands or paths.
  let fontListPromise;
  ipcMain.handle('fonts:list', () => {
    if (process.platform !== 'win32') return [];
    if (!fontListPromise) fontListPromise = new Promise((resolve, reject) => {
      const { execFile } = require('node:child_process');
      const script = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Drawing; $fontSet = New-Object System.Drawing.Text.InstalledFontCollection; try { @($fontSet.Families | ForEach-Object { $_.Name } | Sort-Object -Unique) | ConvertTo-Json -Compress } finally { $fontSet.Dispose() }";
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
          if (err) { reject(err); return; }
          try { const names = JSON.parse(stdout.replace(/^\uFEFF/, '')); resolve((Array.isArray(names) ? names : [names]).filter(v => typeof v === 'string')); }
          catch (e) { reject(e); }
        });
    }).catch(e => { fontListPromise = null; throw e; });
    return fontListPromise;
  });

  ipcMain.handle('ws:getState', () => ({
    workspace,
    lastWorkspace: config.lastWorkspace && isDir(config.lastWorkspace) ? config.lastWorkspace : null,
    recent: config.recent.filter(isDir),
  }));

  ipcMain.handle('ws:choose', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: tr('chooseWs'),
      defaultPath: workspace || config.lastWorkspace || app.getPath('pictures'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    fs.mkdirSync(r.filePaths[0], { recursive: true });
    // 只返回探测结果：页面用 HeroUI 对话框提醒，确认后再调用 ws:commit 打开目录
    return workspacePick(r.filePaths[0], true);
  });

  ipcMain.handle('ws:open', (_e, dir) => workspacePick(dir, false));

  /** 页面确认之后真正打开工作目录；VRChat 照片目录必须确认过才放行 */
  ipcMain.handle('ws:commit', async (_e, dir, confirmed) => {
    if (cacheCleanup) await cacheCleanup;
    const pick = workspacePick(dir, false);
    if (!pick) return setWorkspace(dir);
    if (pick.vrcDir) {
      const key = pathKey(pick.dir);
      const acked = Array.isArray(config.vrcWarned) ? config.vrcWarned : [];
      if (confirmed !== true && !acked.includes(key)) throw new Error(tr('vrcConfirm'));
      if (!acked.includes(key)) {
        config.vrcWarned = [key, ...acked].slice(0, 20);
        saveConfig();
      }
    }
    const previous = workspace;
    const opened = setWorkspace(pick.dir);
    if (previous !== opened) vrcImport.detach();
    cancelMetadata();
    thumbnails.resetVisible();
    visibility.clear();
    for (const job of scans.values()) job.controller.abort();
    return opened;
  });

  ipcMain.handle('ws:forget', (_e, dir) => {
    config.recent = config.recent.filter((p) => p !== dir);
    if (config.lastWorkspace === dir) config.lastWorkspace = null;
    saveConfig();
    return config.recent;
  });

  ipcMain.handle('ws:scan', () => scanWorkspace());

  ipcMain.handle('ws:importDialog', async (e) => {
    if (!workspace) throw new Error(tr('noWs'));
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: tr('importTitle'),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: tr('photos'), extensions: [...IMAGE_EXTS, ...RAW_EXTS].map((x) => x.slice(1)) },
        { name: tr('allFiles'), extensions: ['*'] },
      ],
    });
    if (r.canceled) return [];
    return importPaths(r.filePaths);
  });

  ipcMain.handle('ws:importPaths', (_e, paths) => importPaths(Array.isArray(paths) ? paths : []));

  const importSenders = new WeakSet();
  ipcMain.handle('vrcImport:activate', async (e, root) => {
    if (!root || workspace !== root) return vrcImport.state();
    const sender = e.sender;
    vrcImportOwner = sender;
    if (!importSenders.has(sender)) {
      importSenders.add(sender);
      const release = () => {
        if (vrcImportOwner !== sender) return;
        vrcImportOwner = null;
        vrcImport.detach();
      };
      sender.once('destroyed', release);
      sender.on('render-process-gone', release);
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) release();
      });
    }
    // Tests and new profiles may override userData before the first window opens.
    await fs.promises.mkdir(app.getPath('userData'), { recursive: true });
    return vrcImport.activate(root, () => workspace === root && vrcImportOwner === sender && !sender.isDestroyed());
  });
  const vrcRequest = handler => async (event, root, ...args) => {
    if (!root || root !== workspace || event.sender !== vrcImportOwner || root !== vrcImport.state().workspace) {
      return { error: 'workspaceUnavailable' };
    }
    try {
      return await handler(event, root, ...args);
    } catch (error) {
      if (!error.importCode) console.error('VRChat import request failed', error);
      return { error: error.importCode ?? 'io' };
    }
  };
  ipcMain.handle('vrcImport:detect', vrcRequest((_e, root) => vrcImport.offer(root, undefined, true)));
  ipcMain.handle('vrcImport:choose', vrcRequest(async (e, root) => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: tr('vrcImportChoose'),
      defaultPath: vrcImport.getSource(root) || app.getPath('pictures'),
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return {};
    if (workspace !== root || e.sender !== vrcImportOwner) return { error: 'workspaceUnavailable' };
    return vrcImport.offer(root, result.filePaths[0], false);
  }));
  ipcMain.handle('vrcImport:reveal', vrcRequest(async (_e, root, token) => {
    const source = vrcImport.getSource(root, token);
    if (!source || !isDir(source) || await shell.openPath(source)) return { error: 'sourceUnavailable' };
    return {};
  }));
  ipcMain.handle('vrcImport:configure', vrcRequest(async (_e, root, settings) => ({ state: await vrcImport.configure(root, settings) })));
  ipcMain.handle('vrcImport:sync', vrcRequest((_e, root) => ({ state: vrcImport.sync(root) })));

  ipcMain.handle('ws:readSidecar', async (_event, rel) => {
    const abs = resolveInWorkspace(rel);
    if (!abs || !isPhoto(abs)) throw new Error(tr('badPath'));
    try {
      const sidecar = JSON.parse(await fs.promises.readFile(abs + SIDECAR_EXT, 'utf8'));
      if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar)) throw new Error(tr('badData'));
      return sidecar;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  });

  const sidecarWrites = new Map();
  ipcMain.handle('ws:saveSidecar', async (_e, rel, text) => {
    const root = workspace;
    const abs = resolveInWorkspace(rel);
    if (!abs || !isPhoto(abs)) throw new Error(tr('badPath'));
    if (typeof text !== 'string' || text.length > 200 * 1024 * 1024) throw new Error(tr('badData'));
    const dest = abs + SIDECAR_EXT;
    const write = (sidecarWrites.get(abs) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const tmp = dest + '.' + crypto.randomUUID() + '.tmp';
      try { await fs.promises.writeFile(tmp, text, 'utf8'); await fs.promises.rename(tmp, dest); }
      finally { await fs.promises.unlink(tmp).catch(() => {}); }
      await indexer.updateSidecar?.(root, rel);
    });
    sidecarWrites.set(abs, write);
    try { await write; }
    finally { if (sidecarWrites.get(abs) === write) sidecarWrites.delete(abs); }
    return path.basename(dest);
  });

  /** 删除照片：图片和它的 .rps 保存文件一起移到系统回收站（可以还原） */
  ipcMain.handle('ws:deletePhoto', async (_e, rel) => {
    const root = workspace;
    const abs = typeof rel === 'string' && rel ? resolveInWorkspace(rel) : null;
    if (!abs || !isPhoto(abs)) return { ok: false, error: 'badPath' };
    try {
      const side = abs + SIDECAR_EXT;
      if (fs.existsSync(side)) await shell.trashItem(side);
      await shell.trashItem(abs);
      await indexer.remove?.(root, rel);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err).slice(0, 200) };
    }
  });

  ipcMain.handle('ws:reveal', (_e, rel) => {
    if (!workspace) return;
    const abs = rel ? resolveInWorkspace(rel) : null;
    if (abs) shell.showItemInFolder(abs);
    else shell.openPath(workspace);
  });

  ipcMain.handle('ui:unsaved', async (e, count) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [tr('save'), tr('dontSave'), tr('cancel')],
      defaultId: 0,
      cancelId: 2,
      title: APP_NAME,
      message: tr('unsaved', { n: count }),
      detail: tr('unsavedDetail'),
    });
    return ['save', 'discard', 'cancel'][r.response];
  });

  /* ---------- 软件设置 ---------- */

  ipcMain.handle('settings:get', () => config.settings);

  ipcMain.handle('settings:set', (_e, s) => {
    if (!s || typeof s !== 'object') return;
    const text = JSON.stringify(s);
    if (text.length > 64 * 1024) return;
    config.settings = JSON.parse(text);
    saveConfig();
    syncMcp();
  });

  /* ---------- MCP ---------- */

  ipcMain.handle('mcp:info', () => ({
    ...mcp.status(),
    termsVersion: MCP_TERMS_VERSION,
    defaultPort: MCP_DEFAULT_PORT,
    port: mcpPort(),
    token: mcpAllowed() ? mcpToken() : null,
    exePath: process.execPath,
    bridgePath: mcpBridgePath(),
  }));
  ipcMain.handle('mcp:regenToken', () => {
    config.mcpToken = crypto.randomBytes(32).toString('base64url');
    saveConfig();
    return config.mcpToken;
  });
  /* ---------- Shadowban 检测（AI 服务商的 API Key 只保存在主进程，经系统加密） ---------- */

  const aiKeys = () => (config.aiKeys && typeof config.aiKeys === 'object' ? config.aiKeys : (config.aiKeys = {}));
  const readKey = (provider) => {
    const v = aiKeys()[provider];
    if (typeof v !== 'string' || !v) return null;
    try {
      if (v.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'));
      if (v.startsWith('plain:')) return v.slice(6);
    } catch {
      /* 换了电脑或系统账户，旧的密文无法解开 */
    }
    return null;
  };
  ipcMain.handle('ai:keyStatus', () => {
    const out = {};
    for (const p of shadowban.PROVIDERS) out[p] = !!readKey(p);
    return { keys: out, encrypted: safeStorage.isEncryptionAvailable(), defaults: shadowban.DEFAULT_MODELS, compatUrl: shadowban.DEFAULT_COMPAT_URL };
  });
  ipcMain.handle('ai:setKey', (_e, provider, key) => {
    if (!shadowban.PROVIDERS.includes(provider)) return false;
    const k = typeof key === 'string' ? key.trim() : '';
    if (!k) delete aiKeys()[provider];
    else if (k.length > 512) return false;
    else
      aiKeys()[provider] = safeStorage.isEncryptionAvailable()
        ? 'enc:' + safeStorage.encryptString(k).toString('base64')
        : 'plain:' + k;
    saveConfig();
    return true;
  });
  ipcMain.handle('ai:shadowban', async (_e, req) => {
    const m = mcpSettings();
    const sb = (config.settings && config.settings.shadowban) || {};
    if (Number(m.consentVersion) < MCP_TERMS_VERSION) return { ok: false, error: 'consent' };
    if (sb.enabled !== true) return { ok: false, error: 'disabled' };
    const provider = shadowban.PROVIDERS.includes(sb.provider) ? sb.provider : 'anthropic';
    try {
      const result = await shadowban.detect({
        provider,
        model: sb.model,
        baseUrl: sb.baseUrl,
        apiKey: readKey(provider),
        image: req && req.image,
        lang: req && req.lang,
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.code || 'unknown', message: String((err && err.message) || err).slice(0, 300) };
    }
  });

  ipcMain.handle('mcp:reply', (_e, msg) => {
    if (!msg || typeof msg !== 'object') return;
    const p = mcpPending.get(msg.id);
    if (!p) return;
    mcpPending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(String(msg.error)));
    else p.resolve(msg.result);
  });

  ipcMain.handle('dialog:chooseDir', async (e, defaultPath) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: tr('chooseDir'),
      defaultPath: typeof defaultPath === 'string' && isDir(defaultPath) ? defaultPath : workspace || app.getPath('pictures'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  /* ---------- 导出写入（位置 / 子文件夹 / 重名策略由设置决定） ---------- */

  ipcMain.handle('export:write', async (e, req) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!req || typeof req !== 'object') throw new Error(tr('badData'));
    const raw = req.data;
    if (!(raw instanceof ArrayBuffer) && !ArrayBuffer.isView(raw)) throw new Error(tr('badData'));
    const buf = Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    const ext = path.extname(String(req.name || '')).toLowerCase();
    if (!['.jpg', '.png', '.webp'].includes(ext) && !(['.rpscomic', '.cube'].includes(ext) && req.location === 'ask')) throw new Error(tr('badData'));
    let name = safeName(req.name, `export${ext}`);
    if (path.extname(name).toLowerCase() !== ext) name += ext;

    const finish = async (dest) => {
      const tmp = dest + '.tmp';
      await fs.promises.writeFile(tmp, buf);
      await fs.promises.rename(tmp, dest);
      if (req.reveal) shell.showItemInFolder(dest);
      return { status: 'written', path: dest, name: path.basename(dest) };
    };

    if (req.location === 'ask') {
      let base = workspace ? path.join(workspace, exportSubfolder()) : app.getPath('pictures');
      if (!isDir(base)) base = workspace || app.getPath('pictures');
      const r = await dialog.showSaveDialog(win, {
        title: tr('exportTitle'),
        defaultPath: path.join(base, name),
        filters: [{ name: ext.slice(1).toUpperCase(), extensions: [ext.slice(1)] }],
      });
      if (r.canceled || !r.filePath) return { status: 'canceled' };
      // 覆盖确认已由系统“另存为”对话框完成
      await fs.promises.mkdir(path.dirname(r.filePath), { recursive: true });
      return finish(r.filePath);
    }

    let dir;
    if (req.location === 'custom') {
      if (typeof req.customDir !== 'string' || !req.customDir || !path.isAbsolute(req.customDir)) throw new Error(tr('noDir'));
      dir = path.resolve(req.customDir);
      if (req.useSubfolder && req.subfolder) dir = path.join(dir, safeName(req.subfolder, 'Export'));
    } else {
      if (!workspace) throw new Error(tr('noWs'));
      dir = req.useSubfolder ? path.join(workspace, safeName(req.subfolder, 'Export')) : workspace;
    }
    await fs.promises.mkdir(dir, { recursive: true });

    let dest = path.join(dir, name);
    if (fs.existsSync(dest)) {
      let policy = req.conflict;
      if (policy === 'ask') {
        const r = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: [tr('rename'), tr('overwrite'), tr('skip')],
          defaultId: 0,
          cancelId: 2,
          title: APP_NAME,
          message: tr('exists', { name }),
          detail: tr('existsDetail', { dir }),
        });
        policy = ['rename', 'overwrite', 'skip'][r.response];
      }
      if (policy === 'skip') return { status: 'skipped', name };
      if (policy !== 'overwrite') {
        const base = path.basename(name, ext);
        for (let i = 1; fs.existsSync(dest); i++) dest = path.join(dir, `${base}-${i}${ext}`);
      }
    }
    return finish(dest);
  });

  /* ---------- 发帖辅助 ---------- */

  // 把导出的图片放进剪贴板，可直接粘贴到 X 的发帖框
  ipcMain.handle('clipboard:writeImage', (_e, data) => {
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return false;
    const buf = Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
    if (buf.length > 64 * 1024 * 1024) return false;
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  });

  // 只打开固定的 X 发帖页面
  // 页面切换明暗主题时，同步标题栏按钮的颜色
  ipcMain.handle('win:setTheme', (e, theme) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || process.platform === 'darwin') return;
    try {
      win.setTitleBarOverlay(titleBarOverlay(theme === 'light' ? 'light' : 'dark'));
    } catch {
      /* 旧系统不支持时忽略 */
    }
  });

  ipcMain.handle('app:openXCompose', () => shell.openExternal('https://x.com/compose/post'));

  ipcMain.handle('app:cancelClose', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) win.__pendingClose = 0;
  });

  ipcMain.handle('app:confirmClose', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) {
      win.__allowClose = true;
      win.close();
    }
  });
}

/* ------------------------------ 窗口 ------------------------------ */

function createWindow() {
  const win = new BrowserWindow({
    // 隐藏系统标题栏，由页面顶栏充当标题栏；最小化 / 最大化 / 关闭仍是系统按钮（保留 Win11 贴靠布局）
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(resolveTheme(config.settings?.theme)),
    // macOS 红黄绿按钮与 52px 顶栏垂直居中；左右避让由页面的 WCO 安全区域负责。
    ...(process.platform === 'darwin' ? {
      trafficLightPosition: { x: 12, y: Math.round((TITLEBAR_HEIGHT - 14) / 2) },
    } : {}),
    width: 1600,
    height: 1000,
    minWidth: 1200,
    minHeight: 720,
    show: false,
    title: APP_NAME,
    backgroundColor: '#111318',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  mcpWin = win;
  win.on('closed', () => {
    if (mcpWin === win) mcpWin = null;
    thumbnails.dispose();
    cancelMetadata();
    indexer.dispose();
  });
  win.once('ready-to-show', () => {
    if (process.env.RPS_TEST_HIDDEN === '1') return;
    win.maximize();
    win.show();
  });

  // 关闭：交给页面判断是否有未保存修改；页面 3 秒无响应时再次点击关闭则直接退出
  win.__pendingClose = 0;
  win.on('close', (e) => {
    if (win.__allowClose || win.webContents.isCrashed()) return;
    if (win.__pendingClose && Date.now() - win.__pendingClose > 3000) return;
    e.preventDefault();
    if (!win.__pendingClose) {
      win.__pendingClose = Date.now();
      win.webContents.send('app:requestClose');
    }
  });

  const wc = win.webContents;
  require('./permissions.cjs').installAppPermissions(wc, DEV_URL);
  wc.on('did-finish-load', () => {
    wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
    wc.setZoomFactor(1);
  });
  wc.on('zoom-changed', () => wc.setZoomFactor(1));
  wc.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'error',
      buttons: [tr('reload'), tr('quit')],
      title: APP_NAME,
      message: tr('crashed', { r: details.reason }),
    });
    if (choice === 0) wc.reload();
    else {
      win.__allowClose = true;
      app.quit();
    }
  });
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      wc.toggleDevTools();
      event.preventDefault();
    }
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (DEV_URL ? !url.startsWith(DEV_URL) : !url.startsWith('app://')) e.preventDefault();
  });
  // 照片导出走 export:write；其余下载（导出 .json 预设）：“另存为”，默认放到工作目录
  wc.session.on('will-download', (_e, item) => {
    const dir = workspace || app.getPath('documents');
    item.setSaveDialogOptions({ title: tr('exportTitle'), defaultPath: path.join(dir, item.getFilename()) });
  });

  win.loadURL(DEV_URL ?? 'app://local/index.html');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  });
  app.whenReady().then(() => {
    indexer.warmup();
    loadConfig();
    Menu.setApplicationMenu(null);
    registerProtocols();
    registerIpc();
    createWindow();
    syncMcp();
    powerMonitor.on('resume', () => vrcImport.resume());
  });
  app.on('window-all-closed', () => app.quit());
  let cacheFlushed = false;
  app.on('before-quit', event => {
    if (cacheFlushed) return;
    event.preventDefault(); cancelMetadata();
    Promise.allSettled([indexer.dispose(), vrcImport.close()]).finally(() => { cacheFlushed = true; app.quit(); });
  });
}
