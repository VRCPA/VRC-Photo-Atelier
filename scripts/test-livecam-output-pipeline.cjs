'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, MessageChannelMain } = require('electron');
const { startFakeServer } = require('./fake-vrchat-osc.cjs');
const { registerLiveCamIpc } = require('../electron/ipc/livecam.cjs');

const root = path.resolve(__dirname, '..');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-output-pipeline-')));
// Keep the app alive through asynchronous finally cleanup so rejection reaches
// the explicit app.exit(1) below, even after the last test window is destroyed.
app.on('window-all-closed', () => {});

async function main() {
  let server, fake, win, livecam;
  const errors = [];
  const timeout = setTimeout(() => { console.error('Output pipeline timed out'); app.exit(1); }, 90_000);
  try {
    await app.whenReady();
    fake = await startFakeServer({ oscPort: 0, httpPort: 0 });
    Object.assign(process.env, {
      VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
      VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
      VRCPA_LIVECAM_FAKE_SPOUT: '1080p',
      VRCPA_LIVECAM_FAKE_VCAM: '1',
    });
    livecam = registerLiveCamIpc(ipcMain, {
      storageCaller(event) {
        assert.equal(event.sender, win.webContents);
        assert.equal(event.senderFrame, event.sender.mainFrame);
      },
    });
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/native/**', '**/build/**'] } },
    });
    await server.listen();
    win = new BrowserWindow({
      width: 800, height: 600, show: false,
      webPreferences: { preload: path.join(root, 'electron/preload.cjs'), backgroundThrottling: false, offscreen: true },
    });
    win.webContents.on('console-message', (details) => { if (details.level === 'error') errors.push(details.message); });
    win.webContents.on('preload-error', (_event, _preload, error) => errors.push(String(error)));
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-livecam-output-pipeline.html`);
    if (process.argv.includes('--force-failure')) throw new Error('Intentional output pipeline failure');
    const js = (code) => win.webContents.executeJavaScript(code);
    async function waitFor(code, label) {
      for (let n = 0; n < 200; n++) {
        if (await js(code)) return;
        await delay(50);
      }
      throw new Error(`Timed out: ${label}; ${JSON.stringify(await js('window.pipeline?.snapshot()'))}; main=${JSON.stringify(livecam.getStatus().vcam)}`);
    }
    await waitFor('!!window.pipeline', 'fixture boot');
    await js('window.vrcpa.livecam.setActive(true)');
    await livecam.pollNow();
    assert.equal((await js('window.vrcpa.livecam.setCamera(true)')).ok, true);
    await waitFor('window.pipeline.snapshot().hasFrame', 'Spout preview');
    assert.equal((await js('window.pipeline.snapshot()')).hasOutputResources, false, 'No output allocation before start');

    // Probe both ordinary data and an ArrayBuffer through the exact preload
    // bridge before relying on the full GPU frame stream.
    await js('window.pipeline.expectProbe()');
    const { port1, port2 } = new MessageChannelMain();
    const probes = [];
    port1.on('message', ({ data }) => {
      probes.push(data?.probe === 'buffer' || data?.probe === 'largeBuffer'
        ? { probe: data.probe, length: data.buffer?.byteLength, bytes: data.buffer instanceof ArrayBuffer ? Array.from(new Uint8Array(data.buffer, 0, 4)) : null }
        : data);
      port1.postMessage({ probeAck: data?.probe });
    });
    port1.start();
    win.webContents.postMessage('livecam:vcamPort', null, [port2]);
    for (let n = 0; n < 100 && probes.length < 3; n++) await delay(20);
    await waitFor('window.pipeline.snapshot().probeAcks === 3', 'main-to-renderer probe acknowledgements');
    port1.close();
    assert.deepEqual(probes, [{ probe: 'scalar', value: 7 }, { probe: 'buffer', length: 4, bytes: [13, 29, 47, 255] }, { probe: 'largeBuffer', length: 1920 * 1080 * 4, bytes: [13, 29, 47, 255] }],
      `Renderer-to-main structured clone probe failed; isolated=${await js('crossOriginIsolated')}`);

    await js('window.pipeline.start({ width: 1920, height: 1080, fps: 30 })');
    await waitFor('(async () => window.pipeline.snapshot().frames >= 8 && (await window.vrcpa.livecam.getStatus()).vcam.fps >= 8)()', '1080p output received through structured clone');
    let status = livecam.getStatus();
    assert.equal(status.vcam.state, 'running');
    assert.equal(status.vcam.width, 1920);
    assert.equal(status.vcam.height, 1080);
    let snapshot = await js('window.pipeline.snapshot()');
    assert.equal(snapshot.frames, snapshot.retainedBuffers, 'Structured clone keeps each source ArrayBuffer owned by the renderer');
    assert.equal(snapshot.postArguments, 1, 'Frame messages must omit the ArrayBuffer transfer list');
    assert.ok(status.vcam.fps >= 8, 'Main must decode and accept actual frame buffers, not null messages');
    assert.deepEqual(snapshot.workSize, { w: 1920, h: 1080 }, 'Output preserves full work resolution in a small preview');
    const starts = snapshot.starts;

    await js('window.pipeline.configureView({ active: true, keepAlive: true, width: 127, height: 79 })');
    await delay(250);
    assert.equal(livecam.getStatus().vcam.width, 1920, 'Window resize must not change output size');

    // Block rAF entirely: keepAlive must use its timer with a display:none host.
    await js('window.pipeline.configureView({ active: false, keepAlive: true, hidden: true, blockRaf: true })');
    await delay(400);
    snapshot = await js('window.pipeline.snapshot()');
    const beforeBackground = snapshot.frames;
    await delay(1600);
    snapshot = await js('window.pipeline.snapshot()');
    assert.ok(snapshot.frames - beforeBackground >= 30, `30 fps timer pipeline should not halve throughput: ${JSON.stringify(snapshot)}`);
    assert.equal(snapshot.blockedRafRequests, 0, 'Background rendering must not depend on rAF');
    assert.equal(snapshot.starts, starts, 'Changing active state keeps the same engine and Spout source');
    assert.equal(snapshot.stops, 0);
    assert.deepEqual(snapshot.canvasSize, { w: 1920, h: 1080 }, 'Hidden host preserves source aspect ratio');
    assert.equal(livecam.getStatus().vcam.state, 'running');

    await js('window.pipeline.start({ width: 1280, height: 720, fps: 60 })');
    await delay(600);
    status = livecam.getStatus();
    assert.equal(status.vcam.width, 1280);
    assert.equal(status.vcam.height, 720);
    assert.ok(status.vcam.fps > 0);
    await js('window.pipeline.configureView({ active: true, keepAlive: true, width: 320, height: 180 })');
    await js('window.pipeline.stop()');
    await delay(200);
    status = livecam.getStatus();
    assert.equal(status.vcam.state, 'off');
    assert.equal((await js('window.pipeline.snapshot()')).hasOutputResources, false);

    await js('window.pipeline.configureView({ active: false, keepAlive: false })');
    await delay(200);
    snapshot = await js('window.pipeline.snapshot()');
    assert.equal(snapshot.hasEngine, false);
    assert.equal(snapshot.stops, 1);
    assert.equal(livecam.getStatus().spout.state, 'off');
    await js('window.pipeline.unmount()');
    await livecam.endSession();
    assert.deepEqual(errors, [], 'Renderer and preload must have no errors');
    console.log('Output pipeline: real preload/IPC/MessagePort, 1080p work size, cloned frame receipt and ownership, resize, hidden timer cadence, restart and cleanup passed');
  } finally {
    livecam?.dispose();
    win?.destroy();
    await server?.close();
    await fake?.close();
    clearTimeout(timeout);
  }
}

main().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
