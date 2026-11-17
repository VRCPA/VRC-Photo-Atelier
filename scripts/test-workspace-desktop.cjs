// Real sandboxed preload + main IPC + built React app, with a separate profile.
const electron = require('electron');
const { app, BrowserWindow, ipcMain, protocol } = electron;
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const root = path.resolve(process.argv[2] || 'I:/Coding/testfolder/VRChat');
const profile = fs.mkdtempSync(path.resolve('tmp/workspace-desktop-'));
process.env.RPS_USER_DATA = profile;
app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'rps-config.json'), JSON.stringify({ lastWorkspace: root, recent: [root], vrcWarned: [root.toLowerCase()], settings: {
  language: 'zh', theme: 'dark', openLastWorkspace: true, ambientBackground: false,
  libraryMode: 'standard', autoSaveEnabled: false, saveOnSwitch: false,
} }));
const windows = [], completed = [];
let releaseInitialScan;
const originalHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => originalHandle(channel, channel !== 'ws:scanStream' ? handler : async (...args) => {
  const start = performance.now();
  if (process.env.RPS_TEST_SLOW_SCAN && !completed.length) await new Promise(resolve => { releaseInitialScan = resolve; });
  const result = await handler(...args);
  completed.push({ ...result, ms: +(performance.now() - start).toFixed(1) });
  return result;
});
class HiddenWindow extends BrowserWindow {
  constructor(options) {
    super({ ...options, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
    this.show = () => {}; this.maximize = () => {};
    windows.push(this);
  }
}
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'electron') return { ...electron, BrowserWindow: HiddenWindow };
  return originalLoad.call(this, request, parent, isMain);
};
require(path.resolve(process.argv[3] || 'electron/main.cjs'));
Module._load = originalLoad;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Desktop regression timed out'); app.exit(1); }, 90000);
app.whenReady().then(async () => {
  const win = windows[0], observations = [], errors = [];
  win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  const run = script => win.webContents.executeJavaScript(script);
  const until = async (script, label) => {
    for (let i = 0; i < 500; i++) { if (await run(`!!(${script})`).catch(() => false)) return; await pause(20); }
    throw new Error('Timeout: ' + label + '\n' + errors.join('\n'));
  };
  try {
    // Images are irrelevant to IPC delivery; keep thumbnail decodes out of timing.
    protocol.unhandle('rps');
    protocol.handle('rps', () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="#353942"/></svg>', { headers: { 'Content-Type': 'image/svg+xml', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } }));
    await until('window.__rps && window.__rps.workspace', 'workspace');
    if (process.env.RPS_TEST_SLOW_SCAN) {
      await until('document.querySelector(".library-load-status.is-centered [role=progressbar]")', 'centered loading feedback');
      await pause(250);
      const screenshot = path.resolve('task/screenshots/workspace-loading/desktop-loading.png');
      fs.mkdirSync(path.dirname(screenshot), { recursive: true });
      fs.writeFileSync(screenshot, (await win.webContents.capturePage()).toPNG());
      assert.ok(await run('!!document.querySelector(".library-load-status.is-centered [role=progressbar]") && window.__rps.photos.length===0'));
      releaseInitialScan();
    }
    const expectedEntries = await run('window.rps.scan()');
    const expectedIds = expectedEntries.map(e => `${root}|${e.rel}`).sort();
    for (let i = 0; i < 11; i++) {
      if (i >= 8) {
        const navigated = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
        win.webContents.reload(); await navigated;
        await until('window.__rps && window.__rps.workspace', 'workspace after restart');
      } else if (i) {
        await run('[...document.querySelectorAll(".library-actions button")].find(b=>b.textContent.trim()==="刷新").click()');
      }
      await until(`document.querySelector('.library-actions button') && ![...document.querySelectorAll('.library-actions button')].find(b=>b.textContent.trim()==='刷新').disabled`, 'finished UI');
      await pause(180);
      const ids = await run('window.__rps.photos.slice().sort()');
      const feedback = await run('!!document.querySelector(".library-load-status.is-complete")');
      observations.push({ pass: i, operation: i === 0 || i >= 8 ? 'startup' : 'refresh', backendCount: completed.at(-1)?.loaded, displayedCount: ids.length, samePhotos: JSON.stringify(ids) === JSON.stringify(expectedIds), feedback });
    }
    console.log(JSON.stringify({ expected: expectedIds.length, observations, completed, errors }, null, 2));
    assert.ok(observations.every(o => o.samePhotos), 'Every real IPC scan must deliver the same complete catalog');
    assert.ok(observations.every(o => o.feedback), 'Fast scans must still show brief completion feedback');
    if (process.env.RPS_TEST_SLOW_SCAN) console.log('Slow-start centered loading feedback verified');
    clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error, JSON.stringify({ observations, completed, errors })); clearTimeout(timeout); app.exit(1); }
});
