const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, clipboard, dialog, nativeImage, shell } = require('electron');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../main.cjs').IpcContext} ctx
 */
function registerAppIpc(ipcMain, ctx) {
  /** fs.existsSync 的异步版：任何 stat 失败都视为不存在 */
  const pathExists = (p) => fs.promises.stat(p).then(() => true, () => false);

  // Enumerate installed font family names only; no caller-provided shell commands or paths.
  let fontListPromise;
  ipcMain.handle('fonts:list', () => {
    if (process.platform !== 'win32') return [];
    if (!fontListPromise) fontListPromise = new Promise((resolve, reject) => {
      const { execFile } = require('node:child_process');
      const script = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Drawing; $fontSet = New-Object System.Drawing.Text.InstalledFontCollection; try { @($fontSet.Families | ForEach-Object { $_.Name } | Sort-Object -Unique) | ConvertTo-Json -Compress } finally { $fontSet.Dispose() }";
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
          if (err) { reject(err); return; }
          try { const names = JSON.parse(stdout.replace(/^\uFEFF/, '')); resolve((Array.isArray(names) ? names : [names]).filter(v => typeof v === 'string')); }
          catch (e) { reject(e); }
        });
    }).catch(e => { fontListPromise = null; throw e; });
    return fontListPromise;
  });

  ipcMain.handle('ui:unsaved', async (e, count) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [ctx.tr('save'), ctx.tr('dontSave'), ctx.tr('cancel')],
      defaultId: 0,
      cancelId: 2,
      title: ctx.getAppName(),
      message: ctx.tr('unsaved', { n: count }),
      detail: ctx.tr('unsavedDetail'),
    });
    return ['save', 'discard', 'cancel'][r.response];
  });

  ipcMain.handle('dialog:chooseDir', async (e, defaultPath) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: ctx.tr('chooseDir'),
      defaultPath: typeof defaultPath === 'string' && (await ctx.isDirAsync(defaultPath)) ? defaultPath : ctx.getWorkspace() || app.getPath('pictures'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  /* ---------- 导出写入（位置 / 子文件夹 / 重名策略由设置决定） ---------- */

  ipcMain.handle('export:write', async (e, req) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!req || typeof req !== 'object') throw new Error(ctx.tr('badData'));
    const raw = req.data;
    if (!(raw instanceof ArrayBuffer) && !ArrayBuffer.isView(raw)) throw new Error(ctx.tr('badData'));
    const buf = Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    const ext = path.extname(String(req.name || '')).toLowerCase();
    if (!['.jpg', '.png', '.webp'].includes(ext) && !(['.rpscomic', '.cube'].includes(ext) && req.location === 'ask')) throw new Error(ctx.tr('badData'));
    let name = ctx.safeName(req.name, `export${ext}`);
    if (path.extname(name).toLowerCase() !== ext) name += ext;

    const finish = async (dest) => {
      const tmp = dest + '.tmp';
      await fs.promises.writeFile(tmp, buf);
      await fs.promises.rename(tmp, dest);
      if (req.reveal) shell.showItemInFolder(dest);
      return { status: 'written', path: dest, name: path.basename(dest) };
    };

    if (req.location === 'ask') {
      let base = ctx.getWorkspace() ? path.join(ctx.getWorkspace(), ctx.exportSubfolder()) : app.getPath('pictures');
      if (!(await ctx.isDirAsync(base))) base = ctx.getWorkspace() || app.getPath('pictures');
      const r = await dialog.showSaveDialog(win, {
        title: ctx.tr('exportTitle'),
        defaultPath: path.join(base, name),
        filters: [{ name: ext.slice(1).toUpperCase(), extensions: [ext.slice(1)] }],
      });
      if (r.canceled || !r.filePath) return { status: 'canceled' };
      // 覆盖确认已由系统“另存为”对话框完成
      await fs.promises.mkdir(path.dirname(r.filePath), { recursive: true });
      return finish(r.filePath);
    }

    let dir;
    if (req.location === 'custom') {
      if (typeof req.customDir !== 'string' || !req.customDir || !path.isAbsolute(req.customDir)) throw new Error(ctx.tr('noDir'));
      dir = path.resolve(req.customDir);
      if (req.useSubfolder && req.subfolder) dir = path.join(dir, ctx.safeName(req.subfolder, 'Export'));
    } else {
      if (!ctx.getWorkspace()) throw new Error(ctx.tr('noWs'));
      dir = req.useSubfolder ? path.join(ctx.getWorkspace(), ctx.safeName(req.subfolder, 'Export')) : ctx.getWorkspace();
    }
    await fs.promises.mkdir(dir, { recursive: true });

    let dest = path.join(dir, name);
    if (await pathExists(dest)) {
      let policy = req.conflict;
      if (policy === 'ask') {
        const r = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: [ctx.tr('rename'), ctx.tr('overwrite'), ctx.tr('skip')],
          defaultId: 0,
          cancelId: 2,
          title: ctx.getAppName(),
          message: ctx.tr('exists', { name }),
          detail: ctx.tr('existsDetail', { dir }),
        });
        policy = ['rename', 'overwrite', 'skip'][r.response];
      }
      if (policy === 'skip') return { status: 'skipped', name };
      if (policy !== 'overwrite') {
        const base = path.basename(name, ext);
        for (let i = 1; await pathExists(dest); i++) dest = path.join(dir, `${base}-${i}${ext}`);
      }
    }
    return finish(dest);
  });

  /* ---------- 发帖辅助 ---------- */

  // 把导出的图片放进剪贴板，可直接粘贴到 X 的发帖框
  ipcMain.handle('clipboard:writeImage', (_e, data) => {
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return false;
    const buf = Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
    if (buf.length > 64 * 1024 * 1024) return false;
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  });

  // 只打开固定的 X 发帖页面
  // 页面切换明暗主题时，同步标题栏按钮的颜色
  ipcMain.handle('win:setTheme', (e, theme) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || process.platform === 'darwin') return;
    try {
      win.setTitleBarOverlay(ctx.titleBarOverlay(theme === 'light' ? 'light' : 'dark'));
    } catch {
      /* 旧系统不支持时忽略 */
    }
  });

  ipcMain.handle('app:openXCompose', () => shell.openExternal('https://x.com/compose/post'));
  ipcMain.handle('app:checkUpdate', () => ctx.getUpdateChecker().check());

  ipcMain.handle('app:cancelClose', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) win.__pendingClose = 0;
  });

  ipcMain.handle('app:confirmClose', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) {
      win.__allowClose = true;
      win.close();
    }
  });
}

module.exports = { registerAppIpc };
