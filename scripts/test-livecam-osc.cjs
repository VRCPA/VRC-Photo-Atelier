'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { test } = require('node:test');

const { encodeMessage, decodeMessage, int, float, bool, str } = require('../electron/livecam/osc-codec.cjs');
const {
  TYPE_A,
  TYPE_PTR,
  TYPE_SRV,
  encodeDnsName,
  encodeDnsQuery,
  decodeDnsPacket,
  extractVrchatServices,
} = require('../electron/livecam/mdns.cjs');
const { discover, flattenTree, interpret, readTree } = require('../electron/livecam/oscquery.cjs');
const { OSC_ADDR, createSession, encodeMarkerAxis } = require('../electron/livecam/session.cjs');
const { createLiveCam } = require('../electron/livecam/index.cjs');
const { startFakeServer } = require('./fake-vrchat-osc.cjs');

/* ============================== 1. OSC 编解码 ============================== */

test('OSC encodeMessage matches hand-computed bytes for float, bool T, and int', () => {
  // 1) /avatar/parameters/VRCPA_CamX ,f 0.2
  // Address length = 29 + 1 NUL = 30 → pad to 32 bytes (2 extra NULs)
  // Type tag ",f" length = 2 + 1 NUL = 3 → pad to 4 bytes (1 extra NUL)
  // Float32 BE(0.2) = 0x3e4ccccd
  const fBuf = encodeMessage('/avatar/parameters/VRCPA_CamX', [float(0.2)]);
  const expectedF = Buffer.concat([
    Buffer.from('/avatar/parameters/VRCPA_CamX\0\0\0', 'ascii'),
    Buffer.from(',f\0\0', 'ascii'),
    Buffer.from([0x3e, 0x4c, 0xcc, 0xcd]),
  ]);
  assert.deepEqual(fBuf, expectedF);

  // 2) /usercamera/Streaming ,T
  // Address length = 21 + 1 NUL = 22 → pad to 24 bytes (2 extra NULs)
  // Type tag ",T" → 4 bytes, 0 payload bytes
  const tBuf = encodeMessage('/usercamera/Streaming', [bool(true)]);
  const expectedT = Buffer.concat([
    Buffer.from('/usercamera/Streaming\0\0\0', 'ascii'),
    Buffer.from(',T\0\0', 'ascii'),
  ]);
  assert.deepEqual(tBuf, expectedT);

  // 3) /usercamera/Mode ,i 2
  // Address length = 16 + 1 NUL = 17 → pad to 20 bytes (3 extra NULs)
  // Type tag ",i" → 4 bytes
  // Int32 BE(2) = 0x00000002
  const iBuf = encodeMessage('/usercamera/Mode', [int(2)]);
  const expectedI = Buffer.concat([
    Buffer.from('/usercamera/Mode\0\0\0\0', 'ascii'),
    Buffer.from(',i\0\0', 'ascii'),
    Buffer.from([0x00, 0x00, 0x00, 0x02]),
  ]);
  assert.deepEqual(iBuf, expectedI);
});

test('OSC decode(encode(x)) roundtrip and unknown tag rejection', () => {
  const cases = [
    ['/avatar/parameters/VRCPA_CamX', [float(0.2)]],
    ['/usercamera/Streaming', [bool(true)]],
    ['/usercamera/Streaming', [bool(false)]],
    ['/usercamera/Mode', [int(2)]],
    ['/usercamera/Mode', [int(-42)]],
    ['/avatar/change', [str('avtr_12345')]],
    ['/multi', [int(1), float(-0.5), str('ok'), bool(true), bool(false)]],
  ];
  for (const [address, args] of cases) {
    const decoded = decodeMessage(encodeMessage(address, args));
    assert.equal(decoded.address, address);
    assert.equal(decoded.args.length, args.length);
    for (let i = 0; i < args.length; i++) {
      assert.equal(decoded.args[i].type, args[i].type);
      if (args[i].type === 'f') {
        assert.ok(Math.abs(decoded.args[i].value - args[i].value) < 1e-6);
      } else {
        assert.equal(decoded.args[i].value, args[i].value);
      }
    }
  }
  const bad = Buffer.concat([Buffer.from('/x\0\0', 'ascii'), Buffer.from(',b\0\0', 'ascii')]);
  assert.throws(() => decodeMessage(bad), /Unsupported OSC type tag/);
});

/* ============================== 2. DNS / mDNS ============================== */

test('mDNS packet decoder handles DNS name compression pointers and extracts VRChat services', () => {
  const q = encodeDnsQuery(['_oscjson._tcp.local', '_osc._udp.local']);
  assert.equal(q.readUInt16BE(4), 2);

  // Hand-build a DNS response with compression pointers:
  // Header: 12 bytes, QD=0, AN=2, NS=0, AR=3
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8400, 2); // response
  header.writeUInt16BE(2, 6); // 2 answers (PTR oscjson + PTR osc)
  header.writeUInt16BE(3, 10); // 3 additionals (SRV oscjson + SRV osc + A host)

  const chunks = [header];
  let offset = 12;
  const push = (b) => { chunks.push(b); const start = offset; offset += b.length; return start; };
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n, 0); return b; };
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
  const ptrTo = (off) => u16(0xc000 | off);

  // Record 1: PTR _oscjson._tcp.local → VRChat-Client-12345._oscjson._tcp.local (uses compression pointer!)
  const offOscjsonSvc = push(encodeDnsName('_oscjson._tcp.local'));
  push(u16(TYPE_PTR)); push(u16(1)); push(u32(120));
  const instPrefix = Buffer.concat([Buffer.from([19]), Buffer.from('VRChat-Client-12345', 'ascii')]);
  const rdataPtr1 = Buffer.concat([instPrefix, ptrTo(offOscjsonSvc)]);
  push(u16(rdataPtr1.length));
  const offOscjsonInst = push(rdataPtr1);

  // Record 2: PTR _osc._udp.local → VRChat-Client-12345._osc._udp.local
  const offOscSvc = push(encodeDnsName('_osc._udp.local'));
  push(u16(TYPE_PTR)); push(u16(1)); push(u32(120));
  const rdataPtr2 = Buffer.concat([instPrefix, ptrTo(offOscSvc)]);
  push(u16(rdataPtr2.length));
  const offOscInst = push(rdataPtr2);

  // Record 3: SRV (pointer to offOscjsonInst) port 54321 target vrc-pc.local
  push(ptrTo(offOscjsonInst));
  push(u16(TYPE_SRV)); push(u16(1)); push(u32(120));
  const targetName = encodeDnsName('vrc-pc.local');
  push(u16(6 + targetName.length));
  push(u16(0)); push(u16(0)); push(u16(54321));
  const offHost = push(targetName);

  // Record 4: SRV (pointer to offOscInst) port 9001 target (pointer to offHost)
  push(ptrTo(offOscInst));
  push(u16(TYPE_SRV)); push(u16(1)); push(u32(120));
  push(u16(8));
  push(u16(0)); push(u16(0)); push(u16(9001));
  push(ptrTo(offHost));

  // Record 5: A (pointer to offHost) → 127.0.0.1
  push(ptrTo(offHost));
  push(u16(TYPE_A)); push(u16(1)); push(u32(120));
  push(u16(4));
  push(Buffer.from([127, 0, 0, 1]));

  const packet = Buffer.concat(chunks);
  const decoded = decodeDnsPacket(packet);
  assert.equal(decoded.records.length, 5);
  const services = extractVrchatServices(decoded.records);
  assert.deepEqual(services.oscjson, {
    name: 'VRChat-Client-12345._oscjson._tcp.local',
    host: '127.0.0.1',
    port: 54321,
  });
  assert.deepEqual(services.osc, {
    name: 'VRChat-Client-12345._osc._udp.local',
    host: '127.0.0.1',
    port: 9001,
  });
});

test('discover uses env override and defaults oscPort to 9000 when _osc._udp is missing', async () => {
  const fromEnv = await discover({
    env: {
      VRCPA_LIVECAM_OSCQUERY: 'http://127.0.0.1:9123/',
      VRCPA_LIVECAM_OSC: '127.0.0.1:9005',
    },
  });
  assert.deepEqual(fromEnv, { httpUrl: 'http://127.0.0.1:9123', oscHost: '127.0.0.1', oscPort: 9005, fromEnv: true });

  const fromMdns = await discover({
    env: {},
    query: async () => ({
      oscjson: { name: 'VRChat-Client-1._oscjson._tcp.local', host: '127.0.0.1', port: 61234 },
      osc: null,
    }),
  });
  assert.deepEqual(fromMdns, { httpUrl: 'http://127.0.0.1:61234', oscHost: '127.0.0.1', oscPort: 9000, fromEnv: false });
});

/* ============================== 3. interpret ============================== */

function buildFullMap(overrides = {}) {
  const entries = {
    '/avatar/change': { type: 's', value: ['avtr_aaa'] },
    '/avatar/parameters/VirtualLens2_Enable': { type: 'i', value: [0] },
    '/avatar/parameters/VirtualLens2_ExternalPose': { type: 'i', value: [0] },
    '/avatar/parameters/VirtualLens2_Zoom': { type: 'f', value: [0.4] },
    '/avatar/parameters/VirtualLens2_Aperture': { type: 'f', value: [0.5] },
    '/avatar/parameters/VirtualLens2_Exposure': { type: 'f', value: [0.5] },
    '/avatar/parameters/VirtualLens2_Zoom_Min': { type: 'f', value: [12] },
    '/avatar/parameters/VirtualLens2_Zoom_Max': { type: 'f', value: [300] },
    '/avatar/parameters/VirtualLens2_Aperture_Min': { type: 'f', value: [1] },
    '/avatar/parameters/VirtualLens2_Aperture_Max': { type: 'f', value: [22] },
    '/avatar/parameters/VirtualLens2_Exposure_Range': { type: 'f', value: [3] },
    '/avatar/parameters/VRCPA_CamX': { type: 'f', value: [0.1] },
    '/avatar/parameters/VRCPA_CamY': { type: 'f', value: [0.2] },
    '/avatar/parameters/VRCPA_CamZ': { type: 'f', value: [-0.3] },
    '/avatar/parameters/VRCPA_CamYaw': { type: 'f', value: [0.25] },
    '/avatar/parameters/VRCPA_CamPitch': { type: 'f', value: [-0.1] },
    '/usercamera/Mode': { type: 'i', value: [1] },
    '/usercamera/Streaming': { type: 'T', value: [false] },
    '/usercamera/Zoom': { type: 'f', value: [45] },
    ...overrides,
  };
  const m = new Map();
  for (const [k, v] of Object.entries(entries)) {
    if (v !== null) m.set(k, v);
  }
  return m;
}

test('interpret handles full VL2+rig, missing VL2, missing rig, spaced names, and missing ranges', () => {
  // Full
  const full = interpret(buildFullMap());
  assert.equal(full.vl2, 'ok');
  assert.equal(full.rig, 'ok');
  assert.equal(full.avatarId, 'avtr_aaa');
  assert.deepEqual(full.pose, { x: 0.1, y: 0.2, z: -0.3, yaw: 0.25, pitch: -0.1 });
  assert.deepEqual(full.lens, { zoom: 0.4, aperture: 0.5, exposure: 0.5 });
  assert.deepEqual(full.lensRanges, { zoomMin: 12, zoomMax: 300, apertureMin: 1, apertureMax: 22, exposureRange: 3 });
  assert.deepEqual(full.camera, {
    mode: 1,
    streaming: false,
    open: true,
    hasModeNode: true,
    hasStreamingNode: true,
    hasZoomNode: true,
  });

  const photoWithUnavailableZoom = interpret(buildFullMap({
    '/usercamera/Zoom': { type: 'f', value: ['NaN'] },
  }));
  assert.equal(photoWithUnavailableZoom.camera.open, true);

  const closedWithRetainedZoom = interpret(buildFullMap({
    '/usercamera/Mode': { type: 'i', value: [0] },
  }));
  assert.equal(closedWithRetainedZoom.camera.open, false);

  // Stream(2) and Print(5) also report Zoom="NaN" when reopened; Mode > 0 means open
  const streamWithNanZoom = interpret(buildFullMap({
    '/usercamera/Mode': { type: 'i', value: [2] },
    '/usercamera/Streaming': { type: 'T', value: [true] },
    '/usercamera/Zoom': { type: 'f', value: ['NaN'] },
  }));
  assert.equal(streamWithNanZoom.camera.open, true);

  const streamOffWithNanZoom = interpret(buildFullMap({
    '/usercamera/Mode': { type: 'i', value: [2] },
    '/usercamera/Streaming': { type: 'T', value: [false] },
    '/usercamera/Zoom': { type: 'f', value: ['NaN'] },
  }));
  assert.equal(streamOffWithNanZoom.camera.open, true);

  const printWithNanZoom = interpret(buildFullMap({
    '/usercamera/Mode': { type: 'i', value: [5] },
    '/usercamera/Streaming': { type: 'T', value: [true] },
    '/usercamera/Zoom': { type: 'f', value: ['NaN'] },
  }));
  assert.equal(printWithNanZoom.camera.open, true);

  // Without a Mode value, fall back to Zoom
  const missingModeWithNanZoom = interpret(buildFullMap({
    '/usercamera/Mode': { type: 'i', value: null },
    '/usercamera/Zoom': { type: 'f', value: ['NaN'] },
  }));
  assert.equal(missingModeWithNanZoom.camera.open, false);

  // --no-camera-values (no VALUE on Mode/Zoom): open=null
  const noCamVals = interpret(buildFullMap({
    '/usercamera/Mode': { type: 'i', value: null },
    '/usercamera/Streaming': { type: 'T', value: null },
    '/usercamera/Zoom': { type: 'f', value: null },
  }));
  assert.equal(noCamVals.camera.open, null);

  // Missing VL2
  const noVl2 = interpret(buildFullMap({
    '/avatar/parameters/VirtualLens2_Enable': null,
    '/avatar/parameters/VirtualLens2_ExternalPose': null,
  }));
  assert.equal(noVl2.vl2, 'fail');
  assert.equal(noVl2.rig, 'ok');

  // Missing one VRCPA_Cam* axis
  const noRig = interpret(buildFullMap({ '/avatar/parameters/VRCPA_CamPitch': null }));
  assert.equal(noRig.vl2, 'ok');
  assert.equal(noRig.rig, 'fail');
  assert.equal(noRig.pose, null);

  // Space-separated VL2 names + missing ranges
  const spaced = interpret(buildFullMap({
    '/avatar/parameters/VirtualLens2_Enable': null,
    '/avatar/parameters/VirtualLens2_ExternalPose': null,
    '/avatar/parameters/VirtualLens2 Enable': { type: 'i', value: [1] },
    '/avatar/parameters/VirtualLens2 ExternalPose': { type: 'i', value: [1] },
    '/avatar/parameters/VirtualLens2_Zoom_Min': null,
  }));
  assert.equal(spaced.vl2, 'ok');
  assert.equal(spaced.addresses.vl2Enable, '/avatar/parameters/VirtualLens2 Enable');
  assert.equal(spaced.addresses.vl2ExternalPose, '/avatar/parameters/VirtualLens2 ExternalPose');
  assert.deepEqual(spaced.vl2Values, { enable: 1, externalPose: 1 });
  assert.equal(spaced.lensRanges, null);
});

test('OSC disconnects when the camera namespace is empty, even with built-in avatar parameters', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'livecam', 'oscquery-tree.json'), 'utf8'));
  const info = interpret(flattenTree(fixture));
  assert.equal(info.oscEnabled, true);
  assert.equal(info.vl2, 'ok');
  assert.equal(info.rig, 'ok');
  assert.equal(info.avatarId, 'avtr_00000000-0000-0000-0000-000000000001');
  assert.deepEqual(info.lensRanges, { zoomMin: 12, zoomMax: 300, apertureMin: 1, apertureMax: 22, exposureRange: 3 });
  assert.deepEqual(info.camera, {
    mode: 0,
    streaming: false,
    open: false,
    hasModeNode: true,
    hasStreamingNode: true,
    hasZoomNode: true,
  });

  // Built-in avatar parameters remain available after toggling OSC off.
  const oscOffTree = flattenTree({
    FULL_PATH: '/',
    CONTENTS: {
      usercamera: { FULL_PATH: '/usercamera', CONTENTS: {} },
      avatar: {
        FULL_PATH: '/avatar',
        CONTENTS: {
          parameters: {
            FULL_PATH: '/avatar/parameters',
            CONTENTS: {
              IsLocal: { FULL_PATH: '/avatar/parameters/IsLocal', TYPE: 'T', VALUE: [true] },
            },
          },
        },
      },
    },
  });
  const offInfo = interpret(oscOffTree);
  assert.equal(offInfo.oscEnabled, false);

  let tree = flattenTree(fixture);
  const lc = createLiveCam({
    platform: 'win32',
    checkVrchatRunning: async () => 'ok',
    discover: async () => ({ httpUrl: 'http://fake', oscHost: '127.0.0.1', oscPort: 9000, fromEnv: true }),
    readTree: async () => tree,
    sessionDeps: { transport: { send: async () => {} } },
    vrchatPollMs: 60000,
    oscPollMs: 60000,
    onStatusPush: () => {},
  });
  try {
    await lc.setActive(true);
    await lc.pollNow();
    assert.equal(lc.getStatus().osc, 'ok');
    assert.ok(lc.getStatus().lens);
    tree = oscOffTree;
    assert.deepEqual(await lc.setCamera(true), { ok: false, error: 'oscUnavailable' });
    await lc.pollNow();
    assert.equal(lc.getStatus().osc, 'fail');
    assert.equal(lc.getStatus().lens, null);
    assert.equal(lc.getStatus().pose, null);
    tree = flattenTree(fixture);
    await lc.pollNow();
    assert.equal(lc.getStatus().osc, 'ok');
  } finally {
    lc.dispose();
  }
});

/* ============================== 4. 会话状态机 ============================== */

function makeHarness(initial = {}, deps = {}) {
  const sent = [];
  const state = {
    osc: 'ok',
    vl2: 'ok',
    rig: 'ok',
    avatarId: 'avtr_1',
    camera: { mode: 1, streaming: false, open: true, hasModeNode: true, hasStreamingNode: true, hasZoomNode: true },
    vl2Values: { enable: 0, externalPose: 0 },
    addresses: {},
    pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    lens: { zoom: 0.5, aperture: 0.5, exposure: 0.5 },
    lensRanges: null,
    ...initial,
  };
  let nowMs = 1000;
  let sleepGate = null;
  const session = createSession({
    transport: {
      send: async (address, args) => {
        sent.push({ address, args });
        // Echo camera mode/streaming into fake state so readCurrent sees them
        if (address === OSC_ADDR.cameraMode && state.camera && !(initial.noVrcPlus && args[0].value === 5)) state.camera.mode = args[0].value;
        if (address === OSC_ADDR.cameraStreaming && state.camera) state.camera.streaming = args[0].value;
        if (address === OSC_ADDR.vl2Enable) state.vl2Values.enable = args[0].value;
        if (address === OSC_ADDR.vl2ExternalPose) state.vl2Values.externalPose = args[0].value;
        if (address === state.addresses.anchorWorldLock) state.worldLocked = args[0].value > 0.5;
        if (address === state.addresses.marker) state.markerVisible = args[0].type === 'T' ? true : args[0].type === 'F' ? false : Boolean(args[0].value);
      },
      close: () => {},
    },
    readCurrent: async () => ({ ...state, camera: state.camera ? { ...state.camera } : null, vl2Values: { ...state.vl2Values } }),
    sleep: async (ms) => {
      nowMs += ms;
      if (sleepGate) await sleepGate();
    },
    now: () => nowMs,
    modeToStreamDelayMs: 10,
    verifyTimeoutMs: 50,
    verifyPollMs: 10,
    ...deps,
  });
  session.applyPollSnapshot(state);
  return { session, sent, state, setSleepGate: (fn) => { sleepGate = fn; } };
}

test('setCamera(true) and setCamera(false) send exact OSC sequence and restore snapshot', async () => {
  const { session, sent } = makeHarness();
  const resOpen = await session.setCamera(true);
  assert.deepEqual(resOpen, { ok: true });
  assert.equal(session.getState().camera, 'on');
  assert.equal(session.getState().takeover, true);

  assert.deepEqual(
    sent.map((m) => [m.address, m.args[0].type, m.args[0].value]),
    [
      [OSC_ADDR.camX, 'f', 0],
      [OSC_ADDR.camY, 'f', 0],
      [OSC_ADDR.camZ, 'f', 0],
      [OSC_ADDR.camYaw, 'f', 0],
      [OSC_ADDR.camPitch, 'f', 0],
      [OSC_ADDR.vl2Enable, 'i', 1],
      [OSC_ADDR.vl2ExternalPose, 'i', 1],
      [OSC_ADDR.cameraMode, 'i', 2],
      [OSC_ADDR.cameraStreaming, 'T', true],
    ],
  );

  sent.length = 0;
  const resClose = await session.setCamera(false);
  assert.deepEqual(resClose, { ok: true });
  assert.equal(session.getState().camera, 'off');
  assert.equal(session.getState().takeover, false);

  assert.deepEqual(
    sent.map((m) => [m.address, m.args[0].type, m.args[0].value]),
    [
      [OSC_ADDR.cameraStreaming, 'F', false],
      [OSC_ADDR.cameraMode, 'i', 1],
      [OSC_ADDR.vl2ExternalPose, 'i', 0],
      [OSC_ADDR.vl2Enable, 'i', 0],
    ],
  );
});

test('roll is an optional Float and updates only its advertised OSC address', async () => {
  const rollAddress = '/avatar/parameters/VRCPA CamRoll';
  const current = interpret(buildFullMap({ [rollAddress]: { type: 'f', value: [0.25] } }));
  assert.equal(current.pose.roll, 0.25);
  assert.equal(current.addresses.camRoll, rollAddress);
  assert.equal(interpret(buildFullMap({ [rollAddress]: { type: 'i', value: [1] } })).pose.roll, undefined);

  const { session, state, sent } = makeHarness({ pose: current.pose, addresses: current.addresses });
  assert.ok((await session.setCamera(true)).ok);
  assert.deepEqual(sent.filter(({ address }) => address === rollAddress).map(({ args }) => args[0]), [{ type: 'f', value: 0.25 }]);
  sent.length = 0;
  assert.ok(session.setPose({ ...current.pose, roll: -0.5 }));
  assert.deepEqual(sent.map(({ address, args }) => [address, args[0].value]), [[rollAddress, -0.5]]);

  session.applyPollSnapshot({ ...state, addresses: {}, pose: interpret(buildFullMap()).pose });
  sent.length = 0;
  assert.ok(session.setPose({ ...current.pose, roll: 0.75 }));
  assert.equal(sent.length, 0);
});

test('world lock is optional and verified against the advertised Avatar parameter', async () => {
  assert.equal(interpret(buildFullMap()).worldLocked, null);
  const address = '/avatar/parameters/VRCPA AnchorWorldLock';
  const lock = interpret(buildFullMap({ [address]: { type: 'f', value: [0] } }));
  assert.equal(lock.worldLocked, false);
  assert.equal(lock.addresses.anchorWorldLock, address);
  const { session, state, sent } = makeHarness(lock);
  assert.deepEqual(await session.setWorldLock(true), { ok: true });
  assert.equal(session.getState().worldLocked, true);
  assert.deepEqual(await session.setWorldLock(true), { ok: true });
  assert.deepEqual(await session.setWorldLock(false), { ok: true });
  assert.equal(session.getState().worldLocked, false);
  assert.deepEqual(sent.map(packet => [packet.address, packet.args[0].type, packet.args[0].value]), [[address, 'f', 1], [address, 'f', 0]]);

  state.avatarId = 'next-during-read';
  assert.deepEqual(await session.setWorldLock(true), { ok: false, error: 'noWorldLock' });
  assert.equal(sent.length, 2);
  state.addresses = {};
  state.worldLocked = null;
  session.applyPollSnapshot(state);
  assert.deepEqual(await session.setWorldLock(true), { ok: false, error: 'noWorldLock' });
  assert.equal(sent.length, 2);
});

test('remote marker is optional, auto-toggles with takeover/camera, and supports manual toggle', async () => {
  assert.equal(interpret(buildFullMap()).markerVisible, null);
  const address = '/avatar/parameters/VRCPA_Marker';
  const withMarker = interpret(buildFullMap({ [address]: { type: 'F', value: [false] } }));
  assert.equal(withMarker.markerVisible, false);
  assert.equal(withMarker.addresses.marker, address);

  const { session, state, sent } = makeHarness(withMarker);
  // Opening camera enables takeover and turns on marker
  assert.deepEqual(await session.setCamera(true), { ok: true });
  assert.equal(session.getState().markerVisible, true);
  assert.ok(sent.some((p) => p.address === address && p.args[0].type === 'T'));

  // Manual toggle off & back on
  sent.length = 0;
  assert.deepEqual(await session.setMarkerVisible(false), { ok: true });
  assert.equal(session.getState().markerVisible, false);
  assert.deepEqual(await session.setMarkerVisible(true), { ok: true });
  assert.equal(session.getState().markerVisible, true);
  assert.deepEqual(sent.map((p) => [p.address, p.args[0].type]), [[address, 'F'], [address, 'T']]);

  // Closing camera automatically hides marker
  sent.length = 0;
  assert.deepEqual(await session.setCamera(false), { ok: true });
  assert.equal(session.getState().markerVisible, false);
  assert.ok(sent.some((p) => p.address === address && p.args[0].type === 'F'));

  // Avatar without marker returns noMarker gracefully
  state.addresses = {};
  state.markerVisible = null;
  session.applyPollSnapshot(state);
  assert.deepEqual(await session.setMarkerVisible(true), { ok: false, error: 'noMarker' });
});

test('remote marker pose uses exact piecewise near-field encoding when VRCPA_MarkerX/Y/Z are present', async () => {
  // Verify exact breakpoints matching VRCPA_CAMPOS_Marker.controller BlendTree
  assert.equal(encodeMarkerAxis(0), 0);
  assert.ok(Math.abs(encodeMarkerAxis(0.1) - 0.3) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(0.2) - 0.6) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(-0.2) + 0.6) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(0.35) - 0.725) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(0.5) - 0.85) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(0.75) - 0.925) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(1.0) - 1.0) < 1e-6);
  assert.ok(Math.abs(encodeMarkerAxis(-1.0) + 1.0) < 1e-6);

  const full = interpret(buildFullMap({
    '/avatar/parameters/VRCPA_Marker': { type: 'F', value: [false] },
    '/avatar/parameters/VRCPA_MarkerX': { type: 'f', value: [0] },
    '/avatar/parameters/VRCPA_MarkerY': { type: 'f', value: [0] },
    '/avatar/parameters/VRCPA_MarkerZ': { type: 'f', value: [0] },
  }));
  assert.equal(full.addresses.markerX, '/avatar/parameters/VRCPA_MarkerX');
  assert.equal(full.addresses.markerY, '/avatar/parameters/VRCPA_MarkerY');
  assert.equal(full.addresses.markerZ, '/avatar/parameters/VRCPA_MarkerZ');

  const { session, sent } = makeHarness(full);
  sent.length = 0;
  assert.ok(session.setPose({ x: 0.2, y: -0.5, z: 0.1, yaw: 0, pitch: 0 }));
  const mx = sent.find((p) => p.address === '/avatar/parameters/VRCPA_MarkerX');
  const my = sent.find((p) => p.address === '/avatar/parameters/VRCPA_MarkerY');
  const mz = sent.find((p) => p.address === '/avatar/parameters/VRCPA_MarkerZ');
  assert.ok(mx && Math.abs(mx.args[0].value - 0.6) < 1e-5);
  assert.ok(my && Math.abs(my.args[0].value + 0.85) < 1e-5);
  assert.ok(mz && Math.abs(mz.args[0].value - 0.3) < 1e-5);
});

test('camera guard: never sends /usercamera/* when VRChat camera is closed (open=false)', async () => {
  // 1) Trying to open when VRChat camera is closed returns vrcCameraClosed and sends ZERO OSC messages
  const closed = makeHarness({
    camera: { mode: 0, streaming: false, open: false, hasModeNode: true, hasStreamingNode: true, hasZoomNode: true },
  });
  assert.deepEqual(await closed.session.setCamera(true), { ok: false, error: 'vrcCameraClosed' });
  assert.equal(closed.sent.length, 0);
  assert.equal(closed.session.getState().camera, 'off');
  assert.equal(closed.session.getState().error, 'vrcCameraClosed');
  assert.deepEqual(await closed.session.sendCapture(), { ok: false, error: 'vrcCameraClosed' });
  assert.equal(closed.sent.length, 0);

  // 2) If user manually closed VRChat camera mid-session, setCamera(false) skips /usercamera/* and only restores VL2
  const midClose = makeHarness();
  assert.deepEqual(await midClose.session.setCamera(true), { ok: true });
  midClose.sent.length = 0;
  midClose.state.camera.mode = 0;
  midClose.state.camera.open = false;
  assert.deepEqual(await midClose.session.setCamera(false), { ok: true });
  assert.deepEqual(
    midClose.sent.map((m) => [m.address, m.args[0].value]),
    [
      [OSC_ADDR.vl2ExternalPose, 0],
      [OSC_ADDR.vl2Enable, 0],
    ],
  );
});

test('reopening Stream/Spout with Zoom=NaN reconnects cleanly after closing camera or losing OSC', async (t) => {
  const interrupted = {
    'camera closes': (state) => { state.camera = { ...state.camera, mode: 0, open: false }; return state; },
    'OSC becomes unavailable': (state) => { state.osc = 'fail'; state.camera = null; return state; },
  };
  for (const [name, interruption] of Object.entries(interrupted)) {
    await t.test(name, async () => {
      const { session, state, sent } = makeHarness({
        camera: {
          mode: 2, streaming: true, hasModeNode: true, hasStreamingNode: true, hasZoomNode: true,
          get open() { return this.mode > 0; },
        },
      });
      assert.deepEqual(await session.setCamera(true), { ok: true });
      assert.equal(session.getState().vrcCameraOpen, true);

      session.applyPollSnapshot(interruption(state));
      assert.notEqual(session.getState().vrcCameraOpen, true);
      sent.length = 0;
      if (name === 'camera closes') {
        assert.deepEqual(await session.sendCapture(), { ok: false, error: 'vrcCameraClosed' });
        assert.deepEqual(await session.setCamera(false), { ok: true });
        assert.equal(sent.some(({ address }) => address.startsWith('/usercamera/')), false);
      } else {
        assert.deepEqual(await session.sendCapture(), { ok: false, error: 'oscUnavailable' });
        await session.setCamera(false);
      }

      // Reopen camera directly in Stream/Spout mode with Zoom="NaN"
      const reopened = interpret(buildFullMap({
        '/usercamera/Mode': { type: 'i', value: [2] },
        '/usercamera/Streaming': { type: 'T', value: [true] },
        '/usercamera/Zoom': { type: 'f', value: ['NaN'] },
      }));
      assert.equal(reopened.camera.open, true);
      state.osc = 'ok';
      state.camera = { ...reopened.camera };
      session.applyPollSnapshot(state);
      assert.equal(session.getState().vrcCameraOpen, true);
      assert.deepEqual(await session.setCamera(true), { ok: true });
    });
  }
});

test('starting a stream requires a fresh OSC read even with Photo mode in the last poll', async () => {
  const state = interpret(buildFullMap({ '/usercamera/Zoom': { type: 'f', value: ['NaN'] } }));
  const sent = [];
  const session = createSession({
    readCurrent: async () => { throw new Error('OSCQuery unavailable'); },
    transport: { send: async (address) => { sent.push(address); } },
  });
  session.applyPollSnapshot({ ...state, osc: 'ok' });
  assert.deepEqual(await session.setCamera(true), { ok: false, error: 'oscUnavailable' });
  assert.deepEqual(sent, []);
});

test('setCamera(false) preserves pre-existing Stream mode=2 and Streaming=true', async () => {
  const { session, sent } = makeHarness({
    camera: { mode: 2, streaming: true, hasModeNode: true, hasStreamingNode: true },
    vl2Values: { enable: 1, externalPose: 0 },
  });
  await session.setCamera(true);
  sent.length = 0;
  await session.setCamera(false);
  assert.deepEqual(
    sent.map((m) => [m.address, m.args[0].type, m.args[0].value]),
    [
      [OSC_ADDR.cameraStreaming, 'T', true],
      [OSC_ADDR.cameraMode, 'i', 2],
      [OSC_ADDR.vl2ExternalPose, 'i', 0],
      [OSC_ADDR.vl2Enable, 'i', 1],
    ],
  );
});

test('takeover-only restores Enable on off; takeover off during open camera only sends ExternalPose=0', async () => {
  // Case A: camera off → takeover on → takeover off
  const a = makeHarness({ vl2Values: { enable: 0, externalPose: 0 } });
  assert.deepEqual(await a.session.setTakeover(true), { ok: true });
  assert.equal(a.session.getState().takeover, true);
  a.sent.length = 0;
  assert.deepEqual(await a.session.setTakeover(false), { ok: true });
  assert.deepEqual(
    a.sent.map((m) => [m.address, m.args[0].value]),
    [
      [OSC_ADDR.vl2ExternalPose, 0],
      [OSC_ADDR.vl2Enable, 0],
    ],
  );

  // Case B: camera on → takeover off
  const b = makeHarness();
  await b.session.setCamera(true);
  b.sent.length = 0;
  assert.deepEqual(await b.session.setTakeover(false), { ok: true });
  assert.equal(b.session.getState().takeover, false);
  assert.equal(b.session.getState().camera, 'on');
  assert.deepEqual(
    b.sent.map((m) => [m.address, m.args[0].value]),
    [[OSC_ADDR.vl2ExternalPose, 0]],
  );
});

test('avatar change resets takeover and auto re-takes over when camera is on and new avatar supports VL2+rig', async () => {
  const h = makeHarness();
  await h.session.setCamera(true);
  h.sent.length = 0;

  // Switch to an avatar without rig: takeover becomes false and stays false
  h.session.applyPollSnapshot({
    ...h.state,
    avatarId: 'avtr_2',
    rig: 'fail',
    pose: null,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(h.session.getState().takeover, false);
  assert.equal(h.sent.length, 0);

  // Switch to an avatar WITH VL2 + rig while camera is on: auto re-takeover
  h.session.applyPollSnapshot({
    ...h.state,
    avatarId: 'avtr_3',
    vl2: 'ok',
    rig: 'ok',
    pose: { x: 0.3, y: 0, z: 0, yaw: 0, pitch: 0 },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.session.getState().takeover, true);
  assert.equal(h.sent[0].address, OSC_ADDR.camX);
  assert.ok(Math.abs(h.sent[0].args[0].value - 0.3) < 1e-6);
  assert.deepEqual(
    h.sent.slice(-2).map((m) => [m.address, m.args[0].value]),
    [
      [OSC_ADDR.vl2Enable, 1],
      [OSC_ADDR.vl2ExternalPose, 1],
    ],
  );
});

test('concurrent setCamera returns busy; pose dedup & out-of-range clamp work', async () => {
  const h = makeHarness();
  let release;
  h.setSleepGate(() => new Promise((r) => { release = r; }));

  const first = h.session.setCamera(true);
  await new Promise((r) => setTimeout(r, 5));
  const second = await h.session.setCamera(true);
  assert.deepEqual(second, { ok: false, error: 'busy' });
  release();
  assert.deepEqual(await first, { ok: true });

  // Pose dedup & clamp
  h.sent.length = 0;
  h.session.setPose({ x: 2.5, y: -3, z: 0, yaw: 0.5, pitch: 0.00001 });
  // Only x, y, yaw changed by >= 1e-4 from zero (z=0, pitch=0.00001 < 1e-4)
  assert.deepEqual(
    h.sent.map((m) => [m.address, m.args[0].value]),
    [
      [OSC_ADDR.camX, 1],
      [OSC_ADDR.camY, -1],
      [OSC_ADDR.camYaw, 0.5],
    ],
  );
  // Repeating identical pose sends nothing
  h.sent.length = 0;
  h.session.setPose({ x: 1, y: -1, z: 0, yaw: 0.5, pitch: 0 });
  assert.equal(h.sent.length, 0);
});

test('endSession handles camera-on, takeover-only, and idle states', async () => {
  // 1) Camera on
  const c1 = makeHarness();
  await c1.session.setCamera(true);
  c1.sent.length = 0;
  await c1.session.endSession();
  assert.deepEqual(
    c1.sent.map((m) => m.address),
    [OSC_ADDR.cameraStreaming, OSC_ADDR.cameraMode, OSC_ADDR.vl2ExternalPose, OSC_ADDR.vl2Enable],
  );

  // 2) Takeover only
  const c2 = makeHarness();
  await c2.session.setTakeover(true);
  c2.sent.length = 0;
  await c2.session.endSession();
  assert.deepEqual(
    c2.sent.map((m) => m.address),
    [OSC_ADDR.vl2ExternalPose, OSC_ADDR.vl2Enable],
  );

  // 3) Idle
  const c3 = makeHarness();
  c3.sent.length = 0;
  await c3.session.endSession();
  assert.equal(c3.sent.length, 0);
});

/* ============================== 5. 推送去重 + 模拟器集成 ============================== */

test('endSession bounds a stalled OSCQuery read and restores from the cached poll state', async () => {
  for (const fail of ['hang', 'reject']) {
    let closing = false, resolveLate;
    const h = makeHarness({}, { shutdownReadTimeoutMs: 30, readCurrent: async () => {
      if (closing) {
        if (fail === 'reject') throw new Error('offline');
        return new Promise(resolve => { resolveLate = resolve; });
      }
      return { ...h.state };
    } });
    await h.session.setCamera(true);
    h.session.applyPollSnapshot({ ...h.state, camera: { ...h.state.camera } });
    h.sent.length = 0;
    closing = true;
    const start = performance.now();
    await h.session.endSession();
    assert.ok(performance.now() - start < 500, 'shutdown must not wait for a hung OSCQuery request');
    assert.deepEqual(h.sent.map(m => m.address), [OSC_ADDR.cameraStreaming, OSC_ADDR.cameraMode, OSC_ADDR.vl2ExternalPose, OSC_ADDR.vl2Enable]);
    assert.equal(h.sent[1].args[0].value, 1);
    assert.equal(h.session.getState().camera, 'off');
    if (resolveLate) {
      resolveLate({ ...h.state, camera: { mode: 99, open: true } });
      await new Promise(resolve => setImmediate(resolve));
      assert.notEqual(h.session.getState().vrcCameraMode, 99, 'late reads must not overwrite the cached state');
    }
  }
});

test('createLiveCam marks fresh control reads and completes the full fake-vrchat-osc cycle', async () => {
  let shutterPressed;
  const pressed = new Promise((resolve) => { shutterPressed = resolve; });
  const srv = await startFakeServer({
    oscPort: 0, httpPort: 0,
    onMessage(address, [value]) {
      if (address === OSC_ADDR.cameraCapture && value === true) shutterPressed();
    },
  });
  srv.state.values.set(OSC_ADDR.cameraZoom, 'NaN');
  const pushes = [];
  const originalCreateSocket = dgram.createSocket;
  let opened = 0;
  let closed = 0;
  dgram.createSocket = (...args) => {
    const socket = originalCreateSocket(...args);
    opened++;
    socket.once('close', () => { closed++; });
    return socket;
  };
  let lc;
  try {
    lc = createLiveCam({
      platform: 'win32',
      checkVrchatRunning: async () => 'ok',
      discover: async () => ({
        httpUrl: `http://127.0.0.1:${srv.httpPort}`,
        oscHost: '127.0.0.1',
        oscPort: srv.oscPort,
        fromEnv: true,
      }),
      readTree,
      vrchatPollMs: 60000,
      oscPollMs: 60000,
      sessionDeps: { modeToStreamDelayMs: 20, verifyTimeoutMs: 200, verifyPollMs: 20 },
      onStatusPush: (s) => pushes.push(s),
    });

    await lc.setActive(true);
    await lc.pollNow();
    const afterFirstPoll = pushes.length;
    const status = lc.getStatus();
    assert.equal(status.supported, true);
    assert.equal(status.vrchat, 'ok');
    assert.equal(status.osc, 'ok');
    assert.equal(status.vrcCamera, 'ok');
    assert.equal(status.vl2, 'ok');
    assert.equal(status.rig, 'ok');

    await lc.pollNow();
    assert.equal(pushes.length, afterFirstPoll + 1);
    assert.deepEqual(pushes.at(-1), { ...status, controlReadVersion: status.controlReadVersion + 1 });

    // Open camera → move → lens → close camera against fake server
    assert.deepEqual(await lc.setCamera(true), { ok: true });
    assert.equal(srv.state.values.get('/usercamera/Mode'), 2);
    assert.equal(srv.state.values.get('/usercamera/Streaming'), true);
    await lc.pollNow();
    assert.equal(srv.state.values.get(OSC_ADDR.cameraZoom), 'NaN');
    assert.equal(lc.getStatus().vrcCamera, 'ok');
    assert.equal(srv.state.values.get('/avatar/parameters/VirtualLens2_Enable'), 1);
    assert.equal(srv.state.values.get('/avatar/parameters/VirtualLens2_ExternalPose'), 1);

    lc.sendPose({ x: 0.2, y: 0.1, z: -0.1, yaw: 0.25, pitch: 0.05 });
    lc.sendLens({ zoom: 0.75 });
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(Math.abs(srv.state.values.get('/avatar/parameters/VRCPA_CamX') - 0.2) < 1e-5);
    assert.ok(Math.abs(srv.state.values.get('/avatar/parameters/VirtualLens2_Zoom') - 0.75) < 1e-5);

    assert.deepEqual(await lc.setCamera(false), { ok: true });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(srv.state.values.get('/usercamera/Mode'), 1);
    assert.equal(srv.state.values.get('/usercamera/Streaming'), false);
    assert.equal(srv.state.values.get('/avatar/parameters/VirtualLens2_ExternalPose'), 0);
    assert.equal(srv.state.values.get('/avatar/parameters/VirtualLens2_Enable'), 0);

    assert.deepEqual(await lc.setCamera(true), { ok: true });
    const shutter = lc.capture({ track: false });
    await pressed;
    await lc.setActive(false);
    await lc.endSession();
    assert.equal((await shutter).ok, true);
    assert.equal(srv.state.values.get(OSC_ADDR.cameraCapture), false);
    assert.equal(lc.getStatus().camera, 'off');
    await new Promise((r) => setImmediate(r));
    assert.equal(opened, 1);
    assert.equal(closed, opened, 'disabling Live Cam closes its OSC socket');
  } finally {
    dgram.createSocket = originalCreateSocket;
    lc?.dispose();
    await srv.close();
  }
});

test('createLiveCam clears active session after 10 seconds of continuous OSC failure', async () => {
  let nowMs = 0;
  let oscOk = true;
  const lc = createLiveCam({
    platform: 'win32',
    now: () => nowMs,
    checkVrchatRunning: async () => 'ok',
    discover: async () => (oscOk ? { httpUrl: 'http://fake', oscHost: '127.0.0.1', oscPort: 9000, fromEnv: true } : null),
    readTree: async () => {
      if (!oscOk) throw new Error('offline');
      return flattenTree({
        FULL_PATH: '/',
        CONTENTS: {
          avatar: {
            FULL_PATH: '/avatar',
            CONTENTS: {
              change: { FULL_PATH: '/avatar/change', TYPE: 's', VALUE: ['avtr_x'] },
              parameters: {
                FULL_PATH: '/avatar/parameters',
                CONTENTS: {
                  VirtualLens2_Enable: { FULL_PATH: '/avatar/parameters/VirtualLens2_Enable', TYPE: 'i', VALUE: [0] },
                  VirtualLens2_ExternalPose: { FULL_PATH: '/avatar/parameters/VirtualLens2_ExternalPose', TYPE: 'i', VALUE: [0] },
                  VRCPA_CamX: { FULL_PATH: '/avatar/parameters/VRCPA_CamX', TYPE: 'f', VALUE: [0] },
                  VRCPA_CamY: { FULL_PATH: '/avatar/parameters/VRCPA_CamY', TYPE: 'f', VALUE: [0] },
                  VRCPA_CamZ: { FULL_PATH: '/avatar/parameters/VRCPA_CamZ', TYPE: 'f', VALUE: [0] },
                  VRCPA_CamYaw: { FULL_PATH: '/avatar/parameters/VRCPA_CamYaw', TYPE: 'f', VALUE: [0] },
                  VRCPA_CamPitch: { FULL_PATH: '/avatar/parameters/VRCPA_CamPitch', TYPE: 'f', VALUE: [0] },
                },
              },
            },
          },
          usercamera: {
            FULL_PATH: '/usercamera',
            CONTENTS: {
              Mode: { FULL_PATH: '/usercamera/Mode', TYPE: 'i', VALUE: [0] },
              Streaming: { FULL_PATH: '/usercamera/Streaming', TYPE: 'T', VALUE: [false] },
            },
          },
        },
      });
    },
    vrchatPollMs: 60000,
    oscPollMs: 60000,
    sessionDeps: {
      transport: { send: async () => {}, close: () => {} },
      readCurrent: async () => ({
        osc: 'ok', vl2: 'ok', rig: 'ok', avatarId: 'avtr_x',
        camera: { mode: 2, streaming: true, hasModeNode: true, hasStreamingNode: true },
        vl2Values: { enable: 0, externalPose: 0 }, addresses: {},
      }),
      modeToStreamDelayMs: 0,
      verifyTimeoutMs: 0,
    },
    onStatusPush: () => {},
  });

  try {
    await lc.setActive(true);
    await lc.pollNow();
    await lc.setCamera(true);
    assert.equal(lc.getStatus().camera, 'on');

    // OSC fails at t=1000: session still kept (< 10s)
    oscOk = false;
    nowMs = 1000;
    await lc.pollNow();
    assert.equal(lc.getStatus().osc, 'fail');
    assert.equal(lc.getStatus().camera, 'on');

    // Still failing at t=11000 (10s elapsed): session cleared
    nowMs = 11000;
    await lc.pollNow();
    assert.equal(lc.getStatus().camera, 'off');
    assert.equal(lc.getStatus().takeover, false);
  } finally {
    lc.dispose();
  }
});

test('createLiveCam stops all polling when setActive(false) and no session is active', async () => {
  let procCalls = 0;
  let oscCalls = 0;
  const lc = createLiveCam({
    platform: 'win32',
    checkVrchatRunning: async () => { procCalls++; return 'fail'; },
    discover: async () => { oscCalls++; return null; },
    vrchatPollMs: 30,
    oscPollMs: 30,
    onStatusPush: () => {},
  });
  try {
    await lc.setActive(true);
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(procCalls >= 1 && oscCalls >= 1);
    await lc.setActive(false);
    const pAfter = procCalls;
    const oAfter = oscCalls;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(procCalls, pAfter, 'process polling must stop when inactive');
    assert.equal(oscCalls, oAfter, 'OSC polling must stop when inactive');
  } finally {
    lc.dispose();
  }
});

for (const noVrcPlus of [false, true]) {
  test(`Print opening, live toggle and restore (noVrcPlus=${noVrcPlus})`, async () => {
    const { session, sent, state } = makeHarness({ noVrcPlus });
    assert.deepEqual(await session.setCamera(true, { printMode: true }), noVrcPlus ? { ok: true, warning: 'printUnavailable' } : { ok: true });
    assert.equal(session.getState().takeover, true);
    assert.equal(session.getState().camera, 'on');
    assert.deepEqual(sent.slice(-3).map(m => [m.address, m.args[0].value]), [[OSC_ADDR.cameraMode, 2], [OSC_ADDR.cameraStreaming, true], [OSC_ADDR.cameraMode, 5]]);
    assert.equal(session.getState().vrcCameraOpen, true);
    assert.deepEqual(await session.sendCapture(), { ok: true });
    assert.deepEqual(await session.setPrintMode(false), { ok: true });
    assert.deepEqual(await session.setPrintMode(true), noVrcPlus ? { ok: false, error: 'printUnavailable' } : { ok: true });
    assert.deepEqual(await session.setCamera(false), { ok: true });
    assert.equal(state.camera.mode, 1);
    assert.equal(state.camera.streaming, false);
  });
}

test('Spout direct-connect works when camera is closed (Mode=0) and VRCSender1 is active, without sending /usercamera/*', async () => {
  let spoutOnline = true;
  const sent = [];
  const state = {
    osc: 'ok', vl2: 'ok', rig: 'ok', avatarId: 'avtr_a',
    camera: { mode: 0, streaming: true, open: false, hasModeNode: true, hasStreamingNode: true, hasZoomNode: true },
    vl2Values: { enable: 0, externalPose: 0 },
    addresses: {},
  };
  const session = createSession({
    transport: { send: async (address, args) => { sent.push({ address, args }); }, close: () => {} },
    readCurrent: async () => state,
    hasSpoutSender: () => spoutOnline,
    modeToStreamDelayMs: 0, streamToPrintDelayMs: 0, streamOffToModeDelayMs: 0, verifyTimeoutMs: 50, verifyPollMs: 5,
  });
  session.applyPollSnapshot(state);

  // Without Spout sender, Mode=0 is rejected
  spoutOnline = false;
  assert.deepEqual(await session.setCamera(true), { ok: false, error: 'vrcCameraClosed' });
  assert.equal(sent.length, 0);

  // With Spout sender active, setCamera(true) connects VL2 takeover without touching /usercamera/*
  spoutOnline = true;
  assert.deepEqual(await session.setCamera(true, { printMode: true }), { ok: true });
  assert.equal(session.getState().camera, 'on');
  assert.equal(session.getState().takeover, true);
  assert.equal(sent.some((m) => m.address.startsWith('/usercamera/')), false);

  // Capture & Print toggle remain blocked while in-game camera is closed
  assert.deepEqual(await session.sendCapture(), { ok: false, error: 'vrcCameraClosed' });
  assert.deepEqual(await session.setPrintMode(true), { ok: false, error: 'vrcCameraClosed' });

  // Closing session restores VL2 without sending /usercamera/*
  sent.length = 0;
  assert.deepEqual(await session.setCamera(false), { ok: true });
  assert.equal(sent.some((m) => m.address.startsWith('/usercamera/')), false);
  assert.deepEqual(sent.map((m) => [m.address, m.args[0].value]), [
    [OSC_ADDR.vl2ExternalPose, 0],
    [OSC_ADDR.vl2Enable, 0],
  ]);
});
