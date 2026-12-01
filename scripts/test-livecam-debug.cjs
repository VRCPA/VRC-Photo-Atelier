'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { createLiveCam } = require('../electron/livecam/index.cjs');
const { createSession, OSC_ADDR } = require('../electron/livecam/session.cjs');
const { createOscDebugLog } = require('../electron/livecam/debug.cjs');
const { readParameter, httpGetJson } = require('../electron/livecam/oscquery.cjs');
const { startFakeServer } = require('./fake-vrchat-osc.cjs');

function logDirectory() {
  const base = path.resolve(__dirname, '..', 'tmp');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'livecam-debug-'));
}

test('Debug reads only the exact parameter, including on 404, and encodes aliases', async () => {
  const calls = [], address = '/avatar/parameters/VirtualLens2 AFMode';
  const fetchJson = async url => {
    calls.push(url);
    return { status: 200, json: { FULL_PATH: address, TYPE: 'i', VALUE: [1] } };
  };
  assert.deepEqual(await readParameter('http://fake/', address, { fetchJson }), { type: 'i', value: [1] });
  assert.deepEqual(calls, ['http://fake/avatar/parameters/VirtualLens2%20AFMode']);
  calls.length = 0;
  await assert.rejects(readParameter('http://fake', address, { fetchJson: async url => {
    calls.push(url); return { status: 404, json: {} };
  } }), /404/);
  assert.equal(calls.length, 1, 'a missing parameter must never fetch the root tree');
  await assert.rejects(readParameter('http://fake', address, { fetchJson: async () => ({
    status: 200, json: { FULL_PATH: '/', CONTENTS: {} },
  }) }), /unavailable/);
  for (const container of ['/', '/avatar', '/avatar/parameters', '/usercamera', '/avatar/../']) {
    await assert.rejects(readParameter('http://fake', container, { fetchJson }), /exact OSC parameter/);
  }
});

test('aborted Debug HTTP reads do not send a request', async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(httpGetJson('http://127.0.0.1:1', 1000, abort.signal), /aborted/);
});

test('session logs the resolved address to TXT and preserves send failure behavior', async () => {
  const log = createOscDebugLog({ getDirectory: logDirectory });
  await log.setRecording(true);
  const session = createSession({
    endpoint: { httpUrl: 'http://fake', oscHost: '127.0.0.1', oscPort: 9000 }, debugLog: log,
    transport: { send: async () => { throw new Error('socket unavailable'); }, close() {} },
  });
  try {
    session.applyPollSnapshot({
      osc: 'ok', vl2: 'ok', rig: 'ok', addresses: { vl2AfMode: '/avatar/parameters/custom-af-mode' },
      paramTypes: { vl2AfMode: 'i' }, vl2Settings: { afMode: 0 },
    });
    assert.deepEqual(await session.setVl2Setting('afMode', 1), { ok: false, error: 'oscUnavailable' });
    await log.setRecording(false);
    const text = fs.readFileSync(log.getState().filePath, 'utf8');
    assert.match(text, /custom-af-mode/);
    assert.match(text, /socket unavailable/);
    assert.match(text, /FAILED/);
    assert.equal(log.getState().count, 1);
  } finally { session.closeTransport(); await log.dispose(); }
});

test('default Debug writes real UDP sends to TXT and excludes all full-tree reads', async () => {
  const server = await startFakeServer({ oscPort: 0, httpPort: 0, onMessage() {} });
  const directory = logDirectory();
  const livecam = createLiveCam({
    platform: 'win32', getDebugDirectory: () => directory, checkVrchatRunning: async () => 'ok',
    discover: async () => ({ httpUrl: 'http://127.0.0.1:' + server.httpPort, oscHost: '127.0.0.1', oscPort: server.oscPort }),
    createSpout: () => ({ status: () => ({ state: 'off' }), dispose() {}, stop: async () => {} }),
    vrchatPollMs: 60000, oscPollMs: 60000, onStatusPush() {},
  });
  try {
    await livecam.setActive(true);
    await livecam.pollNow();
    assert.equal(livecam.getDebug().filePath, null);
    const version = livecam.getStatus().controlReadVersion;
    const started = await livecam.setDebugRecording(true);
    assert.equal(started.enabled, true);
    assert.equal(started.readbackEnabled, false);
    assert.equal(livecam.getStatus().controlReadVersion, version);
    await livecam.setVl2Setting('distance', 0.375);
    await new Promise(resolve => setImmediate(resolve));
    await livecam.pollNow();
    await livecam.flushDebug();
    const state = livecam.getDebug();
    assert.ok(state.filePath.endsWith('.txt'));
    assert.equal(state.count, 1, 'regular state polling must not create Debug records');
    assert.equal('entries' in state, false, 'the renderer must not receive log contents');
    const text = fs.readFileSync(state.filePath, 'utf8');
    assert.ok(text.includes(OSC_ADDR.vl2Distance) && text.includes('0.375'));
    assert.ok(!text.includes(OSC_ADDR.camX));
    await livecam.setDebugRecording(false);
    await livecam.setVl2Setting('distance', 0.5);
    await livecam.pollNow();
    await livecam.flushDebug();
    assert.equal(fs.readFileSync(state.filePath, 'utf8'), text);
    assert.equal(livecam.getDebug().count, 1);
    await livecam.dispose();
    assert.equal((await livecam.setDebugRecording(true)).enabled, false);
  } finally { await livecam.dispose(); await server.close(); }
});

test('optional confirmation queries only the just-sent critical parameter and can be switched off', async () => {
  const server = await startFakeServer({ oscPort: 0, httpPort: 0, onMessage() {} });
  const directory = logDirectory(), queries = [];
  const livecam = createLiveCam({
    platform: 'win32', getDebugDirectory: () => directory, checkVrchatRunning: async () => 'ok',
    discover: async () => ({ httpUrl: 'http://127.0.0.1:' + server.httpPort, oscHost: '127.0.0.1', oscPort: server.oscPort }),
    readParameter: async (url, address, options) => { queries.push(address); return readParameter(url, address, options); },
    debugConfirmDeps: { settleMs: 5, retryMs: 5 },
    createSpout: () => ({ status: () => ({ state: 'off' }), dispose() {}, stop: async () => {} }),
    vrchatPollMs: 60000, oscPollMs: 60000, onStatusPush() {},
  });
  const waitUntil = async (check) => {
    const end = Date.now() + 2000;
    while (!check()) {
      if (Date.now() > end) assert.fail('Timed out waiting for Debug confirmation');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  try {
    await livecam.setActive(true); await livecam.pollNow();
    await livecam.setDebugRecording(true);
    await livecam.setVl2Setting('afMode', 1);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(queries, [], 'off means no extra parameter requests');
    livecam.setDebugReadback(true);
    await livecam.setVl2Setting('afMode', 2);
    await waitUntil(() => livecam.getDebug().count >= 3);
    assert.deepEqual(queries, [OSC_ADDR.vl2AfMode]);
    livecam.setDebugReadback(false);
    await livecam.setVl2Setting('afMode', 0);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(queries, [OSC_ADDR.vl2AfMode]);
    const state = await livecam.setDebugRecording(false);
    const text = fs.readFileSync(state.filePath, 'utf8');
    assert.match(text, /CONFIRM MATCH/);
    assert.match(text, /EXPECTED=\[2\].*ACTUAL=\[2\]/);
    assert.equal(text.split('\n').filter(line => line.includes('CONFIRM MATCH')).length, 1);
    assert.ok(!text.includes(OSC_ADDR.camX));
  } finally { await livecam.dispose(); await server.close(); }
});

test('an Avatar change cancels a pending check and ignores its late result', async () => {
  const server = await startFakeServer({ oscPort: 0, httpPort: 0, onMessage() {} });
  let signal, completeRead;
  const livecam = createLiveCam({
    platform: 'win32', getDebugDirectory: logDirectory, checkVrchatRunning: async () => 'ok',
    discover: async () => ({ httpUrl: 'http://127.0.0.1:' + server.httpPort, oscHost: '127.0.0.1', oscPort: server.oscPort }),
    readParameter: (_url, _address, options) => {
      signal = options.signal;
      return new Promise(resolve => { completeRead = resolve; });
    },
    debugConfirmDeps: { settleMs: 5 },
    createSpout: () => ({ status: () => ({ state: 'off' }), dispose() {}, stop: async () => {} }),
    vrchatPollMs: 60000, oscPollMs: 60000, onStatusPush() {},
  });
  try {
    await livecam.setActive(true); await livecam.pollNow();
    await livecam.setDebugRecording(true); livecam.setDebugReadback(true);
    await livecam.setVl2Setting('afMode', 1);
    const end = Date.now() + 2000;
    while (!signal) {
      if (Date.now() > end) assert.fail('No Debug parameter read was scheduled');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    server.state.values.set(OSC_ADDR.avatarChange, 'avtr_changed');
    await livecam.pollNow();
    assert.equal(signal.aborted, true);
    completeRead({ type: 'i', value: [1] });
    await new Promise(resolve => setImmediate(resolve));
    const state = await livecam.setDebugRecording(false);
    assert.equal(state.count, 1);
    assert.equal(fs.readFileSync(state.filePath, 'utf8').split('\n').filter(line => /^\d.* CONFIRM /.test(line)).length, 0);
  } finally {
    completeRead?.({ type: 'i', value: [1] });
    await livecam.dispose(); await server.close();
  }
});
