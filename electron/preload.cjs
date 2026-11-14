/**
 * 预加载：向页面暴露受限的工作目录 API（window.rps）
 * 页面无法直接访问文件系统，只能通过这些方法操作当前工作目录。
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('rps', {
  isDesktop: true,
  getState: () => ipcRenderer.invoke('ws:getState'),
  chooseWorkspace: () => ipcRenderer.invoke('ws:choose'),
  openWorkspace: (dir) => ipcRenderer.invoke('ws:open', dir),
  forgetWorkspace: (dir) => ipcRenderer.invoke('ws:forget', dir),
  scan: () => ipcRenderer.invoke('ws:scan'),
  importDialog: () => ipcRenderer.invoke('ws:importDialog'),
  importPaths: (paths) => ipcRenderer.invoke('ws:importPaths', paths),
  saveSidecar: (rel, text) => ipcRenderer.invoke('ws:saveSidecar', rel, text),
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
  copyImage: (data) => ipcRenderer.invoke('clipboard:writeImage', data),
  openXCompose: () => ipcRenderer.invoke('app:openXCompose'),
  setWindowTheme: (theme) => ipcRenderer.invoke('win:setTheme', theme),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || null;
    } catch {
      return null;
    }
  },
});
