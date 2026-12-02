const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

// Baselines use ANGLE D3D11; GPU and driver differences can change pixel hashes.
// Includes the name, output size and SHA-256 of every RGBA buffer.
const EXPECTED_PIXEL_FINGERPRINT = '9038774c5bdaf8179306e22e4a716c94beb7deb584bfa1d9381a1dda9c07d293';
app.setPath('userData', join(tmpdir(), 'vrcpa-engine-golden-' + process.pid));

app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('Engine golden test timed out'); app.exit(1); }, 90_000);
  let server, win;
  let exitCode = 1;
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**'] } },
    });
    await server.listen();
    win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-engine-golden.html`);
    let output;
    while (!output || output === 'Running…') {
      output = await win.webContents.executeJavaScript('document.querySelector("#result")?.textContent');
      if (!output || output === 'Running…') await new Promise(resolve => setTimeout(resolve, 100));
    }
    const result = JSON.parse(output);
    assert.ok(!result.error, result.error);
    assert.equal(result.fingerprint, EXPECTED_PIXEL_FINGERPRINT, `Pixel fingerprint on ${result.renderer}: ${output}`);
    console.log(JSON.stringify({ renderer: result.renderer, cases: result.hashes.length, samples: result.samples,
      lightRegressions: result.lightRegressions, fingerprint: result.fingerprint }));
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
