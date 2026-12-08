/**
 * 相机推流主进程汇总模块
 * 组装 vrchat-process / oscquery / session / spout / capture，
 * 负责按需轮询、状态深比较推送、OSC 连续 10s 失败清理、退出复原与资源释放。
 */
'use strict';

const { checkVrchatRunning } = require('./vrchat-process.cjs');
const { discover, readTree, readParameter, interpret } = require('./oscquery.cjs');
const { createSession } = require('./session.cjs');
const { createOscDebugLog } = require('./debug.cjs');
const { createDebugConfirmation } = require('./debug-confirm.cjs');
const { createVcam, IDLE_STATUS: VCAM_IDLE } = require('./vcam.cjs');
const { createSpout } = require('./spout.cjs');
const { createCapture } = require('./capture.cjs');

const STATUS_CHANNEL = 'livecam:status';
const VRCHAT_POLL_MS = 5000;
const OSC_POLL_MS = 2000;
const OSC_LOST_TIMEOUT_MS = 10000;

/**
 * @param {object} [opts]
 */
function createLiveCam(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const supported = platform === 'win32';
  const getWindow = opts.getWindow ?? (() => null);
  const now = opts.now ?? (() => Date.now());
  const checkProcess = opts.checkVrchatRunning ?? checkVrchatRunning;
  const discoverFn = opts.discover ?? discover;
  const readTreeFn = opts.readTree ?? readTree;
  const vrchatPollMs = opts.vrchatPollMs ?? VRCHAT_POLL_MS;
  const oscPollMs = opts.oscPollMs ?? OSC_POLL_MS;
  const oscLostMs = opts.oscLostMs ?? OSC_LOST_TIMEOUT_MS;
  const onStatusPush = opts.onStatusPush ?? null;
  const debugLog = createOscDebugLog({ now, getDirectory: opts.getDebugDirectory });
  const readParameterFn = opts.readParameter ?? readParameter;
  const debugConfirmation = createDebugConfirmation({
    ...opts.debugConfirmDeps,
    debugLog,
    now,
    readParameter: (endpoint, address, signal) => readParameterFn(endpoint.httpUrl, address, { signal }),
  });

  let active = false;
  let disposed = false;
  let vrchatTimer = null;
  let oscTimer = null;
  /** @type {Promise<void> | null} */
  let processPromise = null;
  /** @type {Promise<void> | null} */
  let oscPromise = null;
  let cachedEndpoint = null;
  let oscFailSince = null;
  let lastSentJson = '';
  let outputShutdown = 0;
  let debugShutdown = null;

  const checks = {
    vrchat: 'unknown',
    osc: 'unknown',
    vl2: 'unknown',
    rig: 'unknown',
    avatarId: null,
    controlReadVersion: 0,
    pose: null,
    lens: null,
    lensRanges: null,
    vl2Settings: null,
    vl2Info: null,
    spoutSender: null,
  };

  let vcamStatus = { ...VCAM_IDLE };
  let driverRefreshed = false;
  let spoutStatus = { state: 'off', sender: null, width: 0, height: 0, fps: 0, error: null };
  const hasSpoutSender = () => Boolean(checks.spoutSender || spoutStatus.state === 'receiving');

  async function readFreshFromOsc() {
    const endpoint = cachedEndpoint;
    if (!endpoint) return null;
    const map = await readTreeFn(endpoint.httpUrl);
    if (endpoint !== cachedEndpoint) return null;
    const info = interpret(map);
    return { osc: info.oscEnabled ? 'ok' : 'fail', ...info };
  }

  const session = createSession({
    ...(opts.sessionDeps || {}),
    now,
    debugLog: debugConfirmation,
    readCurrent: opts.sessionDeps?.readCurrent ?? readFreshFromOsc,
    hasSpoutSender: opts.sessionDeps?.hasSpoutSender ?? hasSpoutSender,
    onChange: () => {
      syncPolling();
      emitIfChanged();
    },
  });

  const spout = (opts.createSpout ?? createSpout)({
    getWindow,
    onStatus: (nextSpout) => {
      if (nextSpout && typeof nextSpout === 'object') {
        spoutStatus = { ...spoutStatus, ...nextSpout };
        emitIfChanged();
      }
    },
  });
  spoutStatus = spout.status();

  const vcam = (opts.createVcam ?? createVcam)({
    ...opts.vcamDeps, platform, getWindow,
    onStatus: (next) => { vcamStatus = next; syncPolling(); emitIfChanged(); },
  });
  vcamStatus = vcam.status();

  let shutterPulse = Promise.resolve();
  const capture = (opts.createCapture ?? createCapture)({
    getWorkspace: opts.getWorkspace,
    getVrcImport: opts.getVrcImport,
    getPictures: opts.getPictures,
    isPhoto: opts.isPhoto,
    importPaths: opts.importPaths,
    sendCapture: () => {
      const pulse = session.sendCapture();
      shutterPulse = pulse.catch(() => {});
      return pulse;
    },
    now,
  });

  function buildStatus() {
    const s = session.getState();
    return {
      supported,
      vrchat: checks.vrchat,
      osc: checks.osc,
      vrcCamera: s.vrcCameraOpen === null ? 'unknown' : s.vrcCameraOpen ? 'ok' : 'fail',
      vl2: checks.vl2,
      rig: checks.rig,
      avatarId: checks.avatarId,
      controlReadVersion: checks.controlReadVersion,
      camera: s.camera,
      vrcCameraMode: s.vrcCameraMode,
      printMode: s.printMode,
      takeover: s.takeover,
      worldLocked: s.worldLocked,
      markerVisible: s.markerVisible,
      pose: checks.pose ? { ...checks.pose } : null,
      lens: checks.lens ? { ...checks.lens } : null,
      lensRanges: checks.lensRanges ? { ...checks.lensRanges } : null,
      vl2Settings: checks.vl2Settings ? { ...checks.vl2Settings } : null,
      vl2Info: checks.vl2Info ? { ...checks.vl2Info } : null,
      spoutAvailable: hasSpoutSender(),
      spout: { ...spoutStatus },
      vcam: { ...vcam.status() },
      error: s.error,
    };
  }

  function emitIfChanged() {
    if (disposed) return;
    const status = buildStatus();
    const json = JSON.stringify(status);
    if (json === lastSentJson) return;
    lastSentJson = json;
    if (onStatusPush) {
      onStatusPush(status);
      return;
    }
    const win = getWindow();
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(STATUS_CHANNEL, status);
    }
  }

  function shouldPoll() {
    return supported && !disposed && (active || session.hasActiveSession() || hasVirtualOutput());
  }

  function hasVirtualOutput() {
    return vcamStatus.state === 'running' || vcamStatus.state === 'starting';
  }

  function pollProcess() {
    if (processPromise) return processPromise;
    if (!shouldPoll()) return Promise.resolve();
    processPromise = (async () => {
      try {
        const res = await checkProcess();
        if (!shouldPoll()) return;
        checks.vrchat = res;
        emitIfChanged();
      } finally {
        processPromise = null;
      }
    })();
    return processPromise;
  }

  function pollOsc() {
    if (oscPromise) return oscPromise;
    if (!shouldPoll()) return Promise.resolve();
    oscPromise = (async () => {
      try {
        if (!cachedEndpoint) {
          cachedEndpoint = await discoverFn();
          if (cachedEndpoint) session.setEndpoint(cachedEndpoint);
        }
        if (!shouldPoll()) return;

        if (!cachedEndpoint) {
          handleOscFailure();
          return;
        }

        let map;
        try {
          map = await readTreeFn(cachedEndpoint.httpUrl);
        } catch {
          // HTTP 失败后清缓存并重新发现一次
          debugConfirmation.cancel();
          cachedEndpoint = null;
          session.setEndpoint(null);
          cachedEndpoint = await discoverFn();
          if (!shouldPoll()) return;
          if (!cachedEndpoint) {
            handleOscFailure();
            return;
          }
          session.setEndpoint(cachedEndpoint);
          try {
            map = await readTreeFn(cachedEndpoint.httpUrl);
          } catch {
            cachedEndpoint = null;
            session.setEndpoint(null);
            handleOscFailure();
            return;
          }
        }

        if (!shouldPoll()) return;
        const info = interpret(map);
        if (!info.oscEnabled) {
          handleOscFailure();
          return;
        }
        oscFailSince = null;
        checks.osc = 'ok';
        checks.vl2 = info.vl2;
        checks.rig = info.rig;
        if (checks.avatarId !== info.avatarId) debugConfirmation.cancel();
        checks.avatarId = info.avatarId;
        checks.controlReadVersion++;
        checks.pose = info.pose;
        checks.lens = info.lens;
        checks.lensRanges = info.lensRanges;
        checks.vl2Settings = info.vl2Settings;
        checks.vl2Info = info.vl2Info;
        checks.spoutSender = spout.probeSender?.() ?? null;
        const previousCameraMode = session.getState().vrcCameraMode;
        session.applyPollSnapshot({ osc: 'ok', ...info });
        if (previousCameraMode > 0 && info.camera?.mode === 0 && !hasSpoutSender() && hasVirtualOutput()) await vcam.stop();
        emitIfChanged();
      } finally {
        oscPromise = null;
      }
    })();
    return oscPromise;
  }

  function handleOscFailure() {
    debugConfirmation.cancel();
    const t = now();
    if (oscFailSince === null) oscFailSince = t;
    checks.osc = 'fail';
    checks.vl2 = 'unknown';
    checks.rig = 'unknown';
    checks.pose = null;
    checks.lens = null;
    checks.lensRanges = null;
    checks.vl2Settings = null;
    checks.vl2Info = null;
    checks.spoutSender = null;
    session.applyPollSnapshot({
      osc: 'fail',
      worldLocked: null,
      markerVisible: null,
      vl2: 'unknown',
      rig: 'unknown',
      avatarId: checks.avatarId,
      camera: null,
      vl2Values: { enable: null, externalPose: null },
      addresses: {},
      pose: null,
      lens: null,
      lensRanges: null,
      vl2Settings: null,
      vl2Info: null,
      paramTypes: {},
    });
    if (t - oscFailSince >= oscLostMs && (session.hasActiveSession() || hasVirtualOutput())) {
      session.onOscLost();
      void spout.stop();
      void vcam.stop();
      syncPolling();
    }
    emitIfChanged();
  }

  function startPolling() {
    if (!vrchatTimer) {
      if (checks.vrchat === 'unknown') checks.vrchat = 'checking';
      if (checks.osc === 'unknown') checks.osc = 'checking';
      emitIfChanged();
      void pollProcess();
      vrchatTimer = setInterval(() => { void pollProcess(); }, vrchatPollMs);
      if (typeof vrchatTimer.unref === 'function') vrchatTimer.unref();
    }
    if (!oscTimer) {
      void pollOsc();
      oscTimer = setInterval(() => { void pollOsc(); }, oscPollMs);
      if (typeof oscTimer.unref === 'function') oscTimer.unref();
    }
  }

  function stopPolling() {
    if (vrchatTimer) {
      clearInterval(vrchatTimer);
      vrchatTimer = null;
    }
    if (oscTimer) {
      clearInterval(oscTimer);
      oscTimer = null;
    }
    if (!session.hasActiveSession()) {
      session.closeTransport();
    }
  }

  function syncPolling() {
    if (shouldPoll()) startPolling();
    else stopPolling();
  }

  async function setActive(next) {
    if (!supported || disposed) return;
    active = Boolean(next);
    if (active && !driverRefreshed) { driverRefreshed = true; void vcam.refreshDriver(); }
    syncPolling();
  }

  async function setCamera(on, camOpts = {}) {
    if (!supported || disposed) return { ok: false, error: 'unsupported' };
    if (!on) outputShutdown++;
    try {
      if (!on) { await vcam.stop(); await shutterPulse; }
      const res = await session.setCamera(on, { printMode: camOpts?.printMode ?? opts.getPrintMode?.() });
      if (!on && res.ok) await spout.stop();
      syncPolling();
      emitIfChanged();
      return res;
    } finally { if (!on) outputShutdown--; }
  }

  async function setTakeover(on) {
    if (!supported) return { ok: false, error: 'unsupported' };
    const res = await session.setTakeover(on);
    syncPolling();
    emitIfChanged();
    return res;
  }

  async function setWorldLock(on) {
    if (!supported || disposed) return { ok: false, error: 'unsupported' };
    const res = await session.setWorldLock(on);
    emitIfChanged();
    return res;
  }

  async function setMarkerVisible(on) {
    if (!supported || disposed) return { ok: false, error: 'unsupported' };
    const res = await session.setMarkerVisible(on);
    emitIfChanged();
    return res;
  }

  async function endSession() {
    if (!supported || disposed) return;
    outputShutdown++;
    try {
      await vcam.stop();
      capture.cancelPending?.();
      await shutterPulse;
      await spout.stop().catch(() => {});
      await session.endSession();
      syncPolling();
      emitIfChanged();
    } finally { outputShutdown--; }
  }

  function sendPose(pose) {
    if (!supported || disposed) return;
    session.setPose(pose);
  }

  function sendLens(patch) {
    if (!supported || disposed) return;
    session.setLens(patch);
  }

  /** 写入后立即读回一次，让界面尽快显示 VRChat 确认的值 */
  async function setVl2Setting(name, value) {
    if (!supported || disposed) return { ok: false, error: 'unsupported' };
    const res = await session.setVl2Setting(name, value);
    if (res.ok) setTimeout(() => { void pollOsc(); }, 120);
    return res;
  }

  function touchFocus(x, y) {
    if (!supported || disposed) return Promise.resolve({ ok: false, error: 'unsupported' });
    return session.touchFocus(x, y);
  }

  function dispose() {
    if (disposed) return debugShutdown;
    disposed = true;
    debugConfirmation.cancel();
    active = false;
    stopPolling();
    session.closeTransport();
    spout.dispose();
    void vcam.dispose();
    capture.dispose();
    debugShutdown = debugLog.dispose();
    return debugShutdown;
  }

  return {
    statusChannel: STATUS_CHANNEL,
    getStatus: buildStatus,
    getDebug: debugLog.getState,
    setDebugRecording: (on) => {
      const enabled = supported && !disposed && on === true;
      if (debugLog.getState().enabled !== enabled) debugConfirmation.cancel();
      return debugLog.setRecording(enabled);
    },
    setDebugReadback: (on) => {
      if (debugLog.getState().readbackEnabled !== on) debugConfirmation.cancel();
      return debugLog.setReadback(on);
    },
    flushDebug: debugLog.flush,
    setActive,
    setCamera,
    setPrintMode: async (on) => {
      if (!supported || disposed) return { ok: false, error: 'unsupported' };
      const result = await session.setPrintMode(on);
      emitIfChanged();
      return result;
    },
    setTakeover,
    setWorldLock,
    setMarkerVisible,
    endSession,
    sendPose,
    sendLens,
    setVl2Setting,
    touchFocus,
    vcamStart: (options) => {
      if (!supported || disposed) return Promise.resolve({ ok: false, error: 'unsupported' });
      if (outputShutdown) return Promise.resolve({ ok: false, error: 'busy' });
      return vcam.start(options);
    },
    vcamStop: () => vcam.stop(),
    vcamInstallDriver: () => vcam.installDriver(),
    vcamUninstallDriver: () => vcam.uninstallDriver(),
    vcamRefreshDriver: () => vcam.refreshDriver(),
    previewStart: () => (supported ? spout.start() : Promise.resolve({ ok: false, error: 'unsupported' })),
    previewStop: () => (supported ? spout.stop() : Promise.resolve()),
    ackFrame: (seq) => { if (supported && typeof spout.ackFrame === 'function') spout.ackFrame(seq); },
    capture: (captureOpts) => (supported ? capture.capture(captureOpts) : Promise.resolve({ ok: false, error: 'unsupported' })),
    awaitShot: (shotId) => (supported ? capture.awaitShot(shotId) : Promise.resolve({ ok: false, error: 'unsupported' })),
    pollNow: async () => { await Promise.all([pollProcess(), pollOsc()]); },
    dispose,
  };
}

module.exports = {
  STATUS_CHANNEL,
  createLiveCam,
};
