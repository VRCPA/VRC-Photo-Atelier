// Deterministic scheduler/lifecycle tests; real decoding lives in test-thumbnails.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const ipcMain = new EventEmitter(), inflight = [], idle = new Set(), windows = [];
let stats = 0, version = 10, loadFails = false;
class Worker extends EventEmitter {
  constructor() {
    super(); this.dead = false; windows.push(this);
    this.webContents = new EventEmitter();
    this.webContents.setWindowOpenHandler = () => {};
    this.webContents.send = (_channel, request) => inflight.push({ ...request, win: this });
  }
  loadFile() { return loadFails ? Promise.reject(new Error('fixture load failure')) : Promise.resolve(); }
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; this.emit('closed'); }
}
const context = {
  require: name => name === 'electron' ? { BrowserWindow: Worker, ipcMain } : name === 'node:fs/promises'
    ? { stat: async () => { stats++; return { mtimeMs: version, ctimeMs: version, size: 100 }; } }
    : name === './thumb-disk-cache.cjs' ? { createThumbDiskCache: () => ({ read: async () => null, put: async () => {}, idle: async () => {}, dispose() {} }) }
    : require(name),
  module: { exports: {} }, __dirname: path.resolve('electron'), Buffer, setImmediate,
  setTimeout: (fn, ms) => { if (ms !== 60000 && ms !== 10000) return setTimeout(fn, ms); const handle = { fn, ms, unref() {} }; idle.add(handle); return handle; },
  clearTimeout: handle => { if (!idle.delete(handle)) clearTimeout(handle); },
};
vm.runInNewContext(fs.readFileSync('electron/thumbnails.cjs', 'utf8'), context);
const { createThumbnailService, thumbnailKey, DECODE_CONCURRENCY, CACHE_LIMIT_BYTES, EXTRA_WORKER_IDLE_MS, getThumbnailMemoryPolicy } = context.module.exports;
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { await tick(); await tick(); };
function finish(task = inflight.shift(), data = Buffer.from('jpeg')) {
  assert.ok(task, 'a worker should be decoding');
  ipcMain.emit('thumbnail:done', { sender: task.win.webContents }, { id: task.id, data });
}
async function run() {
  const service = createThumbnailService(), checks = [];
  const get = (rel, signal, v = version, size = 360) => service.get('/fixture/' + rel, size, signal, { rel, version: v });
  const initial = [get('active-a'), get('active-b')]; await flush();
  assert.equal(inflight.length, 2);
  const others = ['old', 'prefetch', 'new', 'visible-a', 'visible-b'].map(rel => get(rel));
  service.setVisible({ generation: 2, visible: ['visible-a', 'visible-b'], prefetch: ['prefetch'] });
  service.setVisible({ generation: 1, visible: ['old'], prefetch: [] });
  finish(); finish(); await flush();
  assert.deepEqual(inflight.map(t => path.basename(t.abs)), ['visible-b', 'visible-a']);
  finish(); finish(); await flush();
  assert.deepEqual(inflight.map(t => path.basename(t.abs)), ['prefetch', 'new']);
  finish(); finish(); await flush();
  assert.equal(path.basename(inflight[0].abs), 'old'); finish();
  await Promise.all([...initial, ...others]); await flush();
  checks.push('Two active jobs, latest visible > prefetch > other, LIFO within priority, stale generations ignored');

  const a = new AbortController(), b = new AbortController();
  const first = get('shared', a.signal).catch(error => error.name), second = get('shared', b.signal);
  await flush(); assert.equal(inflight.length, 1); a.abort();
  assert.equal(await first, 'AbortError'); finish(); await second; await flush();
  const before = stats; const hit = await get('shared');
  assert.equal(stats, before);
  assert.strictEqual(service.peek(thumbnailKey('/fixture/shared', version, 360)), hit);
  checks.push('Shared request survives one consumer abort; versioned hits and peek perform no stat');

  version++;
  const changed = get('shared'); await flush(); assert.equal(inflight.length, 1); finish(); await changed;
  const stale = get('stale', undefined, 1); await flush(); finish(); await stale;
  assert.equal(service.peek(thumbnailKey('/fixture/stale', 1, 360)), undefined);
  const changing = get('changing'); await flush(); version++; finish(); await changing;
  assert.equal(service.peek(thumbnailKey('/fixture/changing', version - 1, 360)), undefined);
  checks.push('New mtime invalidates cache; stale URLs and changes during decode cannot populate old versions');

  const sized = service.get('/fixture/sized', 360, undefined, { rel: 'sized', version, fileSize: 40 });
  await flush(); finish(); await sized;
  const sizedStats = stats;
  const sizedHit = await service.get('/fixture/sized', 360, undefined, { rel: 'sized', version, fileSize: 40 });
  assert.equal(stats, sizedStats);
  assert.strictEqual(service.peek(thumbnailKey('/fixture/sized', version, 360, 40)), sizedHit);
  const resized = service.get('/fixture/sized', 360, undefined, { rel: 'sized', version, fileSize: 41 });
  await flush();
  assert.equal(inflight.length, 1, 'same mtime with a different file size must miss memory');
  finish(); await resized;
  checks.push('Memory cache key includes file size; same mtime with a different size misses');

  const cancels = Array.from({ length: 500 }, () => new AbortController());
  const jobs = cancels.map((controller, i) => get('cancel-' + i, controller.signal).catch(error => error.name));
  for (const controller of cancels) controller.abort();
  assert.ok((await Promise.all(jobs)).every(result => result === 'AbortError'));
  await flush(); assert.equal(inflight.length, 0); assert.equal(service.getStats().pending, 0);
  checks.push('500 aborted queued requests finish immediately without decoding');

  const memoryJobs = Array.from({ length: 20 }, (_, i) => get('large-' + i));
  for (let i = 0; i < 10; i++) { await flush(); finish(undefined, Buffer.alloc(2 * 1024 * 1024)); finish(undefined, Buffer.alloc(2 * 1024 * 1024)); }
  await Promise.all(memoryJobs); await flush();
  assert.ok(service.getStats().cacheBytes <= 32 * 1024 * 1024);
  for (const handle of [...idle]) { idle.delete(handle); handle.fn(); }
  assert.equal(service.getStats().workers, 1);
  checks.push('32MiB memory bound and 60-second secondary worker idle retirement');
  const reuse = [get('reuse-a'), get('reuse-b')]; await flush(); assert.equal(service.getStats().workers, 2);
  finish(); finish(); await Promise.all(reuse); await flush();
  assert.ok(windows.filter(win => !win.isDestroyed()).length <= DECODE_CONCURRENCY);
  assert.equal(CACHE_LIMIT_BYTES, 32 * 1024 * 1024);
  assert.equal(EXTRA_WORKER_IDLE_MS, 60000);
  service.setMemoryPolicy(getThumbnailMemoryPolicy(true));
  assert.ok(service.getStats().cacheBytes <= 8 * 1024 * 1024);
  assert.equal(service.peek(thumbnailKey('/fixture/large-0', version, 360)).length, 2 * 1024 * 1024);
  assert.equal(service.peek(thumbnailKey('/fixture/large-19', version, 360)), undefined);
  assert.equal(service.getStats().workers, 0, 'switch immediately destroys all eligible idle windows');
  assert.equal(idle.size, 0, 'switch cancels old idle timers');
  const lowJobs = ['low-a', 'low-b', 'low-c'].map(rel => get(rel));
  await flush(); assert.equal(inflight.length, 1);
  for (let i = 0; i < 3; i++) { finish(); await flush(); assert.ok(inflight.length <= 1); }
  await Promise.all(lowJobs); await flush();
  assert.equal(service.getStats().workers, 1);
  assert.equal(idle.size, 1);
  assert.equal([...idle][0].ms, 10000);
  for (const handle of [...idle]) { idle.delete(handle); handle.fn(); }
  assert.equal(service.getStats().workers, 0, 'last low-memory worker retires too');
  const cachedLow = await get('low-a');
  assert.equal(cachedLow.toString(), 'jpeg');
  assert.equal(service.getStats().workers, 0, 'memory cache hits need no window');
  const lazy = get('low-recreated'); await flush();
  assert.equal(service.getStats().workers, 1); finish(); await lazy; await flush();
  service.setMemoryPolicy(getThumbnailMemoryPolicy(false));
  assert.equal(idle.size, 0, 'normal policy cancels the primary retirement timer');
  const busyJobs = ['busy-a', 'busy-b', 'busy-c'].map(rel => get(rel));
  await flush(); assert.equal(inflight.length, 2);
  const retiring = inflight[1].win;
  service.setMemoryPolicy(getThumbnailMemoryPolicy(true));
  assert.equal(retiring.isDestroyed(), false, 'active surplus worker must finish safely');
  finish(inflight.splice(1, 1)[0]); await flush();
  assert.equal(retiring.isDestroyed(), true);
  assert.equal(inflight.length, 1, 'surplus slot cannot take queued work');
  finish(); await flush(); assert.equal(inflight.length, 1); finish();
  await Promise.all(busyJobs); await flush();
  service.setMemoryPolicy(getThumbnailMemoryPolicy(false));
  const normalAgain = [get('normal-again-a'), get('normal-again-b')]; await flush();
  assert.equal(inflight.length, 2); finish(); finish(); await Promise.all(normalAgain); await flush();
  assert.equal([...idle][0].ms, 60000);
  checks.push('Dynamic 8MiB LRU trim, immediate idle release, concurrency 2→1→2, busy surplus drain, last-worker retirement and lazy recreation');
  service.dispose();

  const configured = createThumbnailService({ concurrency: 1, cacheLimitBytes: 0, workerIdleMs: 10000, destroyAllOnIdle: true, diskCache: false });
  const configuredJobs = [configured.get('/configured-a', 1, undefined, { version }), configured.get('/configured-b', 1, undefined, { version })];
  await flush(); assert.equal(inflight.length, 1); finish(); await flush(); finish();
  await Promise.all(configuredJobs); await flush();
  assert.equal(configured.getStats().cacheBytes, 0);
  assert.equal([...idle][0].ms, 10000);
  for (const policy of [{ concurrency: 0 }, { concurrency: 1.5 }, { cacheLimitBytes: -1 }, { workerIdleMs: Infinity }]) {
    assert.throws(() => configured.setMemoryPolicy(policy), /Invalid thumbnail/);
  }
  configured.dispose();

  loadFails = true;
  const recovery = createThumbnailService();
  await assert.rejects(recovery.get('/failure', 1, undefined, { version }), /load failure/);
  assert.equal(recovery.getStats().workers, 0); loadFails = false;
  const recovered = recovery.get('/recovered', 1, undefined, { version }); await flush(); finish(); await recovered;
  const disposeJobs = [1, 2, 3].map(i => recovery.get('/dispose-' + i, 1, undefined, { version }).catch(error => error.name));
  await flush(); recovery.dispose();
  assert.ok((await Promise.all(disposeJobs)).every(result => result === 'AbortError'));
  await flush(); inflight.length = 0;
  assert.equal(ipcMain.listenerCount('thumbnail:done'), 0);
  assert.equal(windows.filter(win => !win.isDestroyed()).length, 0);
  checks.push('Worker load failure recovers; dispose rejects active and queued clients and removes all workers/listeners');
  console.log(JSON.stringify({ ok: true, checks }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
