const { app, BrowserWindow } = require('electron');
app.setPath('userData', require('node:path').resolve('tmp/large-library-test-profile'));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { backgroundThrottling: false, offscreen: true } });
  const timeout = setTimeout(() => app.exit(1), 60000);
  try {
    await win.loadURL('http://127.0.0.1:5174/scripts/test-large-library.html');
    let result;
    for (let i = 0; i < 200; i++) {
      result = await win.webContents.executeJavaScript('window.__testResult');
      if (result) break;
      await new Promise(r => setTimeout(r, 200));
    }
    console.log(JSON.stringify(result, null, 2)); clearTimeout(timeout); app.exit(result?.ok ? 0 : 1);
  } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
});
