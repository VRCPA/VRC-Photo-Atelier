const electron = require('electron');
const { app, BrowserWindow, dialog, ipcMain, nativeImage, protocol } = electron;
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict');
const root = fs.mkdtempSync(path.resolve('tmp/hydration-library-'));
const profile = fs.mkdtempSync(path.resolve('tmp/hydration-profile-'));
process.env.VRCPA_USER_DATA = profile; app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({ lastWorkspace: root, recent: [root], settings: {
  // This established-user fixture deliberately switches workspaces later in the test.
  // The onboarding regression separately covers legacy auto-restore with the flag absent.
  language: 'zh', theme: 'dark', openLastWorkspace: true, workspaceOnboardingSeen: true, libraryMode: 'standard', ambientBackground: false, autoSaveEnabled: false, saveOnSwitch: false,
} }));
const png = nativeImage.createFromBitmap(Buffer.alloc(360 * 240 * 4, 150), { width: 360, height: 240 }).toPNG();
const overlay = png.toString('base64');
const sc = { app: 'VRC Photo Atelier', version: 1, file: 'test.png', rating: 3, flag: 'picked', colorLabel: 'blue', tags: ['fixture'],
  tagDefs: [{ id: 'fixture', name: 'Fixture', color: 'blue' }], width: 360, height: 240,
  params: { exposure: 1.25, overlays: [{ id: 'layer', kind: 'image', name: 'PNG', src: 'asset:png-1' }] },
  history: [{ id: 'init', params: {} }, { id: 'edit-1', params: { exposure: .5 } }, { id: 'edit-2', params: { exposure: 1.25 } }],
  historyIndex: 2, snapshots: [{ id: 'snap', name: 'Saved', params: { exposure: .75 } }], overlayAssets: { 'png-1': 'data:image/png;base64,' + overlay } };
for (let i = 0; i < 20; i++) {
  const name = String(i).padStart(2, '0') + '.png';
  fs.writeFileSync(path.join(root, name), png);
  const sidecar = i === 17 ? { ...sc, params: { ...sc.params, crop: { w: .5 } } } : sc;
  fs.writeFileSync(path.join(root, name + '.vrcpa'), i === 19 ? '{broken' : JSON.stringify(sidecar));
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
    protocol.unhandle('vrcpa'); protocol.handle('vrcpa', () => new Response(png, { headers: { 'Content-Type': 'image/png' } }));
    await until('window.__vrcpa?.photoList.length===20 && window.__vrcpaBench?.state.done===20', 'all metadata');
    await until('window.__vrcpa.photoList[0].sidecarState==="full"', 'selected photo full history');
    assert.equal(await run('window.__vrcpa.photoList[0].steps'), 3);
    assert.equal(await run('window.__vrcpa.photoList[0].snapshots'), 1);
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='12.png').rating"), 3);
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='12.png').sidecarState"), 'summary');
    const target = await run("window.__vrcpa.photoList.find(p=>p.rel==='12.png').id");
    await run(`window.__vrcpa.updatePhotoMeta(${JSON.stringify(target)},{rating:5})`); await pause(30);
    assert.equal(await run(`window.__vrcpa.savePhotos([${JSON.stringify(target)}])`), 1);
    const saved = JSON.parse(fs.readFileSync(path.join(root, '12.png.vrcpa'), 'utf8'));
    assert.equal(saved.rating, 5); assert.equal(saved.history.length, 3); assert.equal(saved.snapshots.length, 1);
    assert.equal(saved.overlayAssets['png-1'], sc.overlayAssets['png-1']);
    await run(`Promise.all([window.vrcpa.saveSidecar('13.png',${JSON.stringify(JSON.stringify({ ...sc, rating: 1 }))}),window.vrcpa.saveSidecar('13.png',${JSON.stringify(JSON.stringify({ ...sc, rating: 2 }))})])`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, '13.png.vrcpa'), 'utf8')).rating, 2, 'overlapping saves serialize in request order');
    const marked = await tool('set_photo_marks', { photo_id: '10.png', rating: 4 });
    assert.equal(marked.error, undefined);
    await until(`window.__vrcpa.photoList.find(p=>p.rel==='10.png').rating===4 && window.__vrcpa.photoList.find(p=>p.rel==='10.png').sidecarState==="full"`, 'MCP marks hydrated target');
    const target10 = await run("window.__vrcpa.photoList.find(p=>p.rel==='10.png').id"); await run(`window.__vrcpa.selectPhoto(${JSON.stringify(target10)})`); await pause(30);
    const result = await tool('save_photo'); assert.equal(result.error, undefined);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, '10.png.vrcpa'), 'utf8')).history.length, 3);
    await run('Promise.all(window.__vrcpa.photoList.filter(p=>p.rel!=="19.png").flatMap(p=>[window.__vrcpa.ensureHydrated(p.id),window.__vrcpa.ensureHydrated(p.id)]))');
    for (const [rel, count] of reads) if (rel !== '19.png') assert.equal(count, 1, 'duplicate read for ' + rel);
    const brokenId = await run("window.__vrcpa.photoList.find(p=>p.rel==='19.png').id");
    await run(`window.__vrcpa.selectPhoto(${JSON.stringify(brokenId)})`); await pause(100);
    for (let i = 0; i < 2; i++) assert.equal(await run(`window.__vrcpa.savePhotos([${JSON.stringify(brokenId)}])`), 0);
    assert.equal(fs.readFileSync(path.join(root, '19.png.vrcpa'), 'utf8'), '{broken');
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='19.png').sidecarState"), 'summary');
    await run('window.__vrcpa.setMode("develop")');
    await until('document.querySelector(".library-load-status[data-state=error]")', 'corrupt history retry state in editor');
    const badPath = await run('window.vrcpa.readSidecar("../escape.png").then(()=>false,()=>true)'); assert.ok(badPath);
    const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve)); win.webContents.reload(); await reloaded;
    await until('window.__vrcpaBench?.state.total===20 && window.__vrcpaBench.state.done===20', 'metadata after restart');
    await run(`window.__vrcpa.ensureHydrated(${JSON.stringify(target)})`);
    await until(`window.__vrcpa.photoList.find(p=>p.rel==='12.png')?.sidecarState==='full'`, 'saved full history after restart');
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='12.png').rating"), 5);
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='12.png').steps"), 3);
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='12.png').snapshots"), 1);
    assert.equal(await run("window.__vrcpa.photoList.find(p=>p.rel==='17.png').sidecarState"), 'summary');
    const comic = await tool('comic_create_project', { template_id: 'collage-slash-2' });
    assert.equal(comic.error, undefined);
    const linked = await tool('comic_set_panel_image', { panel_id: 'p1', photo_id: '17.png' });
    assert.equal(linked.error, undefined);
    assert.equal(JSON.parse(linked.result.content[0].text).project.panels[0].image.natural_width, 180);
    const preview = await tool('comic_get_preview', { max_size: 512 });
    assert.equal(preview.error, undefined);
    assert.equal(JSON.parse(preview.result.content[0].text).missing_images, 0);
    const archivePath = path.join(profile, 'desktop-export.vrcpacomic');
    let destination = archivePath;
    dialog.showSaveDialog = async (_window, options) => {
      assert.deepEqual(options.filters[0].extensions, ['vrcpacomic']);
      return { canceled: false, filePath: destination };
    };
    const exportArchive = async includeImages => {
      await until('!document.querySelector(".modal__backdrop")', 'previous dialog closed');
      await run("document.querySelector('.comic-toolbar button[aria-label=项目]').click()");
      await until("document.querySelector('[role=menuitem][data-key=export]')", 'project export menu in desktop');
      await run("document.querySelector('[role=menuitem][data-key=export]').click()");
      const checkbox = '.comic-project-export-dialog input[type=checkbox]';
      await until(`document.querySelector(${JSON.stringify(checkbox)})`, 'project export options');
      if (await run(`document.querySelector(${JSON.stringify(checkbox)}).checked`) !== includeImages) {
        await run(`document.querySelector(${JSON.stringify(checkbox)}).click()`);
      }
      await run("document.querySelector('.comic-project-export-dialog .modal__footer button:last-child').click()");
      for (let i = 0; i < 300 && !fs.existsSync(destination); i++) await pause(20);
    };
    await exportArchive(true);
    const archive = fs.readFileSync(archivePath);
    const manifest = JSON.parse(archive.subarray(4, 4 + archive.readUInt32BE(0)).toString('utf8'));
    assert.equal(manifest.format, require('../electron/brand.json').comicFormat);
    assert.equal(manifest.timeline.snapshots.length, 2);
    assert.equal(manifest.images.length, 1);
    destination = path.join(profile, 'desktop-refs.vrcpacomic');
    await exportArchive(false);
    const references = fs.readFileSync(destination);
    assert.equal(references.length, 4 + references.readUInt32BE(0));
    await until('!document.querySelector(".modal__backdrop")', 'archive export finished');
    const nextRoot = fs.mkdtempSync(path.resolve('tmp/referenced-comic-library-'));
    fs.writeFileSync(path.join(nextRoot, 'base.png'), png);
    await run(`window.__vrcpa.openWorkspace(${JSON.stringify(nextRoot)})`);
    await until('window.__vrcpa.photoList.length===1 && window.__vrcpa.photoList[0].rel==="base.png"', 'second workspace loaded');
    await run('window.__vrcpa.setMode("more")');
    const encoded = references.toString('base64');
    await run(`(()=>{const input=document.querySelector('input[accept=".vrcpacomic"]'),files=new DataTransfer();
      files.items.add(new File([Uint8Array.from(atob(${JSON.stringify(encoded)}), c=>c.charCodeAt(0))],'refs.vrcpacomic'));
      input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until('!document.querySelector(".modal__backdrop") && document.querySelector(".comic-page-canvas")', 'reference archive opens');
    const missing = await tool('comic_get_preview', { max_size: 512 });
    assert.equal(JSON.parse(missing.result.content[0].text).missing_images, 1);
    await tool('comic_select', { kind: 'panel', id: 'p1' });
    await until('document.querySelector(".comic-panel-actions button")', 'replace action on missing panel');
    await run('document.querySelector(".comic-panel-actions button").click()');
    await until('document.querySelector(".comic-picker-photo")', 'missing panel opens the picker');
    await run('document.querySelector(".comic-picker-photo").click()');
    await until('!document.querySelector(".comic-picker") && !document.querySelector(".modal__backdrop")', 'replacement applied');
    const replaced = await tool('comic_get_state');
    assert.equal(JSON.parse(replaced.result.content[0].text).project.panels[0].image.photo_id, 'base.png');
    await tool('comic_undo');
    fs.writeFileSync(path.join(nextRoot, '17.png'), png);
    await run('window.__vrcpa.setMode("library")');
    await until('[...document.querySelectorAll("button")].some(button=>button.textContent.trim()==="刷新")', 'library refresh control');
    await run('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="刷新").click()');
    await until('window.__vrcpa.photoList.some(photo=>photo.rel==="17.png")', 'rescanned workspace discovers the copied photo');
    await run('window.__vrcpa.setMode("more")');
    const relinked = await tool('comic_get_preview', { max_size: 512 });
    assert.equal(JSON.parse(relinked.result.content[0].text).missing_images, 0);
    await until('document.querySelector(".comic-panel-edit-photo")', 'relinked panel opens the real workspace photo');
    const { createThumbDiskCache } = require('../electron/thumb-disk-cache.cjs');
    const cache = createThumbDiskCache();
    const jpeg = nativeImage.createFromBuffer(png).toJPEG(85);
    const inside = path.join(nextRoot, '17.png'), outside = path.join(root, '17.png');
    await cache.put(inside, png.length, 1, 360, jpeg);
    await cache.put(outside, png.length, 1, 360, jpeg);
    const protectedFile = cache.fileFor(inside, png.length, 1, 360);
    const removableFile = cache.fileFor(outside, png.length, 1, 360);
    const unknownFile = cache.fileFor('legacy-without-origin', png.length, 1, 360);
    fs.mkdirSync(path.dirname(unknownFile), { recursive: true });
    fs.writeFileSync(unknownFile, jpeg);
    const mismatch = await run('window.vrcpa.clearStorageCaches(["thumbnails"], "stale workspace")');
    assert.equal(mismatch.workspaceChanged, true);
    assert.ok(fs.existsSync(removableFile), 'a stale workspace confirmation changes no cache files');
    const upload = await tool('comic_import_image', { panel_id: 'p1', mime_type: 'image/png', data: png.toString('base64') });
    assert.equal(upload.error, undefined);
    assert.equal((await tool('comic_set_panel_image', { panel_id: 'p1', photo_id: '17.png' })).error, undefined);
    const state = JSON.parse((await tool('comic_get_state')).result.content[0].text);
    const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const clickText = (selector, title) => run(`[...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(element => element.textContent.trim() === ${JSON.stringify(title)}).click()`);
    await click('.topbar button[aria-label^="设置"]');
    await until('document.querySelector(".settings-tabs [role=tab]")', 'settings dialog');
    await clickText('.settings-tabs [role=tab]', '存储与缓存');
    await until('[...document.querySelectorAll(".storage-settings-toolbar button")].some(button=>button.textContent==="清理可重建缓存" && !button.disabled)', 'storage totals visible');
    const usage = await run('window.vrcpa.storageUsage()');
    assert.equal(usage.thumbnails.current.count, 1);
    assert.equal(usage.thumbnails.outside.count, 1);
    assert.equal(usage.thumbnails.unknown.count, 1);
    assert.ok(usage.metadata.count > 0 && usage.metadata.bytes > 0);
    assert.equal(await run('[...document.querySelectorAll(".settings-panel .setting-row")].some(row=>row.textContent.includes("漫画上传或导入的素材") && row.querySelector(".storage-amount")?.textContent.startsWith("1 项 · "))'), true);
    const screenshots = path.resolve('tmp/screenshots/storage-settings');
    fs.mkdirSync(screenshots, { recursive: true });
    await pause(420);
    fs.writeFileSync(path.join(screenshots, 'overview.png'), (await win.webContents.capturePage()).toPNG());
    await clickText('.storage-settings-toolbar button', '清理可重建缓存');
    await until('document.querySelectorAll(".storage-confirm-list li").length===2', 'confirmation lists just rebuildable caches');
    assert.ok(fs.existsSync(removableFile));
    await clickText('.storage-confirm button', '清理');
    await until('!document.querySelector(".storage-confirm") && document.querySelector(".storage-feedback")?.textContent.startsWith("已清理")', 'rebuildable cleanup succeeded');
    assert.ok(fs.existsSync(protectedFile) && fs.existsSync(unknownFile) && !fs.existsSync(removableFile));
    assert.ok(fs.existsSync(path.join(root, '17.png.vrcpa')) && fs.existsSync(inside));
    assert.deepEqual((await run('window.vrcpa.storageUsage()')).metadata, { count: 0, bytes: 0 });
    assert.equal(await run('[...document.querySelectorAll(".settings-panel button")].find(button=>button.textContent==="回收闲置素材").disabled'), true);
    await clickText('.settings-panel button', '清理历史');
    await until('document.querySelector(".storage-confirm .select__trigger")', 'history cleanup asks for project');
    const cleanHistory = '[...document.querySelectorAll(".storage-confirm button")].find(button=>button.textContent==="清理")';
    if (await run(`${cleanHistory}.disabled`)) {
      await click('.storage-confirm .select__trigger');
      const option = `[role=option][data-key="${state.project.project_id}"]`;
      await until(`document.querySelector(${JSON.stringify(option)})`, 'saved comic project is selectable');
      await click(option);
    }
    await clickText('.storage-confirm button', '清理');
    await until('!document.querySelector(".storage-confirm") && document.querySelector(".storage-feedback")?.textContent.includes("当前画布已保留")', 'history cleanup succeeded');
    await until('[...document.querySelectorAll(".settings-panel button")].some(button=>button.textContent==="回收闲置素材" && !button.disabled)', 'removed history image is now reclaimable');
    await clickText('.settings-panel button', '回收闲置素材');
    await until('document.querySelector(".storage-confirm")', 'image reclamation confirmation');
    await clickText('.storage-confirm button', '清理');
    await until('!document.querySelector(".storage-confirm") && [...document.querySelectorAll(".settings-panel button")].some(button=>button.textContent==="回收闲置素材" && button.disabled)', 'unused image reclaimed');
    const after = JSON.parse((await tool('comic_get_state')).result.content[0].text);
    assert.equal(after.project.project_id, state.project.project_id);
    assert.equal(after.project.panels[0].image.photo_id, '17.png');
    assert.equal(after.can_undo, false);
    assert.equal(after.can_redo, false);
    cache.dispose();
    console.log(JSON.stringify({ ok: true, photos: 20, reads: Object.fromEntries(reads), metadataErrors: await run('window.__vrcpaBench.state.errors'),
      checks: ['Real summary and selected full history', 'Unopened rating save preserves history/snapshots/PNG assets', 'Real MCP hydrates and saves',
        'Concurrent reads coalesce', 'Corrupt sidecar never overwritten', 'Sidecar path escape rejected', 'Reload restores saved rating, full history and snapshots',
        'Comic links render the saved crop and overlays of an unopened photo', 'Desktop save dialog writes a complete comic archive',
        'Reference export omits bytes and supports replacement or relinking after a workspace rescan',
        'Settings cache cleanup protects the current workspace and unknown thumbnails',
        'History cleanup resets the open editor and unreferenced images become reclaimable'], errors }, null, 2));
    assert.deepEqual(errors, []); clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
});
