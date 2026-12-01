'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const brand = require('../brand.json');
const { createFpsCounter } = require('./spout.cjs');
const VCAM_CLSID = '{9E4B7C2A-6D31-4F8E-B5A2-3C8F1D9E4A70}';
const VCAM_DEVICE_NAME = 'VRCPA Virtual Camera';
const VCAM_PORT_CHANNEL = 'livecam:vcamPort';
const VCAM_DLL_NAME = 'vrcpa-vcam.dll';
const STALE_DLL_RE = /^vrcpa-vcam\.old\.\d+\.dll$/i;
const IDLE_STATUS = Object.freeze({ driver: 'unknown', state: 'off', deviceName: VCAM_DEVICE_NAME, width: 0, height: 0, fps: 0, connected: false, error: null });
function resolveVcamPaths({ isPackaged, resourcesPath, repoRoot, env, localAppData }) {
  const base = isPackaged ? path.join(resourcesPath, 'vcam') : path.join(repoRoot, 'build', 'vcam');
  const bundledDllPath = path.join(base, VCAM_DLL_NAME);
  const appData = localAppData ?? env?.LOCALAPPDATA;
  const dllPath = appData ? path.join(appData, brand.name, 'vcam', VCAM_DLL_NAME) : bundledDllPath;
  return { dllPath, bundledDllPath, bridgePath: path.join(base, 'vrcpa-vcam-bridge.node') };
}
function parseRegInprocPath(stdout) { return /REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i.exec(stdout)?.[1].trim() || null; }
function sameWinPath(a, b) {
  return path.win32.resolve(a).toLowerCase() === path.win32.resolve(b).toLowerCase();
}
function classifyDriverState({ dllExists, registeredPath, expectedDllPath, registeredDllExists = true }) {
  if (!dllExists) return 'unavailable';
  if (!registeredPath) return 'not_installed';
  if (!registeredDllExists) return 'mismatch';
  return sameWinPath(registeredPath, expectedDllPath) ? 'installed' : 'mismatch';
}
function cleanupStaleDlls(dir, fsOps = fs) {
  try {
    for (const name of fsOps.readdirSync(dir)) {
      if (!STALE_DLL_RE.test(name)) continue;
      try { fsOps.unlinkSync(path.join(dir, name)); } catch { /* still locked by another process */ }
    }
  } catch { /* dir missing or unreadable */ }
}
function sameFileContent(a, b, fsOps = fs) {
  try {
    const sa = fsOps.statSync(a), sb = fsOps.statSync(b);
    if (sa.size !== sb.size) return false;
    return fsOps.readFileSync(a).equals(fsOps.readFileSync(b));
  } catch { return false; }
}
function syncDriverDll(srcPath, destPath, fsOps = fs) {
  if (sameWinPath(srcPath, destPath)) return;
  const dir = path.dirname(destPath);
  fsOps.mkdirSync(dir, { recursive: true });
  cleanupStaleDlls(dir, fsOps);
  if (fsOps.existsSync(destPath) && sameFileContent(srcPath, destPath, fsOps)) return;
  try {
    fsOps.copyFileSync(srcPath, destPath);
  } catch (err) {
    if (!fsOps.existsSync(destPath) || !/^(?:EBUSY|EPERM|EACCES)$/.test(err?.code || '')) throw err;
    // Windows permits renaming a loaded DLL on the same volume so the new binary can take its path.
    const parked = path.join(dir, `vrcpa-vcam.old.${Date.now()}.dll`);
    fsOps.renameSync(destPath, parked);
    fsOps.copyFileSync(srcPath, destPath);
  }
}
function validOptions(o) { return !!o && ((o.width === 1280 && o.height === 720) || (o.width === 1920 && o.height === 1080)) && (o.fps === 30 || o.fps === 60); }
function createVcam(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const fake = env.VRCPA_LIVECAM_FAKE_VCAM === '1';
  const now = opts.now ?? Date.now;
  const runFile = opts.execFile ?? execFile;
  const exists = opts.existsSync ?? fs.existsSync;
  const syncDll = opts.syncDriverDll ?? syncDriverDll;
  const paths = resolveVcamPaths({ isPackaged: opts.isPackaged ?? require('electron').app?.isPackaged ?? false, resourcesPath: process.resourcesPath, repoRoot: path.resolve(__dirname, '../..'), env, ...opts });
  let state = { ...IDLE_STATUS, driver: fake ? 'installed' : 'unknown' };
  let native = null, port = null, disposed = false, generation = 0, connectedAt = -Infinity;
  let operation = Promise.resolve();
  const counter = createFpsCounter(1000, now);
  const status = () => ({ ...state, fps: state.state === 'running' ? counter.fps() : 0 });
  const publish = () => { if (!disposed) opts.onStatus?.(status()); };
  const run = (file, args, options = {}) => new Promise((resolve, reject) => runFile(file, args, { windowsHide: true, ...options }, (err, stdout, stderr) => err ? reject(Object.assign(err, { stderr })) : resolve(stdout)));
  async function queryRegisteredPath() {
    try { return parseRegInprocPath(await run('reg.exe', ['query', `HKCR\\CLSID\\${VCAM_CLSID}\\InprocServer32`, '/ve', '/reg:64'])); } catch { return null; }
  }
  async function refreshDriver() {
    if (platform !== 'win32') state.driver = 'unavailable';
    else if (!fake) {
      const registeredPath = await queryRegisteredPath();
      state.driver = classifyDriverState({
        dllExists: exists(paths.bundledDllPath) && exists(paths.bridgePath),
        registeredPath,
        expectedDllPath: paths.dllPath,
        registeredDllExists: registeredPath ? exists(registeredPath) : false,
      });
    }
    publish(); return status();
  }
  function releaseOutput() {
    const closing = port;
    port = null;
    // A failing native bridge must not prevent camera/session shutdown.
    try { closing?.close(); } catch { /* already closed */ }
    let released = true;
    try { native?.stop(); } catch { released = false; }
    counter.reset(); connectedAt = -Infinity;
    state = { ...IDLE_STATUS, driver: state.driver };
    return released;
  }
  function stop() {
    generation++;
    releaseOutput();
    publish();
    return Promise.resolve();
  }
  const serial = (fn) => { const result = operation.then(fn); operation = result.catch(() => {}); return result; };
  function start(options) {
    if (platform !== 'win32' || disposed) return Promise.resolve({ ok: false, error: 'unsupported' });
    if (!validOptions(options)) return Promise.resolve({ ok: false, error: 'vcamUnavailable' });
    const token = ++generation;
    return serial(async () => {
      if (platform !== 'win32' || disposed) return { ok: false, error: 'unsupported' };
      if (token !== generation) return { ok: false, error: 'busy' };
      if (!releaseOutput()) {
        state.state = 'error'; state.error = 'vcamUnavailable'; publish();
        return { ok: false, error: 'vcamUnavailable' };
      }
      state = { ...state, state: 'starting', width: options.width, height: options.height }; publish();
      await refreshDriver();
      if (token !== generation || disposed) return { ok: false, error: 'busy' };
      if (state.driver !== 'installed') {
        const error = state.driver === 'unavailable' ? 'vcamUnavailable' : 'vcamNotInstalled';
        state = { ...state, state: 'error', error }; publish();
        return { ok: false, error };
      }
      let transferPort = null;
      try {
        if (!fake) {
          native ??= (opts.loadNative ?? require)(paths.bridgePath);
          native.init(paths.dllPath);
          if (!native.start(options.width, options.height, options.fps)) throw new Error('Camera creation failed');
        }
        const Channel = opts.MessageChannelMain ?? require('electron').MessageChannelMain;
        const { port1, port2 } = new Channel();
        port = port1;
        transferPort = port2;
        port1.on('message', ({ data }) => {
          let failed = false;
          try {
            if (port !== port1 || !data || !Number.isSafeInteger(data.seq) || data.seq < 0 || data.width !== state.width || data.height !== state.height || !(data.buffer instanceof ArrayBuffer) || data.buffer.byteLength !== state.width * state.height * 4) return;
            if (!fake && !native.sendRgbaFrame(Buffer.from(data.buffer), data.width, data.height)) throw new Error('Frame submission failed');
            state.fps = counter.record();
            state.error = null;
            if (now() - connectedAt >= 500) { state.connected = fake ? false : native.isConnected(); connectedAt = now(); publish(); }
          } catch { failed = true; }
          finally { try { port1.postMessage({ ackSeq: data?.seq }); } catch { /* closed */ } }
          if (failed && port === port1) {
            releaseOutput();
            state.state = 'error'; state.error = 'vcamUnavailable'; publish();
          }
        });
        port1.on('close', () => { if (port === port1) void stop(); });
        port1.start();
        const win = opts.getWindow?.();
        if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed?.()) throw new Error('Window unavailable');
        win.webContents.postMessage(VCAM_PORT_CHANNEL, null, [port2]);
        transferPort = null;
        state.state = 'running'; publish(); return { ok: true };
      } catch {
        try { transferPort?.close(); } catch { /* already closed */ }
        await stop(); state.state = 'error'; state.error = 'vcamUnavailable'; publish();
        return { ok: false, error: 'vcamUnavailable' };
      }
    });
  }
  function manageDriver(uninstall) {
    generation++;
    return serial(async () => {
      if (platform !== 'win32' || disposed) return { ok: false, error: 'unsupported' };
      if (!releaseOutput()) {
        state.error = 'vcamDriverBusy'; publish();
        return { ok: false, error: 'vcamDriverBusy' };
      }
      publish();
      let result = { ok: true };
      try {
        if (fake) state.driver = uninstall ? 'not_installed' : 'installed';
        else {
          let targetDll = paths.dllPath;
          if (uninstall) {
            const registeredPath = await queryRegisteredPath();
            if (registeredPath && !sameWinPath(registeredPath, paths.dllPath) && exists(registeredPath)) {
              targetDll = registeredPath;
            } else if (!exists(targetDll)) {
              targetDll = paths.bundledDllPath;
            }
            if (!exists(targetDll)) return { ok: false, error: 'vcamUnavailable' };
          } else {
            if (!exists(paths.bundledDllPath)) return { ok: false, error: 'vcamUnavailable' };
            syncDll(paths.bundledDllPath, paths.dllPath);
          }
          // The path is data in an environment variable; quote for Start-Process's argument joining.
          const script = `$ErrorActionPreference = 'Stop'; try { $args = @(${uninstall ? "'/u', " : ''}'/s', ('"' + $env:VRCPA_VCAM_DLL + '"')); $p = Start-Process -FilePath "$env:SystemRoot\\System32\\regsvr32.exe" -ArgumentList $args -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode } catch { $failure = $_.Exception; while ($failure.InnerException) { $failure = $failure.InnerException }; [Console]::Error.WriteLine(('{0}: {1}' -f $failure.NativeErrorCode, $failure.Message)); exit 1 }`;
          await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...env, VRCPA_VCAM_DLL: targetDll } });
          if (uninstall && !sameWinPath(paths.dllPath, paths.bundledDllPath)) {
            try { fs.unlinkSync(paths.dllPath); } catch { /* locked until host apps exit */ }
            cleanupStaleDlls(path.dirname(paths.dllPath));
          }
        }
      } catch (err) {
        const detail = `${err.code || ''} ${err.message} ${err.stderr}`;
        result = { ok: false, error: /1223|cancel(?:ed|led) by the user/i.test(detail) ? 'vcamUacCancelled' : /EBUSY|EPERM|EACCES|sharing violation|being used|access is denied|\b32\b/i.test(detail) ? 'vcamDriverBusy' : 'vcamInstallFailed' };
      } finally { await refreshDriver(); }
      return result;
    });
  }
  return { status, start, stop, refreshDriver, installDriver: () => manageDriver(false), uninstallDriver: () => manageDriver(true), dispose: () => { disposed = true; return stop(); } };
}
module.exports = { VCAM_CLSID, VCAM_DEVICE_NAME, VCAM_PORT_CHANNEL, IDLE_STATUS, resolveVcamPaths, parseRegInprocPath, classifyDriverState, syncDriverDll, validOptions, createVcam };
