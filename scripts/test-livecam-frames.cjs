'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  selectSender,
  createFpsCounter,
  createBackpressureScheduler,
  createFakePatternGenerator,
  createSpout,
} = require('../electron/livecam/spout.cjs');

/* ---------------- 发送端选择规则 ---------------- */

test('selectSender prefers names containing VRCSender or VRChat (case-insensitive)', () => {
  assert.equal(selectSender(['OBS', 'VRCSender1', 'Other']), 'VRCSender1');
  assert.equal(selectSender(['OBS', 'vrchat_stream', 'Other']), 'vrchat_stream');
  assert.equal(selectSender([{ name: 'DemoSender' }, { name: 'VRChat' }]), 'VRChat');
  assert.equal(selectSender([{ name: 'A' }, { name: 'My VRChat Camera' }, { name: 'B' }]), 'My VRChat Camera');
});

test('selectSender falls back to single non-VRChat sender, returns null on 0 or >=2', () => {
  assert.equal(selectSender([]), null);
  assert.equal(selectSender(null), null);
  assert.equal(selectSender(['OnlyOne']), 'OnlyOne');
  assert.equal(selectSender([{ name: 'OnlyObj' }]), 'OnlyObj');
  assert.equal(selectSender(['SenderA', 'SenderB']), null);
  assert.equal(selectSender([{ name: '' }, { name: 'ValidOne' }]), 'ValidOne');
});

/* ---------------- 1 秒滑动窗口 FPS 统计 ---------------- */

test('createFpsCounter counts frames within 1s sliding window and expires old frames', () => {
  let t = 1000;
  const counter = createFpsCounter(1000, () => t);
  assert.equal(counter.fps(), 0);
  assert.equal(counter.record(), 1);
  t = 1200;
  assert.equal(counter.record(), 2);
  t = 1900;
  assert.equal(counter.record(), 3);
  assert.equal(counter.fps(), 3);
  // t = 2001 -> t=1000 expired, 1200 & 1900 remain
  t = 2001;
  assert.equal(counter.fps(), 2);
  // t = 3500 -> all expired
  t = 3500;
  assert.equal(counter.fps(), 0);
  counter.record();
  assert.equal(counter.fps(), 1);
  counter.reset();
  assert.equal(counter.fps(), 0);
});

/* ---------------- 背压调度器 ---------------- */

test('createBackpressureScheduler enforces in-flight <= 1 and keeps only latest pending frame', () => {
  const sched = createBackpressureScheduler();
  const released = [];

  // 第一帧空闲立即派发
  const r1 = sched.push({ id: 1 }, (f) => released.push(f.id));
  assert.deepEqual(r1, { action: 'dispatch', item: { id: 1 } });
  assert.deepEqual(sched.stats(), { inFlight: true, hasPending: false, dropped: 0 });

  // 在途时来第二帧 -> 缓冲
  const r2 = sched.push({ id: 2 }, (f) => released.push(f.id));
  assert.deepEqual(r2, { action: 'buffered' });
  assert.deepEqual(released, []);

  // 在途时来第三帧 -> 顶掉第二帧并释放第二帧，dropped + 1
  const r3 = sched.push({ id: 3 }, (f) => released.push(f.id));
  assert.deepEqual(r3, { action: 'buffered' });
  assert.deepEqual(released, [2]);
  assert.equal(sched.stats().dropped, 1);

  // 渲染端 ack -> 派发最新帧 3
  const a1 = sched.ack();
  assert.deepEqual(a1, { action: 'dispatch', item: { id: 3 } });
  assert.deepEqual(sched.stats(), { inFlight: true, hasPending: false, dropped: 1 });

  // 再次 ack -> 空闲
  const a2 = sched.ack();
  assert.deepEqual(a2, { action: 'idle' });
  assert.deepEqual(sched.stats(), { inFlight: false, hasPending: false, dropped: 1 });
});

test('createBackpressureScheduler tryAcquire drops while in-flight and clear releases pending', () => {
  const sched = createBackpressureScheduler();
  assert.equal(sched.tryAcquire(), true);
  assert.equal(sched.tryAcquire(), false);
  assert.equal(sched.tryAcquire(), false);
  assert.equal(sched.stats().dropped, 2);

  sched.ack();
  assert.equal(sched.tryAcquire(), true);

  const released = [];
  sched.push('pending-x', (x) => released.push(x));
  sched.clear((x) => released.push(x));
  assert.deepEqual(released, ['pending-x']);
  assert.deepEqual(sched.stats(), { inFlight: false, hasPending: false, dropped: 2 });
});

/* ---------------- 测试图案生成器 ---------------- */

test('createFakePatternGenerator renders valid RGBA frames that advance with frameNo', () => {
  const render = createFakePatternGenerator(320, 180);
  const f1 = new Uint8Array(render(1));
  const f2 = new Uint8Array(render(15));
  assert.equal(f1.byteLength, 320 * 180 * 4);
  assert.equal(f2.byteLength, 320 * 180 * 4);
  // Alpha channel is opaque
  assert.equal(f1[3], 255);
  assert.equal(f1[f1.length - 1], 255);
  // Frames differ because moving box & frame counter moved
  let diffs = 0;
  for (let i = 0; i < f1.length; i += 4) {
    if (f1[i] !== f2[i] || f1[i + 1] !== f2[i + 1] || f1[i + 2] !== f2[i + 2]) diffs += 1;
  }
  assert.ok(diffs > 200, `expected >200 differing pixels, got ${diffs}`);
});

/* ---------------- createSpout 控制器状态机与句柄释放 ---------------- */

test('createSpout returns unsupported on non-win32 without loading native module', async () => {
  let loaded = false;
  const spout = createSpout({
    platform: 'darwin',
    loadNative: () => {
      loaded = true;
      return {};
    },
  });
  const res = await spout.start();
  assert.deepEqual(res, { ok: false, error: 'unsupported' });
  assert.equal(loaded, false);
  assert.equal(spout.status().state, 'off');
  spout.dispose();
});

test('createSpout lazy-loads native module and reports spoutUnavailable when missing', async () => {
  let loadCalls = 0;
  const statuses = [];
  const spout = createSpout({
    platform: 'win32',
    env: {},
    onStatus: (s) => statuses.push(s),
    loadNative: () => {
      loadCalls += 1;
      throw new Error('Cannot find module @napolab/texture-bridge');
    },
  });
  // 创建阶段不得加载原生模块
  assert.equal(loadCalls, 0);
  const res = await spout.start();
  assert.equal(loadCalls, 1);
  assert.deepEqual(res, { ok: false, error: 'spoutUnavailable' });
  assert.equal(spout.status().state, 'error');
  assert.equal(spout.status().error, 'spoutUnavailable');
  assert.ok(statuses.some((s) => s.state === 'error' && s.error === 'spoutUnavailable'));
  spout.dispose();
});

test('createSpout attaches to VRChat sender, enforces backpressure & handle close, recovers on disconnect', async () => {
  let nowMs = 1000;
  let senders = ['OBS', 'VRChat'];
  const closedHandles = [];
  const sentFrames = [];
  const releasedImports = [];
  let receiverCallback = null;
  let receiverStopped = 0;
  let receiverConnected = true;

  class FakeReceiver {
    constructor(name) {
      this.name = name;
    }
    onSharedTexture(cb) {
      receiverCallback = cb;
    }
    isConnected() {
      return receiverConnected;
    }
    stop() {
      receiverStopped += 1;
    }
  }

  const fakeNative = {
    TextureReceiver: FakeReceiver,
    listSenders: () => senders.slice(),
    closeNativeHandle: (h) => closedHandles.push(h),
  };

  const fakeElectron = {
    sharedTexture: {
      importSharedTexture: ({ textureInfo }) => ({
        handle: textureInfo.handle.ntHandle,
        release: () => releasedImports.push(textureInfo.handle.ntHandle),
      }),
      sendSharedTexture: async ({ importedSharedTexture }, meta) => {
        sentFrames.push({ handle: importedSharedTexture.handle, meta });
      },
    },
  };

  const fakeWin = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, mainFrame: { id: 1 } },
  };

  const spout = createSpout({
    platform: 'win32',
    env: {},
    now: () => nowMs,
    discoverIntervalMs: 20,
    getWindow: () => fakeWin,
    loadNative: () => fakeNative,
    electron: fakeElectron,
  });

  assert.equal(spout.probeSender(), 'VRChat');
  const startRes = await spout.start();
  assert.deepEqual(startRes, { ok: true });
  assert.equal(spout.status().sender, 'VRChat');
  assert.equal(typeof receiverCallback, 'function');

  // 第 1 帧到达 -> 立即派发并关闭原始句柄
  const h1 = Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]);
  receiverCallback({ handle: h1, width: 1920, height: 1080, pixelFormat: 'bgra' });
  await new Promise((r) => setImmediate(r));
  assert.equal(sentFrames.length, 1);
  assert.equal(sentFrames[0].meta.seq, 1);
  assert.equal(closedHandles.length, 1);
  assert.equal(releasedImports.length, 1);
  assert.equal(spout.status().state, 'receiving');
  assert.equal(spout.status().width, 1920);
  assert.equal(spout.status().height, 1080);

  // 未 ack 前第 2 帧到达 -> 背压丢弃，但仍必须关闭句柄（无句柄泄漏）
  spout.ackFrame(0);
  const h2 = Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]);
  receiverCallback({ handle: h2, width: 1920, height: 1080, pixelFormat: 'bgra' });
  assert.equal(sentFrames.length, 1);
  assert.equal(closedHandles.length, 2);
  assert.equal(closedHandles[1], h2);

  // ack 后第 3 帧到达 -> 正常派发
  spout.ackFrame(1);
  nowMs += 33;
  const h3 = Buffer.from([3, 0, 0, 0, 0, 0, 0, 0]);
  receiverCallback({ handle: h3, width: 1920, height: 1080, pixelFormat: 'bgra' });
  await new Promise((r) => setImmediate(r));
  assert.equal(sentFrames.length, 2);
  assert.equal(sentFrames[1].meta.seq, 2);
  assert.equal(closedHandles.length, 3);
  assert.equal(releasedImports.length, 2);

  // 发送端消失 -> 释放 receiver 并回到 waiting
  senders = [];
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(receiverStopped, 1);
  assert.equal(spout.status().state, 'waiting');
  assert.equal(spout.status().sender, null);

  // 发送端重新出现 -> 自动恢复绑定并重新收帧
  senders = ['VRChat'];
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(spout.status().sender, 'VRChat');
  const h4 = Buffer.from([4, 0, 0, 0, 0, 0, 0, 0]);
  receiverCallback({ handle: h4, width: 1920, height: 1080, pixelFormat: 'bgra' });
  await new Promise((r) => setImmediate(r));
  assert.equal(sentFrames.length, 3);
  assert.equal(spout.status().state, 'receiving');

  // stop 释放原生 receiver 并回到 off
  await spout.stop();
  assert.equal(receiverStopped, 2);
  assert.equal(spout.status().state, 'off');
  assert.equal(spout.status().sender, null);
  spout.dispose();
});

test('createSpout fake mode (VRCPA_LIVECAM_FAKE_SPOUT=1) streams frames over MessageChannelMain with backpressure', async () => {
  const postedToWin = [];
  const postedFrames = [];
  let portClosed = false;

  class FakeMessageChannelMain {
    constructor() {
      this.port1 = {
        start: () => {},
        postMessage: (msg) => postedFrames.push(msg),
        close: () => { portClosed = true; },
      };
      this.port2 = { __fakePort2: true };
    }
  }

  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      postMessage: (ch, msg, ports) => postedToWin.push({ ch, msg, ports }),
    },
  };

  let nativeLoaded = false;
  const spout = createSpout({
    platform: 'win32',
    env: { VRCPA_LIVECAM_FAKE_SPOUT: '1' },
    getWindow: () => fakeWin,
    loadNative: () => {
      nativeLoaded = true;
      return {};
    },
    electron: { MessageChannelMain: FakeMessageChannelMain },
  });

  const res = await spout.start();
  assert.deepEqual(res, { ok: true });
  assert.equal(nativeLoaded, false);
  assert.equal(postedToWin.length, 1);
  assert.equal(postedToWin[0].ch, 'livecam:framePort');
  assert.equal(postedFrames.length, 1);
  assert.equal(postedFrames[0].width, 1280);
  assert.equal(postedFrames[0].height, 720);
  assert.ok(postedFrames[0].buffer instanceof ArrayBuffer);
  assert.equal(spout.status().state, 'receiving');
  assert.equal(spout.status().sender, 'FakeSpout');

  await spout.stop();
  assert.equal(portClosed, true);
  assert.equal(spout.status().state, 'off');
  spout.dispose();
});
