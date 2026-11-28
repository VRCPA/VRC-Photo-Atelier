const { BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createThumbDiskCache } = require('./thumb-disk-cache.cjs');

const DECODE_CONCURRENCY = 2;
const CACHE_LIMIT_BYTES = 32 * 1024 * 1024;
const EXTRA_WORKER_IDLE_MS = 60000;
// Main-process counterpart of settings/memoryProfile.ts; keep budgets here only.
const THUMBNAIL_MEMORY_POLICIES = Object.freeze({
  normal: Object.freeze({ concurrency: DECODE_CONCURRENCY, cacheLimitBytes: CACHE_LIMIT_BYTES,
    workerIdleMs: EXTRA_WORKER_IDLE_MS, destroyAllOnIdle: false }),
  low: Object.freeze({ concurrency: 1, cacheLimitBytes: 8 * 1024 * 1024,
    workerIdleMs: 10_000, destroyAllOnIdle: true }),
});
const getThumbnailMemoryPolicy = lowMemory => THUMBNAIL_MEMORY_POLICIES[lowMemory ? 'low' : 'normal'];
// The absolute path namespaces relative paths by workspace. v retains sub-ms precision.
// fileSize matches the disk-cache granularity. Unknown sizes stay blank so older callers still hit.
const thumbnailKey = (abs, version, size, fileSize = '') => `${abs}|${fileSize}|${version}|${size}`;
const cancelled = () => Object.assign(new Error('Thumbnail request cancelled'), { name: 'AbortError' });

function createThumbnailService(options = {}) {
  let maxConcurrency = options.concurrency ?? DECODE_CONCURRENCY;
  let cacheLimitBytes = options.cacheLimitBytes ?? CACHE_LIMIT_BYTES;
  let workerIdleMs = options.workerIdleMs ?? EXTRA_WORKER_IDLE_MS;
  let destroyAllOnIdle = Boolean(options.destroyAllOnIdle);
  let serial = 0, sequence = 0, generation = -1, cacheBytes = 0, disposed = false, scheduled = false, decodeCount = 0;
  const disk = options.diskCache === false ? null : options.diskCache || createThumbDiskCache(options.disk);
  let visible = new Set(), prefetch = new Set();
  const cache = new Map(), pending = new Map(), queue = new Set();
  const slots = [];
  function ensureSlots() {
    while (slots.length < maxConcurrency) slots.push({ index: slots.length, win: null, ready: null, job: null, idleTimer: null });
  }
  ensureSlots();
  const priority = job => visible.has(job.rel) ? 2 : prefetch.has(job.rel) ? 1 : 0;
  const peek = key => {
    const hit = cache.get(key);
    if (hit) { cache.delete(key); cache.set(key, hit); }
    return hit;
  };
  function destroyWorker(slot) {
    clearTimeout(slot.idleTimer);
    const win = slot.win;
    slot.win = null; slot.ready = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
  function getWorker(slot) {
    clearTimeout(slot.idleTimer);
    if (slot.win && !slot.win.isDestroyed()) return slot.ready;
    const win = new BrowserWindow({ show: false, webPreferences: {
      preload: path.join(__dirname, 'thumbnail-preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: false,
      backgroundThrottling: false, partition: 'vrcpa-thumbnails',
    } });
    slot.win = win;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    slot.ready = win.loadFile(path.join(__dirname, 'thumbnail-worker.html')).then(() => win).catch(error => {
      destroyWorker(slot); throw error;
    });
    return slot.ready;
  }
  async function decode(slot, abs, size) {
    decodeCount += 1;
    const win = await getWorker(slot);
    if (disposed || win.isDestroyed()) throw cancelled();
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const cleanup = () => {
        clearTimeout(timer);
        ipcMain.removeListener('thumbnail:done', done);
        win.webContents.removeListener('render-process-gone', failed);
        win.removeListener('closed', failed);
      };
      const failed = () => { cleanup(); destroyWorker(slot); reject(new Error('Thumbnail worker stopped')); };
      const done = (event, result) => {
        if (event.sender !== win.webContents || result.id !== id) return;
        cleanup();
        if (result.error) reject(new Error(result.error));
        else resolve(Buffer.from(result.data));
      };
      const timer = setTimeout(failed, 30000);
      ipcMain.on('thumbnail:done', done);
      win.webContents.once('render-process-gone', failed);
      win.once('closed', failed);
      try { win.webContents.send('thumbnail:run', { id, abs, size }); }
      catch (error) { cleanup(); destroyWorker(slot); reject(error); }
    });
  }
  function finish(job, error, data) {
    queue.delete(job);
    if (pending.get(job.key) === job) pending.delete(job.key);
    for (const client of job.clients) {
      client.signal?.removeEventListener('abort', client.abort);
      if (error) client.reject(error); else client.resolve(data);
    }
    job.clients.clear();
  }
  const unwanted = job => !priority(job) && !job.clients.size;
  function next() {
    let best;
    for (const job of queue) {
      if (unwanted(job)) { finish(job, cancelled()); continue; }
      if (!best || priority(job) > priority(best) || (priority(job) === priority(best) && job.sequence > best.sequence)) best = job;
    }
    if (best) queue.delete(best);
    return best;
  }
  function trimCache() {
    while (cacheBytes > cacheLimitBytes || cache.size > 600) {
      const oldest = cache.keys().next().value;
      cacheBytes -= cache.get(oldest).length; cache.delete(oldest);
    }
  }
  function put(key, data) {
    if (cache.has(key)) cacheBytes -= cache.get(key).length;
    cache.delete(key); cache.set(key, data); cacheBytes += data.length;
    trimCache();
  }
  function retireWorker(slot) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
    if (disposed || slot.index >= maxConcurrency) destroyWorker(slot);
    else if ((destroyAllOnIdle || slot.index > 0) && slot.win) {
      slot.idleTimer = setTimeout(() => { if (!slot.job) destroyWorker(slot); }, workerIdleMs);
      slot.idleTimer.unref?.();
    }
  }
  async function run(slot, job) {
    try {
      if (disposed || unwanted(job)) throw cancelled();
      // Cache hits and duplicate requests never stat. Validate only at decode time.
      const before = job.stat || await fs.stat(job.abs);
      if (disposed || unwanted(job)) throw cancelled();
      const data = await decode(slot, job.abs, job.size);
      if (disposed) throw cancelled();
      const after = await fs.stat(job.abs);
      // A stale URL or a file modified during decode must not poison a versioned cache.
      if (before.mtimeMs === after.mtimeMs && before.size === after.size && before.ctimeMs === after.ctimeMs &&
          Number(job.version) === after.mtimeMs) {
        put(job.key, data);
        if (disk && data.length >= 100 && data[0] === 0xff && data[1] === 0xd8) {
          void disk.put(job.abs, after.size, after.mtimeMs, job.size, data).catch(error => console.warn('[thumb-cache] write failed', error));
        }
      }
      finish(job, null, data);
    } catch (error) {
      finish(job, error);
      if (slot.win?.isDestroyed()) { slot.win = null; slot.ready = null; }
    } finally {
      slot.job = null;
      retireWorker(slot);
      schedule();
    }
  }
  function schedule() {
    if (scheduled || disposed) return;
    scheduled = true;
    // Coalesce requests and range updates from the same turn before choosing work.
    setImmediate(() => {
      scheduled = false;
      if (disposed) return;
      for (const slot of slots) {
        if (slot.index >= maxConcurrency) {
          if (!slot.job) destroyWorker(slot);
          continue;
        }
        if (slot.job) continue;
        const job = next();
        if (!job) break;
        clearTimeout(slot.idleTimer);
        slot.idleTimer = null;
        slot.job = job;
        void run(slot, job);
      }
    });
  }
  return {
    peek,
    setMemoryPolicy(policy) {
      if (disposed) return;
      const concurrency = policy.concurrency ?? maxConcurrency;
      const bytes = policy.cacheLimitBytes ?? cacheLimitBytes;
      const idleMs = policy.workerIdleMs ?? workerIdleMs;
      const destroyAll = policy.destroyAllOnIdle ?? destroyAllOnIdle;
      if (!Number.isInteger(concurrency) || concurrency < 1 || !Number.isFinite(bytes) || bytes < 0 ||
          !Number.isFinite(idleMs) || idleMs < 0) throw new RangeError('Invalid thumbnail memory policy');
      if (concurrency === maxConcurrency && bytes === cacheLimitBytes && idleMs === workerIdleMs && destroyAll === destroyAllOnIdle) return;
      maxConcurrency = concurrency; cacheLimitBytes = bytes; workerIdleMs = idleMs; destroyAllOnIdle = Boolean(destroyAll);
      ensureSlots();
      trimCache();
      for (const slot of slots) {
        if (slot.job) continue;
        clearTimeout(slot.idleTimer);
        slot.idleTimer = null;
        if (slot.index >= maxConcurrency || destroyAllOnIdle || slot.index > 0) destroyWorker(slot);
      }
      schedule();
    },
    setVisible(range) {
      if (disposed || range.generation < generation) return;
      generation = range.generation;
      visible = new Set(range.visible); prefetch = new Set(range.prefetch);
      for (const job of queue) if (unwanted(job)) finish(job, cancelled());
      schedule();
    },
    resetVisible() { generation = -1; visible.clear(); prefetch.clear(); schedule(); },
    async get(abs, size, signal, options = {}) {
      if (disposed || signal?.aborted) throw cancelled();
      // Compatibility for callers without v; protocol callers always supply the scan's mtime.
      const stat = options.version == null ? await fs.stat(abs) : null;
      if (disposed || signal?.aborted) throw cancelled();
      const version = stat ? stat.mtimeMs : options.version;
      const fileSize = stat ? stat.size : options.fileSize ?? '';
      const key = thumbnailKey(abs, version, size, fileSize);
      const hit = peek(key);
      if (hit) return hit;
      // Reserve before the disk read so concurrent callers share one result.
      let job = pending.get(key);
      const leader = !job;
      if (!job) {
        job = { key, abs, size, version, stat, rel: options.rel ?? abs, clients: new Set(), sequence: ++sequence, started: false };
        pending.set(key, job);
      } else job.sequence = ++sequence;
      const result = new Promise((resolve, reject) => {
        const client = { resolve, reject, signal, abort: null };
        client.abort = () => {
          signal.removeEventListener('abort', client.abort);
          job.clients.delete(client); reject(cancelled());
          if (queue.has(job) && unwanted(job)) finish(job, cancelled());
          else if (!job.started && unwanted(job) && pending.get(job.key) === job) pending.delete(job.key);
        };
        job.clients.add(client);
        signal?.addEventListener('abort', client.abort, { once: true });
        if (signal?.aborted) client.abort();
      });
      if (leader) {
        void (async () => {
          try {
            let fileSize = stat?.size ?? options.fileSize;
            if (disk && fileSize == null && pending.get(key) === job) {
              const probed = await fs.stat(abs);
              if (Number(probed.mtimeMs) === Number(version)) fileSize = probed.size;
            }
            if (disk && fileSize != null && pending.get(key) === job) {
              const cached = await disk.read(abs, fileSize, version, size);
              if (pending.get(key) === job && cached) {
                put(key, cached);
                finish(job, null, cached);
                return;
              }
            }
          } catch (error) {
            console.warn('[thumb-cache] read failed', error);
          }
          if (pending.get(key) !== job) return;
          job.started = true;
          queue.add(job);
          schedule();
        })();
      }
      return result;
    },
    getStats() {
      return { workers: slots.filter(s => s.win && !s.win.isDestroyed()).length,
        active: slots.filter(s => s.job).length, queued: queue.size, pending: pending.size, cacheBytes, decodeCount };
    },
    flushDisk() { return disk?.idle?.() ?? Promise.resolve(); },
    storageUsage(workspace) { return disk?.storageUsage(workspace) ?? Promise.resolve(null); },
    clearOutside(workspace) { return disk?.clearOutside(workspace) ?? Promise.reject(new Error('Disk cache unavailable')); },
    dispose() {
      disposed = true;
      disk?.dispose?.();
      for (const job of pending.values()) finish(job, cancelled());
      for (const slot of slots) destroyWorker(slot);
      cache.clear(); cacheBytes = 0;
      visible.clear(); prefetch.clear();
    },
  };
}
module.exports = { createThumbnailService, thumbnailKey, DECODE_CONCURRENCY, CACHE_LIMIT_BYTES, EXTRA_WORKER_IDLE_MS, getThumbnailMemoryPolicy };
