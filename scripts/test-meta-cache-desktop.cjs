// Real preload/IPC and production React app, reusing the worker-test cache.
const electron = require('electron'), { app, BrowserWindow, ipcMain, protocol } = electron;
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict');
const fixture = JSON.parse(fs.readFileSync('tmp/meta-cache-fixture.json', 'utf8'));
const { root, profile } = fixture;
process.env.VRCPA_USER_DATA = profile; app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({ lastWorkspace: root, recent: [root], settings: {
  language: 'zh', theme: 'dark', openLastWorkspace: true, libraryMode: 'standard', ambientBackground: false, autoSaveEnabled: false, saveOnSwitch: false,
} }));
const windows = [], errors = []; let indexer;
const phases = {};
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, channel !== 'ws:scanStream' ? handler : async (event, ...args) => {
  phases.start = performance.now();
  const send = event.sender.send.bind(event.sender);
  event.sender.send = (name, ...values) => { if(name==='ws:cachedEntries') phases.sendMs=performance.now()-phases.start; return send(name,...values); };
  await event.sender.executeJavaScript(`(() => {
    window.__cacheTiming={start:performance.now()};
    window.vrcpa.onCachedEntries(batch=>{window.__cacheTiming.arrivalMs=performance.now()-window.__cacheTiming.start});
    window.vrcpa.onScanProgress(batch=>{window.__cacheTiming.discoveryMs=performance.now()-window.__cacheTiming.start});
    const tick=()=>{const state=window.__vrcpaBench?.state;
      if(state?.total===10000 && state.done===10000 && document.querySelector('.library-grid-card')) {
        window.__cacheTiming.readyMs=performance.now()-window.__cacheTiming.start;
        window.__cacheTiming.rated=window.__vrcpa.photoList.filter(p=>p.rating>0).length;
      } else requestAnimationFrame(tick);
    }; requestAnimationFrame(tick);
  })()`);
  return handler(event, ...args);
});
class HiddenWindow extends BrowserWindow {
  constructor(options) { super({ ...options, show: false, width: 1440, height: 940, webPreferences: { ...options.webPreferences, offscreen: true } });
    this.show = () => {}; this.maximize = () => {}; windows.push(this); }
}
const load = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'electron') return { ...electron, BrowserWindow: HiddenWindow };
  if (request === './indexer/index.cjs' && parent?.filename === path.resolve('electron/main.cjs')) {
    const mod = load.call(this, request, parent, isMain);
    return { ...mod, createIndexer: options => {
      indexer = mod.createIndexer(options);
      const cached = indexer.loadCache;
      indexer.loadCache = async (...args) => { const start=performance.now(); const result=await cached(...args); phases.workerMs=performance.now()-start; return result; };
      return indexer;
    } };
  }
  return load.call(this, request, parent, isMain);
};
require(path.resolve('electron/main.cjs')); Module._load = load;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Cache desktop timeout'); app.exit(1); }, 60000);
app.whenReady().then(async () => {
  const win = windows[0];
  if(process.env.VRCPA_CACHE_PROFILE) {win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Profiler.enable');await win.webContents.debugger.sendCommand('Profiler.start');}
  win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  // Keep thumbnail decoding independent from metadata-cache timings.
  protocol.unhandle('vrcpa'); protocol.handle('vrcpa', () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"/>',
    { headers: { 'Content-Type': 'image/svg+xml', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } }));
  const run = script => win.webContents.executeJavaScript(script);
  const until = async (code, label) => { for (let i = 0; i < 600; i++) {
    if (await run(`!!(${code})`).catch(() => false)) return; await pause(10);
  } throw new Error('Timeout: ' + label + '\n' + errors.join('\n')); };
  // Undo the file-level fixture mutation if the run fails part-way, so one failure cannot poison later runs.
  let restoreFixtureFiles = () => {};
  try {
    await until('window.__cacheTiming?.readyMs', '10000 cached cards');
    if (process.env.VRCPA_CACHE_RESTART || process.argv.includes('--restart')) {
      const { sidecarExt } = require('../electron/brand.json');
      const expected = fixture.expected ?? fs.readdirSync(root).filter(name=>name.endsWith(sidecarExt)).map(name=>({rel:name.slice(0,-sidecarExt.length),rating:JSON.parse(fs.readFileSync(path.join(root,name),'utf8')).rating})).find(saved=>saved.rating===2);
      assert.ok(expected,'A real saved rating fixture exists');
      const restored = await run(`window.__vrcpa.photoList.find(p=>p.rel===${JSON.stringify(expected.rel)})`);
      assert.equal(restored.rating,2); assert.equal(restored.metaStatus,'ready'); assert.equal(restored.sidecarState,'summary');
      const result={ok:true,freshApplicationRestart:true,rel:restored.rel,rating:restored.rating,sidecarState:restored.sidecarState};
      fs.mkdirSync('tmp/bench/meta-cache', { recursive: true }); fs.writeFileSync('tmp/bench/meta-cache/restart.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
      app.once('will-quit',()=>console.log(JSON.stringify({normalShutdownFlushed:true})));
      clearTimeout(timeout); await run('window.vrcpa.confirmClose()').catch(()=>{}); return;
    }
    const timing = await run('window.__cacheTiming');
    console.log(JSON.stringify({stage:'grid',timing,phases,stats:await indexer.cacheStats(root)}));
    if(process.env.VRCPA_CACHE_PROFILE) {const {profile:cpu}=await win.webContents.debugger.sendCommand('Profiler.stop');fs.writeFileSync('tmp/meta-cache-cpu.json',JSON.stringify(cpu));console.log(JSON.stringify(cpu.nodes.filter(n=>n.hitCount).sort((a,b)=>b.hitCount-a.hitCount).slice(0,20).map(n=>({hits:n.hitCount,...n.callFrame}))));}
    if(!process.env.VRCPA_CACHE_PROFILE) assert.ok(timing.readyMs < 300, `cached grid ${timing.readyMs}ms`); assert.equal(timing.rated, 10);
    const screenshots = path.resolve('tmp/screenshots/meta-cache'); fs.mkdirSync(screenshots, { recursive: true });
    fs.writeFileSync(path.join(screenshots, 'cached-dark.png'), (await win.webContents.capturePage()).toPNG());
    await run('window.__vrcpa.updateSettings({theme:"light"})'); await pause(100);
    fs.writeFileSync(path.join(screenshots, 'cached-light.png'), (await win.webContents.capturePage()).toPNG());
    await until('!document.querySelector(".library-load-status[data-state=loading]")', 'discovery complete');
    await pause(3200); const stats = await indexer.cacheStats(root); assert.equal(stats.reads, 0);
    await run('document.querySelector(".library-grid-view").scrollTop=120000'); await pause(150);
    const anchor = await run(`(() => {const view=document.querySelector('.library-grid-view'),top=view.getBoundingClientRect().top;
      const card=[...view.querySelectorAll('.library-grid-card')].find(el=>el.parentElement.getBoundingClientRect().bottom>top);
      window.__cacheAnchor=card;return {rel:card.querySelector('.library-card-title').title,top:card.parentElement.getBoundingClientRect().top};})()`);
    const removed = (await run('window.__vrcpa.photoList.slice(20,24).map(p=>p.rel)')).map(rel=>({rel,bytes:fs.readFileSync(path.join(root,rel)),stat:fs.statSync(path.join(root,rel))}));
    const added = Array.from({length:3},(_,i)=>`000-cache-new-${i}.png`);
    restoreFixtureFiles = () => {
      for(const file of removed) { const abs=path.join(root,file.rel); fs.writeFileSync(abs,file.bytes); fs.utimesSync(abs,file.stat.atime,file.stat.mtime); }
      for(const rel of added) fs.rmSync(path.join(root,rel),{force:true});
    };
    for(const file of removed) fs.unlinkSync(path.join(root,file.rel));
    for(const rel of added) fs.writeFileSync(path.join(root,rel),removed[0].bytes);
    await run('[...document.querySelectorAll(".library-actions button")].find(b=>b.textContent.trim()==="刷新").click()');
    await until('window.__vrcpa.photoList.length===9999 && !document.querySelector(".library-load-status[data-state=loading]")','prediction reconciliation');
    await pause(150);
    const reconciled = await run(`({rels:window.__vrcpa.photoList.map(p=>p.rel),
      anchorTop:[...document.querySelectorAll('.library-card-title')].find(el=>el.title===${JSON.stringify(anchor.rel)})?.closest('.library-grid-card').parentElement.getBoundingClientRect().top,
      scrollTop:document.querySelector('.library-grid-view').scrollTop,titles:[...document.querySelectorAll('.library-card-title')].map(el=>el.title)})`);
    console.log(JSON.stringify({stage:'anchor',anchor,after:{...reconciled,rels:undefined}}));
    for(const file of removed) assert.ok(!reconciled.rels.includes(file.rel));
    for(const rel of added) assert.ok(reconciled.rels.includes(rel));
    assert.ok(reconciled.anchorTop!==undefined); assert.ok(Math.abs(reconciled.anchorTop-anchor.top)<=1,`anchor moved ${reconciled.anchorTop-anchor.top}px`);
    // Save a previously unopened summary through the real safe hydration path.
    const target = await run('window.__vrcpa.photoList.find(p=>p.sidecarState==="summary" && p.rel!==window.__vrcpa.photoList[0].rel)');
    await run(`window.__vrcpa.updatePhotoMeta(${JSON.stringify(target.id)},{rating:2})`);
    await run(`window.__vrcpa.savePhotos([${JSON.stringify(target.id)}])`);
    // Restore the private fixture for repeatable cache-performance runs.
    restoreFixtureFiles(); restoreFixtureFiles = () => {};
    const restoreEntries=removed.map(file=>{const stat=fs.statSync(path.join(root,file.rel));return {rel:file.rel,name:path.basename(file.rel),size:stat.size,mtime:stat.mtimeMs,hasSidecar:false}});
    indexer.start('test-fixture-restore',root,restoreEntries);
    for(const rel of added) await indexer.remove(root,rel);
    for(let i=0;i<200 && indexer.getStats().done!==4;i++) await pause(10);
    assert.equal(indexer.getStats().done,4);
    await indexer.dispose();
    const { createMetaCache } = require('../electron/indexer/meta-cache.cjs');
    assert.equal((await createMetaCache(fixture.directory).load(root)).records.get(target.rel).sidecar.rating, 2);
    fs.writeFileSync('tmp/meta-cache-fixture.json',JSON.stringify({...fixture,expected:{rel:target.rel,rating:2}}));
    assert.deepEqual(errors, []);
    const result = { ok: true, gridAndFilterDataMs: timing.readyMs, ratedCards: timing.rated, stats,
      predictionAnchorErrorPx:reconciled.anchorTop-anchor.top,
      checks: ['Ready predictions before discovery completes', 'Real discovery removes 4 predictions and adds 3 cards', 'Photo scroll anchor retained', 'Real save updates persistent summary', 'Dark/light screenshots'], errors };
    fs.mkdirSync('tmp/bench/meta-cache', { recursive: true }); fs.writeFileSync('tmp/bench/meta-cache/desktop.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2));
    clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); try { restoreFixtureFiles(); } catch (e) { console.error(e); } clearTimeout(timeout); app.exit(1); }
});
