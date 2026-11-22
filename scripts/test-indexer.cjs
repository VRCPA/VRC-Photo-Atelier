const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { scanPhotos } = require('../electron/workspace-scan.cjs');
const { createIndexer } = require('../electron/indexer/index.cjs');
app.setPath('userData', path.resolve('tmp/indexer-test-profile'));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Indexer timeout'); app.exit(1); }, 120000);
const services = [];
app.whenReady().then(async () => {
  const root = path.resolve(process.argv[2] || 'tmp/test-library'), entries = [];
  await scanPhotos({ root, isPhoto: name => /\.(png|jpg|webp)$/i.test(name),
    readEntry: async (abs, capturedRoot, names) => { const st = await fs.stat(abs); return { rel: path.relative(capturedRoot, abs).split(path.sep).join('/'),
      name: path.basename(abs), size: st.size, mtime: st.mtimeMs, hasSidecar: names.has(path.basename(abs) + '.vrcpa') }; },
    onProgress: event => entries.push(...event.entries),
  });
  assert.equal(entries.length, 10000);
  async function index(mode) {
    const patches = new Map(), batches = [], start = performance.now();
    let resolve, reject, killed = false, firstMs, visibleStart, visibleMs;
    const complete = new Promise((a, b) => { resolve = a; reject = b; });
    const visible = entries.slice(5000, 5020).map(e => e.rel);
    const service = createIndexer({ onPatches: batch => {
      try {
        const at = performance.now();
        assert.ok(batch.patches.length <= 500);
        if (batches.length) assert.ok(at - batches.at(-1) >= 148, 'batches must be >=150ms apart (2ms clock tolerance)');
        batches.push(at);
        for (const patch of batch.patches) patches.set(patch.rel, patch);
        if (firstMs === undefined && batch.patches.length) {
          firstMs = at - start;
          if (mode === 'priority') {
            visibleStart = at; service.setVisible({ generation: 1, visible, prefetch: [] });
          }
          if (mode === 'crash') { killed = true; process.kill(service.getStats().pid); }
        }
        if (visibleStart && visibleMs === undefined && visible.every(rel => patches.has(rel))) visibleMs = at - visibleStart;
        if (patches.size === entries.length && batch.progress.done === entries.length) resolve(batch.progress);
      } catch (error) { reject(error); }
    } });
    services.push(service);
    // Streaming discovery must append to one context rather than reset its progress.
    for (let i = 0; i < entries.length; i += 100) service.start(mode, root, entries.slice(i, i + 100));
    const progress = await complete;
    const ms = performance.now() - start;
    assert.ok([...patches.values()].every(p => ['ready', 'error'].includes(p.status)));
    assert.ok([...patches.values()].some(p => p.vrc?.world));
    assert.ok([...patches.values()].some(p => p.sidecar?.hasEdits));
    if (mode === 'priority') assert.ok(visibleMs < 300, `visible metadata arrived in ${visibleMs}ms`);
    if (mode === 'crash') { assert.ok(killed); assert.equal(service.getStats().restarts, 1); }
    const result = { mode, ms: +ms.toFixed(1), photosPerSecond: +(entries.length / ms * 1000).toFixed(1),
      firstMs: +firstMs.toFixed(1), visibleMs: visibleMs && +visibleMs.toFixed(1), progress, stats: service.getStats() };
    service.dispose(); return result;
  }
  const delay = monitorEventLoopDelay({ resolution: 10 }); delay.enable();
  const priority = await index('priority');
  delay.disable();
  const p95 = delay.percentile(95) / 1e6;
  assert.ok(priority.photosPerSecond >= 500); assert.ok(p95 < 30, `main event loop p95 ${p95}ms`);
  const crash = await index('crash');
  // A second unexpected exit ends this run with errors rather than a restart loop.
  let completeFailure, firstPid, killedTwice = false;
  const failed = new Promise(resolve => completeFailure = resolve);
  const failurePatches = new Map();
  const failing = createIndexer({ onPatches: batch => {
    for (const patch of batch.patches) failurePatches.set(patch.rel, patch);
    if (!firstPid && batch.patches.length) { firstPid = failing.getStats().pid; process.kill(firstPid); }
    if (failurePatches.size === entries.length && batch.progress.done === entries.length) completeFailure();
  } }); services.push(failing); failing.start('twice', root, entries);
  for (let i = 0; i < 500; i++) {
    const stats = failing.getStats();
    if (stats.restarts === 1 && stats.pid && stats.pid !== firstPid) { process.kill(stats.pid); killedTwice = true; break; }
    await pause(5);
  }
  assert.ok(killedTwice); await failed;
  assert.equal(failing.getStats().restarts, 1);
  assert.ok([...failurePatches.values()].filter(p => p.status === 'error').length > 9000);
  failing.dispose();
  let cacheDone;
  const cached = new Promise(resolve => cacheDone = resolve);
  const cache = createIndexer({ beforeEnqueue: fresh => ({ hits: fresh.map(e => ({ rel: e.rel, mtime: e.mtime, size: e.size, status: 'ready', vrc: null, sidecar: null })), misses: [] }),
    onPatches: batch => { if (batch.progress.done === 20) cacheDone(); } });
  services.push(cache); cache.start('cached', root, entries.slice(0, 20)); await cached;
  assert.equal(cache.getStats().pid, undefined); cache.dispose();
  // Cancel and replace before old reads can return.
  let stale = 0, replacementDone;
  const replaced = new Promise(resolve => replacementDone = resolve);
  let current = 'old';
  const isolated = createIndexer({ onPatches: batch => {
    if (batch.scanId !== current) stale++;
    if (batch.scanId === 'new' && batch.progress.done === 20) replacementDone();
  } }); services.push(isolated);
  isolated.start('old', root, entries); isolated.cancel('old'); current = 'new'; isolated.start('new', root, entries.slice(0, 20));
  await replaced; await pause(200); assert.equal(stale, 0); isolated.dispose();
  console.log(JSON.stringify({ ok: true, priority, crash, secondCrashStops: killedTwice, cacheHitsSkipWorker: true,
    eventLoopP95Ms: +p95.toFixed(2), staleBatches: stale }, null, 2));
  clearTimeout(timeout); app.exit(0);
}).catch(error => { console.error(error); for (const service of services) service.dispose(); clearTimeout(timeout); app.exit(1); });
