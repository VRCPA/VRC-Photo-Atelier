'use strict';
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const bridge = require('../src/workspace/bridge.ts');
const { createVcamOutputController } = require('../src/livecam/vcamOutput.ts');
const config = { width: 1280, height: 720, fps: 30 };
const frame = () => new ArrayBuffer(config.width * config.height * 4);

function harness(start = async () => ({ ok: true })) {
  const previousWindow = global.window;
  const previousApi = bridge.vrcpa;
  const previousPerformance = global.performance;
  let receive, clock = 0, stops = 0;
  global.window = {
    addEventListener: (_name, listener) => { receive = listener; },
    removeEventListener: (_name, listener) => { if (receive === listener) receive = null; },
  };
  global.performance = { now: () => clock };
  bridge.vrcpa = { livecam: { vcamStart: start, vcamStop: async () => { stops++; } } };
  const controller = createVcamOutputController();
  const port = () => ({
    closed: false, sent: [], onmessage: null, onmessageerror: null,
    start() {},
    postMessage(data, transfer) { this.sent.push({ data, transfer }); },
    close() { this.closed = true; },
  });
  return {
    controller, port,
    deliver: (value) => receive?.({ source: window, data: { __vrcpaLiveVcam: 'port' }, ports: [value] }),
    advance: (ms) => { clock += ms; },
    get stops() { return stops; },
    get subscribed() { return !!receive; },
    cleanup() {
      controller.dispose();
      bridge.vrcpa = previousApi;
      global.window = previousWindow;
      global.performance = previousPerformance;
    },
  };
}

test('renderer frame clone, rate limit, watchdog and stale ACK isolation', async () => {
  const h = harness();
  try {
    assert.equal(h.subscribed, false, 'An unused controller must not retain a global listener');
    assert.deepEqual(await h.controller.start(config), { ok: true });
    assert.equal(h.subscribed, true);
    const port = h.port(); h.deliver(port);
    const buffer = frame();
    assert.equal(h.controller.sendFrame(config.width, config.height, buffer), true);
    assert.equal(port.sent[0].transfer, undefined, 'Electron main ports require structured clone, without an ArrayBuffer transfer list');
    assert.equal(port.sent[0].data.buffer, buffer);
    assert.equal(h.controller.sendFrame(config.width, config.height, frame()), false);
    port.onmessage({ data: { ackSeq: 1 } });
    assert.equal(h.controller.canSend(), false, 'ACK must not bypass frame-rate pacing');
    h.advance(34);
    assert.equal(h.controller.sendFrame(config.width, config.height, frame()), true);
    h.advance(1499); assert.equal(h.controller.canSend(), false);
    h.advance(1); assert.equal(h.controller.canSend(), true, 'watchdog frees a lost ACK');
    assert.equal(h.controller.sendFrame(config.width, config.height, frame()), true);
    port.onmessage({ data: { ackSeq: 2 } });
    h.advance(34); assert.equal(h.controller.canSend(), false, 'late ACK cannot release the next frame');
    port.onmessage({ data: { ackSeq: 3 } });
    assert.equal(h.controller.canSend(), true);
    port.onmessageerror();
    assert.equal(port.closed, true);
    assert.equal(h.controller.canSend(), false);
  } finally { h.cleanup(); }
});

test('a stopped pending start cannot return success or accept a late port', async () => {
  let complete;
  const h = harness(() => new Promise(resolve => { complete = resolve; }));
  try {
    const starting = h.controller.start(config);
    const early = h.port(); h.deliver(early);
    assert.equal(h.controller.canSend(), false, 'wait for main-process startup confirmation');
    await h.controller.stop();
    assert.equal(early.closed, true);
    const late = h.port(); h.deliver(late); assert.equal(late.closed, true);
    complete({ ok: true });
    assert.deepEqual(await starting, { ok: false, error: 'busy' });
    assert.equal(h.controller.canSend(), false);
  } finally { h.cleanup(); }
});

test('restarting output isolates old completion and old port ACKs', async () => {
  const completions = [];
  const h = harness(() => new Promise(resolve => { completions.push(resolve); }));
  try {
    const first = h.controller.start(config);
    const old = h.port(); h.deliver(old);
    const second = h.controller.start({ ...config, fps: 60 });
    assert.equal(old.closed, true);
    completions[1]({ ok: true }); assert.equal((await second).ok, true);
    const current = h.port(); h.deliver(current);
    completions[0]({ ok: false, error: 'vcamUnavailable' });
    assert.deepEqual(await first, { ok: false, error: 'busy' });
    assert.equal(h.controller.canSend(), true, 'old failure must not close the current port');
    assert.equal(h.controller.sendFrame(config.width, config.height, frame()), true);
    current.onmessage({ data: { ackSeq: 1 } }); h.advance(15);
    assert.equal(h.controller.canSend(), true, 'restart applies 60fps pacing');
    const previousStops = h.stops;
    h.controller.dispose(); h.controller.dispose();
    assert.equal(current.closed, true);
    assert.equal(h.subscribed, false);
    assert.equal(h.stops, previousStops + 1, 'dispose is idempotent');
    assert.deepEqual(await h.controller.start(config), { ok: false, error: 'unsupported' });
  } finally { h.cleanup(); }
});

test('failed startup and postMessage errors close their accepted ports', async () => {
  let fail;
  const h = harness(() => new Promise(resolve => { fail = resolve; }));
  try {
    const pending = h.controller.start(config);
    const port = h.port(); h.deliver(port);
    fail({ ok: false, error: 'vcamNotInstalled' });
    assert.deepEqual(await pending, { ok: false, error: 'vcamNotInstalled' });
    assert.equal(port.closed, true);
    assert.equal(h.controller.canSend(), false);
    bridge.vrcpa.livecam.vcamStart = async () => ({ ok: true });
    await h.controller.start(config);
    const broken = h.port();
    broken.postMessage = () => { throw new Error('port is closed'); };
    h.deliver(broken);
    assert.equal(h.controller.sendFrame(config.width, config.height, frame()), false);
    assert.equal(broken.closed, true);
    assert.equal(h.controller.canSend(), false);
  } finally { h.cleanup(); }
});
