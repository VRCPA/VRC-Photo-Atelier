/**
 * Standalone Windows Electron LiveCam Helper main process (`protocolVersion = 1`).
 *
 * Architectural contract (`task/todo-154.md` §4.5):
 * - Never writes `vrcpa-config.json` or `luts/` directly (Tauri holds single-writer ownership).
 * - Reads bridge credentials exclusively from environment variables (`VRCPA_BRIDGE_PORT`,
 *   `VRCPA_BRIDGE_TOKEN`, `VRCPA_BRIDGE_PROTOCOL`), never CLI argv.
 * - Reuses `electron/ipc/livecam.cjs` and `electron/livecam/*` verbatim (Spout zero-copy
 *   `sharedTexture`, DirectShow virtual camera `vrcpa-vcam.dll`, OSC/OSCQuery, shutter tracking).
 * - Hosts an ephemeral loopback control server (`127.0.0.1:0`) with its own 256-bit Bearer token
 *   for `/helper/focus`, `/helper/sync`, `/helper/mcp-call`, and `/helper/shutdown`.
 * - Runs parent-death watchdog (piped `stdin` EOF + 3s heartbeat) so `shutdownLivecam` always
 *   restores VL2 settings and releases `vrcpa-vcam.dll` cleanly even if Tauri terminates unexpectedly.
 */
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, nativeTheme, net, protocol, screen, shell } = require('electron');

const BRAND = require('./brand.json');
const { resolveDistFile } = require('./path-boundary.cjs');
const { installAppPermissions } = require('./permissions.cjs');
const { registerLiveCamIpc } = require('./ipc/livecam.cjs');
const { shutdownLivecam } = require('./livecam/shutdown.cjs');

const PROTOCOL_VERSION = 1;
const HEARTBEAT_INTERVAL_MS = 3000;
const HEARTBEAT_MAX_MISSES = 3;
const MCP_CALL_TIMEOUT_MS = 180_000;
const MAX_CONTROL_BODY = 4 * 1024 * 1024;
const TITLEBAR_HEIGHT = 36;

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.bmp', '.gif']);
const RAW_EXTS = new Set(['.arw', '.cr2', '.cr3', '.nef', '.dng', '.orf', '.rw2', '.pef', '.raf', '.srw']);
const isPhoto = (name) => {
  const ext = path.extname(String(name || '')).toLowerCase();
  return IMAGE_EXTS.has(ext) || RAW_EXTS.has(ext);
};

const BRIDGE_PORT = Number(process.env.VRCPA_BRIDGE_PORT || 0);
const BRIDGE_TOKEN = String(process.env.VRCPA_BRIDGE_TOKEN || '');
const BRIDGE_PROTOCOL = Number(process.env.VRCPA_BRIDGE_PROTOCOL || PROTOCOL_VERSION);

if (!Number.isInteger(BRIDGE_PORT) || BRIDGE_PORT <= 0 || BRIDGE_PORT > 65535 || BRIDGE_TOKEN.length < 16) {
  console.error('[livecam-helper] Missing valid VRCPA_BRIDGE_PORT / VRCPA_BRIDGE_TOKEN environment variables.');
  app.exit(2);
}
if (BRIDGE_PROTOCOL !== PROTOCOL_VERSION) {
  console.error(`[livecam-helper] Unsupported bridge protocol version ${BRIDGE_PROTOCOL} (expected ${PROTOCOL_VERSION}).`);
  app.exit(3);
}

app.setName(`${BRAND.name} LiveCam`);
if (process.env.VRCPA_USER_DATA) {
  app.setPath('userData', process.env.VRCPA_USER_DATA);
}
if (process.env.VRCPA_TEST_PICTURES) {
  app.setPath('pictures', process.env.VRCPA_TEST_PICTURES);
}

const DIST_DIR = process.env.VRCPA_LIVECAM_DIST_DIR
  ? path.resolve(process.env.VRCPA_LIVECAM_DIST_DIR)
  : path.join(__dirname, '..', 'dist-livecam');
const DIST_UNPACKED = DIST_DIR.replace('app.asar', 'app.asar.unpacked');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
]);

app.commandLine.appendSwitch('ignore-gpu-blocklist');

/* ------------------------------ Loopback Bridge Client ------------------------------ */

function bridgeRequest(method, reqPath, bodyBuf, contentType = 'application/json', timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: BRIDGE_PORT,
        path: reqPath,
        method,
        headers: {
          Host: `127.0.0.1:${BRIDGE_PORT}`,
          Authorization: `Bearer ${BRIDGE_TOKEN}`,
          ...(bodyBuf ? { 'Content-Type': contentType, 'Content-Length': bodyBuf.byteLength } : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({ status: res.statusCode || 0, headers: res.headers, body: buf });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Bridge timeout (${method} ${reqPath})`));
    });
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

async function bridgeJson(method, reqPath, payload, timeoutMs = 15_000) {
  const body = payload !== undefined ? Buffer.from(JSON.stringify(payload), 'utf8') : undefined;
  const res = await bridgeRequest(method, reqPath, body, 'application/json', timeoutMs);
  let data = null;
  try {
    data = res.body.length ? JSON.parse(res.body.toString('utf8')) : null;
  } catch {
    data = null;
  }
  if (res.status < 200 || res.status >= 300) {
    const err = new Error((data && data.error) || `Bridge HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ------------------------------ Shared In-Memory Cache ------------------------------ */

let cachedWorkspace = null;
let cachedSettings = null;
let cachedLuts = [];
let cachedVrcImport = null;
let cachedModels = [];
let liveStatusSummary = { cameraOn: false, vcamRunning: false };

let mainWin = null;
let livecam = null;
let controlServer = null;
let heartbeatTimer = null;
let shuttingDown = false;

const helperToken = crypto.randomBytes(32).toString('hex');
const mcpPending = new Map();
let mcpSeq = 0;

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
  return theme === 'light'
    ? { color: '#00000000', symbolColor: '#1d1d1f', height: TITLEBAR_HEIGHT }
    : { color: '#00000000', symbolColor: '#f5f5f7', height: TITLEBAR_HEIGHT };
}
function applyWindowTheme(win, mode) {
  const source = themeSourceFor(mode);
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
  const resolved = resolveTheme(source);
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(windowBackgroundColor(resolved));
  try {
    win.setTitleBarOverlay(titleBarOverlay(resolved));
  } catch {
    /* ignore on older OS */
  }
}

function applySyncPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  if ('workspace' in payload) cachedWorkspace = typeof payload.workspace === 'string' ? payload.workspace : null;
  if ('settings' in payload && payload.settings && typeof payload.settings === 'object') {
    cachedSettings = payload.settings;
    applyWindowTheme(mainWin, cachedSettings.theme);
  }
  if (Array.isArray(payload.luts)) cachedLuts = payload.luts;
  if ('vrcImport' in payload) cachedVrcImport = payload.vrcImport || null;
  if (Array.isArray(payload.models)) cachedModels = payload.models;
  if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
    mainWin.webContents.send('livecamHelper:sync', payload);
  }
}

async function fetchInitialSnapshot() {
  const snap = await bridgeJson('GET', '/bridge/snapshot');
  if (snap && typeof snap === 'object') {
    cachedWorkspace = typeof snap.workspace === 'string' ? snap.workspace : null;
    cachedSettings = snap.settings && typeof snap.settings === 'object' ? snap.settings : null;
    cachedLuts = Array.isArray(snap.luts) ? snap.luts : [];
    cachedVrcImport = snap.vrcImport || null;
    cachedModels = Array.isArray(snap.models) ? snap.models : [];
  }
}

/* ------------------------------ Helper Control HTTP Server ------------------------------ */

function constantTimeTokenEq(actual, expected) {
  const a = Buffer.from(String(actual || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readReqBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function invokeRendererMcp(name, args) {
  return new Promise((resolve, reject) => {
    if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents || mainWin.webContents.isDestroyed()) {
      return reject(new Error('The Live Cam window is not ready.'));
    }
    const id = ++mcpSeq;
    const timer = setTimeout(() => {
      mcpPending.delete(id);
      reject(new Error(`Timed out waiting for Live Cam tool (${name}).`));
    }, MCP_CALL_TIMEOUT_MS);
    mcpPending.set(id, { resolve, reject, timer });
    mainWin.webContents.send('mcp:call', { id, name, args });
  });
}

function startControlServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const send = (status, body) => {
        const text = JSON.stringify(body);
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(text),
        });
        res.end(text);
      };

      const rawHost = String(req.headers.host || '');
      const hostOnly = rawHost.replace(/:\d+$/, '');
      if (hostOnly !== '127.0.0.1' && hostOnly !== 'localhost') {
        return send(403, { error: 'Forbidden host' });
      }
      if (req.headers.origin !== undefined) {
        return send(403, { error: 'Browser origins are not allowed' });
      }
      const auth = String(req.headers.authorization || '').trim();
      const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
      if (!constantTimeTokenEq(bearer, helperToken)) {
        return send(401, { error: 'Unauthorized' });
      }
      if (req.method !== 'POST') {
        return send(405, { error: 'Method not allowed' });
      }

      let body = {};
      try {
        const raw = await readReqBody(req, MAX_CONTROL_BODY);
        if (raw.length) body = JSON.parse(raw.toString('utf8'));
      } catch (err) {
        return send(err.statusCode || 400, { error: err.message || 'Invalid body' });
      }

      const reqPath = String(req.url || '').split('?')[0];
      if (reqPath === '/helper/focus') {
        if (mainWin && !mainWin.isDestroyed()) {
          if (mainWin.isMinimized()) mainWin.restore();
          if (process.env.VRCPA_TEST_HIDDEN !== '1') {
            mainWin.show();
            mainWin.focus();
          }
        }
        return send(200, { ok: true });
      }
      if (reqPath === '/helper/sync') {
        applySyncPayload(body);
        return send(200, { ok: true });
      }
      if (reqPath === '/helper/mcp-call') {
        const name = typeof body.name === 'string' ? body.name : '';
        const args = body.args && typeof body.args === 'object' ? body.args : {};
        if (!name.startsWith('livecam_')) {
          return send(400, { ok: false, error: `Unsupported tool in LiveCam helper: ${name}` });
        }
        try {
          const result = await invokeRendererMcp(name, args);
          return send(200, { ok: true, result });
        } catch (err) {
          return send(200, { ok: false, error: (err && err.message) || String(err) });
        }
      }
      if (reqPath === '/helper/shutdown') {
        await gracefulShutdown(false);
        send(200, { ok: true });
        setImmediate(() => app.exit(0));
        return;
      }
      return send(404, { error: 'Not found' });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      controlServer = server;
      resolve(addr.port);
    });
  });
}

/* ------------------------------ Graceful Shutdown & Watchdogs ------------------------------ */

let shutdownPromise = null;

function gracefulShutdown(notifyBridge = true) {
  if (shutdownPromise) return shutdownPromise;
  shuttingDown = true;
  shutdownPromise = (async () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    for (const [, p] of mcpPending) {
      clearTimeout(p.timer);
      p.reject(new Error('LiveCam helper closed'));
    }
    mcpPending.clear();
    if (notifyBridge) {
      await bridgeJson('POST', '/bridge/event', { type: 'closing' }, 1500).catch(() => {});
    }
    await shutdownLivecam(livecam, 1800).catch(() => {});
    if (controlServer) {
      try { controlServer.close(); } catch { /* ignore */ }
      controlServer = null;
    }
  })();
  return shutdownPromise;
}

function isParentAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function startWatchdogs() {
  const parentPid = Number(process.env.VRCPA_PARENT_PID || 0);

  // Periodic parent-PID check + HTTP heartbeat to Tauri bridge (safe on Windows GUI Electron)
  let missed = 0;
  heartbeatTimer = setInterval(() => {
    if (shuttingDown) return;
    if (!isParentAlive(parentPid)) {
      void gracefulShutdown(false).finally(() => app.exit(0));
      return;
    }
    void bridgeJson(
      'POST',
      '/bridge/heartbeat',
      {
        pid: process.pid,
        cameraOn: liveStatusSummary.cameraOn,
        vcamRunning: liveStatusSummary.vcamRunning,
      },
      2000,
    )
      .then(() => {
        missed = 0;
      })
      .catch(() => {
        missed += 1;
        if (missed >= HEARTBEAT_MAX_MISSES && !shuttingDown) {
          void gracefulShutdown(false).finally(() => app.exit(0));
        }
      });
  }, HEARTBEAT_INTERVAL_MS);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
}

/* ------------------------------ IPC Registration ------------------------------ */

function registerHelperIpc() {
  const checkMainFrame = (event) => {
    if (!event || !event.sender || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Forbidden');
    }
  };

  ipcMain.handle('livecamHelper:getSettings', (event) => {
    checkMainFrame(event);
    return cachedSettings;
  });

  ipcMain.handle('livecamHelper:setSettings', async (event, nextSettings) => {
    checkMainFrame(event);
    if (!nextSettings || typeof nextSettings !== 'object') return;
    const livecamPatch = nextSettings.livecam && typeof nextSettings.livecam === 'object' ? nextSettings.livecam : {};
    const resp = await bridgeJson('POST', '/bridge/settings-patch', { livecam: livecamPatch });
    if (resp && resp.settings && typeof resp.settings === 'object') {
      cachedSettings = resp.settings;
    }
  });

  ipcMain.handle('livecamHelper:setWindowTheme', (event, theme) => {
    checkMainFrame(event);
    applyWindowTheme(mainWin, theme);
  });

  ipcMain.handle('livecamHelper:getWorkspace', (event) => {
    checkMainFrame(event);
    return cachedWorkspace;
  });

  ipcMain.handle('livecamHelper:lutList', async (event) => {
    checkMainFrame(event);
    try {
      const snap = await bridgeJson('GET', '/bridge/snapshot');
      if (snap && Array.isArray(snap.luts)) cachedLuts = snap.luts;
    } catch {
      /* fallback to cache */
    }
    return cachedLuts;
  });

  ipcMain.handle('livecamHelper:lutRead', async (event, id) => {
    checkMainFrame(event);
    if (typeof id !== 'string' || !/^lut-[0-9a-f]{16}$/.test(id)) return null;
    try {
      return await bridgeJson('GET', `/bridge/luts/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err && err.status === 404) return null;
      throw err;
    }
  });

  ipcMain.handle('livecamHelper:lutSave', async (event, req) => {
    checkMainFrame(event);
    await bridgeJson('POST', '/bridge/luts/save', req);
  });

  ipcMain.handle('livecamHelper:lutRemove', async (event, id) => {
    checkMainFrame(event);
    await bridgeJson('POST', '/bridge/luts/remove', { id });
  });

  ipcMain.handle('livecamHelper:modelStatus', async (event) => {
    checkMainFrame(event);
    try {
      const snap = await bridgeJson('GET', '/bridge/snapshot');
      if (snap && Array.isArray(snap.models)) cachedModels = snap.models;
    } catch {
      /* fallback to cache */
    }
    return cachedModels;
  });

  ipcMain.handle('livecamHelper:aiOrtRun', async (event, rawFrame) => {
    checkMainFrame(event);
    const buf = Buffer.isBuffer(rawFrame) ? rawFrame : Buffer.from(rawFrame);
    const res = await bridgeRequest('POST', '/bridge/ai-ort-run', buf, 'application/octet-stream', 60_000);
    if (res.status < 200 || res.status >= 300) {
      let msg = `ORT bridge HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(res.body.toString('utf8'));
        if (parsed && parsed.error) msg = parsed.error;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    return new Uint8Array(res.body.buffer, res.body.byteOffset, res.body.byteLength);
  });

  ipcMain.handle('livecamHelper:commitShot', async (event, payload) => {
    checkMainFrame(event);
    return bridgeJson('POST', '/bridge/capture-imported', payload || {}, 30_000);
  });

  ipcMain.on('livecamHelper:reportStatus', (event, status) => {
    try { checkMainFrame(event); } catch { return; }
    if (!status || typeof status !== 'object') return;
    liveStatusSummary = {
      cameraOn: status.cameraOn === true,
      vcamRunning: status.vcamRunning === true,
    };
  });

  ipcMain.on('livecamHelper:event', (event, payload) => {
    try { checkMainFrame(event); } catch { return; }
    if (!payload || typeof payload !== 'object') return;
    void bridgeJson('POST', '/bridge/event', payload, 2000).catch(() => {});
  });

  ipcMain.handle('mcp:reply', (event, msg) => {
    checkMainFrame(event);
    if (!msg || typeof msg.id !== 'number') return;
    const pending = mcpPending.get(msg.id);
    if (!pending) return;
    mcpPending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(new Error(String(msg.error)));
    else pending.resolve(msg.result);
  });

  const vrcImportProxy = {
    state: () => cachedVrcImport,
    sync: () => {},
    whenIdle: () => Promise.resolve(),
    resolveImported: async (ws, filePath) => {
      try {
        const res = await bridgeJson('POST', '/bridge/vrc-import-resolve', { workspace: ws, filePath }, 25_000);
        return res && typeof res.rel === 'string' ? res.rel : null;
      } catch {
        return null;
      }
    },
  };

  const ctx = {
    getConfig: () => ({ settings: cachedSettings }),
    getWorkspace: () => cachedWorkspace,
    getVrcImport: () => vrcImportProxy,
    isPhoto,
    storageCaller: checkMainFrame,
  };

  const importPaths = async (paths) => {
    const res = await bridgeJson('POST', '/bridge/import-paths', { paths }, 25_000);
    return Array.isArray(res?.entries) ? res.entries : [];
  };

  livecam = registerLiveCamIpc(ipcMain, ctx, importPaths);
}

/* ------------------------------ Window ------------------------------ */

function createHelperWindow() {
  nativeTheme.themeSource = themeSourceFor(cachedSettings?.theme);
  const initialTheme = resolveTheme(nativeTheme.themeSource);
  const workArea = screen.getPrimaryDisplay().workArea;
  const w = Math.min(1440, workArea.width, Math.max(1200, Math.round(workArea.width * 0.85)));
  const h = Math.min(900, workArea.height, Math.max(720, Math.round(workArea.height * 0.85)));
  const offscreen = process.env.VRCPA_TEST_OFFSCREEN === '1';

  const win = new BrowserWindow({
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(initialTheme),
    x: workArea.x + Math.round((workArea.width - w) / 2),
    y: workArea.y + Math.round((workArea.height - h) / 2),
    width: w,
    height: h,
    minWidth: 1120,
    minHeight: 680,
    show: false,
    title: `${BRAND.name} — Live Cam`,
    backgroundColor: windowBackgroundColor(initialTheme),
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'livecam-helper-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      ...(offscreen ? { offscreen: true } : {}),
    },
  });
  mainWin = win;

  win.once('ready-to-show', () => {
    if (process.env.VRCPA_TEST_HIDDEN === '1') return;
    win.show();
    win.focus();
  });

  let closingConfirmed = false;
  win.on('close', (e) => {
    if (closingConfirmed || shuttingDown) return;
    e.preventDefault();
    closingConfirmed = true;
    void gracefulShutdown(true).finally(() => {
      if (!win.isDestroyed()) win.destroy();
      app.quit();
    });
  });

  win.on('closed', () => {
    if (mainWin === win) mainWin = null;
  });

  const wc = win.webContents;
  installAppPermissions(wc, null);
  wc.on('did-finish-load', () => {
    wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
    wc.setZoomFactor(1);
  });
  wc.on('zoom-changed', () => wc.setZoomFactor(1));
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) e.preventDefault();
  });

  win.loadURL('app://local/livecam.html');
  return win;
}

/* ------------------------------ Startup ------------------------------ */

app.whenReady().then(async () => {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    const rel = u.pathname === '/' ? 'livecam.html' : u.pathname.replace(/^\/+/, '');
    const file = resolveDistFile([DIST_UNPACKED, DIST_DIR], rel);
    if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });

  try {
    await fetchInitialSnapshot();
  } catch (err) {
    console.error('[livecam-helper] Failed to fetch initial snapshot from Tauri bridge:', err);
    app.exit(4);
    return;
  }

  registerHelperIpc();
  const helperPort = await startControlServer();
  const win = createHelperWindow();

  // Wait for renderer DOM load before advertising readiness to Tauri
  await new Promise((resolve) => {
    if (!win.webContents.isLoading()) return resolve();
    win.webContents.once('did-finish-load', resolve);
    setTimeout(resolve, 6000);
  });

  try {
    await bridgeJson('POST', '/bridge/register', {
      port: helperPort,
      token: helperToken,
      pid: process.pid,
      protocolVersion: PROTOCOL_VERSION,
    });
  } catch (err) {
    console.error('[livecam-helper] Failed to register with Tauri bridge:', err);
    await gracefulShutdown(false);
    app.exit(5);
    return;
  }

  startWatchdogs();
}).catch((err) => {
  console.error('[livecam-helper] Fatal startup error:', err);
  app.exit(1);
});

app.on('window-all-closed', () => {
  void gracefulShutdown(true).finally(() => app.quit());
});

app.on('before-quit', (e) => {
  if (shuttingDown) return;
  e.preventDefault();
  void gracefulShutdown(true).finally(() => app.exit(0));
});
