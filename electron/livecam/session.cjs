/**
 * 相机 / 接管状态机、快照复原、位姿与镜头发送
 * OSC 默认地址唯一来源。
 */
'use strict';

const CAMERA_MODE = Object.freeze({ off: 0, photo: 1, stream: 2, emoji: 3, multilayer: 4, print: 5, drone: 6 });

const dgram = require('node:dgram');
const { encodeMessage, int, float, bool } = require('./osc-codec.cjs');

/** 默认 OSC 地址常量（唯一来源；实际发送优先用 OSCQuery 读到的地址） */
const OSC_ADDR = Object.freeze({
  cameraMode: '/usercamera/Mode',
  cameraStreaming: '/usercamera/Streaming',
  cameraCapture: '/usercamera/Capture',
  cameraZoom: '/usercamera/Zoom',
  vl2Enable: '/avatar/parameters/VirtualLens2_Enable',
  vl2ExternalPose: '/avatar/parameters/VirtualLens2_ExternalPose',
  vl2Zoom: '/avatar/parameters/VirtualLens2_Zoom',
  vl2Aperture: '/avatar/parameters/VirtualLens2_Aperture',
  vl2Exposure: '/avatar/parameters/VirtualLens2_Exposure',
  vl2ZoomMin: '/avatar/parameters/VirtualLens2_Zoom_Min',
  vl2ZoomMax: '/avatar/parameters/VirtualLens2_Zoom_Max',
  vl2ApertureMin: '/avatar/parameters/VirtualLens2_Aperture_Min',
  vl2ApertureMax: '/avatar/parameters/VirtualLens2_Aperture_Max',
  vl2ExposureRange: '/avatar/parameters/VirtualLens2_Exposure_Range',
  camX: '/avatar/parameters/VRCPA_CamX',
  camY: '/avatar/parameters/VRCPA_CamY',
  camZ: '/avatar/parameters/VRCPA_CamZ',
  camYaw: '/avatar/parameters/VRCPA_CamYaw',
  camPitch: '/avatar/parameters/VRCPA_CamPitch',
  camRoll: '/avatar/parameters/VRCPA_CamRoll',
  anchorWorldLock: '/avatar/parameters/VRCPA_AnchorWorldLock',
  marker: '/avatar/parameters/VRCPA_Marker',
  markerX: '/avatar/parameters/VRCPA_MarkerX',
  markerY: '/avatar/parameters/VRCPA_MarkerY',
  markerZ: '/avatar/parameters/VRCPA_MarkerZ',
  avatarChange: '/avatar/change',
  // VL2 对焦、遮罩、输出（官方开发者文档 · OSC 参数一览）
  vl2AfMode: '/avatar/parameters/VirtualLens2_AFMode',
  vl2AfSpeed: '/avatar/parameters/VirtualLens2_AFSpeed',
  vl2TrackingSpeed: '/avatar/parameters/VirtualLens2_TrackingSpeed',
  vl2FocusLock: '/avatar/parameters/VirtualLens2_FocusLock',
  vl2Distance: '/avatar/parameters/VirtualLens2_Distance',
  vl2TouchOverride: '/avatar/parameters/VirtualLens2_TouchOverride',
  vl2TouchX: '/avatar/parameters/VirtualLens2_TouchOverrideX',
  vl2TouchY: '/avatar/parameters/VirtualLens2_TouchOverrideY',
  vl2LocalMask: '/avatar/parameters/VirtualLens2_LocalPlayerMask',
  vl2RemoteMask: '/avatar/parameters/VirtualLens2_RemotePlayerMask',
  vl2UiMask: '/avatar/parameters/VirtualLens2_UIMask',
  vl2Resolution: '/avatar/parameters/VirtualLens2_Resolution',
  vl2FarPlane: '/avatar/parameters/VirtualLens2_FarPlane',
  vl2DepthEnabler: '/avatar/parameters/VirtualLens2_DepthEnabler',
  vl2DepthCleaner: '/avatar/parameters/VirtualLens2_DepthCleaner',
  vl2Version: '/avatar/parameters/VirtualLens2_Version',
  vl2ResX: '/avatar/parameters/VirtualLens2_Resolution_X',
  vl2ResY: '/avatar/parameters/VirtualLens2_Resolution_Y',
});

/**
 * 可由本软件修改的 VL2 设置（白名单）。key = OSC_ADDR 键；道具遮罩的参数名文档未写，按 OSCQuery 树探测（vl2ItemMask）。
 * 首次修改时记下原值，结束会话时复原。
 */
const VL2_SETTINGS = Object.freeze({
  afMode: { key: 'vl2AfMode', type: 'int', min: 0, max: 2 },
  afSpeed: { key: 'vl2AfSpeed', type: 'int', min: 0, max: 3 },
  trackingSpeed: { key: 'vl2TrackingSpeed', type: 'int', min: 0, max: 3 },
  focusLock: { key: 'vl2FocusLock', type: 'bool' },
  distance: { key: 'vl2Distance', type: 'float', min: 0, max: 1 },
  localPlayer: { key: 'vl2LocalMask', type: 'bool' },
  remotePlayer: { key: 'vl2RemoteMask', type: 'bool' },
  ui: { key: 'vl2UiMask', type: 'bool' },
  items: { key: 'vl2ItemMask', type: 'bool' },
  resolution: { key: 'vl2Resolution', type: 'int', min: 0, max: 3 },
  farPlane: { key: 'vl2FarPlane', type: 'int', min: 0, max: 2 },
  depthEnabler: { key: 'vl2DepthEnabler', type: 'bool' },
  depthCleaner: { key: 'vl2DepthCleaner', type: 'int', min: 0, max: 2 },
});

/** 设置值规范化：bool → boolean；int → 整数并夹紧；float → 夹紧。非法返回 null */
function normalizeVl2Value(name, value) {
  const spec = VL2_SETTINGS[name];
  if (!spec) return null;
  if (spec.type === 'bool') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value >= 0.5;
    return null;
  }
  if (typeof value === 'boolean') value = value ? 1 : 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const v = Math.max(spec.min, Math.min(spec.max, value));
  return spec.type === 'int' ? Math.round(v) : v;
}

const POSE_KEYS = [
  ['x', 'camX'],
  ['y', 'camY'],
  ['z', 'camZ'],
  ['yaw', 'camYaw'],
  ['pitch', 'camPitch'],
];
const POSE_KEYS_WITH_ROLL = [...POSE_KEYS, ['roll', 'camRoll']];
const MARKER_POSE_KEYS = [
  ['x', 'markerX'],
  ['y', 'markerY'],
  ['z', 'markerZ'],
];

const LENS_KEYS = [
  ['zoom', 'vl2Zoom'],
  ['aperture', 'vl2Aperture'],
  ['exposure', 'vl2Exposure'],
];

const EPS = 1e-4;
/** 位姿用更细的阈值：60 Hz 直发时，缓动尾段每 tick 的变化会低于 1e-4，被合并回台阶 */
const POSE_EPS = 2e-5;
/** 远程指示标为 7-bit 同步（单级约 0.01587），2e-3 去重既省包又不丢级 */
const MARKER_POSE_EPS = 2e-3;
const ZERO_POSE = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };

/**
 * 将线性归一化位移 p（[-1, 1] 对应 ±10m）映射为远程指示标 7-bit 分段近景加密值 u（[-1, 1]）。
 * 与 VRCPA_CAMPOS_Marker.controller 的 1D BlendTree 阈值精确互逆：
 *   |p| ∈ [0, 0.2] (0~2m)    → |u| ∈ [0, 0.60]
 *   |p| ∈ [0.2, 0.5] (2~5m)  → |u| ∈ [0.60, 0.85]
 *   |p| ∈ [0.5, 1.0] (5~10m) → |u| ∈ [0.85, 1.00]
 */
function encodeMarkerAxis(p) {
  if (typeof p !== 'number' || !Number.isFinite(p)) return 0;
  const s = p < 0 ? -1 : 1;
  const a = Math.min(1, Math.abs(p));
  if (a <= 0.2) return s * (a / 0.2) * 0.6;
  if (a <= 0.5) return s * (0.6 + ((a - 0.2) / 0.3) * 0.25);
  return s * (0.85 + ((a - 0.5) / 0.5) * 0.15);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 创建懒初始化 UDP4 发送端。
 */
function createUdpTransport(getEndpoint) {
  let socket = null;

  function ensureSocket() {
    if (!socket) {
      socket = dgram.createSocket('udp4');
      socket.on('error', () => { /* send callback reports errors */ });
      if (typeof socket.unref === 'function') socket.unref();
    }
    return socket;
  }

  function send(address, args) {
    const ep = getEndpoint();
    if (!ep || !ep.oscHost || !ep.oscPort) {
      return Promise.reject(new Error('No OSC endpoint'));
    }
    const buf = encodeMessage(address, args);
    const sock = ensureSocket();
    return new Promise((resolve, reject) => {
      sock.send(buf, ep.oscPort, ep.oscHost, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  function close() {
    if (!socket) return;
    try { socket.close(); } catch { /* ignore */ }
    socket = null;
  }

  return { send, close };
}

/**
 * 创建相机会话状态机。
 * @param {object} [deps]
 */
function createSession(deps = {}) {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => Date.now());
  let printMode = Boolean(deps.printMode);
  const streamToPrintDelayMs = deps.streamToPrintDelayMs ?? 150;
  const modeToStreamDelayMs = deps.modeToStreamDelayMs ?? 300;
  const streamOffToModeDelayMs = deps.streamOffToModeDelayMs ?? 80;
  const verifyTimeoutMs = deps.verifyTimeoutMs ?? 2000;
  const verifyPollMs = deps.verifyPollMs ?? 200;
  const capturePulseMs = deps.capturePulseMs ?? 100; // true → 100ms → false 脉冲触发一次快门
  const touchHoldMs = deps.touchHoldMs ?? 400;        // 模拟触屏：TouchOverride 保持 1 的时长
  const readCurrent = deps.readCurrent ?? null;
  const shutdownReadTimeoutMs = deps.shutdownReadTimeoutMs ?? 300;
  const hasSpoutSender = deps.hasSpoutSender ?? (() => false);
  const onChange = deps.onChange ?? (() => {});

  let endpoint = deps.endpoint ?? null;
  const udp = deps.transport ? null : createUdpTransport(() => endpoint);
  const transport = deps.transport ?? udp;

  let camera = 'off'; // 'off' | 'opening' | 'on' | 'closing'
  let takeover = false;
  let error = null;
  let busy = false;
  let opPromise = null;

  /** @type {{ mode: number, streaming: boolean, vl2Enable: number, externalPose: number, hasCamera: boolean } | null} */
  let snapshot = null;

  let pollState = {
    osc: 'unknown',
    vl2: 'unknown',
    rig: 'unknown',
    worldLocked: null,
    markerVisible: null,
    avatarId: null,
    camera: null,
    vl2Values: { enable: null, externalPose: null },
    addresses: {},
    pose: null,
    lens: null,
    lensRanges: null,
    vl2Settings: null,
    paramTypes: {},
  };

  /** 本次会话中改过的 VL2 设置的原值（结束会话时复原） @type {Map<string, boolean | number>} */
  const vl2Originals = new Map();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let touchTimer = null;
  let markerDisabledByUser = false;

  let lastPose = { ...ZERO_POSE };
  let userMovedPose = false;
  /** @type {Record<string, number> | null} */
  let sentPose = null;
  /** @type {Record<string, number> | null} */
  let sentMarkerPose = null;
  /** @type {Record<string, number>} */
  let sentLens = {};

  function addrOf(key) {
    return pollState.addresses?.[key] || OSC_ADDR[key];
  }

  async function sendOne(key, args) {
    const address = addrOf(key);
    const finishDebug = deps.debugLog?.beginSend(address, args, endpoint, key);
    try {
      await transport.send(address, args);
      finishDebug?.();
      return true;
    } catch (err) {
      finishDebug?.(err);
      error = 'oscUnavailable';
      onChange();
      return false;
    }
  }

  /** 按 OSCQuery 报告的参数类型编码（未知时按 fallback） */
  function typedArg(key, value, fallback) {
    const type = pollState.paramTypes?.[key];
    const kind = type === 'T' || type === 'F' ? 'bool' : type === 'f' ? 'float' : type === 'i' ? 'int' : fallback;
    if (kind === 'bool') return bool(Boolean(value));
    if (kind === 'float') return float(Number(value));
    return int(Math.round(Number(value)));
  }

  function supportedPoseKeys() {
    return pollState.addresses.camRoll ? POSE_KEYS_WITH_ROLL : POSE_KEYS;
  }

  function hasMarkerPose() {
    const a = pollState.addresses;
    return Boolean(a?.markerX && a?.markerY && a?.markerZ);
  }

  async function sendAllMarkerPose(pose) {
    if (!hasMarkerPose()) return true;
    const nextSent = sentMarkerPose ? { ...sentMarkerPose } : {};
    for (const [axis, key] of MARKER_POSE_KEYS) {
      const u = encodeMarkerAxis(clamp(pose[axis], -1, 1));
      const ok = await sendOne(key, [float(u)]);
      if (!ok) return false;
      nextSent[axis] = u;
    }
    sentMarkerPose = nextSent;
    return true;
  }

  async function sendAllPose(pose) {
    const nextSent = sentPose ? { ...sentPose } : {};
    for (const [axis, key] of supportedPoseKeys()) {
      const v = clamp(pose[axis], -1, 1);
      const ok = await sendOne(key, [float(v)]);
      if (!ok) return false;
      nextSent[axis] = v;
    }
    sentPose = nextSent;
    if (!(await sendAllMarkerPose(pose))) return false;
    return true;
  }

  async function sendMarkerIfSupported(on) {
    if (!pollState.addresses?.marker) return true;
    const ok = await sendOne('marker', [typedArg('marker', on, 'bool')]);
    if (ok) pollState.markerVisible = on;
    return ok;
  }

  function mergePollState(next, addresses) {
    pollState = {
      ...pollState,
      ...next,
      addresses: { ...addresses },
    };
  }

  function applyPollSnapshot(next) {
    const prevAvatarId = pollState.avatarId;
    const prevRollAddress = pollState.addresses.camRoll;
    mergePollState(next, next.addresses);

    if (next.pose && !userMovedPose && !prevAvatarId) {
      lastPose = { ...ZERO_POSE, ...next.pose };
    }
    if (prevRollAddress !== pollState.addresses.camRoll) {
      lastPose.roll = next.pose?.roll ?? 0;
      if (sentPose) delete sentPose.roll;
    }

    const avatarChanged = Boolean(prevAvatarId && next.avatarId && next.avatarId !== prevAvatarId);
    if (avatarChanged) {
      takeover = false;
      vl2Originals.clear();
      sentPose = null;
      sentMarkerPose = null;
      sentLens = {};
      if (next.pose) {
        lastPose = { ...ZERO_POSE, ...next.pose };
        userMovedPose = false;
      } else {
        lastPose.roll = 0;
      }
      onChange();
      // 相机开着且新模型齐全时自动重新接管
      if (camera === 'on' && next.osc === 'ok' && next.vl2 === 'ok' && next.rig === 'ok' && !busy) {
        void reTakeoverOnAvatarChange();
      }
    }
  }

  async function reTakeoverOnAvatarChange() {
    if (busy || camera !== 'on' || pollState.vl2 !== 'ok' || pollState.rig !== 'ok') return;
    busy = true;
    const p = (async () => {
      try {
        if (!(await sendAllPose(lastPose))) return;
        if (!(await sendOne('vl2Enable', [int(1)]))) return;
        if (!(await sendOne('vl2ExternalPose', [int(1)]))) return;
        if (!markerDisabledByUser) await sendMarkerIfSupported(true);
        takeover = true;
        onChange();
      } finally {
        busy = false;
        opPromise = null;
      }
    })();
    opPromise = p;
    await p;
  }

  function setEndpoint(ep) {
    endpoint = ep;
  }

  function closeTransport() {
    if (udp) udp.close();
    else if (typeof transport.close === 'function') transport.close();
  }

  function hasActiveSession() {
    return camera !== 'off' || takeover;
  }

  function getCameraOpen(state = pollState) {
    if (state.osc !== 'ok') return null;
    return state.camera?.open ?? null;
  }

  function getState() {
    return {
      camera,
      vrcCameraOpen: getCameraOpen(),
      vrcCameraMode: pollState.camera?.mode ?? null,
      printMode,
      takeover,
      worldLocked: pollState.worldLocked,
      markerVisible: pollState.markerVisible,
      error,
      busy,
      lastPose: { ...lastPose },
    };
  }

  function onOscLost() {
    snapshot = null;
    vl2Originals.clear();
    if (touchTimer) clearTimeout(touchTimer);
    touchTimer = null;
    camera = 'off';
    takeover = false;
    markerDisabledByUser = false;
    sentPose = null;
    sentMarkerPose = null;
    sentLens = {};
    onChange();
  }

  async function readCurrentState() {
    if (!readCurrent) return pollState;
    try {
      return await readCurrent();
    } catch {
      return null;
    }
  }

  async function readFresh(timeoutMs) {
    let timer;
    const fresh = await (timeoutMs === undefined ? readCurrentState() : Promise.race([
      readCurrentState(),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ])).finally(() => clearTimeout(timer));
    if (!fresh) {
      return null;
    }
    mergePollState(fresh, fresh.addresses ?? pollState.addresses);
    return pollState;
  }

  function ensureSnapshot(state, includeCamera) {
    const mode = state.camera?.mode ?? 0;
    const streaming = state.camera?.streaming ?? false;
    const vl2Enable = state.vl2Values?.enable ?? 0;
    const externalPose = state.vl2Values?.externalPose ?? 0;
    if (!snapshot) {
      snapshot = { mode, streaming, vl2Enable, externalPose, hasCamera: includeCamera };
    } else if (includeCamera && !snapshot.hasCamera) {
      snapshot.mode = mode;
      snapshot.streaming = streaming;
      snapshot.hasCamera = true;
    }
  }

  async function runSerial(fn) {
    if (busy) return { ok: false, error: 'busy' };
    busy = true;
    const p = (async () => {
      try {
        return await fn();
      } finally {
        busy = false;
        opPromise = null;
      }
    })();
    opPromise = p;
    return p;
  }

  async function setCamera(on, opts = {}) {
    if (typeof on !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    if (on) {
      if (typeof opts?.printMode === 'boolean') printMode = opts.printMode;
      return runSerial(async () => {
        if (camera === 'on') return { ok: true };
        if (pollState.osc !== 'ok') {
          error = 'oscUnavailable';
          onChange();
          return { ok: false, error: 'oscUnavailable' };
        }
        const fresh = await readFresh();
        if (fresh?.osc !== 'ok') {
          error = 'oscUnavailable';
          onChange();
          return { ok: false, error };
        }
        // 门禁：VRChat 内置相机未打开时绝不发 /usercamera/* 指令（避免客户端挂起缓存）；
        // 若检测到 VRCSender1 等 Spout 发送端已在线，允许跳过 /usercamera/* 直接收流与接管 VL2。
        const vrcOpen = getCameraOpen(fresh);
        const spoutDirect = vrcOpen === false && Boolean(hasSpoutSender());
        if (vrcOpen === false && !spoutDirect) {
          error = 'vrcCameraClosed';
          onChange();
          return { ok: false, error: 'vrcCameraClosed' };
        }

        camera = 'opening';
        error = null;
        onChange();

        ensureSnapshot(fresh, !spoutDirect);

        // 1. 先发 5 轴位姿
        if (!(await sendAllPose(lastPose))) {
          camera = 'off';
          onChange();
          return { ok: false, error: 'oscUnavailable' };
        }

        // 2. vl2 && rig 齐全时接管
        if (fresh.vl2 === 'ok' && fresh.rig === 'ok') {
          if (!(await sendOne('vl2Enable', [int(1)]))) {
            camera = 'off';
            onChange();
            return { ok: false, error: 'oscUnavailable' };
          }
          if (!(await sendOne('vl2ExternalPose', [int(1)]))) {
            camera = 'off';
            onChange();
            return { ok: false, error: 'oscUnavailable' };
          }
          if (!markerDisabledByUser) await sendMarkerIfSupported(true);
          takeover = true;
        }

        // 仅在游戏相机已打开时操作 /usercamera/*；Spout 直连模式直接进入推流态
        let warning;
        if (!spoutDirect) {
          // 3. Mode=2 → 等待 → Streaming=true
          if (!(await sendOne('cameraMode', [int(2)]))) {
            camera = 'off';
            onChange();
            return { ok: false, error: 'oscUnavailable' };
          }
          if (modeToStreamDelayMs > 0) await sleep(modeToStreamDelayMs);
          if (!(await sendOne('cameraStreaming', [bool(true)]))) {
            camera = 'off';
            onChange();
            return { ok: false, error: 'oscUnavailable' };
          }

          // 4. 2 秒内校验 Mode。
          if (printMode) {
            if (streamToPrintDelayMs > 0) await sleep(streamToPrintDelayMs);
            if (!(await sendOne('cameraMode', [int(CAMERA_MODE.print)]))) {
              camera = 'off'; onChange();
              return { ok: false, error: 'oscUnavailable' };
            }
          }
          if (readCurrent) {
            const deadline = now() + verifyTimeoutMs;
            let mismatched = false;
            while (true) {
              const check = (await readFresh()) ?? pollState;
              const reported = check.camera;
              if (!reported?.hasModeNode || reported.mode === null || reported.mode === (printMode ? CAMERA_MODE.print : CAMERA_MODE.stream)) {
                mismatched = false;
                break;
              }
              mismatched = true;
              if (now() >= deadline) break;
              await sleep(Math.min(verifyPollMs, Math.max(0, deadline - now())));
            }
            if (mismatched) {
              if (printMode && pollState.camera?.mode === CAMERA_MODE.stream && pollState.camera.streaming === true) warning = 'printUnavailable';
              else error = 'cameraNoResponse';
            }
          }
        }

        camera = 'on';
        onChange();
        if (error) return { ok: false, error };
        return warning ? { ok: true, warning } : { ok: true };
      });
    }

    // 关相机
    return runSerial(async () => {
      if (camera === 'off' && !takeover) {
        snapshot = null;
        return { ok: true };
      }
      camera = 'closing';
      error = null;
      onChange();

      const snap = snapshot ?? { mode: 1, streaming: false, vl2Enable: 0, externalPose: 0, hasCamera: true };
      const fresh = (await readFresh(opts.readTimeoutMs)) ?? pollState;
      // 相机关闭保护：
      // 1) 若用户已在游戏里手动把相机关闭（open === false），绝不补发 /usercamera/*，避免 VRChat 缓存关机指令导致下次点开相机被秒关；
      // 2) 若相机仍开着，先复原 Streaming（确保关闭 VRCSender1），等待 80ms 再复原 Mode。
      if (fresh.osc === 'ok') {
        if (snap.hasCamera && getCameraOpen(fresh) !== false) {
          await sendOne('cameraStreaming', [bool(snap.streaming)]);
          if (streamOffToModeDelayMs > 0) await sleep(streamOffToModeDelayMs);
          await sendOne('cameraMode', [int(snap.mode)]);
        }
        await sendMarkerIfSupported(false);
        await sendOne('vl2ExternalPose', [int(0)]);
        await sendOne('vl2Enable', [int(snap.vl2Enable)]);
      }
      await restoreVl2Settings();

      snapshot = null;
      takeover = false;
      markerDisabledByUser = false;
      camera = 'off';
      onChange();
      return { ok: true };
    });
  }

  async function setPrintMode(on) {
    if (typeof on !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    printMode = on;
    onChange();
    if (camera !== 'on' && camera !== 'opening') return { ok: true };
    return runSerial(async () => {
      if (camera !== 'on') return { ok: true };
      const fresh = await readFresh();
      if (fresh?.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
      if (getCameraOpen(fresh) === false) return { ok: false, error: 'vrcCameraClosed' };
      ensureSnapshot(fresh, true);
      const target = on ? CAMERA_MODE.print : CAMERA_MODE.stream;
      if (!(await sendOne('cameraMode', [int(target)]))) return { ok: false, error: 'oscUnavailable' };
      if (readCurrent) {
        const deadline = now() + verifyTimeoutMs;
        while (true) {
          const reported = ((await readFresh()) ?? pollState).camera;
          if (!reported?.hasModeNode || reported.mode === null || reported.mode === target) break;
          if (now() >= deadline) { onChange(); return { ok: false, error: on ? 'printUnavailable' : 'cameraNoResponse' }; }
          await sleep(Math.min(verifyPollMs, Math.max(0, deadline - now())));
        }
      }
      onChange();
      return { ok: true };
    });
  }

  async function setTakeover(on) {
    if (typeof on !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    if (on) {
      return runSerial(async () => {
        if (pollState.osc !== 'ok') {
          error = 'oscUnavailable';
          onChange();
          return { ok: false, error: 'oscUnavailable' };
        }
        if (pollState.vl2 !== 'ok') {
          error = 'noVl2';
          onChange();
          return { ok: false, error: 'noVl2' };
        }
        if (pollState.rig !== 'ok') {
          error = 'noRig';
          onChange();
          return { ok: false, error: 'noRig' };
        }
        if (takeover) return { ok: true };

        error = null;
        const fresh = (await readFresh()) ?? pollState;
        if (fresh.osc !== 'ok') {
          error = 'oscUnavailable';
          onChange();
          return { ok: false, error };
        }
        if (camera === 'off') ensureSnapshot(fresh, false);

        if (!(await sendAllPose(lastPose))) {
          return { ok: false, error: 'oscUnavailable' };
        }
        if (!(await sendOne('vl2Enable', [int(1)]))) {
          return { ok: false, error: 'oscUnavailable' };
        }
        if (!(await sendOne('vl2ExternalPose', [int(1)]))) {
          return { ok: false, error: 'oscUnavailable' };
        }
        if (!markerDisabledByUser) await sendMarkerIfSupported(true);
        takeover = true;
        onChange();
        return { ok: true };
      });
    }

    // 关接管
    return runSerial(async () => {
      if (!takeover) return { ok: true };
      error = null;
      await sendMarkerIfSupported(false);
      await sendOne('vl2ExternalPose', [int(0)]);
      if (camera === 'off') {
        const snap = snapshot;
        await sendOne('vl2Enable', [int(snap ? snap.vl2Enable : 0)]);
        snapshot = null;
        await restoreVl2Settings();
      }
      takeover = false;
      onChange();
      return { ok: true };
    });
  }

  async function endSession() {
    if (opPromise) {
      try { await opPromise; } catch { /* ignore */ }
    }
    await restoreVl2Settings();
    if (camera !== 'off') {
      await setCamera(false, { readTimeoutMs: shutdownReadTimeoutMs });
    } else if (takeover) {
      await setTakeover(false);
    } else {
      snapshot = null;
    }
    sentPose = null;
    sentMarkerPose = null;
    sentLens = {};
    markerDisabledByUser = false;
  }

  async function setMarkerVisible(on) {
    return runSerial(async () => {
      if (pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
      const { avatarId, addresses: { marker } } = pollState;
      if (!marker) return { ok: false, error: 'noMarker' };
      const matchesAvatar = (state) => state.avatarId === avatarId && state.addresses?.marker === marker;
      const state = await readCurrentState();
      if (state?.osc !== 'ok' || pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
      if (!matchesAvatar(state) || !matchesAvatar(pollState)) return { ok: false, error: 'noMarker' };
      markerDisabledByUser = !on;
      if (state.markerVisible === on) {
        pollState.markerVisible = on;
        onChange();
        return { ok: true };
      }
      if (on && !(await sendAllMarkerPose(lastPose))) return { ok: false, error: 'oscUnavailable' };
      if (!(await sendOne('marker', [typedArg('marker', on, 'bool')]))) return { ok: false, error: 'oscUnavailable' };

      const deadline = now() + verifyTimeoutMs;
      while (true) {
        const observed = await readCurrentState();
        if (observed?.osc !== 'ok' || pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
        if (!matchesAvatar(observed) || !matchesAvatar(pollState)) return { ok: false, error: 'noMarker' };
        if (observed.markerVisible === on) {
          pollState.markerVisible = on;
          onChange();
          return { ok: true };
        }
        const remaining = deadline - now();
        if (remaining <= 0) return { ok: false, error: 'markerNoResponse' };
        await sleep(Math.min(verifyPollMs, remaining));
      }
    });
  }

  async function setWorldLock(on) {
    return runSerial(async () => {
      if (pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
      const { avatarId, addresses: { anchorWorldLock } } = pollState;
      if (!anchorWorldLock) return { ok: false, error: 'noWorldLock' };
      const matchesAvatar = (state) => state.avatarId === avatarId && state.addresses?.anchorWorldLock === anchorWorldLock;
      const state = await readCurrentState();
      if (state?.osc !== 'ok' || pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
      if (!matchesAvatar(state) || !matchesAvatar(pollState)) return { ok: false, error: 'noWorldLock' };
      if (state.worldLocked === on) {
        pollState.worldLocked = on;
        return { ok: true };
      }
      if (!(await sendOne('anchorWorldLock', [float(on ? 1 : 0)]))) return { ok: false, error: 'oscUnavailable' };

      const deadline = now() + verifyTimeoutMs;
      while (true) {
        const observed = await readCurrentState();
        if (observed?.osc !== 'ok' || pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
        if (!matchesAvatar(observed) || !matchesAvatar(pollState)) return { ok: false, error: 'noWorldLock' };
        if (observed.worldLocked === on) {
          pollState.worldLocked = on;
          return { ok: true };
        }
        const remaining = deadline - now();
        if (remaining <= 0) return { ok: false, error: 'worldLockNoResponse' };
        await sleep(Math.min(verifyPollMs, remaining));
      }
    });
  }

  function setPose(pose) {
    if (!pose || typeof pose !== 'object') return false;
    if (pose.roll !== undefined && !Number.isFinite(pose.roll)) return false;
    const next = { roll: pollState.addresses.camRoll ? clamp(pose.roll ?? lastPose.roll, -1, 1) : 0 };
    for (const [axis] of POSE_KEYS) {
      const v = pose[axis];
      if (typeof v !== 'number' || !Number.isFinite(v)) return false;
      next[axis] = clamp(v, -1, 1);
    }
    lastPose = next;
    userMovedPose = true;
    const prev = sentPose;
    const nextSent = prev ? { ...prev } : {};
    for (const [axis, key] of supportedPoseKeys()) {
      const v = next[axis];
      if (Math.abs(v - prev?.[axis]) < POSE_EPS) continue;
      nextSent[axis] = v;
      void sendOne(key, [float(v)]).then((sent) => {
        if (!sent && sentPose && sentPose[axis] === v) delete sentPose[axis];
      });
    }
    sentPose = nextSent;
    if (hasMarkerPose()) {
      const prevM = sentMarkerPose;
      const nextM = prevM ? { ...prevM } : {};
      for (const [axis, key] of MARKER_POSE_KEYS) {
        const u = encodeMarkerAxis(next[axis]);
        if (prevM?.[axis] !== undefined && Math.abs(u - prevM[axis]) < MARKER_POSE_EPS) continue;
        nextM[axis] = u;
        void sendOne(key, [float(u)]).then((sent) => {
          if (!sent && sentMarkerPose && sentMarkerPose[axis] === u) delete sentMarkerPose[axis];
        });
      }
      sentMarkerPose = nextM;
    }
    return true;
  }

  function setLens(patch) {
    if (!patch || typeof patch !== 'object') return false;
    let sentAny = false;
    for (const [field, key] of LENS_KEYS) {
      if (!(field in patch) || patch[field] === undefined) continue;
      const v = patch[field];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const clamped = clamp(v, 0, 1);
      if (sentLens[field] !== undefined && Math.abs(clamped - sentLens[field]) < EPS) continue;
      sentLens[field] = clamped;
      sentAny = true;
      void sendOne(key, [float(clamped)]).then((sent) => {
        if (!sent && sentLens[field] === clamped) delete sentLens[field];
      });
    }
    return sentAny;
  }

  /**
   * 修改一项 VL2 设置（白名单见 VL2_SETTINGS）。首次修改时记下原值。
   * @param {string} name
   * @param {unknown} value
   */
  async function setVl2Setting(name, value) {
    const spec = VL2_SETTINGS[name];
    if (!spec) return { ok: false, error: 'vl2Unsupported' };
    if (pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
    if (!pollState.addresses?.[spec.key]) return { ok: false, error: 'vl2Unsupported' };
    const v = normalizeVl2Value(name, value);
    if (v === null) return { ok: false, error: 'vl2Unsupported' };
    if (!vl2Originals.has(name)) {
      const current = pollState.vl2Settings?.[name];
      if (current !== null && current !== undefined) vl2Originals.set(name, current);
    }
    if (!(await sendOne(spec.key, [typedArg(spec.key, v, spec.type)]))) return { ok: false, error: 'oscUnavailable' };
    return { ok: true };
  }

  /**
   * 模拟触屏（点对焦 / 选脸）：先发坐标，再让 TouchOverride 保持 1 一小段时间。
   * x 从左到右、y 从下到上，范围 -1..1。连续点击会延长按住时间并更新坐标。
   */
  async function touchFocus(x, y) {
    if (pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
    const a = pollState.addresses || {};
    if (!a.vl2TouchOverride || !a.vl2TouchX || !a.vl2TouchY) return { ok: false, error: 'vl2Unsupported' };
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'vl2Unsupported' };
    if (!(await sendOne('vl2TouchX', [typedArg('vl2TouchX', clamp(x, -1, 1), 'float')]))) return { ok: false, error: 'oscUnavailable' };
    if (!(await sendOne('vl2TouchY', [typedArg('vl2TouchY', clamp(y, -1, 1), 'float')]))) return { ok: false, error: 'oscUnavailable' };
    if (touchTimer) clearTimeout(touchTimer);
    else if (!(await sendOne('vl2TouchOverride', [typedArg('vl2TouchOverride', true, 'bool')]))) return { ok: false, error: 'oscUnavailable' };
    touchTimer = setTimeout(() => {
      touchTimer = null;
      void sendOne('vl2TouchOverride', [typedArg('vl2TouchOverride', false, 'bool')]);
    }, touchHoldMs);
    if (typeof touchTimer.unref === 'function') touchTimer.unref();
    return { ok: true };
  }

  /** 把本次会话改过的 VL2 设置恢复原值 */
  async function restoreVl2Settings() {
    if (touchTimer) {
      clearTimeout(touchTimer);
      touchTimer = null;
      if (pollState.osc === 'ok' && pollState.addresses?.vl2TouchOverride) {
        await sendOne('vl2TouchOverride', [typedArg('vl2TouchOverride', false, 'bool')]);
      }
    }
    if (pollState.osc !== 'ok') return;
    const entries = [...vl2Originals];
    for (const [name, value] of entries) {
      const spec = VL2_SETTINGS[name];
      if (!pollState.addresses?.[spec.key] || (await sendOne(spec.key, [typedArg(spec.key, value, spec.type)]))) {
        vl2Originals.delete(name);
      }
    }
  }

  /** 本次会话是否改过 VL2 设置（用于提示「已复原」） */
  function hasVl2Changes() {
    return vl2Originals.size > 0;
  }

  /**
   * 触发 VRChat 快门（发 true，100ms 后发 false，稳定拍 1 张照片）。
   */
  async function sendCapture() {
    if (pollState.osc !== 'ok') return { ok: false, error: 'oscUnavailable' };
    if (getCameraOpen() === false) return { ok: false, error: 'vrcCameraClosed' };
    const ok1 = await sendOne('cameraCapture', [bool(true)]);
    if (!ok1) return { ok: false, error: 'oscUnavailable' };
    if (capturePulseMs > 0) await sleep(capturePulseMs);
    await sendOne('cameraCapture', [bool(false)]);
    return { ok: true };
  }

  return {
    setEndpoint,
    applyPollSnapshot,
    onOscLost,
    hasActiveSession,
    getState,
    setCamera,
    setPrintMode,
    setTakeover,
    setWorldLock,
    setMarkerVisible,
    endSession,
    setPose,
    setLens,
    setVl2Setting,
    touchFocus,
    hasVl2Changes,
    sendCapture,
    closeTransport,
  };
}

module.exports = {
  CAMERA_MODE,
  OSC_ADDR,
  VL2_SETTINGS,
  normalizeVl2Value,
  encodeMarkerAxis,
  createSession,
};
