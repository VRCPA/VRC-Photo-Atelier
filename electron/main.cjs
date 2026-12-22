/**
 * VRC Photo Atelier (VRCPA) 桌面版（Electron 主进程）
 *  - app://   加载打包后的界面（附带 COOP/COEP → 多线程 AI 推理）
 *  - vrcpa://ws/<相对路径>     读取工作目录内的照片原图
 *  - vrcpa://thumb/<相对路径>  读取缩略图（系统缩略图 / RAW 内嵌预览）
 *  - IPC：选择/打开工作目录、扫描、导入（复制到工作目录）、写入 .vrcpa 保存文件
 * 所有文件访问都限制在当前工作目录之内。
 */
const crypto = require('node:crypto');
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, net, powerMonitor, protocol, screen, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { resolveWorkspacePath, resolveDistFile } = require('./path-boundary.cjs');
const { shutdownLivecam } = require('./livecam/shutdown.cjs');
const { registerLutIpc } = require('./luts.cjs');
const { registerStorageIpc } = require('./ipc/storage.cjs');
const { registerWorkspaceIpc } = require('./ipc/workspace.cjs');
const { registerVrcImportIpc } = require('./ipc/vrc-import.cjs');
const { registerAppIpc } = require('./ipc/app.cjs');
const { registerSettingsIpc } = require('./ipc/settings.cjs');
const { registerLiveCamIpc } = require('./ipc/livecam.cjs');
const { createVrcImport, guessAlbum, TARGET: VRC_IMPORT_DIR } = require('./vrc-import.cjs');

const BRAND = require('./brand.json');
const APP_NAME = BRAND.name;
const DEV_URL = process.argv.includes('--dev') ? 'http://localhost:5173/' : null;
const DIST = path.join(__dirname, '..', 'dist');
const DIST_UNPACKED = DIST.replace('app.asar', 'app.asar.unpacked');
const SIDECAR_EXT = BRAND.sidecarExt;

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.bmp', '.gif']);
const RAW_EXTS = new Set(['.arw', '.cr2', '.cr3', '.nef', '.dng', '.orf', '.rw2', '.pef', '.raf', '.srw']);
const isPhoto = (name) => {
  const e = path.extname(name).toLowerCase();
  return IMAGE_EXTS.has(e) || RAW_EXTS.has(e);
};

app.setName(APP_NAME);
// 仅供自动化测试：使用独立的配置目录，不影响日常使用的“最近工作目录”
if (process.env.VRCPA_USER_DATA) app.setPath('userData', process.env.VRCPA_USER_DATA);
const optionalModels = require('./optional-models.cjs').createModelStore(
  path.join(app.getPath('userData'), 'optional-models'),
  (url, options) => net.fetch(url, options)
);
const updateChecker = require('./updater.cjs').createUpdateChecker({
  currentVersion: require('../package.json').version,
  meta: require('./about-meta.json'),
  fetcher: (url, options) => net.fetch(url, options),
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
  {
    scheme: BRAND.scheme,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=8192');

/* ------------------------------ 配置 ------------------------------ */

const CONFIG_FILE = () => path.join(app.getPath('userData'), 'vrcpa-config.json');
/** @type {{ lastWorkspace: string | null, recent: string[], settings: import('../src/settings/settings').AppSettings | null, vrcWarned?: string[], mcpToken?: string, aiKeys?: Record<string, string> }} */
let config = { lastWorkspace: null, recent: [], settings: null };

/** 顶栏高度与页面 .topbar 一致，系统按钮垂直居中对齐页面按钮 */
const TITLEBAR_HEIGHT = 52;
function themeSourceFor(t) {
  return t === 'light' || t === 'system' ? t : 'dark';
}
function resolveTheme(t) {
  if (t === 'light' || t === 'dark') return t;
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}
function windowBackgroundColor(theme) {
  return theme === 'light' ? '#ececef' : '#0d0d0f';
}
function titleBarOverlay(theme) {
  // 背景透明：透出页面的毛玻璃顶栏
  return theme === 'light'
    ? { color: '#00000000', symbolColor: '#1d1d1f', height: TITLEBAR_HEIGHT }
    : { color: '#00000000', symbolColor: '#f5f5f7', height: TITLEBAR_HEIGHT };
}
/** 同步原生主题源（Win11 DWM 非客户区配色）、窗口底色与标题栏按钮颜色 */
function applyWindowTheme(win, mode) {
  const source = themeSourceFor(mode);
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
  const resolved = resolveTheme(source);
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(windowBackgroundColor(resolved));
  if (process.platform === 'darwin') return;
  try {
    win.setTitleBarOverlay(titleBarOverlay(resolved));
  } catch {
    /* 旧系统不支持时忽略 */
  }
}
function loadConfig() {
  try {
    config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE(), 'utf8')) };
  } catch {
    /* 首次启动 */
  }
  config.recent = (Array.isArray(config.recent) ? config.recent : []).filter((p) => typeof p === 'string');
  config.vrcWarned = (Array.isArray(config.vrcWarned) ? config.vrcWarned : []).filter((p) => typeof p === 'string');
  if (!config.settings || typeof config.settings !== 'object') config.settings = null;
}

/* ------------------------------ 本地化（主进程对话框） ------------------------------ */

const L10N = require('./l10n.cjs');
const { createMcpServer, CALL_TIMEOUT } = require('./mcp.cjs');

/* ------------------------------ MCP（AI 接入） ------------------------------ */

const MCP_PROTOCOL = require('./mcp-protocol.json');
/** 用户协议版本：协议内容变化时加 1，旧的同意记录随之失效（与 src/settings/settings.ts 共用 electron/mcp-protocol.json） */
const MCP_TERMS_VERSION = MCP_PROTOCOL.termsVersion;
const MCP_DEFAULT_PORT = MCP_PROTOCOL.defaultPort;
let mcpWin = null;
/** @typedef {{ resolve: (value: unknown) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }} McpPending */
/** @type {Map<number, McpPending>} */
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
    if (!mcpAllowed()) return reject(new Error(`AI Access is turned off in ${APP_NAME}.`));
    const win = mcpWin;
    if (!win || win.isDestroyed()) return reject(new Error(`The ${APP_NAME} window is not open.`));
    const id = ++mcpSeq;
    const timer = setTimeout(() => {
      mcpPending.delete(id);
      reject(new Error(`Timed out waiting for the app (${name}).`));
    }, CALL_TIMEOUT);
    mcpPending.set(id, { resolve, reject, timer });
    win.webContents.send('mcp:call', { id, name, args });
  });
}

/** 相机推流工具：仅 Windows、开启 VirtualLens2 模式且用户允许 AI 操控相机时列出 */
function mcpToolAvailable(name) {
  if (!name.startsWith('livecam_')) return true;
  const s = config.settings;
  return process.platform === 'win32' && s?.livecam?.enabled === true && s?.mcp?.livecam === true;
}

const mcp = createMcpServer({
  getToken: () => (mcpAllowed() ? mcpToken() : null),
  getDisabledTools: () => mcpSettings().disabledTools,
  isToolAvailable: mcpToolAvailable,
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
  let s = L10N[lang][key] || L10N.en[key] || key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** 导出子文件夹名（扫描工作目录时跳过） */
function exportSubfolder() {
  const sub = config.settings?.export?.subfolder;
  return typeof sub === 'string' && sub.trim() ? safeName(sub, 'Export') : 'Export';
}

/** 只保留可用作 Windows 文件/文件夹名的字符（含保留设备名防护） */
function safeName(name, fallback) {
  let s = String(name ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 180);
  if (!s || /^\.+$/.test(s)) return fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = `_${s}`.slice(0, 180);
  return s;
}
function saveConfig() {
  const file = CONFIG_FILE();
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    console.error('save config failed', e);
  }
}

/* ------------------------------ 工作目录 ------------------------------ */

/** @type {string | null} */
let workspace = null; // 绝对路径
let workspaceReal = null;

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 异步版 isDir：IPC 处理里用它，避免网络盘 / 离线目录的 stat 卡住主进程 */
async function isDirAsync(p) {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function setWorkspace(dir) {
  const abs = path.resolve(dir);
  if (!(await isDirAsync(abs))) throw new Error(tr('wsMissing', { p: abs }));
  const real = fs.realpathSync(abs);
  workspace = abs;
  workspaceReal = real;
  config.lastWorkspace = abs;
  config.recent = [abs, ...config.recent.filter((p) => path.resolve(p) !== abs)].slice(0, 8);
  saveConfig();
  for (const w of BrowserWindow.getAllWindows()) w.setTitle(`${APP_NAME} — ${abs}`);
  return abs;
}

/** 把相对路径解析为工作目录内的绝对路径；越界返回 null */
function resolveInWorkspace(rel) {
  return resolveWorkspacePath(workspace, workspaceReal, rel);
}


/** Discovery never opens PNGs or sidecars. names comes from the directory's readdir. */
async function discoverEntry(abs, root = workspace, names = new Set(), signal) {
  signal?.throwIfAborted();
  const st = await fs.promises.stat(abs);
  signal?.throwIfAborted();
  const name = path.basename(abs);
  return { rel: path.relative(root, abs).split(path.sep).join('/'), name, size: st.size,
    mtime: st.mtimeMs, hasSidecar: names.has(name + SIDECAR_EXT) };
}

/** @typedef {{ scanId: string, root: string, sender: import('electron').WebContents }} MetadataOwner */
/** @type {MetadataOwner | null} */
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

/* ------------------------------ 缩略图 ------------------------------ */

const { createThumbnailService, getThumbnailMemoryPolicy } = require('./thumbnails.cjs');
const thumbnails = createThumbnailService();

function syncMemoryMode() {
  thumbnails.setMemoryPolicy(getThumbnailMemoryPolicy(config.settings?.lowMemoryMode === true));
}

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
  return resolveDistFile([DIST, DIST_UNPACKED], rel);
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

  protocol.handle(BRAND.scheme, async (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname.replace(/^\//, ''));
    const abs = resolveInWorkspace(rel);
    if (!abs) return new Response('Not Found', { status: 404, headers: CROSS });
    try {
      if (url.host === 'thumb') {
        const size = Math.max(64, Math.min(1024, Number(url.searchParams.get('s')) || 360));
        const rawVersion = url.searchParams.get('v');
        const version = rawVersion !== null && Number.isFinite(Number(rawVersion)) ? Number(rawVersion) : undefined;
        const rawFileSize = url.searchParams.get('fs');
        const fileSize = rawFileSize !== null && Number.isFinite(Number(rawFileSize)) ? Number(rawFileSize) : undefined;
        const controller = new AbortController();
        const abort = () => controller.abort();
        // Electron does not reliably abort request.signal while handle() awaits a
        // response. Return headers immediately: cancelling the response body does
        // propagate Chromium's img cancellation to the scheduler.
        return new Response(new ReadableStream({
          start(stream) {
            request.signal.addEventListener('abort', abort, { once: true });
            if (request.signal.aborted) abort();
            thumbnails.get(abs, size, controller.signal, { rel, version, fileSize }).then(data => {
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

/**
 * @typedef {object} IpcContext
 * @property {() => string} getAppName
 * @property {() => string | null} getWorkspace
 * @property {() => import('electron').WebContents | null} getMainWebContents
 * @property {typeof setWorkspace} setWorkspace
 * @property {() => typeof config} getConfig
 * @property {typeof saveConfig} saveConfig
 * @property {typeof tr} tr
 * @property {typeof isDir} isDir
 * @property {typeof isDirAsync} isDirAsync
 * @property {typeof isPhoto} isPhoto
 * @property {() => string[]} getPhotoExtensions
 * @property {() => string} getSidecarExt
 * @property {typeof resolveInWorkspace} resolveInWorkspace
 * @property {typeof discoverEntry} discoverEntry
 * @property {typeof indexImported} indexImported
 * @property {typeof exportSubfolder} exportSubfolder
 * @property {typeof safeName} safeName
 * @property {typeof applyWindowTheme} applyWindowTheme
 * @property {() => typeof indexer} getIndexer
 * @property {() => typeof thumbnails} getThumbnails
 * @property {() => typeof vrcImport} getVrcImport
 * @property {() => import('electron').WebContents | null} getVrcImportOwner
 * @property {(owner: import('electron').WebContents | null) => void} setVrcImportOwner
 * @property {() => MetadataOwner | null} getMetadataOwner
 * @property {(owner: MetadataOwner) => void} setMetadataOwner
 * @property {typeof cancelMetadata} cancelMetadata
 * @property {() => boolean} metadataBusy
 * @property {() => Promise<object[]> | null} getCacheCleanup
 * @property {(event: import('electron').IpcMainInvokeEvent) => void} storageCaller
 * @property {() => typeof optionalModels} getOptionalModels
 * @property {() => typeof updateChecker} getUpdateChecker
 * @property {() => ReturnType<typeof mcp.status>} getMcpStatus
 * @property {() => number} getMcpTermsVersion
 * @property {() => number} getMcpDefaultPort
 * @property {typeof mcpSettings} mcpSettings
 * @property {typeof mcpPort} mcpPort
 * @property {typeof mcpAllowed} mcpAllowed
 * @property {typeof mcpToken} mcpToken
 * @property {typeof mcpBridgePath} mcpBridgePath
 * @property {typeof syncMcp} syncMcp
 * @property {typeof syncMemoryMode} syncMemoryMode
 * @property {(id: number) => McpPending | undefined} takeMcpPending
 */

let livecam = null;

function registerIpc() {
  registerLutIpc(ipcMain, app);
  /** @type {IpcContext} */
  const ctx = {
    getAppName: () => APP_NAME,
    getWorkspace: () => workspace,
    getMainWebContents: () => mcpWin?.webContents ?? null,
    setWorkspace,
    getConfig: () => config,
    saveConfig,
    tr,
    isDir,
    isDirAsync,
    isPhoto,
    getPhotoExtensions: () => [...IMAGE_EXTS, ...RAW_EXTS],
    getSidecarExt: () => SIDECAR_EXT,
    resolveInWorkspace,
    discoverEntry,
    indexImported,
    exportSubfolder,
    safeName,
    applyWindowTheme,
    getIndexer: () => indexer,
    getThumbnails: () => thumbnails,
    getVrcImport: () => vrcImport,
    getVrcImportOwner: () => vrcImportOwner,
    setVrcImportOwner: owner => { vrcImportOwner = owner; },
    getMetadataOwner: () => metadataOwner,
    setMetadataOwner: owner => { metadataOwner = owner; },
    cancelMetadata,
    metadataBusy: () => {
      const { total, done } = indexer.getStats();
      return hasActiveScans() || (total ?? 0) > (done ?? 0);
    },
    getCacheCleanup: () => getCacheCleanup(),
    storageCaller: event => {
      if (event.senderFrame !== event.sender.mainFrame || !event.sender.getURL().startsWith(DEV_URL ?? 'app://local/')) {
        throw new Error(tr('badData'));
      }
    },
    getOptionalModels: () => optionalModels,
    getUpdateChecker: () => updateChecker,
    getMcpStatus: () => mcp.status(),
    getMcpTermsVersion: () => MCP_TERMS_VERSION,
    getMcpDefaultPort: () => MCP_DEFAULT_PORT,
    mcpSettings,
    mcpPort,
    mcpAllowed,
    mcpToken,
    mcpBridgePath,
    syncMcp,
    syncMemoryMode,
    takeMcpPending: id => {
      const pending = mcpPending.get(id);
      if (pending) mcpPending.delete(id);
      return pending;
    },
  };
  const getCacheCleanup = registerStorageIpc(ipcMain, ctx);
  const { hasActiveScans, importPaths } = registerWorkspaceIpc(ipcMain, ctx);
  registerVrcImportIpc(ipcMain, ctx);
  registerAppIpc(ipcMain, ctx);
  registerSettingsIpc(ipcMain, ctx);
  livecam = registerLiveCamIpc(ipcMain, ctx, importPaths);
}

/* ------------------------------ 窗口 ------------------------------ */

function createWindow() {
  // 建窗前先同步原生主题源，避免 Windows 浅色系统下深色窗口的 DWM 非客户区边框渲染成浅色白边
  nativeTheme.themeSource = themeSourceFor(config.settings?.theme);
  const initialTheme = resolveTheme(nativeTheme.themeSource);
  // 直接以主屏工作区尺寸创建隐藏窗口，避免首帧按较小尺寸绘制并在最大化时闪现跳变
  const workArea = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    // 隐藏系统标题栏，由页面顶栏充当标题栏；最小化 / 最大化 / 关闭仍是系统按钮（保留 Win11 贴靠布局）
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(initialTheme),
    // macOS 红黄绿按钮与 52px 顶栏垂直居中；左右避让由页面的 WCO 安全区域负责。
    ...(process.platform === 'darwin' ? {
      trafficLightPosition: { x: 12, y: Math.round((TITLEBAR_HEIGHT - 14) / 2) },
    } : {}),
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    minWidth: 1200,
    minHeight: 720,
    show: false,
    title: APP_NAME,
    backgroundColor: windowBackgroundColor(initialTheme),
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
  // 首次点击还原按钮退出最大化时，从满工作区收缩为居中的默认浮动尺寸（不干扰拖拽脱离最大化）
  let restoreDefaultBounds = true;
  win.on('unmaximize', () => {
    if (!restoreDefaultBounds) return;
    restoreDefaultBounds = false;
    const b = win.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    if (
      Math.abs(b.x - area.x) <= 16 &&
      Math.abs(b.y - area.y) <= 16 &&
      b.width >= area.width - 16 &&
      b.height >= area.height - 16
    ) {
      const w = Math.min(1600, area.width, Math.max(1200, Math.round(area.width * 0.85)));
      const h = Math.min(1000, area.height, Math.max(720, Math.round(area.height * 0.85)));
      win.setBounds({
        x: area.x + Math.round((area.width - w) / 2),
        y: area.y + Math.round((area.height - h) / 2),
        width: w,
        height: h,
      });
    }
  });
  win.once('ready-to-show', () => {
    if (process.env.VRCPA_TEST_HIDDEN === '1') return;
    // maximize() 会直接显示未显示窗口，随后仅 focus() 避免在 Windows 上二次 ShowWindow
    win.maximize();
    if (win.isVisible()) win.focus();
    else win.show();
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
    if ((DEV_URL || !app.isPackaged) && input.type === 'keyDown' && input.key === 'F12') {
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
    syncMemoryMode();
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        {
          label: 'Edit',
          submenu: [
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'pasteAndMatchStyle' },
            { role: 'delete' },
            { role: 'selectAll' },
          ],
        },
        { role: 'windowMenu' },
      ]));
    } else {
      Menu.setApplicationMenu(null);
    }
    registerProtocols();
    registerIpc();
    createWindow();
    syncMcp();
    powerMonitor.on('resume', () => vrcImport.resume());
  });
  app.on('window-all-closed', () => app.quit());
  let cacheFlushed = false;
  let quitting = false;
  app.on('before-quit', event => {
    if (cacheFlushed) return;
    // macOS Cmd+Q / Dock Quit fires before-quit before win.on('close').
    // Defer disposal until all windows confirm closing so unsaved-changes save/cancel still works.
    if (process.platform === 'darwin' && BrowserWindow.getAllWindows().some(w => !w.isDestroyed())) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    cancelMetadata();
    const stopLivecam = shutdownLivecam(livecam);
    Promise.allSettled([indexer.dispose(), vrcImport.close(), stopLivecam]).finally(() => { cacheFlushed = true; app.quit(); });
  });
}
