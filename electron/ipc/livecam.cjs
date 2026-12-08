/**
 * 相机推流（VirtualLens2 模式）IPC 注册
 */
'use strict';

const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { validOptions } = require('../livecam/vcam.cjs');
const { createLiveCam } = require('../livecam/index.cjs');

function isMainFrame(event) {
  return Boolean(event && event.sender && event.senderFrame === event.sender.mainFrame);
}

function registerLiveCamIpc(ipcMain, ctx, importPaths) {
  let activeWindow = null;

  const rememberWindow = (event) => {
    if (!event || !event.sender || !BrowserWindow || typeof BrowserWindow.fromWebContents !== 'function') return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) activeWindow = win;
  };

  const getPrimaryWindow = () => {
    if (activeWindow && !activeWindow.isDestroyed()) return activeWindow;
    if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') return null;
    const wins = BrowserWindow.getAllWindows().filter((w) => w && !w.isDestroyed());
    return (
      wins.find((w) => {
        try {
          const url = w.webContents?.getURL?.() || '';
          return Boolean(url) && !url.startsWith('file:');
        } catch {
          return false;
        }
      }) ||
      wins[0] ||
      null
    );
  };

  const livecam = createLiveCam({
    getWindow: getPrimaryWindow,
    getPrintMode: () => ctx?.getConfig?.()?.settings?.livecam?.printMode === true,
    getWorkspace: () => ctx?.getWorkspace?.() ?? null,
    getVrcImport: () => ctx?.getVrcImport?.() ?? null,
    getPictures: () => app.getPath('pictures'),
    getDebugDirectory: () => path.join(app.getPath('userData'), 'logs', 'livecam'),
    isPhoto: ctx?.isPhoto,
    importPaths,
  });

  const checkCaller = (event) => {
    if (ctx && typeof ctx.storageCaller === 'function') ctx.storageCaller(event);
    else if (!isMainFrame(event)) throw new Error('Forbidden');
    rememberWindow(event);
  };

  ipcMain.handle('livecam:getStatus', (event) => {
    checkCaller(event);
    return livecam.getStatus();
  });

  ipcMain.handle('livecam:getDebug', (event) => {
    checkCaller(event);
    return livecam.getDebug();
  });

  ipcMain.handle('livecam:setDebugRecording', (event, on) => {
    checkCaller(event);
    if (typeof on !== 'boolean') throw new TypeError('Expected a boolean');
    return livecam.setDebugRecording(on);
  });

  ipcMain.handle('livecam:setDebugReadback', (event, on) => {
    checkCaller(event);
    if (typeof on !== 'boolean') throw new TypeError('Expected a boolean');
    return livecam.setDebugReadback(on);
  });

  ipcMain.handle('livecam:revealDebugLog', async (event) => {
    checkCaller(event);
    await livecam.flushDebug();
    const file = livecam.getDebug().filePath;
    if (!file || !fs.existsSync(file)) return false;
    try { shell.showItemInFolder(file); return true; }
    catch { return false; }
  });

  ipcMain.handle('livecam:setActive', async (event, active) => {
    checkCaller(event);
    if (typeof active !== 'boolean') return;
    await livecam.setActive(active);
  });

  ipcMain.handle('livecam:setCamera', async (event, on, opts) => {
    checkCaller(event);
    if (typeof on !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    if (opts?.printMode !== undefined && typeof opts.printMode !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    return livecam.setCamera(on, opts);
  });

  ipcMain.handle('livecam:setPrintMode', async (event, on) => {
    checkCaller(event);
    if (typeof on !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    return livecam.setPrintMode(on);
  });

  ipcMain.handle('livecam:setTakeover', async (event, on) => {
    checkCaller(event);
    if (typeof on !== 'boolean') return { ok: false, error: 'oscUnavailable' };
    return livecam.setTakeover(on);
  });

  ipcMain.handle('livecam:setWorldLock', (event, on) => {
    checkCaller(event);
    if (typeof on !== 'boolean') return { ok: false, error: 'noWorldLock' };
    return livecam.setWorldLock(on);
  });

  ipcMain.handle('livecam:setMarkerVisible', (event, on) => {
    checkCaller(event);
    if (typeof on !== 'boolean') return { ok: false, error: 'noMarker' };
    return livecam.setMarkerVisible(on);
  });

  ipcMain.handle('livecam:endSession', async (event) => {
    checkCaller(event);
    await livecam.endSession();
  });

  ipcMain.on('livecam:pose', (event, pose) => {
    if (!isMainFrame(event) || !pose || typeof pose !== 'object') return;
    try { checkCaller(event); } catch { return; }
    const { x, y, z, yaw, pitch, roll } = pose;
    if (
      typeof x !== 'number' || !Number.isFinite(x) ||
      typeof y !== 'number' || !Number.isFinite(y) ||
      typeof z !== 'number' || !Number.isFinite(z) ||
      typeof yaw !== 'number' || !Number.isFinite(yaw) ||
      typeof pitch !== 'number' || !Number.isFinite(pitch) ||
      (roll !== undefined && !Number.isFinite(roll))
    ) {
      return;
    }
    livecam.sendPose({ x, y, z, yaw, pitch, roll });
  });

  ipcMain.on('livecam:lens', (event, patch) => {
    if (!isMainFrame(event) || !patch || typeof patch !== 'object') return;
    try { checkCaller(event); } catch { return; }
    const clean = {};
    let hasAny = false;
    for (const k of ['zoom', 'aperture', 'exposure']) {
      if (patch[k] === undefined) continue;
      if (typeof patch[k] !== 'number' || !Number.isFinite(patch[k])) return;
      clean[k] = patch[k];
      hasAny = true;
    }
    if (hasAny) livecam.sendLens(clean);
  });

  ipcMain.handle('livecam:setVl2', (event, name, value) => {
    checkCaller(event);
    if (typeof name !== 'string' || !(typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))) {
      return { ok: false, error: 'vl2Unsupported' };
    }
    return livecam.setVl2Setting(name, value);
  });

  ipcMain.handle('livecam:touchFocus', (event, x, y) => {
    checkCaller(event);
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      return { ok: false, error: 'vl2Unsupported' };
    }
    return livecam.touchFocus(x, y);
  });

  // ---- Spout 预览 ----
  ipcMain.handle('livecam:previewStart', (event) => {
    checkCaller(event);
    return livecam.previewStart();
  });

  ipcMain.handle('livecam:previewStop', async (event) => {
    checkCaller(event);
    await livecam.previewStop();
  });

  ipcMain.on('livecam:frameAck', (event, seq) => {
    if (!isMainFrame(event) || typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return;
    try { checkCaller(event); } catch { return; }
    livecam.ackFrame(seq);
  });

  // ---- 拍照与相册追踪 ----
  ipcMain.handle('livecam:capture', (event, opts) => {
    checkCaller(event);
    if (!opts || typeof opts !== 'object' || typeof opts.track !== 'boolean') {
      return { ok: false, error: 'importFailed' };
    }
    return livecam.capture({ track: opts.track });
  });

  ipcMain.handle('livecam:awaitShot', (event, shotId) => {
    checkCaller(event);
    if (typeof shotId !== 'string' || !shotId || shotId.length > 64) {
      return { ok: false, error: 'shotTimeout' };
    }
    return livecam.awaitShot(shotId);
  });

  ipcMain.handle('livecam:vcamStart', (event, opts) => {
    checkCaller(event);
    if (!validOptions(opts)) return { ok: false, error: 'vcamUnavailable' };
    return livecam.vcamStart({ width: opts.width, height: opts.height, fps: opts.fps });
  });
  ipcMain.handle('livecam:vcamStop', (event) => { checkCaller(event); return livecam.vcamStop(); });
  ipcMain.handle('livecam:vcamInstallDriver', (event) => { checkCaller(event); return livecam.vcamInstallDriver(); });
  ipcMain.handle('livecam:vcamUninstallDriver', (event) => { checkCaller(event); return livecam.vcamUninstallDriver(); });
  ipcMain.handle('livecam:vcamRefreshDriver', (event) => { checkCaller(event); return livecam.vcamRefreshDriver(); });
  return livecam;
}

module.exports = { registerLiveCamIpc };
