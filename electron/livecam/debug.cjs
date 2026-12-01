/** Opt-in, asynchronously written OSC debug files. No log text is retained for the renderer. */
'use strict';

const { promises: fs } = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const MAX_QUEUED_BYTES = 4 * 1024 * 1024;

function timestamp(value) {
  const d = new Date(value);
  const pad = (n, size = 2) => String(n).padStart(size, '0');
  const offset = -d.getTimezoneOffset();
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} ${zone}`;
}

const json = (value) => JSON.stringify(value === undefined ? null : value);
const detail = (error) => `${error?.code ? `${error.code}: ` : ''}${error?.message || String(error)}`;

function createOscDebugLog({
  now = Date.now,
  getDirectory,
  flushMs = 100,
  fileSystem = fs,
  randomId = () => randomBytes(6).toString('hex'),
  maxQueuedBytes = MAX_QUEUED_BYTES,
} = {}) {
  let enabled = false;
  let readbackEnabled = false;
  let disposed = false;
  let generation = 0;
  let filePath = null;
  let count = 0;
  let error = null;
  let handle = null;
  let timer = null;
  let pending = [];
  let pendingBytes = 0;
  // Include queued AND in-flight batches, so a slow disk cannot defeat the limit.
  let bufferedBytes = 0;
  let writes = Promise.resolve();
  let controls = Promise.resolve();
  let pendingStart = null;

  function getState() {
    return { enabled, readbackEnabled, filePath, count, error };
  }

  function cancelTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function halt() {
    enabled = false;
    generation++;
    cancelTimer();
  }

  function fail(cause) {
    halt();
    error = detail(cause);
  }

  async function closeHandle() {
    const closing = handle;
    handle = null;
    if (closing) {
      try { await closing.close(); } catch (cause) { fail(cause); }
    }
  }

  function serialControl(run) {
    const result = controls.then(run);
    // Keep later stop/dispose usable if an injected dependency rejects unexpectedly.
    controls = result.catch((cause) => { fail(cause); });
    return controls.then(getState);
  }

  function flush() {
    cancelTimer();
    if (pending.length > 0 && handle) {
      const batch = pending;
      const bytes = pendingBytes;
      const target = handle;
      pending = [];
      pendingBytes = 0;
      writes = writes.then(async () => {
        try {
          if (target !== handle) return;
          await target.writeFile(batch.join(''), 'utf8');
          count += batch.length;
        } catch (cause) {
          fail(cause);
          bufferedBytes -= pendingBytes;
          pending = [];
          pendingBytes = 0;
          await closeHandle();
        } finally {
          bufferedBytes -= bytes;
        }
      });
    }
    return writes.then(getState);
  }

  function append(line) {
    if (!enabled || disposed || !handle) return false;
    const bytes = Buffer.byteLength(line, 'utf8');
    if (bufferedBytes + bytes > maxQueuedBytes) {
      fail(new Error(`Debug log queue exceeded ${maxQueuedBytes} bytes; recording stopped. Previously queued records will still be written.`));
      // Preserve accepted records, and close after the last asynchronous batch.
      void serialControl(async () => { await flush(); await closeHandle(); });
      return false;
    }
    pending.push(line);
    pendingBytes += bytes;
    bufferedBytes += bytes;
    if (timer === null) {
      timer = setTimeout(() => { timer = null; void flush(); }, flushMs);
      timer.unref?.();
    }
    return true;
  }

  function setRecording(on) {
    if (typeof on !== 'boolean' || disposed) return Promise.resolve(getState());
    if (on && enabled) return Promise.resolve(getState());
    if (on && pendingStart) return pendingStart;
    if (!on) {
      halt(); // Reject late send callbacks before the asynchronous flush.
      pendingStart = null;
      return serialControl(async () => { await flush(); await closeHandle(); });
    }

    const started = generation;
    const result = serialControl(async () => {
      if (disposed || generation !== started) return;
      await flush();
      await closeHandle();
      let created = null;
      let nextPath = null;
      try {
        if (typeof getDirectory !== 'function') throw new Error('Debug log directory is not configured');
        const directory = await getDirectory();
        if (typeof directory !== 'string' || !directory.trim()) throw new Error('Debug log directory is not configured');
        await fileSystem.mkdir(directory, { recursive: true });
        if (disposed || generation !== started) return;
        const stamp = timestamp(now());
        const name = `osc-${stamp.slice(0, 23).replace(/[-:. ]/g, '')}-${randomId()}.txt`;
        nextPath = path.resolve(directory, name);
        created = await fileSystem.open(nextPath, 'wx');
        await created.writeFile(
          `# VRCPA OSC debug log\n# Started: ${stamp}\n`
          + '# UDP SENT means the datagram was sent; it does not confirm that the operation was applied.\n'
          + '# CONFIRM records compare the target value with an optional OSCQuery readback, not end-to-end effects.\n',
          'utf8',
        );
        if (disposed || generation !== started) {
          await created.close();
          created = null;
          return;
        }
        handle = created;
        created = null;
        filePath = nextPath;
        count = 0;
        error = null;
        enabled = true;
      } catch (cause) {
        if (created) {
          // A partially created file remains available for diagnostics.
          filePath = nextPath;
          count = 0;
          try { await created.close(); } catch { /* retain the original write error */ }
        }
        if (!disposed && generation === started) fail(cause);
      }
    });
    pendingStart = result;
    void result.then(() => { if (pendingStart === result) pendingStart = null; });
    return result;
  }

  function setReadback(on) {
    if (!disposed && typeof on === 'boolean') readbackEnabled = on;
    return getState();
  }

  function beginSend(address, args = [], endpoint) {
    if (!enabled || disposed) return null;
    try {
      const started = generation;
      const stamp = timestamp(now());
      const type = args.map((arg) => arg.type).join('');
      const values = json(args.map((arg) => {
        if (arg.type === 'f') return Math.fround(arg.value);
        if (arg.type === 'i') return Math.trunc(Number(arg.value)) | 0;
        if (arg.type === 'T' || arg.type === 'F') return arg.type === 'T';
        if (arg.type === 's') return String(arg.value ?? '');
        return arg.value;
      }));
      const target = endpoint ? `${endpoint.oscHost}:${endpoint.oscPort}` : '';
      let completed = false;
      return (cause) => {
        if (completed || !enabled || disposed || generation !== started) return false;
        completed = true;
        try {
          return append(`${stamp} SEND ${cause ? 'FAILED' : 'SENT'} [UDP] ENDPOINT=${json(target)} ADDRESS=${json(address)} TYPE=${json(`,${type}`)} VALUES=${values}${cause ? ` ERROR=${json(detail(cause))}` : ''}\n`);
        } catch (failure) { fail(failure); return false; }
      };
    } catch (cause) { fail(cause); return null; }
  }

  function recordConfirmation({ address, type = '', expected, actual, status, endpoint, error: cause } = {}) {
    if (!enabled || !readbackEnabled || disposed) return false;
    try {
      if (!['MATCH', 'MISMATCH', 'UNAVAILABLE'].includes(status)) throw new Error('Invalid debug confirmation status');
      return append(`${timestamp(now())} CONFIRM ${status} [OSCQuery] ENDPOINT=${json(endpoint)} ADDRESS=${json(address)} TYPE=${json(`,${type.replace(/^,/, '')}`)} EXPECTED=${json(expected)} ACTUAL=${json(actual)}${cause ? ` ERROR=${json(detail(cause))}` : ''}\n`);
    } catch (failure) { fail(failure); return false; }
  }

  function dispose() {
    if (disposed) return controls.then(getState);
    disposed = true;
    halt();
    pendingStart = null;
    return serialControl(async () => { await flush(); await closeHandle(); });
  }

  return { getState, setRecording, setReadback, beginSend, recordConfirmation, flush, dispose };
}

module.exports = { MAX_QUEUED_BYTES, createOscDebugLog };
