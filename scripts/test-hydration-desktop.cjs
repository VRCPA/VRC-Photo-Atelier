const electron = require('electron');
const { app, BrowserWindow, ipcMain, nativeImage, protocol } = electron;
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict');
const root = fs.mkdtempSync(path.resolve('tmp/hydration-library-'));
const profile = fs.mkdtempSync(path.resolve('tmp/hydration-profile-'));
process.env.RPS_USER_DATA = profile; app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'rps-config.json'), JSON.stringify({ lastWorkspace: root, recent: [root], settings: {
  language: 'zh', theme: 'dark', openLastWorkspace: true, libraryMode: 'standard', ambientBackground: false, autoSaveEnabled: false, saveOnSwitch: false,
} }));
const png = nativeImage.createFromBitmap(Buffer.alloc(360 * 240 * 4, 150), { width: 360, height: 240 }).toPNG();
const overlay = png.toString('base64');
const sc = { app: 'Rom Photo Studio', version: 1, file: 'test.png', rating: 3, flag: 'picked', colorLabel: 'blue', tags: ['fixture'],
  tagDefs: [{ id: 'fixture', name: 'Fixture', color: 'blue' }], width: 360, height: 240,
  params: { exposure: 1.25, overlays: [{ id: 'layer', kind: 'image', name: 'PNG', src: 'asset:png-1' }] },
  history: [{ id: 'init', params: {} }, { id: 'edit-1', params: { exposure: .5 } }, { id: 'edit-2', params: { exposure: 1.25 } }],
  historyIndex: 2, snapshots: [{ id: 'snap', name: 'Saved', params: { exposure: .75 } }], overlayAssets: { 'png-1': 'data:image/png;base64,' + overlay } };
for (let i = 0; i < 20; i++) {
  const name = String(i).padStart(2, '0') + '.png';
  fs.writeFileSync(path.join(root, name), png);
  const sidecar = i === 17 ? { ...sc, params: { ...sc.params, crop: { w: .5 } } } : sc;
  fs.writeFileSync(path.join(root, name + '.rps'), i === 19 ? '{broken' : JSON.stringify(sidecar));
}
const windows = [], reads = new Map(), replies = new Map();
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, async (event, ...args) => {
  if (channel === 'ws:readSidecar') reads.set(args[0], (reads.get(args[0]) ?? 0) + 1);
  if (channel === 'mcp:reply' && replies.has(args[0]?.id)) { const resolve = replies.get(args[0].id); replies.delete(args[0].id); resolve(args[0]); return; }
  return handler(event, ...args);
});
class HiddenWindow extends BrowserWindow {
  constructor(options) { super({ ...options, show: false, webPreferences: { ...options.webPreferences, offscreen: true } }); this.show = () => {}; this.maximize = () => {}; windows.push(this); }
}
const load = Module._load;
Module._load = function(request, parent, isMain) { return request === 'electron' ? { ...electron, BrowserWindow: HiddenWindow } : load.call(this, request, parent, isMain); };
require(path.resolve('electron/main.cjs')); Module._load = load;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Hydration desktop timeout'); app.exit(1); }, 90000);
app.whenReady().then(async () => {
  const win = windows[0], run = code => win.webContents.executeJavaScript(code), errors = [];
  const until = async (code, label) => { for (let i = 0; i < 500; i++) { if (await run(`!!(${code})`).catch(() => false)) return; await pause(20); } throw new Error('Timeout: ' + label + '\n' + errors.join('\n')); };
  win.webContents.on('console-message', details => { if (details.level === 'error' && !/Failed to load resource/.test(details.message)) errors.push(details.message); });
  const tool = (name, args = {}) => { const id = 'hydration-test-' + Math.random(); return new Promise(resolve => { replies.set(id, resolve); win.webContents.send('mcp:call', { id, name, args }); }); };
  try {
    protocol.unhandle('rps'); protocol.handle('rps', () => new Response(png, { headers: { 'Content-Type': 'image/png' } }));
    await until('window.__rps?.photoList.length===20 && window.__rpsBench?.state.done===20', 'all metadata');
    await until('window.__rps.photoList[0].sidecarState==="full"', 'selected photo full history');
    assert.equal(await run('window.__rps.photoList[0].steps'), 3);
    assert.equal(await run('window.__rps.photoList[0].snapshots'), 1);
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='12.png').rating"), 3);
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='12.png').sidecarState"), 'summary');
    const target = await run("window.__rps.photoList.find(p=>p.rel==='12.png').id");
    await run(`window.__rps.updatePhotoMeta(${JSON.stringify(target)},{rating:5})`); await pause(30);
    assert.equal(await run(`window.__rps.savePhotos([${JSON.stringify(target)}])`), 1);
    const saved = JSON.parse(fs.readFileSync(path.join(root, '12.png.rps'), 'utf8'));
    assert.equal(saved.rating, 5); assert.equal(saved.history.length, 3); assert.equal(saved.snapshots.length, 1);
    assert.equal(saved.overlayAssets['png-1'], sc.overlayAssets['png-1']);
    await run(`Promise.all([window.rps.saveSidecar('13.png',${JSON.stringify(JSON.stringify({ ...sc, rating: 1 }))}),window.rps.saveSidecar('13.png',${JSON.stringify(JSON.stringify({ ...sc, rating: 2 }))})])`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, '13.png.rps'), 'utf8')).rating, 2, 'overlapping saves serialize in request order');
    const marked = await tool('set_photo_marks', { photo_id: '10.png', rating: 4 });
    assert.equal(marked.error, undefined);
    await until(`window.__rps.photoList.find(p=>p.rel==='10.png').rating===4 && window.__rps.photoList.find(p=>p.rel==='10.png').sidecarState==="full"`, 'MCP marks hydrated target');
    const target10 = await run("window.__rps.photoList.find(p=>p.rel==='10.png').id"); await run(`window.__rps.selectPhoto(${JSON.stringify(target10)})`); await pause(30);
    const result = await tool('save_photo'); assert.equal(result.error, undefined);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, '10.png.rps'), 'utf8')).history.length, 3);
    await run('Promise.all(window.__rps.photoList.filter(p=>p.rel!=="19.png").flatMap(p=>[window.__rps.ensureHydrated(p.id),window.__rps.ensureHydrated(p.id)]))');
    for (const [rel, count] of reads) if (rel !== '19.png') assert.equal(count, 1, 'duplicate read for ' + rel);
    const brokenId = await run("window.__rps.photoList.find(p=>p.rel==='19.png').id");
    await run(`window.__rps.selectPhoto(${JSON.stringify(brokenId)})`); await pause(100);
    for (let i = 0; i < 2; i++) assert.equal(await run(`window.__rps.savePhotos([${JSON.stringify(brokenId)}])`), 0);
    assert.equal(fs.readFileSync(path.join(root, '19.png.rps'), 'utf8'), '{broken');
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='19.png').sidecarState"), 'summary');
    await run('window.__rps.setMode("develop")');
    await until('document.querySelector(".library-load-status[data-state=error]")', 'corrupt history retry state in editor');
    const badPath = await run('window.rps.readSidecar("../escape.png").then(()=>false,()=>true)'); assert.ok(badPath);
    const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve)); win.webContents.reload(); await reloaded;
    await until('window.__rpsBench?.state.total===20 && window.__rpsBench.state.done===20', 'metadata after restart');
    await run(`window.__rps.ensureHydrated(${JSON.stringify(target)})`);
    await until(`window.__rps.photoList.find(p=>p.rel==='12.png')?.sidecarState==='full'`, 'saved full history after restart');
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='12.png').rating"), 5);
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='12.png').steps"), 3);
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='12.png').snapshots"), 1);
    assert.equal(await run("window.__rps.photoList.find(p=>p.rel==='17.png').sidecarState"), 'summary');
    const comic = await tool('comic_create_project', { template_id: 'collage-slash-2' });
    assert.equal(comic.error, undefined);
    const linked = await tool('comic_set_panel_image', { panel_id: 'p1', photo_id: '17.png' });
    assert.equal(linked.error, undefined);
    assert.equal(JSON.parse(linked.result.content[0].text).project.panels[0].image.natural_width, 180);
    const preview = await tool('comic_get_preview', { max_size: 512 });
    assert.equal(preview.error, undefined);
    assert.equal(JSON.parse(preview.result.content[0].text).missing_images, 0);
    console.log(JSON.stringify({ ok: true, photos: 20, reads: Object.fromEntries(reads), metadataErrors: await run('window.__rpsBench.state.errors'),
      checks: ['Real summary and selected full history', 'Unopened rating save preserves history/snapshots/PNG assets', 'Real MCP hydrates and saves',
        'Concurrent reads coalesce', 'Corrupt sidecar never overwritten', 'Sidecar path escape rejected', 'Reload restores saved rating, full history and snapshots',
        'Comic links render the saved crop and overlays of an unopened photo'], errors }, null, 2));
    assert.deepEqual(errors, []); clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
});
