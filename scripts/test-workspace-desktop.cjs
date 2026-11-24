// Real sandboxed preload + main IPC + built React app, with a separate profile.
const electron = require('electron');
const { app, BrowserWindow, ipcMain, protocol } = electron;
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const args = process.argv.slice(process.argv.findIndex(arg => path.resolve(arg) === __filename) + 1).filter(arg => !arg.startsWith('--'));
const root = path.resolve(args[0] || process.env.VRCPA_TEST_WORKSPACE || 'tmp/test-library');
const profile = fs.mkdtempSync(path.resolve('tmp/workspace-desktop-'));
process.env.VRCPA_USER_DATA = profile;
app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({ lastWorkspace: root, recent: [root], vrcWarned: [root.toLowerCase()], settings: {
  language: 'zh', theme: 'dark', openLastWorkspace: true, ambientBackground: false,
  libraryMode: 'standard', autoSaveEnabled: false, saveOnSwitch: false,
} }));
const windows = [], completed = [];
let thumbnailService;
let releaseInitialScan;
const originalHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => originalHandle(channel, channel !== 'ws:scanStream' ? handler : async (...args) => {
  const start = performance.now();
  if (process.env.VRCPA_TEST_SLOW_SCAN && !completed.length) await new Promise(resolve => { releaseInitialScan = resolve; });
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
  if (request === './thumbnails.cjs' && parent?.filename === path.resolve('electron/main.cjs')) {
    const mod = originalLoad.call(this, request, parent, isMain);
    return { ...mod, createThumbnailService: () => thumbnailService = mod.createThumbnailService() };
  }
  return originalLoad.call(this, request, parent, isMain);
};
require(path.resolve(args[1] || 'electron/main.cjs'));
Module._load = originalLoad;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Desktop regression timed out'); app.exit(1); }, 90000);
const thumbRegression = !!process.env.VRCPA_TEST_THUMBNAILS;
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
    if (!thumbRegression) {
      protocol.unhandle('vrcpa');
      protocol.handle('vrcpa', () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="#353942"/></svg>', { headers: { 'Content-Type': 'image/svg+xml', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } }));
    }
    await until('window.__vrcpa && window.__vrcpa.workspace', 'workspace');
    if (process.env.VRCPA_TEST_METADATA_STRESS) {
      await until('window.__vrcpa.photoList.length > 0', 'first discovery batch');
      const delay = require('node:perf_hooks').monitorEventLoopDelay({ resolution: 10 }); delay.enable();
      const start = performance.now();
      for (let i = 0; i < 100; i++) {
        await run(`(() => {const el=document.querySelector('.library-grid-view'); if(el) el.scrollTop=${i / 99}*el.scrollHeight;})()`);
        await pause(20);
      }
      await until('window.__vrcpaBench?.state.total===10000 && window.__vrcpaBench.state.done===10000', 'metadata during scrolling');
      delay.disable();
      const p95 = delay.percentile(95) / 1e6;
      assert.ok(p95 < 30, `main event-loop p95 during scrolling was ${p95}ms`);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ ok: true, scrollingMetadata: await run('window.__vrcpaBench.state'),
        mainEventLoopP95Ms: +p95.toFixed(2), observedMs: +(performance.now() - start).toFixed(1), errors }, null, 2));
      clearTimeout(timeout); app.exit(0); return;
    }
    if (process.env.VRCPA_TEST_SLOW_SCAN) {
      await until('document.querySelector(".library-load-status.is-centered [role=progressbar]")', 'centered loading feedback');
      await pause(250);
      const screenshot = path.resolve('tmp/screenshots/workspace-loading/desktop-loading.png');
      fs.mkdirSync(path.dirname(screenshot), { recursive: true });
      fs.writeFileSync(screenshot, (await win.webContents.capturePage()).toPNG());
      assert.ok(await run('!!document.querySelector(".library-load-status.is-centered [role=progressbar]") && window.__vrcpa.photos.length===0'));
      releaseInitialScan();
    }
    const expectedEntries = await run('window.vrcpa.scan()');
    assert.ok(expectedEntries.every(e => Object.keys(e).sort().join() === 'hasSidecar,mtime,name,rel,size'), 'Real IPC discovery entries must not include metadata');
    const expectedIds = expectedEntries.map(e => `${root}|${e.rel}`).sort();
    const passes = Number(process.env.VRCPA_TEST_PASSES) || (thumbRegression ? 1 : 11);
    for (let i = 0; i < passes; i++) {
      if (i >= 8) {
        const navigated = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
        win.webContents.reload(); await navigated;
        await until('window.__vrcpa && window.__vrcpa.workspace', 'workspace after restart');
      } else if (i) {
        await run('[...document.querySelectorAll(".library-actions button")].find(b=>b.textContent.trim()==="刷新").click()');
      }
      await until(`document.querySelector('.library-actions button') && ![...document.querySelectorAll('.library-actions button')].find(b=>b.textContent.trim()==='刷新').disabled`, 'finished UI');
      await pause(180);
      const ids = await run('window.__vrcpa.photos.slice().sort()');
      // Completion flash is replaced with metadata progress while any photo is still pending.
      const feedback = await run('!!document.querySelector(".library-load-status.is-complete, .library-load-status[data-state=meta], .library-load-status[data-state=meta-error]")');
      observations.push({ pass: i, operation: i === 0 || i >= 8 ? 'startup' : 'refresh', backendCount: completed.at(-1)?.loaded, displayedCount: ids.length, samePhotos: JSON.stringify(ids) === JSON.stringify(expectedIds), feedback });
    }
    console.log(JSON.stringify({ expected: expectedIds.length, observations, completed, errors }, null, 2));
    assert.ok(observations.every(o => o.samePhotos), 'Every real IPC scan must deliver the same complete catalog');
    assert.ok(observations.every(o => o.feedback), 'Fast scans must still show brief completion feedback');
    const delivery = await run(`(async () => {
      const start=performance.now(); let firstMs, receiveFirst;
      const first=new Promise(resolve=>receiveFirst=resolve);
      const off=window.vrcpa.onScanProgress(progress=>{
        if(progress.requestId==='delivery-check' && progress.entries.length && firstMs===undefined){
          firstMs=performance.now()-start; receiveFirst();
        }
      });
      try { const result=await window.vrcpa.scanStream('delivery-check'); await first;
        return { firstMs, totalMs:performance.now()-start, loaded:result.loaded };
      } finally { off(); }
    })()`);
    assert.ok(delivery.firstMs < 200, 'first discovery IPC batch should reach the renderer within 200ms');
    console.log(JSON.stringify({ rendererDelivery: delivery }));
    if (thumbRegression) {
      const peakWorkers = () => windows.filter(w => !w.isDestroyed() && w !== win).length;
      let peak = peakWorkers();
      const measure = setInterval(() => { peak = Math.max(peak, peakWorkers()); }, 20);
      const viewportLoaded = `[...document.querySelectorAll('.library-grid-card img')].filter(img => {
        const rect=img.getBoundingClientRect(), view=document.querySelector('.library-grid-view').getBoundingClientRect();
        return rect.bottom>view.top && rect.top<view.bottom;
      }).every(img=>img.complete && img.naturalWidth>0)`;
      const bottomStart = performance.now();
      await run('document.querySelector(".library-grid-view").scrollTop = 1e9');
      await until(`document.querySelector('.library-grid-view').scrollTop > 0 &&
        [...document.querySelectorAll('.library-grid-card')].some(card => card.querySelector('.library-card-title').title === window.__vrcpa.photoList.at(-1).rel)`, 'bottom card');
      await until(viewportLoaded, 'bottom thumbnails');
      const bottomMs = +(performance.now() - bottomStart).toFixed(1);
      assert.ok(bottomMs < 1500, 'current bottom viewport should decode within 1.5s');
      const stressSeconds = Number(process.env.VRCPA_STRESS_SECONDS) || 10;
      const stressStart = performance.now(), memory = [];
      while (performance.now() - stressStart < stressSeconds * 1000) {
        await run(`document.querySelector('.library-grid-view').scrollTop=${Math.random()}*document.querySelector('.library-grid-view').scrollHeight`);
        memory.push(process.memoryUsage()); await pause(50);
      }
      await run('document.querySelector(".library-grid-view").scrollTop=1e9');
      await until(viewportLoaded, 'thumbnails after rapid scrolling');
      await pause(300); clearInterval(measure);
      assert.ok(peak <= 2, 'worker count must remain bounded');
      assert.deepEqual(errors, [], 'rapid scrolling must not log renderer errors');
      assert.equal(thumbnailService.getStats().pending, 0);
      assert.ok(thumbnailService.getStats().cacheBytes <= 32 * 1024 * 1024);
      global.gc?.(); await pause(200);
      console.log(JSON.stringify({ ok: true, bottomMs, stressSeconds, peakWorkers: peak, stats: thumbnailService.getStats(),
        mainMemoryMiB: ['rss', 'heapUsed', 'external', 'arrayBuffers'].map(key => ({ key,
          first: +(memory[0][key]/1024/1024).toFixed(1), halfway: +(memory[Math.floor(memory.length/2)][key]/1024/1024).toFixed(1),
          last: +(memory.at(-1)[key]/1024/1024).toFixed(1), settled: +(process.memoryUsage()[key]/1024/1024).toFixed(1) })), errors }, null, 2));
    }
    if (process.env.VRCPA_TEST_SLOW_SCAN) console.log('Slow-start centered loading feedback verified');
    clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error, JSON.stringify({ observations, completed, errors })); clearTimeout(timeout); app.exit(1); }
});
