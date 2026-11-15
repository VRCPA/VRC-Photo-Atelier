const { BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

// One full-resolution decode at a time, outside both the UI and main process.
function createThumbnailService() {
  let worker, ready, active = false, serial = 0, cacheBytes = 0, disposed = false;
  const cache = new Map(), pending = new Map(), queue = [];
  function getWorker() {
    if (worker && !worker.isDestroyed()) return ready;
    worker = new BrowserWindow({ show: false, webPreferences: {
      preload: path.join(__dirname, 'thumbnail-preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: false,
      backgroundThrottling: false, partition: 'rps-thumbnails',
    } });
    worker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    worker.webContents.on('will-navigate', e => e.preventDefault());
    const instance = worker;
    ready = instance.loadFile(path.join(__dirname, 'thumbnail-worker.html')).then(() => instance);
    return ready;
  }
  async function decode(abs, size) {
    const win = await getWorker();
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const cleanup = () => {
        clearTimeout(timer);
        ipcMain.removeListener('thumbnail:done', done);
        win.webContents.removeListener('render-process-gone', failed);
        win.removeListener('closed', failed);
      };
      const failed = () => { cleanup(); if (!win.isDestroyed()) win.destroy(); reject(new Error('Thumbnail worker stopped')); };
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
      win.webContents.send('thumbnail:run', { id, abs, size });
    });
  }
  async function drain() {
    if (active) return;
    active = true;
    while (queue.length) {
      const job = queue.shift();
      try {
        if (disposed || job.signals.every(s => s?.aborted)) throw new Error('Thumbnail request cancelled');
        const data = await decode(job.abs, job.size);
        cache.set(job.key, data); cacheBytes += data.length;
        while (cacheBytes > 32 * 1024 * 1024 || cache.size > 600) {
          const key = cache.keys().next().value;
          cacheBytes -= cache.get(key).length; cache.delete(key);
        }
        job.resolve(data);
      } catch (error) { job.reject(error); }
      finally { pending.delete(job.key); }
    }
    active = false;
  }
  return {
    async get(abs, size, signal) {
      if (disposed || signal?.aborted) throw new Error('Thumbnail request cancelled');
      const st = await fs.stat(abs);
      const key = `${abs}|${st.mtimeMs}|${st.size}|${size}`;
      const hit = cache.get(key);
      if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
      const existing = pending.get(key);
      if (existing) { existing.signals.push(signal); return existing.promise; }
      const job = { key, abs, size, signals: [signal] };
      job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      pending.set(key, job); queue.push(job); void drain();
      return job.promise;
    },
    dispose() {
      disposed = true;
      if (worker && !worker.isDestroyed()) worker.destroy();
      cache.clear(); cacheBytes = 0;
    },
  };
}
module.exports = { createThumbnailService };
