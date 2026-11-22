const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/meta-gallery-profile-' + process.pid));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server, win;
  const timeout = setTimeout(() => app.exit(1), 90000), errors = [];
  try {
    const productionProfile = process.env.VRCPA_PROFILE_PRODUCTION === '1';
    if (productionProfile) process.env.NODE_ENV = 'production';
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ ...(productionProfile ? { resolve: { alias: { 'react-dom/client': path.resolve('node_modules/react-dom/profiling.js') } },
      define: { 'process.env.NODE_ENV': '"production"' }, optimizeDeps: { esbuildOptions: { define: { 'process.env.NODE_ENV': '"production"' } } } } : {}),
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/**'] } } }); await server.listen();
    win = new BrowserWindow({ show: false, width: 1200, height: 850, webPreferences: { offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = async code => { try { return await win.webContents.executeJavaScript(code); }
      catch (error) { throw new Error(String(error) + '\nScript: ' + code + '\n' + errors.join('\n')); } };
    const until = async (code, label) => { for (let i = 0; i < 250; i++) { if (await run(`!!(${code})`)) return; await pause(25); } throw new Error('Timeout: ' + label + '\n' + errors.join('\n')); };
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-meta-gallery.html`);
    await until('window.__metaGallery && document.querySelector(".library-grid-card")', 'gallery');
    await run('document.querySelector(".lib-filter-trigger").click()');
    await until('document.querySelector("[data-key=submenu-world]")', 'world submenu');
    await run('document.querySelector("[data-key=submenu-world]").click()');
    await until('[...document.querySelectorAll("[role=menuitemcheckbox]")].some(el=>el.textContent.includes("World A"))', 'world option');
    await run('[...document.querySelectorAll("[role=menuitemcheckbox]")].find(el=>el.textContent.includes("World A")).click()');
    await run('document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})); document.querySelector(".library-heading").click()');
    await until('document.querySelector(".library-filter-stat")?.textContent.includes("5,000") || document.querySelector(".library-filter-stat")?.textContent.includes("5000")', 'ready-only filtered count');
    await run('document.querySelector(".library-grid-view").scrollTop=120000'); await pause(150);
    const anchor = await run(`(() => {const view=document.querySelector('.library-grid-view'), top=view.getBoundingClientRect().top;
      const card=[...view.querySelectorAll('.library-grid-card')].find(el=>el.parentElement.getBoundingClientRect().bottom>top);
      return {rel:card.querySelector('.library-card-title').title, top:card.parentElement.getBoundingClientRect().top};})()`);
    const dir = path.resolve('task/screenshots/todo-18'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'anchor-before.png'), (await win.webContents.capturePage()).toPNG());
    await run('window.__metaGallery.timings.length=0; window.__metaGallery.apply(Array.from({length:500},(_,i)=>i*2))'); await pause(200);
    const after = await run(`(() => {const card=[...document.querySelectorAll('.library-card-title')].find(el=>el.title===${JSON.stringify(anchor.rel)});
      return card?.closest('.library-grid-card').parentElement.getBoundingClientRect().top;})()`);
    assert.ok(after !== undefined, 'anchor remains mounted');
    assert.ok(Math.abs(after - anchor.top) <= 1, `anchor moved ${after - anchor.top}px`);
    fs.writeFileSync(path.join(dir, 'anchor-after.png'), (await win.webContents.capturePage()).toPNG());
    const patchTimings = await run('({renders:window.__metaGallery.timings.slice(),merges:window.__metaGallery.merges.slice()})');
    patchTimings.totalCpuMs = patchTimings.renders.reduce((sum, ms) => sum + ms, 0) + patchTimings.merges.reduce((sum, ms) => sum + ms, 0);
    if (productionProfile) assert.ok(patchTimings.totalCpuMs < 8, `batch merge + rendering: ${JSON.stringify(patchTimings)}`);
    await run('document.querySelector(".library-filter-clear-btn").click();window.__metaGallery.setMode("vrchat")');
    await until(`document.querySelector('.library-folder-title[title="World A"]')`, 'world folder');
    await run(`document.querySelector('.library-folder-title[title="World A"]').closest('button').click()`);
    await until('document.querySelector(".library-grid-card")', 'folder photos'); await pause(100);
    await run('document.querySelector(".library-grid-view").scrollTop=120000'); await pause(80);
    const moving = await run('document.querySelector(".library-card-title").title');
    const currentTitles = await run('[...document.querySelectorAll(".library-card-title")].map(el=>el.title)');
    await run(`window.__metaGallery.apply([${parseInt(moving)}],"World A","2099-01-01T00:00:00Z")`);
    for (let i = 0; i < 5; i++) { await run('document.querySelector(".library-grid-view").dispatchEvent(new Event("scroll"))'); await pause(60); }
    const scrollingTitles = await run('[...document.querySelectorAll(".library-card-title")].map(el=>el.title)');
    assert.deepEqual(scrollingTitles, currentTitles, 'takenAt patches must not reorder cards during scrolling');
    await pause(700);
    await run('window.__metaGallery.setMode("standard")'); await pause(80);
    await run('document.querySelector(".lib-filter-trigger").click()');
    await until('document.querySelector("[data-key=submenu-world]")', 'world submenu again');
    await run('document.querySelector("[data-key=submenu-world]").click()');
    await until('[...document.querySelectorAll("[role=menuitemcheckbox]")].some(el=>el.textContent.includes("World A"))', 'world option again');
    await run('[...document.querySelectorAll("[role=menuitemcheckbox]")].find(el=>el.textContent.includes("World A")).click()');
    await run('document.querySelector(".library-heading").click()');
    await run('window.__metaGallery.unknown()'); await pause(150);
    assert.ok(await run('document.querySelector(".library-filter-chip") && !document.querySelector(".library-empty")'), 'pending metadata retains selected filters and suppresses empty state');
    const timings = await run('window.__metaGallery.timings');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, productionProfile, anchor: anchor.rel, anchorErrorPx: after - anchor.top, patchTimings,
      scrollingDateOrderStable: true, renderMs: timings.map(n=>+n.toFixed(2)), errors }, null, 2));
    win.destroy(); await server.close(); clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); if (win && !win.isDestroyed()) win.destroy(); if (server) await server.close(); clearTimeout(timeout); app.exit(1); }
});
