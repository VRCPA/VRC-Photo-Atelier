// Real App regression: native wheel listeners and ResizeObserver must follow canvas DOM replacement.
const { app, BrowserWindow, protocol } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-viewport-test-')));
app.on('window-all-closed', () => {});
protocol.registerSchemesAsPrivileged([{ scheme: 'vrcpa', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  let server, win, exitCode = 0;
  const checks = [], errors = [];
  const timeout = setTimeout(() => { console.error('Viewport regression timed out', errors); app.exit(1); }, 90000);
  try {
    protocol.handle('vrcpa', () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="720"><rect width="1080" height="720" fill="#56789a"/><circle cx="500" cy="300" r="200" fill="#ddaa77"/></svg>', {
      headers: { 'Content-Type': 'image/svg+xml', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    }));
    const { createServer } = await require('./import-vite.cjs')();
    const html = '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="root"></div><script type="module" src="/scripts/test-viewport.ts"></script></body></html>';
    server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/tmp/**'] } },
      plugins: [{ name: 'viewport-fixture', configureServer(server) {
        server.middlewares.use('/__viewport_test', async (_req, res) => {
          res.setHeader('Content-Type', 'text/html');
          res.end(await server.transformIndexHtml('/__viewport_test', html));
        });
      } }] });
    await server.listen();
    win = new BrowserWindow({ show: false, width: 1440, height: 940, useContentSize: true,
      webPreferences: { offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => {
      for (let i = 0; i < 300; i++) {
        if (await run(`!!(${code})`).catch(() => false)) return;
        await pause(30);
      }
      throw new Error('Timeout: ' + label + '\n' + errors.join('\n'));
    };
    const state = () => run('window.__viewportTest.state()');
    const select = name => run(`window.__vrcpa.selectPhoto(window.__vrcpa.photoList.find(p => p.name === ${JSON.stringify(name)}).id)`);
    const mode = async name => {
      await run(`window.__vrcpa.setMode(${JSON.stringify(name)})`);
      await until(`document.querySelector('.is-${name}')`, name + ' view');
      if (name === 'develop') await until('window.__viewportTest.state() && window.__vrcpa.engine', 'develop canvas');
    };
    const wheel = async deltaY => {
      const before = await state(), expected = before.zoom * (deltaY < 0 ? 1.15 : 1 / 1.15);
      assert.equal(await run(`window.__viewportTest.wheel(${deltaY})`), true, 'current viewport handles the wheel event');
      await until(`Math.abs(window.__viewportTest.state().zoom - ${expected}) < .000001`, 'exactly one zoom step');
    };
    const assertFit = async () => {
      await until('(()=>{const s=window.__viewportTest.state();return s && s.width===s.fitWidth && s.height===s.fitHeight})()', 'fit uses the current viewport size');
    };
    const hydrate = async name => {
      await run('void (window.__viewportTest.detachedViewport = document.querySelector(".canvas-viewport"))');
      await select(name);
      await until(`window.__viewportTest.pendingReads.includes(${JSON.stringify(name)}) && !document.querySelector('.canvas-viewport')`, 'sidecar loading removes the viewport');
      assert.equal(await run('document.querySelector(".right-panel")?.classList.contains("is-disabled") && document.querySelector(".right-panel")?.hasAttribute("inert")'), true, 'right dock is disabled while sidecar is loading');
      await run(`window.__viewportTest.completeRead(${JSON.stringify(name)})`);
      await until(`window.__viewportTest.state() && window.__vrcpa.engine && window.__vrcpa.photoList.find(p=>p.name===${JSON.stringify(name)}).sidecarState==='full'`, 'hydration recreates the viewport');
      assert.equal(await run('document.querySelector(".right-panel")?.classList.contains("is-disabled") || document.querySelector(".right-panel")?.hasAttribute("inert")'), false, 'right dock re-enables after hydration');
      assert.ok(await run('document.querySelector(".canvas-viewport") !== window.__viewportTest.detachedViewport'), 'viewport DOM was replaced');
      const after = await state();
      assert.equal(after.zoom, 1, 'photo switch resets zoom');
      assert.equal(after.x, 0, 'photo switch resets horizontal pan');
      assert.equal(after.y, 0, 'photo switch resets vertical pan');
      await wheel(-100);
      const zoom = (await state()).zoom;
      assert.equal(await run('window.__viewportTest.wheel(100, window.__viewportTest.detachedViewport)'), false, 'detached viewport no longer handles wheel events');
      assert.equal((await state()).zoom, zoom, 'detached viewport cannot change zoom');
      await assertFit();
    };

    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/__viewport_test`);
    await until('window.__viewportTest?.ready && window.__vrcpa', 'fixture startup');
    await run('window.__viewportTest.emit()');
    await until('window.__vrcpa.photoList.length === 4', 'photo discovery');
    await mode('develop');
    await assertFit();
    await wheel(-100);
    const beforePan = await state();
    const center = await run('(()=>{const r=document.querySelector(".canvas-viewport").getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
    win.webContents.sendInputEvent({ type: 'mouseDown', button: 'middle', ...center, clickCount: 1 });
    await until('window.__viewportTest.state().panning', 'middle-button pan started');
    win.webContents.sendInputEvent({ type: 'mouseMove', x: center.x + 48, y: center.y + 24 });
    await until(`window.__viewportTest.state().x === ${beforePan.x + 48}`, 'middle-button pan moved');
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'middle', x: center.x + 48, y: center.y + 24, clickCount: 1 });
    await until('!window.__viewportTest.state().panning', 'middle-button pan released');
    assert.equal((await state()).zoom, beforePan.zoom);
    checks.push('Wheel zoom and middle-button pan work under React StrictMode');

    await hydrate('saved-low.png');
    checks.push('Low-memory sidecar hydration preserves the view and rebinds wheel events to the new DOM');
    const widthBeforeResize = (await state()).width;
    win.setContentSize(1680, 1080);
    await until(`window.__viewportTest.state().width !== ${widthBeforeResize}`, 'replacement viewport responds to resize');
    await assertFit();
    checks.push('ResizeObserver measures the replacement viewport after window resizing');

    await select('third.png');
    await until('document.querySelector(".viewport-hud-pill")?.textContent.includes("third.png")', 'third photo');
    assert.equal((await state()).zoom, 1, 'switching to another photo resets zoom');
    assert.equal((await state()).x, 0, 'switching to another photo resets horizontal pan');
    assert.equal((await state()).y, 0, 'switching to another photo resets vertical pan');
    await wheel(-100);
    await wheel(100);
    await mode('library');
    assert.equal(await run('!!document.querySelector(".canvas-viewport")'), false, 'low-memory mode releases the viewport');
    await mode('develop');
    await wheel(-100);
    await wheel(100);
    checks.push('Further photo changes and low-memory view re-entry retain working zoom without duplicate handlers');

    await run('window.__vrcpa.updateSettings({lowMemoryMode:false})');
    await until('!window.__vrcpa.settings().lowMemoryMode', 'normal memory mode');
    await hydrate('saved-normal.png');
    await run('void (window.__viewportTest.keptViewport = document.querySelector(".canvas-viewport"))');
    await mode('library');
    win.setContentSize(1440, 940);
    await mode('develop');
    assert.ok(await run('document.querySelector(".canvas-viewport") === window.__viewportTest.keptViewport'), 'normal mode retains the viewport across views');
    await assertFit();
    await wheel(100);
    checks.push('Normal-memory hydration and hidden/visible view changes preserve wheel handling and correct fit');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } catch (error) {
    console.error(error.stack || String(error));
    console.error(JSON.stringify({ checks, errors }, null, 2));
    exitCode = 1;
  } finally {
    clearTimeout(timeout);
    if (win && !win.isDestroyed()) win.destroy();
    if (server) await server.close();
    app.exit(exitCode);
  }
});
