'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { createFpsCounter } = require('./spout.cjs');
const VCAM_CLSID = '{9E4B7C2A-6D31-4F8E-B5A2-3C8F1D9E4A70}';
const VCAM_DEVICE_NAME = 'VRCPA Virtual Camera';
const VCAM_PORT_CHANNEL = 'livecam:vcamPort';
const IDLE_STATUS = Object.freeze({ driver: 'unknown', state: 'off', deviceName: VCAM_DEVICE_NAME, width: 0, height: 0, fps: 0, connected: false, error: null });
function resolveVcamPaths({ isPackaged, resourcesPath, repoRoot }) {
  const base = isPackaged ? path.join(resourcesPath, 'vcam') : path.join(repoRoot, 'build', 'vcam');
  return { dllPath: path.join(base, 'vrcpa-vcam.dll'), bridgePath: path.join(base, 'vrcpa-vcam-bridge.node') };
}
function parseRegInprocPath(stdout) { return /REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i.exec(stdout)?.[1].trim() || null; }
function classifyDriverState({ dllExists, registeredPath, expectedDllPath }) {
  if (!dllExists) return 'unavailable';
  if (!registeredPath) return 'not_installed';
  return path.win32.resolve(registeredPath).toLowerCase() === path.win32.resolve(expectedDllPath).toLowerCase() ? 'installed' : 'mismatch';
}
function validOptions(o) { return !!o && ((o.width === 1280 && o.height === 720) || (o.width === 1920 && o.height === 1080)) && (o.fps === 30 || o.fps === 60); }
function createVcam(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const fake = env.VRCPA_LIVECAM_FAKE_VCAM === '1';
  const now = opts.now ?? Date.now;
  const runFile = opts.execFile ?? execFile;
  const exists = opts.existsSync ?? fs.existsSync;
  const paths = resolveVcamPaths({ isPackaged: opts.isPackaged ?? require('electron').app?.isPackaged ?? false, resourcesPath: process.resourcesPath, repoRoot: path.resolve(__dirname, '../..'), ...opts });
  let state = { ...IDLE_STATUS, driver: fake ? 'installed' : 'unknown' };
  let native = null, port = null, disposed = false, generation = 0, connectedAt = -Infinity;
  let operation = Promise.resolve();
  const counter = createFpsCounter(1000, now);
  const status = () => ({ ...state, fps: state.state === 'running' ? counter.fps() : 0 });
  const publish = () => { if (!disposed) opts.onStatus?.(status()); };
  const run = (file, args, options = {}) => new Promise((resolve, reject) => runFile(file, args, { windowsHide: true, ...options }, (err, stdout, stderr) => err ? reject(Object.assign(err, { stderr })) : resolve(stdout)));
  async function refreshDriver() {
    if (platform !== 'win32') state.driver = 'unavailable';
    else if (!fake) {
      let registeredPath = null;
      try { registeredPath = parseRegInprocPath(await run('reg.exe', ['query', `HKCR\\CLSID\\${VCAM_CLSID}\\InprocServer32`, '/ve', '/reg:64'])); } catch { /* absent registration */ }
      state.driver = classifyDriverState({ dllExists: exists(paths.dllPath) && exists(paths.bridgePath), registeredPath, expectedDllPath: paths.dllPath });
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
          if (!exists(paths.dllPath)) return { ok: false, error: 'vcamUnavailable' };
          // The path is data in an environment variable; quote for Start-Process's argument joining.
          const script = `$ErrorActionPreference = 'Stop'; try { $args = @(${uninstall ? "'/u', " : ''}'/s', ('"' + $env:VRCPA_VCAM_DLL + '"')); $p = Start-Process -FilePath "$env:SystemRoot\\System32\\regsvr32.exe" -ArgumentList $args -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode } catch { $failure = $_.Exception; while ($failure.InnerException) { $failure = $failure.InnerException }; [Console]::Error.WriteLine(('{0}: {1}' -f $failure.NativeErrorCode, $failure.Message)); exit 1 }`;
          await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...env, VRCPA_VCAM_DLL: paths.dllPath } });
        }
      } catch (err) {
        const detail = `${err.message} ${err.stderr}`;
        result = { ok: false, error: /1223|cancel(?:ed|led) by the user/i.test(detail) ? 'vcamUacCancelled' : /sharing violation|being used|access is denied|\b32\b/i.test(detail) ? 'vcamDriverBusy' : 'vcamInstallFailed' };
      } finally { await refreshDriver(); }
      return result;
    });
  }
  return { status, start, stop, refreshDriver, installDriver: () => manageDriver(false), uninstallDriver: () => manageDriver(true), dispose: () => { disposed = true; return stop(); } };
}
module.exports = { VCAM_CLSID, VCAM_DEVICE_NAME, VCAM_PORT_CHANNEL, IDLE_STATUS, resolveVcamPaths, parseRegInprocPath, classifyDriverState, validOptions, createVcam };
