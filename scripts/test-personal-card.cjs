// Start Vite on port 5174 first, then run: electron scripts/test-overlays.cjs
const { app, BrowserWindow } = require('electron');
app.setPath('userData', require('node:path').join(require('node:os').tmpdir(), 'vrcpa-overlay-test-' + process.pid));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } });
  const timeout = setTimeout(() => { console.error('Personal card checks timed out'); app.exit(1); }, 60000);
  try {
    await win.loadURL('http://127.0.0.1:5174/scripts/test-personal-card.html');
    let result;
    for (let i = 0; i < 240; i++) {
      result = await win.webContents.executeJavaScript('window.__testResult');
      if (result) break;
      await new Promise(r => setTimeout(r, 200));
    }
    if (result?.ok && process.argv.includes('--gallery')) {
      const data = await win.webContents.executeJavaScript('window.__cardGallery');
      const fs = require('node:fs'); fs.mkdirSync('tmp', { recursive: true });
      fs.writeFileSync('tmp/personal-card-templates.png', Buffer.from(data.split(',')[1], 'base64'));
    }
    console.log(JSON.stringify(result, null, 2));
    clearTimeout(timeout); app.exit(result?.ok ? 0 : 1);
  } catch (e) { console.error(e); clearTimeout(timeout); app.exit(1); }
});

