/** Optional, bounded OSCQuery checks for discrete sends. Never blocks camera control. */
'use strict';

const { VL2_SETTINGS } = require('./session.cjs');

const CONFIRM_KEYS = new Set([
  'cameraMode', 'cameraStreaming', 'vl2Enable', 'vl2ExternalPose', 'anchorWorldLock', 'marker',
  ...Object.values(VL2_SETTINGS).map((setting) => setting.key),
]);

function createDebugConfirmation({ debugLog, readParameter, settleMs = 250, retryMs = 200, maxConcurrent = 2 } = {}) {
  const concurrency = Math.max(1, Math.min(2, Math.trunc(maxConcurrent) || 2));
  let epoch = 0;
  let active = 0;
  let queue = [];
  const latest = new Map();
  const controllers = new Set();

  function flagsAllowRead() {
    try {
      const state = debugLog.getState();
      return state.enabled === true && state.readbackEnabled === true;
    } catch { return false; }
  }

  const current = (task) => task.epoch === epoch && latest.get(task.address) === task && flagsAllowRead();

  function invalidate(address) {
    const previous = latest.get(address);
    if (!previous) return;
    latest.delete(address);
    clearTimeout(previous.timer);
    queue = queue.filter((task) => task !== previous);
    try { previous.controller?.abort(); } catch { /* diagnostic cancellation must not affect sends */ }
  }

  function cancel() {
    epoch++;
    for (const address of latest.keys()) invalidate(address);
    queue = [];
    for (const controller of controllers) {
      try { controller.abort(); } catch { /* already closed */ }
    }
  }

  function finish(task, result) {
    if (!current(task)) return;
    try {
      debugLog.recordConfirmation({
        address: task.address, endpoint: task.endpoint?.httpUrl ?? task.endpoint,
        expected: task.expected, ...result,
      });
    } catch { /* a log writer must not change OSC behavior */ }
    if (latest.get(task.address) === task) latest.delete(task.address);
  }

  function matches(task, actual, type) {
    if (actual.length !== task.expected.length) return false;
    const actualTypes = type.replace(/^,/, '');
    return task.expected.every((expected, i) => {
      const observed = actual[i];
      if (typeof expected === 'boolean' && (typeof observed === 'boolean' || observed === 0 || observed === 1)) return expected === Boolean(observed);
      if (typeof observed === 'boolean' && (expected === 0 || expected === 1)) return observed === Boolean(expected);
      if (typeof expected === 'number' && typeof observed === 'number') {
        if (!Number.isFinite(expected) || !Number.isFinite(observed)) return false;
        return task.types[i] === 'f' || actualTypes[i] === 'f' ? Math.abs(expected - observed) <= 1e-4 : expected === observed;
      }
      return expected === observed;
    });
  }

  function schedule(task, delay) {
    if (!current(task)) return;
    task.timer = setTimeout(() => {
      task.timer = null;
      if (!current(task)) return;
      queue.push(task);
      pump();
    }, delay);
    task.timer.unref?.();
  }

  async function check(task) {
    if (!current(task)) return;
    const controller = new AbortController();
    task.controller = controller;
    controllers.add(controller);
    active++;
    try {
      if (!current(task)) return;
      task.attempts++;
      const entry = await readParameter(task.endpoint, task.address, controller.signal);
      if (!current(task)) return;
      const type = typeof entry?.type === 'string' ? entry.type : '';
      if (entry?.value === undefined || entry.value === null || (Array.isArray(entry.value) && entry.value.length === 0)) {
        finish(task, { type, actual: null, status: 'UNAVAILABLE', error: new Error('OSCQuery returned no parameter value') });
        return;
      }
      const actual = Array.isArray(entry.value) ? entry.value : [entry.value];
      if (matches(task, actual, type)) {
        finish(task, { type, actual, status: 'MATCH' });
      } else if (task.attempts < 2) {
        schedule(task, retryMs);
      } else {
        finish(task, { type, actual, status: 'MISMATCH' });
      }
    } catch (error) {
      if (current(task)) finish(task, { type: '', actual: null, status: 'UNAVAILABLE', error });
    } finally {
      controllers.delete(controller);
      if (task.controller === controller) task.controller = null;
      active--;
      pump();
    }
  }

  function pump() {
    while (active < concurrency && queue.length > 0) {
      const task = queue.shift();
      if (current(task)) void check(task);
    }
  }

  function beginSend(address, args = [], endpoint, key) {
    // Starting a new send supersedes any old check, even before its UDP callback.
    invalidate(address);
    let complete;
    try { complete = debugLog.beginSend(address, args, endpoint); } catch { return null; }
    if (typeof complete !== 'function') return null;

    let task = null;
    if (CONFIRM_KEYS.has(key) && flagsAllowRead()) {
      task = {
        address, endpoint: endpoint && typeof endpoint === 'object' ? { ...endpoint } : endpoint,
        epoch, attempts: 0, timer: null, controller: null,
        types: args.map((arg) => arg.type),
        expected: args.map((arg) => {
          if (arg.type === 'T' || arg.type === 'F') return arg.type === 'T';
          if (arg.type === 'f') return Math.fround(arg.value);
          if (arg.type === 'i') return Math.trunc(Number(arg.value)) | 0;
          return arg.value;
        }),
      };
      latest.set(address, task);
    }
    let completed = false;
    return (error) => {
      if (completed) return false;
      completed = true;
      let recorded = false;
      try { recorded = complete(error) === true; } catch { /* diagnostic writer failure */ }
      if (task) {
        if (!error && recorded && current(task)) schedule(task, settleMs);
        else if (latest.get(address) === task) invalidate(address);
      }
      return recorded;
    };
  }

  return { beginSend, cancel };
}

module.exports = { createDebugConfirmation };
