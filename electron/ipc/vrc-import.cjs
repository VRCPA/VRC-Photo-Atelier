const fs = require('node:fs');
const { app, BrowserWindow, dialog, shell } = require('electron');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../main.cjs').IpcContext} ctx
 */
function registerVrcImportIpc(ipcMain, ctx) {
  const importSenders = new WeakSet();
  ipcMain.handle('vrcImport:activate', async (e, root) => {
    if (!root || ctx.getWorkspace() !== root) return ctx.getVrcImport().state();
    const sender = e.sender;
    ctx.setVrcImportOwner(sender);
    if (!importSenders.has(sender)) {
      importSenders.add(sender);
      const release = () => {
        if (ctx.getVrcImportOwner() !== sender) return;
        ctx.setVrcImportOwner(null);
        ctx.getVrcImport().detach();
      };
      sender.once('destroyed', release);
      sender.on('render-process-gone', release);
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) release();
      });
    }
    // Tests and new profiles may override userData before the first window opens.
    await fs.promises.mkdir(app.getPath('userData'), { recursive: true });
    return ctx.getVrcImport().activate(root, () => ctx.getWorkspace() === root && ctx.getVrcImportOwner() === sender && !sender.isDestroyed());
  });
  const vrcRequest = handler => async (event, root, ...args) => {
    if (!root || root !== ctx.getWorkspace() || event.sender !== ctx.getVrcImportOwner() || root !== ctx.getVrcImport().state().workspace) {
      return { error: 'workspaceUnavailable' };
    }
    try {
      return await handler(event, root, ...args);
    } catch (error) {
      if (!error.importCode) console.error('VRChat import request failed', error);
      return { error: error.importCode ?? 'io' };
    }
  };
  ipcMain.handle('vrcImport:detect', vrcRequest((_e, root) => ctx.getVrcImport().offer(root, undefined, true)));
  ipcMain.handle('vrcImport:choose', vrcRequest(async (e, root) => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: ctx.tr('vrcImportChoose'),
      defaultPath: ctx.getVrcImport().getSource(root) || app.getPath('pictures'),
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return {};
    if (ctx.getWorkspace() !== root || e.sender !== ctx.getVrcImportOwner()) return { error: 'workspaceUnavailable' };
    return ctx.getVrcImport().offer(root, result.filePaths[0], false);
  }));
  ipcMain.handle('vrcImport:reveal', vrcRequest(async (_e, root, token) => {
    const source = ctx.getVrcImport().getSource(root, token);
    if (!source || !(await ctx.isDirAsync(source)) || await shell.openPath(source)) return { error: 'sourceUnavailable' };
    return {};
  }));
  ipcMain.handle('vrcImport:configure', vrcRequest(async (_e, root, settings) => ({ state: await ctx.getVrcImport().configure(root, settings) })));
  ipcMain.handle('vrcImport:sync', vrcRequest((_e, root) => ({ state: ctx.getVrcImport().sync(root) })));
}

module.exports = { registerVrcImportIpc };
