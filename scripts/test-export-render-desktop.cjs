const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

// Isolated local fixture only: no application workspace, external photo, or VRChat process.
app.setPath('userData', join(tmpdir(), 'vrcpa-export-render-test-' + process.pid));

app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('Export render desktop test timed out'); app.exit(1); }, 120_000);
  let server, win;
  let exitCode = 1;
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**'] } },
    });
    await server.listen();
    win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-export-render-desktop.html`);
    const result = await win.webContents.executeJavaScript('window.exportRenderResult');
    assert.ok(result.ok, result.error || 'Unknown failure');
    assert.deepEqual(result.dimensions, [2051, 2053]);
    assert.equal(result.totalTiles, 4);
    assert.equal(result.pixelCases, 3);
    assert.equal(result.cancelProgressTicks, 1);
    assert.equal(result.recovered, true);
    assert.equal(result.interleavedPreview, true);
    assert.equal(result.compareMaxDiff, 0);
    console.log(JSON.stringify(result));
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    win?.destroy();
    await server?.close();
    app.exit(exitCode);
  }
});
