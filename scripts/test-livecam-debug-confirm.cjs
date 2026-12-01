'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createDebugConfirmation } = require('../electron/livecam/debug-confirm.cjs');
const { int, float, bool } = require('../electron/livecam/osc-codec.cjs');

const endpoint = { httpUrl: 'http://example.invalid:9002', oscHost: '127.0.0.1', oscPort: 9000 };

async function until(check, label) {
  const deadline = Date.now() + 2000;
  while (!check() && Date.now() < deadline) await delay(5);
  assert.ok(check(), label);
}

function fixture(t, readParameter = async () => ({ type: 'i', value: [1] }), options = {}) {
  const state = { enabled: true, readbackEnabled: true };
  const sends = [], confirmations = [], reads = [];
  const debugLog = {
    getState: () => ({ ...state }),
    beginSend: (address, args, target) => {
      if (!state.enabled) return null;
      return (error) => {
        if (!state.enabled) return false;
        sends.push({ address, args, target, error });
        return true;
      };
    },
    recordConfirmation: (row) => {
      if (!state.enabled || !state.readbackEnabled) return false;
      confirmations.push(row);
      return true;
    },
  };
  const manager = createDebugConfirmation({
    debugLog,
    readParameter: (...args) => { reads.push(args); return readParameter(...args); },
    settleMs: 5, retryMs: 5, ...options,
  });
  t.after(() => manager.cancel());
  const send = (key, value = [int(1)], address = `/actual/${key}`) => manager.beginSend(address, value, endpoint, key)?.();
  return { state, debugLog, manager, sends, confirmations, reads, send };
}

test('both flags gate extra queries while all sends remain recorded', async (t) => {
  const h = fixture(t);
  h.state.readbackEnabled = false;
  assert.equal(h.send('cameraMode'), true);
  await delay(25);
  assert.equal(h.reads.length, 0);
  assert.equal(h.sends.length, 1);
  h.state.enabled = false;
  h.state.readbackEnabled = true;
  assert.equal(h.send('cameraMode'), undefined);
  await delay(25);
  assert.equal(h.reads.length, 0);
  assert.equal(h.confirmations.length, 0);
});

test('high frequency pose/lens data and transient pulses never schedule confirmations', async (t) => {
  const h = fixture(t);
  const excluded = ['camX', 'camY', 'camZ', 'camYaw', 'camPitch', 'camRoll', 'vl2Zoom', 'vl2Aperture', 'vl2Exposure', 'cameraCapture', 'vl2TouchOverride', 'vl2TouchX', 'vl2TouchY'];
  for (let i = 0; i < 100; i++) for (const key of excluded) assert.equal(h.send(key, [float(i / 100)]), true);
  await delay(25);
  assert.equal(h.reads.length, 0);
  assert.equal(h.sends.length, 1300);
  assert.equal(h.confirmations.length, 0);
});

test('confirmation uses the resolved alias and writes only its one final result', async (t) => {
  const h = fixture(t, async () => ({ type: 'f', value: [1] }));
  const address = '/avatar/parameters/VRCPA AnchorWorldLock';
  h.send('anchorWorldLock', [float(1)], address);
  await until(() => h.confirmations.length === 1, 'alias confirmation');
  assert.equal(h.reads.length, 1);
  assert.deepEqual(h.reads[0][0], endpoint);
  assert.equal(h.reads[0][1], address);
  assert.ok(h.reads[0][2] instanceof AbortSignal);
  assert.deepEqual(h.confirmations[0], {
    address, endpoint: endpoint.httpUrl, expected: [1], actual: [1], type: 'f', status: 'MATCH',
  });
});

test('same-address sends coalesce to the latest value, even with reordered UDP completions', async (t) => {
  const h = fixture(t, async () => ({ type: 'i', value: [5] }), { settleMs: 20 });
  const address = '/usercamera/Mode';
  const old = h.manager.beginSend(address, [int(2)], endpoint, 'cameraMode');
  const middle = h.manager.beginSend(address, [int(1)], endpoint, 'cameraMode');
  const last = h.manager.beginSend(address, [int(5)], endpoint, 'cameraMode');
  last(); old(); middle();
  await until(() => h.confirmations.length === 1, 'latest Mode=5 confirmation');
  assert.equal(h.reads.length, 1);
  assert.equal(h.sends.length, 3);
  assert.equal(h.confirmations[0].status, 'MATCH');
  assert.deepEqual(h.confirmations[0].expected, [5]);
});

test('a slow superseded response is aborted and cannot report a stale mismatch', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let requests = 0;
  const h = fixture(t, async () => ++requests === 1 ? gate : { type: 'i', value: [5] }, { maxConcurrent: 1 });
  t.after(() => release({ type: 'i', value: [5] }));
  h.send('cameraMode', [int(2)]);
  await until(() => h.reads.length === 1, 'first read started');
  h.send('cameraMode', [int(5)]);
  assert.equal(h.reads[0][2].aborted, true);
  release({ type: 'i', value: [5] });
  await until(() => h.confirmations.length === 1, 'latest read finished');
  assert.equal(h.reads.length, 2);
  assert.deepEqual(h.confirmations.map((row) => [row.expected, row.status]), [[[5], 'MATCH']]);
});

test('a failed new send still supersedes the old target without querying its failed target', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const h = fixture(t, async () => gate);
  t.after(() => release({ type: 'i', value: [2] }));
  h.send('cameraMode', [int(2)]);
  await until(() => h.reads.length === 1, 'old check started');
  const failed = h.manager.beginSend('/actual/cameraMode', [int(5)], endpoint, 'cameraMode');
  assert.equal(failed(new Error('UDP unavailable')), true, 'failed sends remain useful log records');
  assert.equal(h.reads[0][2].aborted, true);
  release({ type: 'i', value: [2] });
  await delay(30);
  assert.equal(h.reads.length, 1);
  assert.equal(h.confirmations.length, 0);
  assert.equal(h.sends.length, 2);
});

test('cancel clears queued work, aborts active reads and isolates late callbacks across off/on', async (t) => {
  const h = fixture(t, (_target, _address, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  h.send('cameraMode');
  await until(() => h.reads.length === 1, 'active read before cancellation');
  const late = h.manager.beginSend('/another/enable', [int(1)], endpoint, 'vl2Enable');
  h.send('cameraStreaming', [bool(true)]);
  h.state.readbackEnabled = false;
  h.manager.cancel();
  assert.equal(h.reads[0][2].aborted, true);
  h.state.readbackEnabled = true;
  h.manager.cancel();
  assert.equal(late(), true, 'readback toggle does not discard send logging');
  await delay(30);
  assert.equal(h.reads.length, 1);
  assert.equal(h.confirmations.length, 0);
});

test('confirmations never exceed two concurrent reads and eventually drain distinct critical keys', async (t) => {
  const releases = [];
  let active = 0, maximum = 0;
  const h = fixture(t, async () => {
    active++; maximum = Math.max(maximum, active);
    try { return await new Promise((resolve) => releases.push(() => resolve({ type: 'i', value: [1] }))); }
    finally { active--; }
  });
  t.after(() => { for (const release of releases.splice(0)) release(); });
  const keys = ['cameraMode', 'cameraStreaming', 'vl2Enable', 'vl2ExternalPose', 'anchorWorldLock', 'vl2AfMode', 'vl2FocusLock', 'vl2Resolution'];
  for (const key of keys) h.send(key);
  await until(() => h.reads.length === 2, 'first two reads');
  await delay(20);
  assert.equal(h.reads.length, 2, 'queued tasks do not begin until a slot is free');
  const deadline = Date.now() + 2000;
  while (h.confirmations.length < keys.length && Date.now() < deadline) {
    for (const release of releases.splice(0)) release();
    await delay(5);
  }
  assert.equal(h.confirmations.length, keys.length);
  assert.equal(h.reads.length, keys.length);
  assert.equal(maximum, 2);
});

test('numeric boolean equivalence and float tolerance match actual parameter types', async (t) => {
  const h = fixture(t, async (_target, address) => address.endsWith('vl2Distance') ? { type: 'f', value: [0.20005] } : { type: 'i', value: [1] });
  h.send('vl2Distance', [float(0.2)]);
  h.send('vl2FocusLock', [bool(true)]);
  await until(() => h.confirmations.length === 2, 'float and boolean comparisons');
  assert.ok(h.confirmations.every((row) => row.status === 'MATCH'));
  assert.deepEqual(h.confirmations.find((row) => row.address.endsWith('vl2FocusLock')).expected, [true]);
});

test('mismatch retries once and writes one final result; a retry can also confirm success', async (t) => {
  let attempts = 0;
  const h = fixture(t, async () => ({ type: 'i', value: [++attempts < 3 ? 1 : 2] }));
  h.send('cameraMode', [int(2)]);
  await until(() => h.confirmations.length === 1, 'final mismatch');
  assert.equal(h.reads.length, 2);
  assert.equal(h.confirmations[0].status, 'MISMATCH');
  assert.deepEqual(h.confirmations[0].actual, [1]);
  await delay(20);
  assert.equal(h.reads.length, 2, 'there is no unbounded polling loop');
  attempts = 1;
  h.send('cameraMode', [int(2)]);
  await until(() => h.confirmations.length === 2, 'retry match');
  assert.equal(h.reads.length, 4);
  assert.equal(h.confirmations[1].status, 'MATCH');
});

test('errors and missing values produce one unavailable result without querying unrelated paths', async (t) => {
  const h = fixture(t, async (_target, address) => {
    if (address.endsWith('cameraMode')) throw new Error('HTTP 404');
    return { type: 'i' };
  });
  h.send('cameraMode');
  h.send('vl2Enable');
  await until(() => h.confirmations.length === 2, 'unavailable results');
  assert.equal(h.reads.length, 2);
  assert.ok(h.confirmations.every((row) => row.status === 'UNAVAILABLE' && row.actual === null));
  assert.match(h.confirmations.find((row) => row.address.endsWith('cameraMode')).error.message, /404/);
});

test('writer failures cannot throw back into a send or trigger a confirmation', async (t) => {
  const h = fixture(t);
  h.debugLog.beginSend = () => { throw new Error('writer unavailable'); };
  assert.doesNotThrow(() => h.manager.beginSend('/mode', [int(1)], endpoint, 'cameraMode'));
  h.debugLog.beginSend = () => () => { throw new Error('write queue failed'); };
  const completion = h.manager.beginSend('/mode', [int(1)], endpoint, 'cameraMode');
  assert.equal(completion(), false);
  await delay(20);
  assert.equal(h.reads.length, 0);
});
