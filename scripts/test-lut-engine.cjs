// Run with Electron: npx electron scripts/test-lut-engine.cjs --baseline=tmp/lut-engine-baseline.json
// In the unchanged engine checkout, copy the harness from the sampler-fix commit and use --record-baseline.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const record = process.argv.includes('--record-baseline');
const baselineArg = process.argv.find(arg => arg.startsWith('--baseline='));
const baselinePath = path.resolve(baselineArg?.slice('--baseline='.length) ?? 'tmp/lut-engine-baseline.json');
app.setPath('userData', path.join(os.tmpdir(), 'vrcpa-lut-engine-test-' + process.pid));
if (process.argv.includes('--swiftshader')) {
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('LUT engine checks timed out'); app.exit(1); }, 60_000);
  let server;
  let exitCode = 1;
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 5174, strictPort: true, watch: { ignored: ['**/tmp/**'] } } });
    await server.listen();
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    const mode = record ? '?record' : process.argv.includes('--curves-only') ? '?curves-only' : '';
    await win.loadURL('http://127.0.0.1:5174/scripts/test-lut-engine.html' + mode);
    let result;
    while (!result) {
      result = await win.webContents.executeJavaScript('window.__testResult');
      if (!result) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(result.ok, result.error);
    if (record) {
      fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
      fs.writeFileSync(baselinePath, JSON.stringify(result.pixels));
    } else {
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      assert.deepEqual(Object.keys(result.pixels), Object.keys(baseline));
      for (const [name, pixels] of Object.entries(result.pixels)) {
        const actual = Buffer.from(pixels, 'base64');
        const expected = Buffer.from(baseline[name], 'base64');
        assert.equal(actual.length, expected.length, name);
        const mismatch = actual.findIndex((value, i) => value !== expected[i]);
        assert.equal(mismatch, -1, `${name}: first differing byte ${mismatch} (actual ${actual[mismatch]}, expected ${expected[mismatch]})`);
      }
    }
    console.log(JSON.stringify({ ok: true, [record ? 'recorded' : 'byteIdentical']: Object.keys(result.pixels), checks: result.checks }, null, 2));
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    await server?.close();
    app.exit(exitCode);
  }
});
