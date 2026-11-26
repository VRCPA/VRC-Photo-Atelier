const assert = require('node:assert/strict');
const path = require('node:path');
const { app } = require('electron');
app.whenReady().then(() => {
  try {
    const base = path.resolve(__dirname, '../build/vcam');
    const native = require(path.join(base, 'vrcpa-vcam-bridge.node'));
    native.init(path.join(base, 'vrcpa-vcam.dll'));
    assert.equal(native.start(320,180,30),true);
    assert.equal(native.sendRgbaFrame(Buffer.alloc(320*180*4),320,180),true);
    native.stop(); native.stop();
    console.log('Electron Node-API v8 native smoke passed'); app.exit(0);
  } catch(error) { console.error(error); app.exit(1); }
});
