/**
 * Preload for the standalone Windows Electron LiveCam Helper window.
 * Preserves Electron's zero-copy `sharedTexture` VideoFrame receiver and `MessageChannelMain`
 * ports while routing all settings/LUT/workspace/import/privacy-ORT operations through the
 * authenticated Tauri local bridge (single-writer model).
 */
'use strict';

const { contextBridge, ipcRenderer, sharedTexture, webUtils } = require('electron');

function subscribe(channel, cb) {
  const handler = (_event, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

// ---- Spout zero-copy VideoFrame + VCam MessageChannelMain forwarding ----
let liveFrameActive = false;
if (process.platform === 'win32') {
  if (sharedTexture && typeof sharedTexture.setSharedTextureReceiver === 'function') {
    sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture }, meta) => {
      const seq = meta && typeof meta.seq === 'number' ? meta.seq : 0;
      try {
        const vf = importedSharedTexture.getVideoFrame();
        if (!liveFrameActive) {
          vf.close();
          ipcRenderer.send('livecam:frameAck', seq);
          return;
        }
        window.postMessage(
          {
            __vrcpaLiveFrame: 'vf',
            seq,
            width: meta && typeof meta.width === 'number' ? meta.width : vf.displayWidth || vf.codedWidth,
            height: meta && typeof meta.height === 'number' ? meta.height : vf.displayHeight || vf.codedHeight,
            frame: vf,
          },
          '*',
          [vf],
        );
      } catch {
        ipcRenderer.send('livecam:frameAck', seq);
      } finally {
        importedSharedTexture.release();
      }
    });
  }
  ipcRenderer.on('livecam:vcamPort', (event) => {
    const port = event.ports?.[0];
    if (port) window.postMessage({ __vrcpaLiveVcam: 'port' }, '*', [port]);
  });
  ipcRenderer.on('livecam:framePort', (event) => {
    const port = event.ports && event.ports[0];
    if (!port) return;
    if (!liveFrameActive) {
      try { port.close(); } catch { /* ignore */ }
      return;
    }
    window.postMessage({ __vrcpaLiveFrame: 'port' }, '*', [port]);
  });
}

function packOrtRequest(req) {
  const headerBytes = new TextEncoder().encode(
    JSON.stringify({
      model: req.model,
      dims: req.dims,
      preferGpu: Boolean(req.preferGpu),
      threads: Boolean(req.threads),
    }),
  );
  const tensorBytes = new Uint8Array(req.input.buffer, req.input.byteOffset, req.input.byteLength);
  const out = new Uint8Array(4 + headerBytes.byteLength + tensorBytes.byteLength);
  new DataView(out.buffer).setUint32(0, headerBytes.byteLength, true);
  out.set(headerBytes, 4);
  out.set(tensorBytes, 4 + headerBytes.byteLength);
  return out;
}

function unpackOrtResponse(raw) {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.byteLength < 4) throw new Error('Truncated ORT bridge response');
  const hdrLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  if (hdrLen === 0 || 4 + hdrLen > bytes.byteLength) throw new Error('Invalid ORT bridge header');
  const hdr = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + hdrLen)));
  const payload = bytes.slice(4 + hdrLen);
  if (payload.byteLength % 4 !== 0) throw new Error('Unaligned ORT float32 response');
  return {
    data: new Float32Array(payload.buffer, payload.byteOffset, payload.byteLength / 4),
    dims: Array.isArray(hdr.dims) ? hdr.dims : [],
    ep: hdr.ep || 'cpu',
    ms: { load: Number(hdr.loadMs) || 0, run: Number(hdr.runMs) || 0 },
  };
}

contextBridge.exposeInMainWorld('vrcpa', {
  isDesktop: true,
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke('livecamHelper:getSettings'),
  setSettings: (s) => ipcRenderer.invoke('livecamHelper:setSettings', s),
  setWindowTheme: (theme) => ipcRenderer.invoke('livecamHelper:setWindowTheme', theme),
  lutList: () => ipcRenderer.invoke('livecamHelper:lutList'),
  lutRead: (id) => ipcRenderer.invoke('livecamHelper:lutRead', id),
  lutSave: (req) => ipcRenderer.invoke('livecamHelper:lutSave', req),
  lutRemove: (id) => ipcRenderer.invoke('livecamHelper:lutRemove', id),
  modelStatus: () => ipcRenderer.invoke('livecamHelper:modelStatus'),
  aiOrt: {
    run: async (req) => {
      const framed = packOrtRequest(req);
      const reply = await ipcRenderer.invoke('livecamHelper:aiOrtRun', framed);
      return unpackOrtResponse(reply);
    },
    reset: async () => {},
  },
  onMcpCall: (handler) => {
    const h = async (_e, msg) => {
      try {
        const result = await handler(msg.name, msg.args || {});
        ipcRenderer.invoke('mcp:reply', { id: msg.id, result });
      } catch (err) {
        ipcRenderer.invoke('mcp:reply', { id: msg.id, error: (err && err.message) || String(err) });
      }
    };
    ipcRenderer.on('mcp:call', h);
    return () => ipcRenderer.removeListener('mcp:call', h);
  },
  livecamHelper: {
    getWorkspace: () => ipcRenderer.invoke('livecamHelper:getWorkspace'),
    commitShot: (payload) => ipcRenderer.invoke('livecamHelper:commitShot', payload),
    reportStatus: (status) => ipcRenderer.send('livecamHelper:reportStatus', status),
    openMainSettings: (tab) => ipcRenderer.send('livecamHelper:event', { type: 'openSettings', tab }),
    openMainManual: (topicId) => ipcRenderer.send('livecamHelper:event', { type: 'openManual', topicId }),
    onSync: (cb) => subscribe('livecamHelper:sync', cb),
  },
  livecam: {
    getStatus: () => ipcRenderer.invoke('livecam:getStatus'),
    getDebug: () => ipcRenderer.invoke('livecam:getDebug'),
    setDebugRecording: (on) => ipcRenderer.invoke('livecam:setDebugRecording', on),
    setDebugReadback: (on) => ipcRenderer.invoke('livecam:setDebugReadback', on),
    revealDebugLog: () => ipcRenderer.invoke('livecam:revealDebugLog'),
    setActive: (active) => ipcRenderer.invoke('livecam:setActive', active),
    vcamStart: (opts) => ipcRenderer.invoke('livecam:vcamStart', opts),
    vcamStop: () => ipcRenderer.invoke('livecam:vcamStop'),
    vcamInstallDriver: () => ipcRenderer.invoke('livecam:vcamInstallDriver'),
    vcamUninstallDriver: () => ipcRenderer.invoke('livecam:vcamUninstallDriver'),
    vcamRefreshDriver: () => ipcRenderer.invoke('livecam:vcamRefreshDriver'),
    setCamera: (on, opts) => ipcRenderer.invoke('livecam:setCamera', on, opts),
    setPrintMode: (on) => ipcRenderer.invoke('livecam:setPrintMode', on),
    setTakeover: (on) => ipcRenderer.invoke('livecam:setTakeover', on),
    setWorldLock: (on) => ipcRenderer.invoke('livecam:setWorldLock', on),
    setMarkerVisible: (on) => ipcRenderer.invoke('livecam:setMarkerVisible', on),
    endSession: () => ipcRenderer.invoke('livecam:endSession'),
    sendPose: (pose) => ipcRenderer.send('livecam:pose', pose),
    sendLens: (patch) => ipcRenderer.send('livecam:lens', patch),
    setVl2: (name, value) => ipcRenderer.invoke('livecam:setVl2', name, value),
    touchFocus: (x, y) => ipcRenderer.invoke('livecam:touchFocus', x, y),
    onStatus: (cb) => subscribe('livecam:status', cb),
    previewStart: () => {
      liveFrameActive = true;
      return ipcRenderer.invoke('livecam:previewStart').then(
        (res) => {
          if (!res || !res.ok) liveFrameActive = false;
          return res;
        },
        (err) => {
          liveFrameActive = false;
          throw err;
        },
      );
    },
    previewStop: () => {
      liveFrameActive = false;
      return ipcRenderer.invoke('livecam:previewStop');
    },
    frameAck: (seq) => ipcRenderer.send('livecam:frameAck', seq),
    capture: (opts) => ipcRenderer.invoke('livecam:capture', opts),
    awaitShot: (shotId) => ipcRenderer.invoke('livecam:awaitShot', shotId),
  },
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || null;
    } catch {
      return null;
    }
  },
});
