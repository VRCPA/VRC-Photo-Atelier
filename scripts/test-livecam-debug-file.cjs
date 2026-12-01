'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { createOscDebugLog } = require('../electron/livecam/debug.cjs');
const { int, float, bool, str } = require('../electron/livecam/osc-codec.cjs');

const root = path.resolve(__dirname, '..', 'tmp');
fs.mkdirSync(root, { recursive: true });
const endpoint = { oscHost: '127.0.0.1', oscPort: 9000 };

// These small artifacts stay under the repository's ignored tmp directory.
function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(root, 'livecam-debug-file-'));
  const log = createOscDebugLog({ getDirectory: () => directory, flushMs: 60000, ...options });
  t.after(() => log.dispose());
  return { log, directory };
}

const text = (log) => fs.readFileSync(log.getState().filePath, 'utf8');
const records = (body) => body.split('\n').filter((line) => line && !line.startsWith('#'));

test('TXT recording is opt-in and preserves typed sends, timestamps, errors and one row per event', async (t) => {
  let clock = Date.parse('2026-12-01T00:00:00.123Z');
  const { log, directory } = fixture(t, { now: () => clock });
  assert.deepEqual(log.getState(), { enabled: false, readbackEnabled: false, filePath: null, count: 0, error: null });
  assert.equal(log.beginSend('/off', [int(1)], endpoint), null);
  assert.deepEqual(fs.readdirSync(directory), []);
  const started = await log.setRecording(true);
  assert.equal(started.enabled, true);
  assert.match(path.basename(started.filePath), /^osc-\d{17}-[a-f0-9]{12}\.txt$/);
  const done = log.beginSend('/typed', [int(2), float(0.2), bool(true), bool(false), str('line\nbreak')], endpoint);
  clock += 1000;
  assert.equal(done(), true);
  assert.equal(done(), false, 'send completion is counted once');
  assert.equal(log.beginSend('/failed', [bool(false)], endpoint)(new Error('socket\nfailed')), true);
  assert.equal(log.getState().count, 0, 'count tracks disk writes, not the pending queue');
  await log.flush();
  const body = text(log);
  assert.equal(log.getState().count, 2);
  assert.equal(records(body).length, 2);
  assert.match(records(body)[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.123 [+-]\d{2}:\d{2} SEND SENT/);
  assert.ok(body.includes('ENDPOINT="127.0.0.1:9000" ADDRESS="/typed" TYPE=",ifTFs"'));
  assert.ok(body.includes(`VALUES=${JSON.stringify([2, Math.fround(0.2), true, false, 'line\nbreak'])}`));
  assert.ok(body.includes('SEND FAILED'));
  assert.ok(body.includes('ERROR="socket\\nfailed"'));
  assert.ok(body.includes('does not confirm that the operation was applied'));
  assert.equal('entries' in log.getState(), false, 'renderer receives no log text');
});

test('more than 1000 records remain in the TXT file and stop flushes the entire queue', async (t) => {
  const { log } = fixture(t);
  await log.setRecording(true);
  for (let i = 0; i < 3000; i++) assert.equal(log.beginSend('/sequence', [int(i)], endpoint)(), true);
  const state = await log.setRecording(false);
  assert.equal(state.enabled, false);
  assert.equal(state.error, null);
  assert.equal(state.count, 3000);
  const lines = records(text(log));
  assert.equal(lines.length, 3000);
  assert.ok(lines[0].endsWith('VALUES=[0]'));
  assert.ok(lines.at(-1).endsWith('VALUES=[2999]'));
});

test('repeated start shares the file; restarting preserves old files and isolates late callbacks', async (t) => {
  const { log, directory } = fixture(t);
  const [first, repeated] = await Promise.all([log.setRecording(true), log.setRecording(true)]);
  assert.equal(first.filePath, repeated.filePath);
  assert.equal(fs.readdirSync(directory).length, 1);
  assert.equal((await log.setRecording(true)).filePath, first.filePath);
  log.beginSend('/first', [int(1)], endpoint)();
  const late = log.beginSend('/old-completion', [int(2)], endpoint);
  await log.setRecording(false);
  const firstContents = fs.readFileSync(first.filePath, 'utf8');
  assert.equal(late(), false);
  const second = await log.setRecording(true);
  assert.notEqual(second.filePath, first.filePath);
  assert.equal(second.count, 0);
  assert.equal(late(), false, 'a new recording cannot admit the old completion');
  log.beginSend('/second', [int(3)], endpoint)();
  await log.dispose();
  assert.equal(log.getState().count, 1);
  assert.equal(fs.readFileSync(first.filePath, 'utf8'), firstContents);
  assert.equal(records(fs.readFileSync(second.filePath, 'utf8')).length, 1);
  assert.equal(fs.readdirSync(directory).length, 2);
  assert.equal((await log.setRecording(true)).enabled, false, 'disposed recorders cannot restart');
});

test('confirmation records require both switches and contain expected/actual values', async (t) => {
  const { log } = fixture(t);
  const sample = { address: '/camera/mode', type: 'i', expected: [2], actual: [2], status: 'MATCH', endpoint: 'http://localhost:9002' };
  log.setReadback(true);
  assert.equal(log.recordConfirmation(sample), false);
  log.setReadback(false);
  await log.setRecording(true);
  assert.equal(log.recordConfirmation(sample), false);
  log.setReadback(true);
  assert.equal(log.recordConfirmation(sample), true);
  assert.equal(log.recordConfirmation({ ...sample, actual: [1], status: 'MISMATCH' }), true);
  assert.equal(log.recordConfirmation({ ...sample, actual: undefined, status: 'UNAVAILABLE', error: new Error('HTTP 404') }), true);
  log.setReadback(false);
  assert.equal(log.recordConfirmation(sample), false);
  await log.setRecording(false);
  assert.equal(log.getState().count, 3);
  const body = text(log);
  assert.ok(body.includes('CONFIRM MATCH [OSCQuery]'));
  assert.ok(body.includes('EXPECTED=[2] ACTUAL=[2]'));
  assert.ok(body.includes('CONFIRM MISMATCH'));
  assert.ok(body.includes('EXPECTED=[2] ACTUAL=[1]'));
  assert.ok(body.includes('CONFIRM UNAVAILABLE'));
  assert.ok(body.includes('ACTUAL=null ERROR="HTTP 404"'));
});

test('automatic batching writes without explicit flush and does not write from the send callback', async (t) => {
  const { log } = fixture(t, { flushMs: 10 });
  await log.setRecording(true);
  log.beginSend('/automatic', [int(1)], endpoint)();
  assert.equal(log.getState().count, 0);
  const deadline = Date.now() + 2000;
  while (log.getState().count === 0 && Date.now() < deadline) await delay(10);
  assert.equal(log.getState().count, 1);
  assert.ok(text(log).includes('ADDRESS="/automatic"'));
});

test('creation failure is exposed without throwing, and exclusive create never overwrites a prior file', async (t) => {
  const failure = createOscDebugLog({
    getDirectory: () => path.join(root, 'unavailable'),
    fileSystem: { mkdir: async () => {}, open: async () => { throw Object.assign(new Error('read-only directory'), { code: 'EACCES' }); } },
  });
  t.after(() => failure.dispose());
  assert.equal((await failure.setRecording(true)).enabled, false);
  assert.match(failure.getState().error, /EACCES/);
  assert.equal(failure.beginSend('/ignored', [int(1)], endpoint), null);
  const { log } = fixture(t, { now: () => 0, randomId: () => 'fixed' });
  await log.setRecording(true);
  log.beginSend('/kept', [int(1)], endpoint)();
  await log.setRecording(false);
  const before = text(log);
  assert.equal((await log.setRecording(true)).enabled, false);
  assert.match(log.getState().error, /EEXIST/);
  assert.equal(text(log), before);
});

test('write failure stops recording, preserves the file and reports only completed writes in count', async (t) => {
  let writes = 0, closes = 0;
  const { log } = fixture(t, {
    fileSystem: {
      mkdir: (...args) => fs.promises.mkdir(...args),
      open: async (...args) => {
        const handle = await fs.promises.open(...args);
        return {
          writeFile: async (...writeArgs) => {
            if (++writes === 3) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
            return handle.writeFile(...writeArgs);
          },
          close: async () => { closes++; return handle.close(); },
        };
      },
    },
  });
  await log.setRecording(true);
  log.beginSend('/written', [int(1)], endpoint)();
  await log.flush();
  assert.equal(log.getState().count, 1);
  log.beginSend('/write-error', [int(2)], endpoint)();
  const late = log.beginSend('/late', [int(3)], endpoint);
  await assert.doesNotReject(log.flush());
  assert.equal(log.getState().enabled, false);
  assert.match(log.getState().error, /ENOSPC: disk full/);
  assert.equal(log.getState().count, 1);
  assert.equal(late(), false);
  assert.equal(closes, 1);
  assert.equal(records(text(log)).length, 1);
  assert.ok(text(log).includes('ADDRESS="/written"'));
});

test('slow-disk protection includes in-flight batches and preserves already accepted records', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let writes = 0, active = 0, maxActive = 0, saved = '';
  const log = createOscDebugLog({
    getDirectory: () => path.join(root, 'in-memory-only'), flushMs: 60000, maxQueuedBytes: 512,
    fileSystem: {
      mkdir: async () => {},
      open: async () => ({
        writeFile: async (body) => {
          active++; maxActive = Math.max(maxActive, active);
          if (++writes > 1) await gate;
          saved += body;
          active--;
        },
        close: async () => {},
      }),
    },
  });
  t.after(async () => { release(); await log.dispose(); });
  await log.setRecording(true);
  const value = [str('x'.repeat(64))];
  assert.equal(log.beginSend('/one', value, endpoint)(), true);
  const flushing = log.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(log.beginSend('/two', value, endpoint)(), true);
  assert.equal(log.beginSend('/three', value, endpoint)(), false);
  assert.equal(log.getState().enabled, false);
  assert.match(log.getState().error, /queue exceeded/);
  release();
  await flushing;
  await log.setRecording(false);
  assert.equal(log.getState().count, 2);
  assert.equal(records(saved).length, 2);
  assert.equal(maxActive, 1, 'disk batches are strictly serialized');
});

test('stop or dispose during asynchronous startup cannot enable a late recording', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { log } = fixture(t, { getDirectory: async () => { await gate; return root; } });
  const starting = log.setRecording(true);
  await new Promise((resolve) => setImmediate(resolve));
  const stopped = log.setRecording(false);
  release();
  await Promise.all([starting, stopped]);
  assert.equal(log.getState().enabled, false);
  assert.equal(log.getState().filePath, null);
  const missing = createOscDebugLog();
  t.after(() => missing.dispose());
  assert.match((await missing.setRecording(true)).error, /directory is not configured/);
});
