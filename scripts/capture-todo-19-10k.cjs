// First screen of a 10,000-photo library: placeholders, then thumbnails.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.setPath('userData', path.resolve('tmp/todo-19-10k-' + process.pid));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server, win;
  const timeout = setTimeout(() => app.exit(1), 120000);
  const out = path.resolve('task/screenshots/todo-19/frames-10k');
  fs.mkdirSync(out, { recursive: true });
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/tmp/**', '**/task/**'] } } });
    server.middlewares.stack.unshift({ route: '', handle(req, _res, next) { if ((req.url || '').startsWith('/hang.png')) return; next(); } });
    await server.listen();
    const port = server.httpServer.address().port;
    const preload = path.resolve('tmp/todo-19-10k-preload.cjs');
    fs.writeFileSync(preload, 'window.vrcpa = { isDesktop: true, setSettings: async () => {}, retryMeta() {} };');
    win = new BrowserWindow({ show: false, width: 1280, height: 860, webPreferences: { preload, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => {
      for (let i = 0; i < 150; i++) { if (await run(`!!(${code})`)) return; await pause(40); }
      throw new Error('Timeout: ' + label + '\n' + errors.join('\n'));
    };
    await win.loadURL(`http://127.0.0.1:${port}/scripts/capture-todo-19.html`);
    await until('window.__todo19 && window.__todo19.renderAlbum', 'capture page');
    const hang = `http://127.0.0.1:${port}/hang.png?n=10k`;
    const frame = async (index) => fs.writeFileSync(path.join(out, `frame-${String(index).padStart(2, '0')}.png`), (await win.webContents.capturePage()).toPNG());
    await run(`window.__todo19.renderAlbum('loading', ${JSON.stringify(hang)}, 800)`);
    await until('document.querySelectorAll(".library-card-placeholder").length >= 8 && document.querySelector(".library-load-status[data-state=meta]") && /10[,，]?000/.test(document.body.innerText)', '10k placeholders');
    await pause(250);
    let index = 0;
    for (let i = 0; i < 6; i++) { await frame(index++); await pause(80); }
    await run(`window.__todo19.renderAlbum('arrived', ${JSON.stringify(hang)}, 2400)`);
    await until('document.querySelectorAll(".library-card-img-wrap img.is-loaded").length >= 8', '10k thumbnails');
    for (let i = 0; i < 10; i++) { await frame(index++); await pause(80); }
    const summary = await run(`(() => ({
      cards: document.querySelectorAll('.library-grid-card').length,
      loaded: document.querySelectorAll('.library-card-img-wrap img.is-loaded').length,
      pendingBars: document.querySelectorAll('.library-card-world.is-pending').length,
      title: document.querySelector('.library-load-status h3') && document.querySelector('.library-load-status h3').textContent,
      count: document.querySelector('.library-load-count') && document.querySelector('.library-load-count').textContent,
    }))()`);
    fs.writeFileSync(path.resolve('task/screenshots/todo-19/loading-10k.json'), JSON.stringify({ ok: true, frames: index, ...summary, errors }, null, 2));
    win.destroy();
    await server.close();
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { fs.writeFileSync(path.resolve('task/screenshots/todo-19/loading-10k-error.txt'), String(error && error.stack || error)); } catch {}
    clearTimeout(timeout);
    app.exit(1);
  }
});
