import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('./test-ts-loader.cjs');
delete globalThis.window;
delete globalThis.document;
const { createExportTaskRunner } = require('../src/export/exportTask.ts');
const meta = { kind: 'image', photoName: 'photo.png' };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('prepare, render, encode and write report progress before successful completion clears state', async () => {
  const runner = createExportTaskRunner();
  const states = [];
  runner.subscribe(state => states.push(state));
  assert.equal(runner.getState(), null);
  const result = await runner.run(meta, async ({ signal, setStage }) => {
    assert.equal(signal.aborted, false);
    assert.equal(runner.isBusy(), true);
    setStage('render', 0.4);
    setStage('encode', 0.8);
    setStage('write', 0.95);
    return 'done';
  });
  assert.deepEqual(result, { started: true, status: 'done' });
  assert.deepEqual(states.map(state => state?.stage ?? null), ['prepare', 'render', 'encode', 'write', null]);
  assert.deepEqual(states.slice(0, -1).map(state => state.progress), [0.05, 0.4, 0.8, 0.95]);
  assert.ok(states.slice(0, -1).every(state => state.id === states[0].id && state.photoName === meta.photoName));
  assert.equal(runner.isBusy(), false);
  assert.equal(runner.getState(), null);
  assert.deepEqual(await runner.retry(), { started: false });
});

test('same-turn image, compare and timelapse submissions share a synchronous busy lock', async () => {
  const runner = createExportTaskRunner();
  const pending = deferred();
  const first = runner.run(meta, async () => { await pending.promise; return 'done'; });
  let duplicateCalls = 0;
  for (const kind of ['image', 'compare', 'timelapse']) {
    assert.deepEqual(await runner.run({ ...meta, kind }, async () => { duplicateCalls++; return 'done'; }), { started: false });
  }
  assert.equal(duplicateCalls, 0);
  assert.equal(runner.getState().kind, 'image');
  pending.resolve();
  await first;
});

test('cancel aborts the signal and clears state after executor cleanup', async () => {
  const runner = createExportTaskRunner();
  const pending = deferred();
  let taskSignal;
  let cleaned = false;
  const task = runner.run(meta, async ({ signal }) => {
    taskSignal = signal;
    try {
      await pending.promise;
      signal.throwIfAborted();
      assert.fail('must stop before writing');
    } finally {
      cleaned = true;
    }
    return 'done';
  });
  runner.cancel();
  assert.equal(taskSignal.aborted, true);
  assert.equal(runner.isBusy(), true);
  pending.resolve();
  assert.deepEqual(await task, { started: true, status: 'canceled' });
  assert.equal(cleaned, true);
  assert.equal(runner.getState(), null);
  assert.deepEqual(await runner.retry(), { started: false });
});

test('an executor that delays or ignores cancellation cannot release the busy slot early', async () => {
  const runner = createExportTaskRunner();
  const pending = deferred();
  let lateStage;
  const task = runner.run(meta, async ({ setStage }) => {
    lateStage = setStage;
    await pending.promise;
    return 'done';
  });
  runner.cancel();
  lateStage('write', 0.95);
  assert.equal(runner.getState().stage, 'prepare');
  assert.deepEqual(await runner.run(meta, async () => 'done'), { started: false });
  runner.dismiss();
  assert.equal(runner.isBusy(), true);
  pending.resolve();
  assert.deepEqual(await task, { started: true, status: 'canceled' });
  assert.equal(runner.getState(), null);
});

test('non-DOM AbortError and explicit canceled results are not offered for retry', async () => {
  for (const executor of [async () => { throw Object.assign(new Error('stop'), { name: 'AbortError' }); }, async () => 'canceled']) {
    const runner = createExportTaskRunner();
    assert.deepEqual(await runner.run(meta, executor), { started: true, status: 'canceled' });
    assert.equal(runner.getState(), null);
    assert.deepEqual(await runner.retry(), { started: false });
  }
});

test('failure retains metadata, last progress and the exact original executor for retry', async () => {
  const runner = createExportTaskRunner();
  const capturedOptions = { startNumber: 23, suffix: '_original' };
  const metadata = { kind: 'compare', photoName: 'original.png' };
  const calls = [];
  let attempts = 0;
  const first = await runner.run(metadata, async ({ signal, setStage }) => {
    calls.push({ signal, opts: capturedOptions });
    setStage('write', 0.95);
    if (++attempts === 1) throw new Error('disk full');
    return 'done';
  });
  assert.deepEqual(first, { started: true, status: 'failed' });
  assert.equal(runner.isBusy(), false);
  const failed = runner.getState();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'disk full');
  assert.equal(failed.progress, 0.95);
  metadata.photoName = 'different.png';
  const retryStates = [];
  runner.subscribe(state => retryStates.push(state));
  assert.deepEqual(await runner.retry(), { started: true, status: 'done' });
  assert.equal(attempts, 2);
  assert.equal(retryStates[0].photoName, 'original.png');
  assert.equal(retryStates[0].kind, 'compare');
  assert.notEqual(retryStates[0].id, failed.id);
  assert.equal(calls[0].opts, calls[1].opts);
  assert.equal(calls[1].opts.startNumber, 23);
  assert.notEqual(calls[0].signal, calls[1].signal);
  assert.equal(runner.getState(), null);
});

test('repeated retry during an active retry does not invoke the executor twice', async () => {
  const runner = createExportTaskRunner();
  const pending = deferred();
  let attempts = 0;
  await runner.run(meta, async () => {
    if (++attempts === 1) throw new Error('once');
    await pending.promise;
    return 'done';
  });
  const retry = runner.retry();
  assert.equal(runner.isBusy(), true);
  assert.deepEqual(await runner.retry(), { started: false });
  assert.equal(attempts, 2);
  pending.resolve();
  await retry;
});

test('dismiss clears a failed task and its retry but cannot hide a running task', async () => {
  const runner = createExportTaskRunner();
  await runner.run(meta, async () => { throw new Error('failed'); });
  runner.dismiss();
  assert.equal(runner.getState(), null);
  assert.deepEqual(await runner.retry(), { started: false });
  const pending = deferred();
  const task = runner.run(meta, async () => { await pending.promise; return 'done'; });
  runner.dismiss();
  assert.equal(runner.isBusy(), true);
  pending.resolve();
  await task;
});

test('late stage updates from a completed or failed attempt cannot modify another task', async () => {
  for (const fail of [false, true]) {
    const runner = createExportTaskRunner();
    let staleStage;
    await runner.run(meta, async ({ setStage }) => {
      staleStage = setStage;
      if (fail) throw new Error('old failure');
      return 'done';
    });
    const pending = deferred();
    const fresh = runner.run({ kind: 'timelapse', photoName: 'new.png' }, async () => {
      await pending.promise;
      return 'done';
    });
    const initial = runner.getState();
    staleStage('write', 1);
    assert.equal(runner.getState(), initial);
    pending.resolve();
    await fresh;
  }
});

test('new tasks discard old failures and retain only their own retry closure', async () => {
  const runner = createExportTaskRunner();
  let oldCalls = 0;
  let newCalls = 0;
  await runner.run(meta, async () => { oldCalls++; throw new Error('old'); });
  await runner.run({ kind: 'timelapse', photoName: 'new.png' }, async () => {
    if (++newCalls === 1) throw new Error('new');
    return 'done';
  });
  await runner.retry();
  assert.equal(oldCalls, 1);
  assert.equal(newCalls, 2);
  assert.equal(runner.getState(), null);
});

test('progress stays finite and bounded and exposed states cannot be mutated', async () => {
  const runner = createExportTaskRunner();
  await runner.run(meta, async ({ setStage }) => {
    setStage('render', -10);
    assert.equal(runner.getState().progress, 0);
    setStage('encode', 10);
    assert.equal(runner.getState().progress, 1);
    setStage('write', Number.NaN);
    assert.equal(runner.getState().progress, 1);
    setStage('write', Number.POSITIVE_INFINITY);
    assert.equal(runner.getState().progress, 1);
    assert.throws(() => { runner.getState().status = 'failed'; }, TypeError);
    return 'done';
  });
});

test('subscriptions can be removed and observer errors do not retry successful exports', async () => {
  const runner = createExportTaskRunner();
  let removedCalls = 0;
  const unsubscribe = runner.subscribe(() => { removedCalls++; });
  unsubscribe();
  unsubscribe();
  runner.subscribe(() => { throw new Error('observer failed'); });
  let healthyCalls = 0;
  runner.subscribe(() => { healthyCalls++; });
  assert.deepEqual(await runner.run(meta, async () => 'done'), { started: true, status: 'done' });
  assert.equal(removedCalls, 0);
  assert.equal(healthyCalls, 2);
  assert.equal(runner.getState(), null);
  assert.deepEqual(await runner.retry(), { started: false });
});

test('a subscriber can cancel immediately before the executor starts', async () => {
  const runner = createExportTaskRunner();
  runner.subscribe(state => { if (state?.status === 'running') runner.cancel(); });
  let calls = 0;
  assert.deepEqual(await runner.run(meta, async () => { calls++; return 'done'; }), { started: true, status: 'canceled' });
  assert.equal(calls, 0);
  assert.equal(runner.getState(), null);
});

test('string failures remain reviewable and a canceled failure cannot be retried', async () => {
  const runner = createExportTaskRunner();
  await runner.run(meta, async () => { throw 'storage unavailable'; });
  assert.equal(runner.getState().error, 'storage unavailable');
  const pending = deferred();
  const task = runner.run(meta, async () => {
    await pending.promise;
    throw new Error('late I/O failure');
  });
  runner.cancel();
  pending.resolve();
  assert.deepEqual(await task, { started: true, status: 'canceled' });
  assert.equal(runner.getState(), null);
  assert.deepEqual(await runner.retry(), { started: false });
});
