/**
 * VRChat OSCQuery 发现、读树与语义解析
 * 环境变量 VRCPA_LIVECAM_OSCQUERY / VRCPA_LIVECAM_OSC 存在时跳过 mDNS 直连模拟器。
 */
'use strict';

const http = require('node:http');
const { queryMdns } = require('./mdns.cjs');
const { OSC_ADDR, VL2_SETTINGS, normalizeVl2Value } = require('./session.cjs');

const DEFAULT_OSC_PORT = 9000;
const HTTP_TIMEOUT_MS = 1500;

/**
 * 解析 host:port 字符串。
 * @param {string} raw
 */
function parseHostPort(raw) {
  const trimmed = String(raw || '').trim();
  const idx = trimmed.lastIndexOf(':');
  if (idx <= 0) return { host: trimmed || '127.0.0.1', port: DEFAULT_OSC_PORT };
  const host = trimmed.slice(0, idx) || '127.0.0.1';
  const port = Number(trimmed.slice(idx + 1));
  return { host, port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_OSC_PORT };
}

/**
 * 发现 VRChat OSCQuery 与 OSC UDP 服务地址。
 * @param {{ env?: NodeJS.ProcessEnv, query?: typeof queryMdns }} [opts]
 * @returns {Promise<{ httpUrl: string, oscHost: string, oscPort: number, fromEnv: boolean } | null>}
 */
async function discover(opts = {}) {
  const env = opts.env ?? process.env;
  const envQuery = typeof env.VRCPA_LIVECAM_OSCQUERY === 'string' ? env.VRCPA_LIVECAM_OSCQUERY.trim() : '';
  if (envQuery) {
    const httpUrl = envQuery.replace(/\/+$/, '');
    const envOsc = typeof env.VRCPA_LIVECAM_OSC === 'string' ? env.VRCPA_LIVECAM_OSC.trim() : '';
    const { host, port } = envOsc ? parseHostPort(envOsc) : { host: '127.0.0.1', port: DEFAULT_OSC_PORT };
    return { httpUrl, oscHost: host, oscPort: port, fromEnv: true };
  }

  const runQuery = opts.query ?? queryMdns;
  const found = await runQuery();
  if (!found || !found.oscjson) return null;
  const httpUrl = `http://${found.oscjson.host}:${found.oscjson.port}`;
  const oscHost = found.osc?.host || found.oscjson.host || '127.0.0.1';
  const oscPort = found.osc?.port || DEFAULT_OSC_PORT;
  return { httpUrl, oscHost, oscPort, fromEnv: false };
}

/**
 * HTTP GET 获取 JSON（纯 node:http，1500ms 超时）。
 * @param {string} url
 * @param {number} [timeoutMs]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ status: number, json: any }>}
 */
function httpGetJson(url, timeoutMs = HTTP_TIMEOUT_MS, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      if (err) reject(err);
      else resolve(val);
    };
    const abort = () => req.destroy(new Error('OSCQuery request aborted'));
    if (signal?.aborted) { done(new Error('OSCQuery request aborted')); return; }
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', (err) => done(err));
      res.on('aborted', () => done(new Error('OSCQuery response aborted')));
      res.on('close', () => {
        if (!settled && !res.complete) done(new Error('OSCQuery response closed prematurely'));
      });
      res.on('end', () => {
        const status = res.statusCode ?? 0;
        const body = Buffer.concat(chunks).toString('utf8');
        if (status === 404) {
          done(null, { status, json: null });
          return;
        }
        if (status < 200 || status >= 300) {
          done(new Error(`HTTP ${status}`));
          return;
        }
        try {
          done(null, { status, json: JSON.parse(body) });
        } catch (err) {
          done(err);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('OSCQuery HTTP timeout'));
    });
    signal?.addEventListener('abort', abort, { once: true });
    req.once('close', () => signal?.removeEventListener('abort', abort));
    if (signal?.aborted) abort();
    req.on('error', (err) => done(err));
  });
}

/**
 * 扁平化 OSCQuery JSON 节点树。
 * @param {any} node
 * @param {Map<string, { type: string, value: any }>} [out]
 * @returns {Map<string, { type: string, value: any }>}
 */
function flattenTree(node, out = new Map()) {
  if (!node || typeof node !== 'object') return out;
  if (typeof node.FULL_PATH === 'string') {
    out.set(node.FULL_PATH, {
      type: typeof node.TYPE === 'string' ? node.TYPE : '',
      value: node.VALUE,
    });
  }
  if (node.CONTENTS && typeof node.CONTENTS === 'object') {
    for (const child of Object.values(node.CONTENTS)) {
      flattenTree(child, out);
    }
  }
  return out;
}

/**
 * 读取 OSCQuery 树（默认只取 /avatar 与 /usercamera，两个都 404 时退回根 /）。
 * @param {string} httpUrl
 * @param {string[]} [paths]
 * @param {{ fetchJson?: typeof httpGetJson, timeoutMs?: number }} [opts]
 * @returns {Promise<Map<string, { type: string, value: any }>>}
 */
async function readTree(httpUrl, paths = ['/avatar', '/usercamera'], opts = {}) {
  const base = String(httpUrl || '').replace(/\/+$/, '');
  const fetchJson = opts.fetchJson ?? httpGetJson;
  const timeoutMs = opts.timeoutMs ?? HTTP_TIMEOUT_MS;
  const map = new Map();
  let got200 = false;
  let lastNetworkErr = null;

  for (const p of paths) {
    const suffix = p.startsWith('/') ? p : `/${p}`;
    try {
      const res = await fetchJson(`${base}${suffix}`, timeoutMs);
      if (res.status >= 200 && res.status < 300 && res.json) {
        got200 = true;
        flattenTree(res.json, map);
      }
    } catch (err) {
      lastNetworkErr = err;
    }
  }

  if (!got200 && lastNetworkErr) throw lastNetworkErr;
  if (!got200 && paths.length > 0 && !paths.includes('/')) {
    const rootRes = await fetchJson(`${base}/`, timeoutMs);
    if (rootRes.json) flattenTree(rootRes.json, map);
  }
  return map;
}

/** Read exactly one parameter for Debug confirmation; never fall back to a tree. */
async function readParameter(httpUrl, address, opts = {}) {
  if (typeof address !== 'string' || !address.startsWith('/') || address.endsWith('/')
    || address === '/avatar' || address === '/avatar/parameters' || address === '/usercamera'
    || address.split('/').some((part) => part === '.' || part === '..')) {
    throw new Error('An exact OSC parameter address is required');
  }
  const base = String(httpUrl || '').replace(/\/+$/, '');
  const encoded = address.split('/').map(encodeURIComponent).join('/');
  const res = await (opts.fetchJson ?? httpGetJson)(`${base}${encoded}`, opts.timeoutMs ?? HTTP_TIMEOUT_MS, opts.signal);
  if (res.status < 200 || res.status >= 300) throw new Error(`OSCQuery parameter HTTP ${res.status}`);
  const node = res.json;
  if (!node || node.FULL_PATH !== address || node.VALUE === undefined) throw new Error('OSCQuery parameter value unavailable');
  return { type: typeof node.TYPE === 'string' ? node.TYPE : '', value: node.VALUE };
}

function unwrapValue(entry) {
  if (!entry) return undefined;
  const v = entry.value;
  if (Array.isArray(v)) return v.length > 0 ? v[0] : undefined;
  return v;
}

function toFiniteNumber(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

function toBoolOrNull(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return null;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * 查找 /avatar/parameters/ 下的参数，兼容下划线形式与空格形式。
 * @param {Map<string, { type: string, value: any }>} map
 * @param {Map<string, { address: string, entry: { type: string, value: any } }>} normalizedParams
 * @param {string[]} canonicalNames
 */
function findAvatarParam(map, normalizedParams, canonicalNames) {
  for (const name of canonicalNames) {
    const exact = `/avatar/parameters/${name}`;
    if (map.has(exact)) return { address: exact, entry: map.get(exact) };
    const norm = name.replace(/\s+/g, '_');
    const hit = normalizedParams.get(norm);
    if (hit) return hit;
  }
  return null;
}

/**
 * 解释扁平化的 OSCQuery 树（纯函数）。
 * @param {Map<string, { type: string, value: any }>} map
 */
function interpret(map) {
  const normalizedParams = new Map();
  for (const [address, entry] of map.entries()) {
    if (address.startsWith('/avatar/parameters/')) {
      const rawName = address.slice('/avatar/parameters/'.length);
      const norm = rawName.replace(/\s+/g, '_');
      if (!normalizedParams.has(norm)) {
        normalizedParams.set(norm, { address, entry });
      }
    }
  }

  const getParam = (address, ...aliases) =>
    findAvatarParam(map, normalizedParams, [address.split('/').at(-1), ...aliases]);

  const enableHit = getParam(OSC_ADDR.vl2Enable);
  const extPoseHit = getParam(OSC_ADDR.vl2ExternalPose);
  const zoomHit = getParam(OSC_ADDR.vl2Zoom);
  const apertureHit = getParam(OSC_ADDR.vl2Aperture);
  const exposureHit = getParam(OSC_ADDR.vl2Exposure);

  // VL2 只读量程参数（带下划线：VirtualLens2_Zoom_Min 等）
  const zoomMinHit = getParam(OSC_ADDR.vl2ZoomMin, 'VirtualLens2_ZoomMin', 'VirtualLens2_FocalLengthMin');
  const zoomMaxHit = getParam(OSC_ADDR.vl2ZoomMax, 'VirtualLens2_ZoomMax', 'VirtualLens2_FocalLengthMax');
  const apertureMinHit = getParam(OSC_ADDR.vl2ApertureMin, 'VirtualLens2_ApertureMin', 'VirtualLens2_FNumberMin');
  const apertureMaxHit = getParam(OSC_ADDR.vl2ApertureMax, 'VirtualLens2_ApertureMax', 'VirtualLens2_FNumberMax');
  const exposureRangeHit = getParam(OSC_ADDR.vl2ExposureRange, 'VirtualLens2_ExposureRange');

  const camXHit = getParam(OSC_ADDR.camX);
  const camYHit = getParam(OSC_ADDR.camY);
  const camZHit = getParam(OSC_ADDR.camZ);
  const camYawHit = getParam(OSC_ADDR.camYaw);
  const camPitchHit = getParam(OSC_ADDR.camPitch);
  const rollHit = getParam(OSC_ADDR.camRoll);
  const camRollHit = rollHit?.entry.type === 'f' ? rollHit : null;
  const worldLockHit = getParam(OSC_ADDR.anchorWorldLock);
  const rawWorldLock = worldLockHit?.entry.type === 'f' ? toFiniteNumber(unwrapValue(worldLockHit.entry)) : null;
  const worldLocked = rawWorldLock === null ? null : rawWorldLock > 0.5;
  const markerHit = getParam(OSC_ADDR.marker);
  const markerVisible = markerHit ? toBoolOrNull(unwrapValue(markerHit.entry)) : null;
  const markerXHit = getParam(OSC_ADDR.markerX)?.entry.type === 'f' ? getParam(OSC_ADDR.markerX) : null;
  const markerYHit = getParam(OSC_ADDR.markerY)?.entry.type === 'f' ? getParam(OSC_ADDR.markerY) : null;
  const markerZHit = getParam(OSC_ADDR.markerZ)?.entry.type === 'f' ? getParam(OSC_ADDR.markerZ) : null;

  // VL2 对焦 / 遮罩 / 输出（读写）与版本、输出尺寸（只读）
  const settingHits = {};
  for (const [name, spec] of Object.entries(VL2_SETTINGS)) {
    if (spec.key === 'vl2ItemMask') continue;
    settingHits[name] = getParam(OSC_ADDR[spec.key]);
  }
  // 道具遮罩兼容 VL2 2.12.4：匹配除自己 / 其他玩家 / UI 之外的 VirtualLens2_*Mask。
  const knownMasks = new Set(['VirtualLens2_LocalPlayerMask', 'VirtualLens2_RemotePlayerMask', 'VirtualLens2_UIMask']);
  let itemMaskHit = null;
  for (const [norm, hit] of normalizedParams) {
    if (/^VirtualLens2_\w*Mask$/.test(norm) && !knownMasks.has(norm) && /item|pickup/i.test(norm)) { itemMaskHit = hit; break; }
  }
  settingHits.items = itemMaskHit;
  const touchHits = {
    vl2TouchOverride: getParam(OSC_ADDR.vl2TouchOverride),
    vl2TouchX: getParam(OSC_ADDR.vl2TouchX),
    vl2TouchY: getParam(OSC_ADDR.vl2TouchY),
  };
  const versionHit = getParam(OSC_ADDR.vl2Version);
  const resXHit = getParam(OSC_ADDR.vl2ResX);
  const resYHit = getParam(OSC_ADDR.vl2ResY);

  /** @type {Record<string, boolean | number | null> | null} */
  let vl2Settings = null;
  const paramTypes = {};
  if (markerHit && markerVisible !== null) paramTypes.marker = markerHit.entry.type;
  if (enableHit) {
    vl2Settings = {};
    for (const [name, hit] of Object.entries(settingHits)) {
      const spec = VL2_SETTINGS[name];
      if (!hit) { vl2Settings[name] = null; continue; }
      paramTypes[spec.key] = hit.entry.type;
      const raw = unwrapValue(hit.entry);
      vl2Settings[name] = normalizeVl2Value(name, typeof raw === 'boolean' ? raw : toFiniteNumber(raw));
    }
    for (const [key, hit] of Object.entries(touchHits)) if (hit) paramTypes[key] = hit.entry.type;
  }
  const version = toFiniteNumber(unwrapValue(versionHit?.entry));
  const resX = toFiniteNumber(unwrapValue(resXHit?.entry));
  const resY = toFiniteNumber(unwrapValue(resYHit?.entry));
  const vl2Info = enableHit ? {
    version: version !== null && version > 0 ? Math.trunc(version) : null,
    outputWidth: resX !== null && resX > 0 ? Math.trunc(resX) : null,
    outputHeight: resY !== null && resY > 0 ? Math.trunc(resY) : null,
    touch: Boolean(touchHits.vl2TouchOverride && touchHits.vl2TouchX && touchHits.vl2TouchY),
  } : null;

  const vl2 = enableHit && extPoseHit ? 'ok' : 'fail';
  const rig = camXHit && camYHit && camZHit && camYawHit && camPitchHit ? 'ok' : 'fail';

  const avatarEntry = map.get(OSC_ADDR.avatarChange);
  const rawAvatar = unwrapValue(avatarEntry);
  const avatarId = typeof rawAvatar === 'string' && rawAvatar.length > 0 ? rawAvatar : null;

  let pose = null;
  if (rig === 'ok') {
    const x = toFiniteNumber(unwrapValue(camXHit.entry));
    const y = toFiniteNumber(unwrapValue(camYHit.entry));
    const z = toFiniteNumber(unwrapValue(camZHit.entry));
    const yaw = toFiniteNumber(unwrapValue(camYawHit.entry));
    const pitch = toFiniteNumber(unwrapValue(camPitchHit.entry));
    const roll = toFiniteNumber(unwrapValue(camRollHit?.entry));
    if (x !== null && y !== null && z !== null && yaw !== null && pitch !== null) {
      pose = {
        x: clamp(x, -1, 1),
        y: clamp(y, -1, 1),
        z: clamp(z, -1, 1),
        yaw: clamp(yaw, -1, 1),
        pitch: clamp(pitch, -1, 1),
        ...(roll !== null ? { roll: clamp(roll, -1, 1) } : {}),
      };
    }
  }

  let lens = null;
  if (zoomHit && apertureHit && exposureHit) {
    const zoom = toFiniteNumber(unwrapValue(zoomHit.entry));
    const aperture = toFiniteNumber(unwrapValue(apertureHit.entry));
    const exposure = toFiniteNumber(unwrapValue(exposureHit.entry));
    if (zoom !== null && aperture !== null && exposure !== null) {
      lens = {
        zoom: clamp(zoom, 0, 1),
        aperture: clamp(aperture, 0, 1),
        exposure: clamp(exposure, 0, 1),
      };
    }
  }

  let lensRanges = null;
  if (zoomMinHit && zoomMaxHit && apertureMinHit && apertureMaxHit && exposureRangeHit) {
    const zoomMin = toFiniteNumber(unwrapValue(zoomMinHit.entry));
    const zoomMax = toFiniteNumber(unwrapValue(zoomMaxHit.entry));
    const apertureMin = toFiniteNumber(unwrapValue(apertureMinHit.entry));
    const apertureMax = toFiniteNumber(unwrapValue(apertureMaxHit.entry));
    const exposureRange = toFiniteNumber(unwrapValue(exposureRangeHit.entry));
    if (
      zoomMin !== null && zoomMax !== null && zoomMin > 0 && zoomMax > zoomMin &&
      apertureMin !== null && apertureMax !== null && apertureMin > 0 && apertureMax > apertureMin &&
      exposureRange !== null && exposureRange > 0
    ) {
      lensRanges = { zoomMin, zoomMax, apertureMin, apertureMax, exposureRange };
    }
  }

  const modeEntry = map.get(OSC_ADDR.cameraMode);
  const streamingEntry = map.get(OSC_ADDR.cameraStreaming);
  const captureEntry = map.get(OSC_ADDR.cameraCapture);
  const zoomEntry = map.get(OSC_ADDR.cameraZoom);
  let camera = null;
  if (modeEntry || streamingEntry || zoomEntry) {
    const modeVal = toFiniteNumber(unwrapValue(modeEntry));
    const streamingVal = toBoolOrNull(unwrapValue(streamingEntry));
    const rawZoom = unwrapValue(zoomEntry);
    const zoomVal = toFiniteNumber(rawZoom);
    // VRChat 在 Photo(1) / Stream(2) / Print(5) 等模式下都可能回报 Zoom="NaN"，
    // 只要有 Mode 值即以 Mode > 0 为准；仅缺少 Mode 值时再回退检查 Zoom。
    let open = null;
    if (modeVal !== null) {
      open = modeVal > 0;
    } else if (zoomEntry && rawZoom !== null && rawZoom !== undefined) {
      open = zoomVal !== null;
    }
    camera = {
      mode: modeVal,
      streaming: streamingVal,
      open,
      hasModeNode: Boolean(modeEntry),
      hasStreamingNode: Boolean(streamingEntry),
      hasZoomNode: Boolean(zoomEntry),
    };
  }

  const enableVal = toFiniteNumber(unwrapValue(enableHit?.entry));
  const externalPoseVal = toFiniteNumber(unwrapValue(extPoseHit?.entry));
  const vl2Values = {
    enable: enableVal !== null ? Math.trunc(enableVal) : null,
    externalPose: externalPoseVal !== null ? Math.trunc(externalPoseVal) : null,
  };

  const addresses = {
    ...(enableHit ? { vl2Enable: enableHit.address } : {}),
    ...(extPoseHit ? { vl2ExternalPose: extPoseHit.address } : {}),
    ...(zoomHit ? { vl2Zoom: zoomHit.address } : {}),
    ...(apertureHit ? { vl2Aperture: apertureHit.address } : {}),
    ...(exposureHit ? { vl2Exposure: exposureHit.address } : {}),
    ...(camXHit ? { camX: camXHit.address } : {}),
    ...(camYHit ? { camY: camYHit.address } : {}),
    ...(camZHit ? { camZ: camZHit.address } : {}),
    ...(camYawHit ? { camYaw: camYawHit.address } : {}),
    ...(camPitchHit ? { camPitch: camPitchHit.address } : {}),
    ...(camRollHit ? { camRoll: camRollHit.address } : {}),
    ...(worldLocked !== null ? { anchorWorldLock: worldLockHit.address } : {}),
    ...(markerVisible !== null ? { marker: markerHit.address } : {}),
    ...(markerXHit ? { markerX: markerXHit.address } : {}),
    ...(markerYHit ? { markerY: markerYHit.address } : {}),
    ...(markerZHit ? { markerZ: markerZHit.address } : {}),
    ...(modeEntry ? { cameraMode: OSC_ADDR.cameraMode } : {}),
    ...(streamingEntry ? { cameraStreaming: OSC_ADDR.cameraStreaming } : {}),
    ...(captureEntry ? { cameraCapture: OSC_ADDR.cameraCapture } : {}),
  };
  for (const [name, hit] of Object.entries(settingHits)) if (hit) addresses[VL2_SETTINGS[name].key] = hit.address;
  for (const [key, hit] of Object.entries(touchHits)) if (hit) addresses[key] = hit.address;

  // VRChat keeps OSCQuery and built-in avatar parameters alive with OSC disabled,
  // but removes the camera control nodes from its advertised camera namespace.
  const oscEnabled = Boolean(camera || captureEntry ||
    (!map.has('/usercamera') && (avatarId || normalizedParams.size > 0)));

  return {
    oscEnabled,
    worldLocked,
    markerVisible,
    vl2,
    rig,
    avatarId,
    pose,
    lens,
    lensRanges,
    camera,
    vl2Values,
    vl2Settings,
    vl2Info,
    paramTypes,
    addresses,
  };
}

module.exports = {
  DEFAULT_OSC_PORT,
  discover,
  httpGetJson,
  flattenTree,
  readTree,
  readParameter,
  interpret,
};
