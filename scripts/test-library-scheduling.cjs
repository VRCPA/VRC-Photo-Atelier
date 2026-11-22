const { app, BrowserWindow, protocol } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const vm = require('node:vm');
app.setPath('userData', path.resolve('tmp/library-scheduling-profile-' + process.pid));
app.on('window-all-closed', () => {});
protocol.registerSchemesAsPrivileged(['app', 'vrcpa'].map(scheme => ({ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } })));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server, win;
  const timeout = setTimeout(() => app.exit(1), 90000);
  const errors = [], aborts = [], requests = [];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="rgb(82,110,125)"/></svg>';
  try {
    const main = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
    const fixtureProtocol = { handle: (scheme, handler) => protocol.handle(scheme, async request => {
      const response = await handler(request);
      if (scheme === 'vrcpa') response.headers.set('Content-Type', 'image/svg+xml');
      return response;
    }) };
    const context = { BRAND: require('../electron/brand.json'), protocol: fixtureProtocol, URL, Response, ReadableStream, AbortController, fs, path,
      resolveInWorkspace: rel => path.resolve('tmp', rel), MIME: {}, CROSS: {},
      thumbnails: { get: (abs, size, signal) => new Promise((resolve, reject) => {
        requests.push(abs);
        const timer = setTimeout(() => resolve(Buffer.from(svg)), process.env.VRCPA_SNAPSHOT ? 0 : 1500);
        signal.addEventListener('abort', () => { aborts.push(abs); clearTimeout(timer); reject(new Error('cancelled')); }, { once: true });
      }) },
    };
    vm.createContext(context);
    vm.runInContext(main.slice(main.indexOf('function registerProtocols()'), main.indexOf('/* ------------------------------ VRChat 自动导入')), context);
    context.registerProtocols();
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/**'] } } });
    await server.listen();
    // A fixture preload supplies only an object; all page behavior is the real LibraryView.
    const preload = path.resolve('tmp/library-scheduling-preload.cjs');
    fs.writeFileSync(preload, 'window.vrcpa = { isDesktop: true, setSettings: async () => {} };');
    win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { preload, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', details => { if (details.level === 'error' && !/ERR_ABORTED|499|Failed to load resource/.test(details.message)) errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => { for (let i = 0; i < 200; i++) { if (await run(`!!(${code})`)) return; await pause(30); } throw new Error('Timeout: ' + label + '\n' + errors.join('\n')); };
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-library-scheduling.html`);
    await until('window.__galleryTest && document.querySelectorAll(".library-grid-card").length > 0', 'gallery');
    if (process.env.VRCPA_SNAPSHOT) {
      const dir = path.resolve(process.env.VRCPA_SNAPSHOT); fs.mkdirSync(dir, { recursive: true });
      for (const theme of ['dark', 'light']) {
        await run(`window.__galleryTest.render(${JSON.stringify(theme)})`);
        await until('[...document.querySelectorAll(".library-grid-card img")].every(img => img.complete && img.naturalWidth)', 'images');
        await pause(400);
        fs.writeFileSync(path.join(dir, theme + '.png'), (await win.webContents.capturePage()).toPNG());
        fs.writeFileSync(path.join(dir, theme + '.html'), await run('document.querySelector(".virtual-library-grid").outerHTML'));
      }
    } else {
      await until('window.__galleryTest.events.length', 'initial visibility');
      const initial = await run('window.__galleryTest.events.at(-1).range');
      assert.ok(initial.visible.length > 0 && initial.prefetch.length > 0);
      const count = await run('document.querySelectorAll(".library-grid-card").length');
      assert.ok(count < 50);
      await run('document.querySelector(".library-grid-view").scrollTop = 1e9');
      await until('window.__galleryTest.events.at(-1).range.visible.includes("9999.png")', 'latest viewport');
      await pause(200);
      const scrollAborts = aborts.length;
      await run('window.__galleryTest.unmount()');
      await pause(200);
      assert.ok(aborts.length, 'Unmounted img requests must propagate abort to the protocol');
      const last = await run('window.__galleryTest.events.at(-1).range');
      assert.deepEqual(last.visible, []); assert.deepEqual(last.prefetch, []);
      await run('window.__galleryTest.renderThumb("vrcpa://thumb/loading.png")');
      await until('document.querySelector("[data-thumb-state=loading]")', 'loading hook state');
      const cachedSrc = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      await run(`window.__galleryTest.renderThumb(${JSON.stringify(cachedSrc)})`);
      await until('document.querySelector("[data-thumb-state=loaded]")', 'loaded hook state');
      await run('window.__galleryTest.renderThumb("data:image/png;base64,broken")');
      await until('document.querySelector("[data-thumb-state=error]")', 'error hook state');
      await run(`window.__galleryTest.renderThumb(${JSON.stringify(cachedSrc)})`);
      await until('document.querySelector("[data-thumb-state=loaded]")', 'cached hook state');
      console.log(JSON.stringify({ ok: true, mounted: count, initial, requests: requests.length, scrollAborts, totalAborts: aborts.length, errors }, null, 2));
    }
    assert.deepEqual(errors, []);
    win.destroy(); await server.close(); clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error); if (win && !win.isDestroyed()) win.destroy();
    if (server) await server.close(); clearTimeout(timeout); app.exit(1);
  }
});
