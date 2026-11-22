// Self-contained integration checks: npx electron scripts/test-comic.cjs
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
app.setPath('userData', path.resolve('tmp/comic-test-profile-' + process.pid));
let server;
app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('Comic checks timed out'); app.exit(1); }, 180000);
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false, watch: { ignored: ['**/tmp/**', '**/task/screenshots/**'] } } });
    await server.listen();
    const address = server.httpServer.address();
    const base = `http://127.0.0.1:${address.port}`;
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, offscreen: true } });
    const waitResult = async () => {
      for (let i = 0; i < 1500; i++) {
        const result = await win.webContents.executeJavaScript('window.__testResult');
        if (result) return result;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('No renderer test result');
    };
    await win.loadURL(base + '/scripts/test-comic.html');
    const geometry = await waitResult();
    console.log(JSON.stringify({ suite: 'comic', ...geometry }, null, 2));
    if (!geometry.ok) throw new Error('Comic engine checks failed');
    if (!process.argv.includes('--engine-only')) {
      await win.loadURL(base + '/');
      await win.webContents.executeJavaScript("import('/scripts/test-modules.ts').then(() => true)");
      const modules = await waitResult();
      console.log(JSON.stringify({ suite: 'modules', ...modules }, null, 2));
      if (!modules.ok) throw new Error('Module checks failed');
      const output = path.resolve('task/screenshots/todo-02'); fs.mkdirSync(output, { recursive: true });
      for (const locale of ['zh', 'ja']) for (const theme of ['light', 'dark']) {
        await win.webContents.executeJavaScript(`(async () => {
          window.__vrcpa.updateSettings({language:${JSON.stringify(locale)},theme:${JSON.stringify(theme)}});
          window.__vrcpa.setMode('more');
          for (let i = 0; i < 100; i++) {
            if (document.documentElement.dataset.theme === ${JSON.stringify(theme)} && document.documentElement.lang === ${JSON.stringify(locale === 'zh' ? 'zh-CN' : 'ja-JP')} && document.querySelector('.is-more')) {
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              return true;
            }
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          throw new Error('Screenshot state did not settle');
        })()`);
        await new Promise(r => setTimeout(r, 350));
        fs.writeFileSync(path.join(output, `${locale}-${theme}-1280x720.png`), (await win.webContents.capturePage()).toPNG());
      }
    }
    clearTimeout(timeout); win.destroy(); await server.close(); app.exit(0);
  } catch (error) { console.error(error); clearTimeout(timeout); if (server) await server.close(); app.exit(1); }
});
