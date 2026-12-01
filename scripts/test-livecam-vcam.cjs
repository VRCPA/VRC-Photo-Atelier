'use strict';
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { createVcam, parseRegInprocPath, classifyDriverState, resolveVcamPaths, syncDriverDll } = require('../electron/livecam/vcam.cjs');
const { createLiveCam } = require('../electron/livecam/index.cjs');
const { sanitizeSettings } = require('../src/settings/settings.ts');
const options = { width: 1280, height: 720, fps: 30 };
class Port extends EventEmitter {
  sent = []; closed = false;
  start() {}
  postMessage(data) { this.sent.push(data); }
  close() { this.closed = true; }
}
function harness(overrides = {}) {
  let channel;
  const sent = [], calls = [];
  const native = { init: () => calls.push('init'), start: () => { calls.push('start'); return true; }, stop: () => calls.push('stop'), sendRgbaFrame: () => { calls.push('frame'); return true; }, isConnected: () => { calls.push('connected'); return true; } };
  const config = { platform: 'win32', env: { VRCPA_LIVECAM_FAKE_VCAM: '1' }, repoRoot: 'C:\\app',
    MessageChannelMain: class { constructor() { this.port1 = new Port(); this.port2 = new Port(); channel = this; } },
    getWindow: () => ({ isDestroyed: () => false, webContents: { postMessage: (...args) => sent.push(args) } }),
    loadNative: () => native, existsSync: () => true,
    execFile: (file, args, opts, cb) => { calls.push(file); cb(null, '    (Default)    REG_SZ    C:\\app\\build\\vcam\\vrcpa-vcam.dll'); },
    ...overrides,
  };
  const vcam = createVcam(config);
  return { vcam, calls, sent, get channel() { return channel; } };
}
test('driver parsing, paths and classification', () => {
  assert.equal(parseRegInprocPath('    (Default)    REG_SZ    C:\\Program Files\\a.dll\r\n'), 'C:\\Program Files\\a.dll');
  assert.equal(parseRegInprocPath('missing'), null);
  for (const [dllExists, registeredPath, expected] of [[false,null,'unavailable'],[true,null,'not_installed'],[true,'c:\\APP\\a.dll','installed'],[true,'D:\\a.dll','mismatch']]) {
    assert.equal(classifyDriverState({ dllExists, registeredPath, expectedDllPath: 'C:\\app\\a.dll' }), expected);
  }
  assert.equal(classifyDriverState({ dllExists: true, registeredPath: 'C:\\app\\a.dll', expectedDllPath: 'C:\\app\\a.dll', registeredDllExists: false }), 'mismatch');
  assert.match(resolveVcamPaths({ isPackaged: true, resourcesPath: 'C:/resources' }).dllPath, /vcam[\\/]vrcpa-vcam.dll$/);
  const stable = resolveVcamPaths({ isPackaged: true, resourcesPath: 'C:/resources', env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' } });
  assert.equal(stable.dllPath, path.join('C:\\Users\\demo\\AppData\\Local', 'VRC Photo Atelier', 'vcam', 'vrcpa-vcam.dll'));
  assert.match(stable.bundledDllPath, /resources[\\/]vcam[\\/]vrcpa-vcam.dll$/);
});

test('syncDriverDll copies, skips identical files, and rotates locked DLLs on update', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-vcam-sync-'));
  try {
    const src = path.join(dir, 'src', 'vrcpa-vcam.dll');
    const dst = path.join(dir, 'dst', 'vrcpa-vcam.dll');
    fs.mkdirSync(path.dirname(src), { recursive: true });
    fs.writeFileSync(src, Buffer.from('v1-binary'));

    syncDriverDll(src, dst);
    assert.deepEqual(fs.readFileSync(dst), Buffer.from('v1-binary'));

    // Identical bytes skip copyFileSync completely even if the file is held open.
    syncDriverDll(src, dst, { ...fs, copyFileSync: () => assert.fail('must skip identical copy') });

    // Updated binary falls back to rename + copy when the existing DLL is locked (EPERM).
    fs.writeFileSync(src, Buffer.from('v2-binary-longer'));
    let lockedOnce = true;
    syncDriverDll(src, dst, {
      ...fs,
      copyFileSync(from, to) {
        if (lockedOnce && to === dst) {
          lockedOnce = false;
          throw Object.assign(new Error('locked'), { code: 'EPERM' });
        }
        return fs.copyFileSync(from, to);
      },
    });
    assert.deepEqual(fs.readFileSync(dst), Buffer.from('v2-binary-longer'));
    const parked = fs.readdirSync(path.dirname(dst)).filter(n => /^vrcpa-vcam\.old\.\d+\.dll$/i.test(n));
    assert.equal(parked.length, 1);

    // Next sync reaps unlocked stale DLLs.
    syncDriverDll(src, dst);
    assert.equal(fs.readdirSync(path.dirname(dst)).filter(n => /^vrcpa-vcam\.old\.\d+\.dll$/i.test(n)).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installDriver syncs bundled DLL to LOCALAPPDATA and registers the stable path', async () => {
  let synced, invoked;
  const env = { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' };
  const expected = resolveVcamPaths({ isPackaged: true, resourcesPath: 'C:\\app\\resources', env });
  const h = harness({
    isPackaged: true, resourcesPath: 'C:\\app\\resources', env,
    syncDriverDll: (src, dst) => { synced = { src, dst }; },
    execFile: (file, args, opts, cb) => {
      h.calls.push(file);
      if (file === 'powershell.exe') invoked = { args, opts };
      cb(null, `    (Default)    REG_SZ    ${expected.dllPath}`);
    },
  });
  assert.deepEqual(await h.vcam.installDriver(), { ok: true });
  assert.deepEqual(synced, { src: expected.bundledDllPath, dst: expected.dllPath });
  assert.equal(invoked.opts.env.VRCPA_VCAM_DLL, expected.dllPath);
  assert.equal(h.vcam.status().driver, 'installed');
  await h.vcam.dispose();
});
test('fake output validates frames, acknowledges even malformed frames, closes and changes registration', async () => {
  const h = harness();
  assert.deepEqual(await h.vcam.start(options), { ok: true });
  assert.equal(h.sent[0][0], 'livecam:vcamPort');
  const port = h.channel.port1;
  port.emit('message', { data: { ...options, seq: 1, buffer: new ArrayBuffer(1280*720*4) } });
  assert.equal(h.vcam.status().fps, 1);
  port.emit('message', { data: { seq: 2, width: 1, height: 1, buffer: new ArrayBuffer(1) } });
  assert.deepEqual(port.sent, [{ ackSeq: 1 }, { ackSeq: 2 }]);
  assert.equal(h.vcam.status().fps, 1);
  await h.vcam.stop(); assert.equal(port.closed, true);
  await h.vcam.uninstallDriver(); assert.equal(h.vcam.status().driver, 'not_installed');
  assert.equal((await h.vcam.start(options)).error, 'vcamNotInstalled');
  await h.vcam.installDriver(); assert.equal(h.vcam.status().driver, 'installed');
  await h.vcam.dispose();
});
test('native injection sends frames and stops before uninstall; path passed as environment data', async () => {
  let invoked;
  const h = harness({ env: {}, execFile: (file, args, opts, cb) => {
    h.calls.push(file);
    if (file === 'powershell.exe') invoked = { args, opts };
    cb(null, '    (Default)    REG_SZ    C:\\app\\build\\vcam\\vrcpa-vcam.dll');
  } });
  assert.equal((await h.vcam.start(options)).ok, true);
  h.channel.port1.emit('message', { data: { ...options, seq: 1, buffer: new ArrayBuffer(1280*720*4) } });
  assert.ok(h.calls.includes('frame')); assert.ok(h.calls.includes('connected'));
  h.calls.length = 0;
  await h.vcam.uninstallDriver();
  assert.ok(h.calls.indexOf('stop') < h.calls.indexOf('powershell.exe'));
  assert.equal(invoked.opts.env.VRCPA_VCAM_DLL, resolveVcamPaths({ isPackaged: false, repoRoot: 'C:\\app' }).dllPath);
  assert.ok(!invoked.args[3].includes('C:\\app'));
  assert.match(invoked.args[3], /NativeErrorCode/);
  assert.match(invoked.args[3], /-Verb RunAs -WindowStyle Hidden/);
  await h.vcam.dispose();
});
test('missing driver, UAC cancellation, invalid parameters and unsupported platform', async () => {
  const h = harness({ env: {}, execFile: (file, args, opts, cb) => cb(new Error(file === 'reg.exe' ? 'missing' : '1223 canceled by the user')) });
  assert.equal((await h.vcam.start(options)).error, 'vcamNotInstalled');
  assert.equal((await h.vcam.installDriver()).error, 'vcamUacCancelled');
  assert.equal((await h.vcam.start({ ...options, fps: 120 })).error, 'vcamUnavailable');
  const unsupported = harness({ platform: 'linux', loadNative: () => assert.fail('must not load') });
  assert.equal((await unsupported.vcam.start(options)).error, 'unsupported');
  await h.vcam.dispose(); await unsupported.vcam.dispose();
});
test('session shutdown and camera off stop virtual output', async () => {
  let stops = 0;
  const fake = harness().vcam;
  const lc = createLiveCam({ platform: 'win32', createVcam: () => ({ ...fake, stop: async () => { stops++; } }), onStatusPush: () => {} });
  await lc.setCamera(false); assert.equal(stops, 1);
  await lc.endSession(); assert.equal(stops, 2);
  lc.dispose();
});
test('output settings are restricted to declared resolution and fps', () => {
  assert.deepEqual(sanitizeSettings({ livecam: { vcam: { resolution: '4k', fps: 120 } } }).livecam.vcam, { resolution: '1080p', fps: 30 });
  assert.deepEqual(sanitizeSettings({ livecam: { vcam: { resolution: '720p', fps: 60 } } }).livecam.vcam, { resolution: '720p', fps: 60 });
});

test('renderer sender limits in-flight frames and rejects stale acknowledgements', async () => {
  let listener;
  const oldWindow = global.window;
  global.window = { addEventListener: (name, cb) => { listener = cb; }, removeEventListener: () => {} };
  const bridge = require('../src/platform/bridge.ts');
  const oldApi = bridge.vrcpa;
  bridge.vrcpa = { livecam: { vcamStart: async () => ({ ok: true }), vcamStop: async () => {} } };
  try {
    const { createVcamOutputController } = require('../src/livecam/vcamOutput.ts');
    const output = createVcamOutputController();
    await output.start(options);
    const port = new Port();
    listener({ source: window, data: { __vrcpaLiveVcam: 'port' }, ports: [port] });
    assert.equal(output.canSend(), true);
    assert.equal(output.sendFrame(1280,720,new ArrayBuffer(1280*720*4)), true);
    assert.equal(output.canSend(), false);
    port.onmessage({ data: { ackSeq: 99 } }); assert.equal(output.canSend(), false);
    port.onmessage({ data: { ackSeq: 1 } }); assert.equal(output.canSend(performance.now()+40), true);
    assert.equal(output.sendFrame(1280,720,new ArrayBuffer(3)), false);
    await output.stop(); assert.equal(port.closed, true); assert.equal(output.canSend(), false);
    output.dispose();
  } finally { bridge.vrcpa = oldApi; global.window = oldWindow; }
});

test('stop cancels a pending driver query before native startup', async () => {
  let queried;
  const h = harness({ env: {}, execFile: (_file, _args, _opts, cb) => { queried = cb; } });
  const starting = h.vcam.start(options);
  await new Promise(resolve => setImmediate(resolve));
  await h.vcam.stop();
  queried(null, ' (Default) REG_SZ C:\\app\\build\\vcam\\vrcpa-vcam.dll');
  assert.equal((await starting).ok, false);
  assert.ok(!h.calls.includes('start'));
  await h.vcam.dispose();
});

test('rapid starts keep only the newest request and stop cancels queued starts', async () => {
  const h = harness();
  const first = h.vcam.start(options);
  const second = h.vcam.start({ width: 1920, height: 1080, fps: 60 });
  assert.equal((await first).error, 'busy');
  assert.equal((await second).ok, true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.vcam.status().width, 1920);
  const restarting = h.vcam.start(options);
  await h.vcam.stop();
  assert.equal((await restarting).error, 'busy');
  assert.equal(h.vcam.status().state, 'off');
  await h.vcam.dispose();
});

test('native frame failures acknowledge the frame and release output', async (t) => {
  for (const throws of [false, true]) await t.test(throws ? 'throws' : 'returns false', async () => {
    let stops = 0;
    const h = harness({ env: {}, loadNative: () => ({
      init() {}, start: () => true, stop: () => { stops++; }, isConnected: () => true,
      sendRgbaFrame: () => { if (throws) throw new Error('native failure'); return false; },
    }) });
    assert.equal((await h.vcam.start(options)).ok, true);
    const port = h.channel.port1;
    const before = stops;
    port.emit('message', { data: { ...options, seq: 5, buffer: new ArrayBuffer(1280*720*4) } });
    assert.deepEqual(port.sent, [{ ackSeq: 5 }]);
    assert.equal(port.closed, true);
    assert.equal(stops, before + 1);
    assert.equal(h.vcam.status().state, 'error');
    assert.equal(h.vcam.status().error, 'vcamUnavailable');
    assert.equal(h.vcam.status().fps, 0);
    await h.vcam.dispose();
  });
});

test('native stop failure cannot interrupt resource cleanup or trigger driver registration', async () => {
  const h = harness({ env: {}, loadNative: () => ({
    init() {}, start: () => true, stop: () => { throw new Error('stop failed'); },
    isConnected: () => false, sendRgbaFrame: () => true,
  }) });
  assert.equal((await h.vcam.start(options)).ok, true);
  const port = h.channel.port1;
  await assert.doesNotReject(h.vcam.stop());
  assert.equal(port.closed, true);
  assert.equal(h.vcam.status().state, 'off');
  assert.equal((await h.vcam.uninstallDriver()).error, 'vcamDriverBusy');
  assert.ok(!h.calls.includes('powershell.exe'));
  await h.vcam.dispose();
});

test('closing the renderer port releases native output', async () => {
  const h = harness({ env: {} });
  assert.equal((await h.vcam.start(options)).ok, true);
  h.channel.port1.emit('close');
  assert.equal(h.vcam.status().state, 'off');
  assert.ok(h.calls.includes('stop'));
  await h.vcam.dispose();
});

function livecamHarness(initialMode = 1) {
  const { flattenTree } = require('../electron/livecam/oscquery.cjs');
  let nowMs = 0, online = true, mode = initialMode, channel;
  const window = { isDestroyed: () => false, webContents: { postMessage() {}, send() {}, isDestroyed: () => false } };
  const lc = createLiveCam({
    platform: 'win32', now: () => nowMs, getWindow: () => window,
    checkVrchatRunning: async () => 'ok', discover: async () => online ? { httpUrl: 'http://fake' } : null,
    readTree: async () => {
      if (!online) throw new Error('offline');
      return flattenTree({ FULL_PATH: '/', CONTENTS: { usercamera: { FULL_PATH: '/usercamera', CONTENTS: {
        Mode: { FULL_PATH: '/usercamera/Mode', TYPE: 'i', VALUE: [mode] },
        Streaming: { FULL_PATH: '/usercamera/Streaming', TYPE: 'T', VALUE: [true] },
        Zoom: { FULL_PATH: '/usercamera/Zoom', TYPE: 'f', VALUE: [mode === 0 ? 'NaN' : 45] },
      } } } });
    },
    vcamDeps: { env: { VRCPA_LIVECAM_FAKE_VCAM: '1' }, now: () => nowMs,
      MessageChannelMain: class { constructor() { this.port1 = new Port(); this.port2 = new Port(); channel = this; } },
    },
    sessionDeps: { transport: { send: async () => {}, close() {} } },
    vrchatPollMs: 60000, oscPollMs: 60000, onStatusPush() {},
  });
  return { lc, get channel() { return channel; }, closeCamera: () => { mode = 0; }, disconnect: () => { online = false; }, setTime: (t) => { nowMs = t; } };
}

test('main status reports sliding FPS and external camera close stops output', async () => {
  const h = livecamHarness();
  try {
    await h.lc.setActive(true);
    await h.lc.pollNow();
    assert.equal((await h.lc.vcamStart(options)).ok, true);
    h.channel.port1.emit('message', { data: { ...options, seq: 1, buffer: new ArrayBuffer(1280*720*4) } });
    assert.equal(h.lc.getStatus().vcam.fps, 1);
    h.setTime(1001);
    assert.equal(h.lc.getStatus().vcam.fps, 0);
    h.closeCamera();
    await h.lc.pollNow();
    assert.equal(h.lc.getStatus().vcam.state, 'off');
    assert.equal(h.channel.port1.closed, true);
  } finally { h.lc.dispose(); }
});

test('output may be prepared while the game camera is already closed', async () => {
  const h = livecamHarness(0);
  try {
    await h.lc.setActive(true);
    await h.lc.pollNow();
    assert.equal((await h.lc.vcamStart(options)).ok, true);
    await h.lc.pollNow();
    assert.equal(h.lc.getStatus().vcam.state, 'running');
  } finally { h.lc.dispose(); }
});

test('OSC loss stops standalone virtual output even without a local camera session', async () => {
  const h = livecamHarness();
  try {
    await h.lc.setActive(true);
    await h.lc.pollNow();
    assert.equal((await h.lc.vcamStart(options)).ok, true);
    await h.lc.setActive(false);
    h.disconnect(); h.setTime(1000);
    await h.lc.pollNow();
    assert.equal(h.lc.getStatus().vcam.state, 'running');
    h.setTime(11000);
    await h.lc.pollNow();
    assert.equal(h.lc.getStatus().vcam.state, 'off');
    assert.equal(h.channel.port1.closed, true);
  } finally { h.lc.dispose(); }
});

test('shutdown prevents a concurrent output restart', async () => {
  const h = livecamHarness();
  try {
    const ending = h.lc.endSession();
    assert.equal((await h.lc.vcamStart(options)).error, 'busy');
    await ending;
    const closing = h.lc.setCamera(false);
    assert.equal((await h.lc.vcamStart(options)).error, 'busy');
    await closing;
    assert.equal(h.lc.getStatus().vcam.state, 'off');
    h.lc.dispose();
    assert.equal((await h.lc.vcamStart(options)).error, 'unsupported');
  } finally { h.lc.dispose(); }
});
