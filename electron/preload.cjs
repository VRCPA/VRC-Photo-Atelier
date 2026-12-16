/**
 * 预加载：向页面暴露受限的工作目录 API（window.vrcpa）
 * 页面无法直接访问文件系统，只能通过这些方法操作当前工作目录。
 */
const { contextBridge, ipcRenderer, sharedTexture, webUtils } = require('electron');

function subscribe(channel, cb) {
  const handler = (_event, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

// ---- Spout 帧桥接（仅 win32）：零拷贝 VideoFrame 与 MessageChannelMain 端口转发到主世界 ----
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

contextBridge.exposeInMainWorld('vrcpa', {
  isDesktop: true,
  platform: process.platform,
  storageUsage: () => ipcRenderer.invoke('storage:usage'),
  clearStorageCaches: (targets, workspace) => ipcRenderer.invoke('storage:clear', targets, workspace),
  vrcImport: {
    activate: (root) => ipcRenderer.invoke('vrcImport:activate', root),
    detect: (root) => ipcRenderer.invoke('vrcImport:detect', root),
    choose: (root) => ipcRenderer.invoke('vrcImport:choose', root),
    reveal: (root, token) => ipcRenderer.invoke('vrcImport:reveal', root, token),
    configure: (root, settings) => ipcRenderer.invoke('vrcImport:configure', root, settings),
    sync: (root) => ipcRenderer.invoke('vrcImport:sync', root),
    onStatus: (cb) => subscribe('vrcImport:status', cb),
    onEntries: (cb) => subscribe('vrcImport:entries', cb),
  },
  modelStatus: () => ipcRenderer.invoke('models:status'),
  modelDownload: (id, revision, accepted) => ipcRenderer.invoke('models:download', id, revision, accepted),
  modelRemove: (id) => ipcRenderer.invoke('models:remove', id),
  modelLicense: (id) => ipcRenderer.invoke('models:license', id),
  modelVerify: (id) => ipcRenderer.invoke('models:verify', id),
  listFonts: () => ipcRenderer.invoke('fonts:list'),
  getState: () => ipcRenderer.invoke('ws:getState'),
  chooseWorkspace: () => ipcRenderer.invoke('ws:choose'),
  openWorkspace: (dir) => ipcRenderer.invoke('ws:open', dir),
  commitWorkspace: (dir, confirmed) => ipcRenderer.invoke('ws:commit', dir, confirmed),
  forgetWorkspace: (dir) => ipcRenderer.invoke('ws:forget', dir),
  scan: () => ipcRenderer.invoke('ws:scan'),
  scanStream: (requestId) => ipcRenderer.invoke('ws:scanStream', requestId),
  cancelScan: (requestId) => ipcRenderer.invoke('ws:cancelScan', requestId),
  onCachedEntries: (cb) => {
    const handler = (_event, batch) => cb(batch);
    ipcRenderer.on('ws:cachedEntries', handler);
    return () => ipcRenderer.removeListener('ws:cachedEntries', handler);
  },
  onScanProgress: (cb) => {
    const handler = (_event, progress) => cb(progress);
    ipcRenderer.on('ws:scanProgress', handler);
    return () => ipcRenderer.removeListener('ws:scanProgress', handler);
  },
  onMetaPatches: (cb) => {
    const handler = (_event, patches) => cb(patches);
    ipcRenderer.on('meta:patches', handler);
    return () => ipcRenderer.removeListener('meta:patches', handler);
  },
  retryMeta: (rels) => ipcRenderer.send('meta:retry', rels),
  setVisible: (range) => ipcRenderer.send('gallery:visible', range),
  importDialog: () => ipcRenderer.invoke('ws:importDialog'),
  importPaths: (paths) => ipcRenderer.invoke('ws:importPaths', paths),
  saveSidecar: (rel, text) => ipcRenderer.invoke('ws:saveSidecar', rel, text),
  readSidecar: (rel) => ipcRenderer.invoke('ws:readSidecar', rel),
  reveal: (rel) => ipcRenderer.invoke('ws:reveal', rel),
  askUnsaved: (count) => ipcRenderer.invoke('ui:unsaved', count),
  confirmClose: () => ipcRenderer.invoke('app:confirmClose'),
  cancelClose: () => ipcRenderer.invoke('app:cancelClose'),
  onRequestClose: (cb) => {
    const h = () => cb();
    ipcRenderer.on('app:requestClose', h);
    return () => ipcRenderer.removeListener('app:requestClose', h);
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  chooseDirectory: (defaultPath) => ipcRenderer.invoke('dialog:chooseDir', defaultPath),
  writeExport: (req) => ipcRenderer.invoke('export:write', req),
  lutList: () => ipcRenderer.invoke('luts:list'),
  lutRead: (id) => ipcRenderer.invoke('luts:read', id),
  lutSave: (req) => ipcRenderer.invoke('luts:save', req),
  lutRemove: (id) => ipcRenderer.invoke('luts:remove', id),
  copyImage: (data) => ipcRenderer.invoke('clipboard:writeImage', data),
  openXCompose: () => ipcRenderer.invoke('app:openXCompose'),
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  hardwareInfo: () => ipcRenderer.invoke('app:hardwareInfo'),
  setWindowTheme: (theme) => ipcRenderer.invoke('win:setTheme', theme),
  mcpInfo: () => ipcRenderer.invoke('mcp:info'),
  mcpRegenToken: () => ipcRenderer.invoke('mcp:regenToken'),
  deletePhoto: (rel) => ipcRenderer.invoke('ws:deletePhoto', rel),
  aiKeyStatus: () => ipcRenderer.invoke('ai:keyStatus'),
  aiSetKey: (provider, key) => ipcRenderer.invoke('ai:setKey', provider, key),
  shadowbanCheck: (image, lang) => ipcRenderer.invoke('ai:shadowban', { image, lang }),
  /** AI 客户端的工具调用：handler 返回 MCP 工具结果（content 数组） */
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
  onMcpStatus: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('mcp:status', h);
    return () => ipcRenderer.removeListener('mcp:status', h);
  },
  ...(process.platform === 'win32'
    ? {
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
          // ---- Spout 预览 ----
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
          // ---- 拍照与相册追踪 ----
          capture: (opts) => ipcRenderer.invoke('livecam:capture', opts),
          awaitShot: (shotId) => ipcRenderer.invoke('livecam:awaitShot', shotId),
        },
      }
    : {}),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || null;
    } catch {
      return null;
    }
  },
});
