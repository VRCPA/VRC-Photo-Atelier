/**
 * End-to-end cross-process integration test for Stage 6 (`task/todo-161.md`):
 * Spawns the real Electron LiveCam Helper (`electron/livecam-helper-main.cjs`) against:
 *   - An in-process mock Tauri local bridge (`127.0.0.1:0`, Bearer token via env only)
 *   - `scripts/fake-vrchat-osc.cjs` (fake OSC/OSCQuery + fake PNG shutter)
 *   - `VRCPA_LIVECAM_FAKE_SPOUT=1` and `VRCPA_LIVECAM_FAKE_VCAM=1`
 *
 * Verifies:
 *   1. Authenticated snapshot load & protocol v1 registration (token never in CLI args).
 *   2. Single-writer rule: helper never creates `vrcpa-config.json` in `VRCPA_USER_DATA`.
 *   3. Tauri -> Helper `/helper/sync` pushes settings/workspace without write echo.
 *   4. Tauri -> Helper `/helper/mcp-call` executes `livecam_get_state`, `livecam_set_session`,
 *      `livecam_set_grade`, `livecam_move`, and `livecam_capture` with live Fake Spout frames.
 *   5. Post-capture auto-import handoff: album PNG -> `/bridge/import-paths` -> `/bridge/capture-imported`
 *      delivering `liveParams.exposure === 1.25` and `autoEdit: true` to Tauri.
 *   6. Graceful `/helper/shutdown` executes `shutdownLivecam` (restoring VL2 & closing camera over OSC)
 *      and exits cleanly with code 0 (zero orphan processes).
 */
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { startFakeServer } = require('./fake-vrchat-osc.cjs');
const { OSC_ADDR } = require('../electron/livecam/session.cjs');

const ROOT = path.resolve(__dirname, '..');
const DIST_LIVECAM = path.join(ROOT, 'dist-livecam');

function postJson(port, token, reqPath, body, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body ?? {}), 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': payload.byteLength,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { json = null; }
          resolve({ status: res.statusCode || 0, json, text });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`Timeout calling helper ${reqPath}`)));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  if (process.platform !== 'win32') {
    console.log('SKIP livecam-helper-bridge (Windows only)');
    return;
  }
  assert.ok(
    fs.existsSync(path.join(DIST_LIVECAM, 'livecam.html')),
    'dist-livecam/livecam.html missing — run `node scripts/build-livecam-helper.mjs --dist-only` first',
  );

  const tmpBase = path.join(ROOT, 'tmp');
  fs.mkdirSync(tmpBase, { recursive: true });
  const profile = fs.mkdtempSync(path.join(tmpBase, 'livecam-helper-e2e-'));
  const workspace = path.join(profile, 'workspace');
  const pictures = path.join(profile, 'pictures');
  const album = path.join(pictures, 'VRChat');
  const userData = path.join(profile, 'userdata');
  for (const dir of [workspace, album, userData]) fs.mkdirSync(dir, { recursive: true });

  const bridgeToken = crypto.randomBytes(32).toString('hex');
  const oscMessages = [];
  const bridgeHits = {
    snapshot: 0,
    register: 0,
    heartbeat: 0,
    settingsPatches: [],
    importPaths: [],
    captureImported: [],
  };

  let stateSettings = {
    language: 'zh',
    theme: 'dark',
    livecam: {
      enabled: true,
      autoEdit: true,
      moveSpeed: 1,
      timer: false,
      motion: 'auto',
      printMode: false,
      onboardingSeen: true,
      vcam: { resolution: '1080p', fps: 30 },
      guide: { style: 'thirds', orientation: 0, flip: false, aspect: 'original', cropOnEdit: false, safe: false, color: 'auto', opacity: 60, peaking: false },
    },
    mcp: { enabled: true, livecam: true, privacy: { auto: true, strictness: 'standard' } },
  };

  let helperReg = null;
  let resolveReg;
  const regPromise = new Promise((r) => { resolveReg = r; });

  const bridgeServer = http.createServer((req, res) => {
    const send = (code, obj) => {
      const text = JSON.stringify(obj);
      res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
      res.end(text);
    };
    const auth = String(req.headers.authorization || '').trim();
    if (auth !== `Bearer ${bridgeToken}`) return send(401, { error: 'Unauthorized' });
    if (req.headers.origin !== undefined) return send(403, { error: 'Origin forbidden' });

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      const body = bodyStr ? JSON.parse(bodyStr) : {};
      const urlPath = String(req.url || '').split('?')[0];

      if (req.method === 'GET' && urlPath === '/bridge/snapshot') {
        bridgeHits.snapshot += 1;
        return send(200, {
          protocolVersion: 1,
          workspace,
          settings: stateSettings,
          luts: [],
          vrcImport: { workspace, source: null, enabled: false, frequency: 'manual', progress: null, last: null },
          models: [],
        });
      }
      if (req.method === 'POST' && urlPath === '/bridge/register') {
        bridgeHits.register += 1;
        assert.equal(body.protocolVersion, 1);
        assert.ok(body.port > 0 && typeof body.token === 'string' && body.token.length >= 32);
        helperReg = body;
        resolveReg(body);
        return send(200, { ok: true, protocolVersion: 1 });
      }
      if (req.method === 'POST' && urlPath === '/bridge/heartbeat') {
        bridgeHits.heartbeat += 1;
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && urlPath === '/bridge/settings-patch') {
        bridgeHits.settingsPatches.push(body);
        stateSettings = {
          ...stateSettings,
          livecam: { ...stateSettings.livecam, ...(body.livecam || {}), enabled: true },
        };
        return send(200, { ok: true, settings: stateSettings });
      }
      if (req.method === 'POST' && urlPath === '/bridge/import-paths') {
        const imported = [];
        for (const src of body.paths || []) {
          const base = path.basename(src);
          const dst = path.join(workspace, base);
          fs.copyFileSync(src, dst);
          const st = fs.statSync(dst);
          imported.push({ rel: base, name: base, mtimeMs: st.mtimeMs, size: st.size, hasSidecar: false });
        }
        bridgeHits.importPaths.push({ paths: body.paths, entries: imported });
        return send(200, { ok: true, entries: imported });
      }
      if (req.method === 'POST' && urlPath === '/bridge/capture-imported') {
        bridgeHits.captureImported.push(body);
        return send(200, { ok: true, rel: body.rel, entry: body.entry });
      }
      if (req.method === 'POST' && urlPath === '/bridge/event') {
        return send(200, { ok: true });
      }
      return send(404, { error: 'Not found' });
    });
  });

  await new Promise((resolve) => bridgeServer.listen(0, '127.0.0.1', resolve));
  const bridgePort = bridgeServer.address().port;

  const fake = await startFakeServer({
    oscPort: 0,
    httpPort: 0,
    album,
    cameraClosed: false,
    onMessage(address, [value]) {
      oscMessages.push([address, value]);
    },
  });

  const packagedExe = process.env.VRCPA_TEST_HELPER_EXE;
  const electronExe = packagedExe || require('electron');
  const helperArgs = packagedExe ? [] : [path.join(ROOT, 'electron', 'livecam-helper-main.cjs')];
  const childEnv = {
    ...process.env,
    VRCPA_USER_DATA: userData,
    VRCPA_TEST_PICTURES: pictures,
    VRCPA_TEST_HIDDEN: '1',
    VRCPA_TEST_OFFSCREEN: '1',
    VRCPA_BRIDGE_PORT: String(bridgePort),
    VRCPA_BRIDGE_TOKEN: bridgeToken,
    VRCPA_BRIDGE_PROTOCOL: '1',
    VRCPA_PARENT_PID: String(process.pid),
    VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
    VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
    VRCPA_LIVECAM_FAKE_SPOUT: '1',
    VRCPA_LIVECAM_FAKE_VCAM: '1',
    VRCPA_LIVECAM_ALBUM: album,
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const helperLogs = [];
  const child = spawn(electronExe, helperArgs, {
    cwd: ROOT,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => helperLogs.push(c.toString('utf8')));
  child.stderr.on('data', (c) => helperLogs.push(c.toString('utf8')));

  let childExit = null;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      childExit = { code, signal };
      resolve(childExit);
    });
  });

  try {
    // 1. Wait for helper registration (up to 15s)
    const reg = await Promise.race([
      regPromise,
      exitPromise.then((e) => { throw new Error(`Helper exited early: ${JSON.stringify(e)}\n${helperLogs.join('')}`); }),
      delay(15_000).then(() => { throw new Error(`Timed out waiting for helper registration\n${helperLogs.join('')}`); }),
    ]);
    assert.ok(reg && reg.port > 0, 'Helper registered loopback control endpoint');
    assert.ok(bridgeHits.snapshot >= 1, 'Helper fetched initial snapshot from Tauri bridge');

    // Verify helper enforces auth on its own control endpoint
    const unauthHelper = await postJson(reg.port, 'wrong-token-1234567890', '/helper/focus', {});
    assert.equal(unauthHelper.status, 401, 'Helper rejects invalid Bearer token');

    // 2. Push /helper/sync from Tauri -> Helper
    const syncRes = await postJson(reg.port, reg.token, '/helper/sync', {
      workspace,
      settings: { ...stateSettings, theme: 'dark' },
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json?.ok, true);

    // 3. Poll livecam_get_state via /helper/mcp-call until LiveCamView & fake OSC are ready
    const mcpCall = async (name, args = {}) => {
      const r = await postJson(reg.port, reg.token, '/helper/mcp-call', { name, args }, 25_000);
      assert.equal(r.status, 200, `MCP HTTP error for ${name}: ${r.text}`);
      return r.json;
    };

    const waitState = async (pred, label, timeoutMs = 15_000) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        const res = await mcpCall('livecam_get_state');
        if (res?.ok && res.result?.content?.[0]?.text) {
          last = JSON.parse(res.result.content[0].text);
          if (pred(last)) return last;
        }
        await delay(150);
      }
      throw new Error(`Timed out waiting for ${label}. Last state: ${JSON.stringify(last)}\nLogs:\n${helperLogs.join('')}`);
    };

    await waitState(
      (s) => s.live_cam_page_open === true && s.checks?.osc === 'ok' && s.checks?.virtual_lens2 === 'ok' && s.checks?.vrcpa_plugin === 'ok',
      'LiveCam UI + Fake OSC/VL2/Rig ready',
    );

    // 4. Open camera via MCP -> verify Fake Spout delivers frames
    const sessRes = await mcpCall('livecam_set_session', { camera: true });
    assert.equal(sessRes.ok, true, `livecam_set_session failed: ${JSON.stringify(sessRes)}`);
    const openState = await waitState(
      (s) => s.camera === 'on' && s.preview?.receiving === true && s.preview?.width === 1280,
      'camera on + Fake Spout receiving 1280x720',
    );
    assert.equal(openState.preview.height, 720);

    // 5. Apply live color grade & move camera pose via MCP
    const gradeRes = await mcpCall('livecam_set_grade', { adjustments: { exposure: 1.25 } });
    assert.equal(gradeRes.ok, true, `livecam_set_grade failed: ${JSON.stringify(gradeRes)}`);

    const yawOffset = oscMessages.length;
    const moveRes = await mcpCall('livecam_move', { yaw: 18, duration: 0 });
    assert.equal(moveRes.ok, true, `livecam_move failed: ${JSON.stringify(moveRes)}`);
    const yawDeadline = Date.now() + 4000;
    while (Date.now() < yawDeadline && !oscMessages.slice(yawOffset).some(([a, v]) => a === OSC_ADDR.camYaw && v > 0.05)) {
      await delay(30);
    }
    assert.ok(
      oscMessages.slice(yawOffset).some(([a, v]) => a === OSC_ADDR.camYaw && v > 0.05),
      'MCP livecam_move forwarded pose to Fake OSC',
    );

    // 6. Trigger shutter via MCP -> fake VRChat writes PNG -> Helper imports via Tauri bridge & commits grade
    const capRes = await mcpCall('livecam_capture');
    assert.equal(capRes.ok, true, `livecam_capture failed: ${JSON.stringify(capRes)}`);
    const capDeadline = Date.now() + 15_000;
    while (Date.now() < capDeadline && bridgeHits.captureImported.length === 0) {
      await delay(100);
    }
    assert.equal(bridgeHits.captureImported.length, 1, 'Tauri bridge received post-capture handoff');
    const handoff = bridgeHits.captureImported[0];
    assert.equal(handoff.autoEdit, true, 'autoEdit flag propagated to Tauri');
    assert.equal(handoff.liveParams?.exposure, 1.25, 'liveParams grade propagated to Tauri');
    assert.ok(typeof handoff.rel === 'string' && handoff.rel.endsWith('.png'), 'Imported PNG rel returned');
    assert.ok(fs.existsSync(path.join(workspace, handoff.rel)), 'Captured photo imported into Tauri workspace');

    // 7. Verify Single-Writer rule: Helper NEVER wrote `vrcpa-config.json` directly
    assert.equal(
      fs.existsSync(path.join(userData, 'vrcpa-config.json')),
      false,
      'Helper must never write vrcpa-config.json directly (Tauri single-writer rule)',
    );

    // 8. Graceful shutdown via `/helper/shutdown` -> restores VL2 & closes camera cleanly
    const closeOffset = oscMessages.length;
    const shutdownRes = await postJson(reg.port, reg.token, '/helper/shutdown', {}, 8000);
    assert.equal(shutdownRes.status, 200);
    assert.equal(shutdownRes.json?.ok, true);

    const exited = await Promise.race([
      exitPromise,
      delay(8000).then(() => { throw new Error('Helper did not exit after /helper/shutdown'); }),
    ]);
    assert.equal(exited.code, 0, `Expected clean exit code 0, got ${JSON.stringify(exited)}`);

    const closeOsc = oscMessages.slice(closeOffset);
    assert.ok(
      closeOsc.some(([a, v]) => a === OSC_ADDR.cameraStreaming && v === false),
      'shutdownLivecam turned off VRChat camera streaming',
    );
    assert.ok(
      closeOsc.some(([a, v]) => a === OSC_ADDR.vl2Enable && v === 0),
      'shutdownLivecam disabled VirtualLens2 cleanly on exit',
    );

    console.log(
      JSON.stringify({
        ok: true,
        bridgePort,
        helperPort: reg.port,
        importedRel: handoff.rel,
        exposure: handoff.liveParams.exposure,
        heartbeats: bridgeHits.heartbeat,
      }),
    );
  } catch (err) {
    console.error('[livecam-helper-e2e] childExit=', childExit, 'bridgeHits=', JSON.stringify(bridgeHits), '\n[helperLogs]\n', helperLogs.join(''));
    throw err;
  } finally {
    if (!childExit && !child.killed) {
      try { child.kill(); } catch { /* ignore */ }
    }
    await fake.close().catch(() => {});
    bridgeServer.close();
    // On Windows, Chromium utility/GPU child processes can hold userData SQLite handles briefly after main exits.
    for (let i = 0; i < 6; i++) {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await delay(150);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
