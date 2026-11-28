const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
if (!process.versions.electron) {
  // The documented Node command also verifies the actual Electron host ABI.
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true, timeout: 30000 });
  return;
}
const { app } = require('electron');
app.whenReady().then(() => {
  try {
    execFileSync(path.resolve(__dirname, '../tmp/vcam-build/cmake/vcam-frame-test.exe'), [],
      { stdio: 'inherit', windowsHide: true, timeout: 15000 });
    const base = path.resolve(__dirname, '../build/vcam');
    const native = require(path.join(base, 'vrcpa-vcam-bridge.node'));
    native.init(path.join(base, 'vrcpa-vcam.dll'));
    assert.equal(native.start(320,180,30),true);
    assert.equal(native.sendRgbaFrame(Buffer.alloc(320*180*4),320,180),true);
    native.stop(); native.stop();
    console.log('Electron Node-API v8 native smoke passed'); app.exit(0);
  } catch(error) { console.error(error); app.exit(1); }
});
