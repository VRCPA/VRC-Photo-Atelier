const { readEntry } = require('./read-entry.cjs');
const { readSidecarFile, checkSidecarSize } = require('./sidecar-file.cjs');
const { sidecarExt: SIDECAR_EXT } = require('../brand.json');
const port = process.parentPort;
let session, active = 0, concurrency = 4, latencies = [], timer;
let cache, cacheReady, cacheReset, cacheRequests = 0;
const send = value => port.postMessage(value);
function flush(context) {
  clearTimeout(timer); timer = null;
  if (context !== session || !context.results.length) return;
  send({ type: 'results', scanId: context.scanId, patches: context.results.splice(0, 500), concurrency });
  if (context.results.length) timer = setTimeout(() => flush(context), 10);
}
function next(context) {
  const take = (rels, discardStale = false) => {
    for (const rel of rels) {
      const entry = context.queue.get(rel);
      if (discardStale || entry) { context.promoted.visible.delete(rel); context.promoted.prefetch.delete(rel); }
      if (entry) { context.queue.delete(rel); return entry; }
    }
  };
  const promoted = take(context.visible) || take(context.promoted.visible, true) || take(context.prefetch) || take(context.promoted.prefetch, true);
  if (promoted) return promoted;
  const entry = context.queue.values().next().value;
  if (entry) context.queue.delete(entry.rel);
  return entry;
}
function pump() {
  const context = session;
  if (!context || cacheReset) return;
  while (active < concurrency) {
    const entry = next(context);
    if (!entry) break;
    active++;
    const start = performance.now();
    const read = async () => {
      const store = cache && await cache.load(context.root);
      const revision = store?.revisions.get(entry.rel) ?? store?.retired?.get(entry.rel) ?? 0;
      if (store) store.stats.reads++;
      return readEntry(context.root, entry, cache ? (patch, side) => cache.put(context.root, patch, side, revision).catch(() => {}) : undefined);
    };
    read().then(patch => {
      if (context !== session) return;
      latencies.push(performance.now() - start);
      if (latencies.length >= 50) {
        latencies.sort((a, b) => a - b);
        const median = latencies[Math.floor(latencies.length / 2)];
        if (median > 15) concurrency = Math.max(1, Math.min(2, concurrency - 1));
        else if (median < 3) concurrency = Math.min(8, concurrency + 1);
        latencies = [];
      }
      context.results.push(patch);
      if (!context.sentFirst || context.results.length >= 100) { context.sentFirst = true; flush(context); }
      else if (!timer) timer = setTimeout(() => flush(context), 10);
    }).finally(() => {
      active--;
      if (session === context && !context.queue.size && !active) flush(context);
      pump();
    });
  }
}
port.on('message', ({ data: message }) => {
  if (message.type === 'cache:configure') {
    cache = require('./meta-cache.cjs').createMetaCache(message.directory);
    cacheReady = cache.cleanup(); return;
  }
  if (message.type.startsWith('cache:')) {
    const reply = (value, error) => send({ type: 'cache:reply', id: message.id, value, error });
    if (message.type === 'cache:clearStorage') {
      if (!cache || cacheReset || cacheRequests || active || session?.queue.size) { reply({ busy: true }); return; }
      cacheReset = cacheReady.then(() => cache.clearStorage()).finally(() => { cacheReset = null; pump(); });
      cacheReset.then(reply, error => reply(null, error.message));
      return;
    }
    cacheRequests++;
    const run = async () => {
      if (!cache) return null;
      await cacheReset?.catch(() => {});
      await cacheReady;
      if (message.type === 'cache:storageUsage') return cache.storageUsage();
      if (message.type === 'cache:load') {
        const entries = (await cache.entries(message.root)).slice(0, message.limit ?? Infinity);
        return message.packed ? JSON.stringify(entries.map(entry => entry.meta)) : entries;
      }
      if (message.type === 'cache:check') return cache.check(message.root, message.entries);
      if (message.type === 'cache:stats') return cache.stats(message.root);
      if (message.type === 'cache:reconcile') return cache.reconcile(message.root, message.rels);
      if (message.type === 'cache:remove') { await cache.remove(message.root, message.rel); await cache.flush(); }
      if (message.type === 'cache:save') {
        const fs = require('node:fs/promises'), path = require('node:path');
        const { summarizeSidecar } = require('./sidecar-summary.cjs');
        const store = await cache.load(message.root), rel = message.rel, abs = path.resolve(message.root, rel);
        const resolvedRoot = path.resolve(message.root);
        const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
        if (!abs.startsWith(rootPrefix)) return;
        const version = (store.revisions.get(rel) ?? store.retired?.get(rel) ?? 0) + 1;
        store.retired?.delete(rel);
        store.revisions.set(rel, version);
        const previous = store.records.get(rel);
        const photo = await fs.stat(abs), side = await fs.stat(abs + SIDECAR_EXT);
        checkSidecarSize(side.size);
        if (previous && previous.size === photo.size && previous.mtime === photo.mtimeMs) {
          const data = await readSidecarFile(abs + SIDECAR_EXT);
          const summary = summarizeSidecar(data.text);
          if (summary) await cache.put(message.root, { ...previous, sidecar: summary }, data.stat, version);
        } else await readEntry(message.root, { rel, name: path.basename(rel), size: photo.size, mtime: photo.mtimeMs, hasSidecar: true },
          (patch, stat) => cache.put(message.root, patch, stat, version));
        await cache.flush();
      }
      if (message.type === 'cache:flush') await cache.flush(true);
      return null;
    };
    run().then(reply, error => reply(null, error.message)).finally(() => { cacheRequests--; });
    return;
  }
  if (message.type === 'cancel') {
    if (session?.scanId === message.scanId) { session = null; clearTimeout(timer); timer = null; }
    return;
  }
  if (message.type === 'start') {
    if (!session || session.scanId !== message.scanId || session.root !== message.root) {
      clearTimeout(timer); timer = null; concurrency = 4; latencies = [];
      session = { scanId: message.scanId, root: message.root, queue: new Map(), results: [],
        visible: [], prefetch: [], promoted: { visible: new Set(), prefetch: new Set() }, generation: -1, sentFirst: false };
    }
    for (const entry of message.entries) session.queue.set(entry.rel, entry);
  } else if (session && message.scanId === session.scanId) {
    if (message.type === 'visible' && message.generation >= session.generation) {
      session.generation = message.generation; session.visible = message.visible; session.prefetch = message.prefetch;
    } else if (message.type === 'enqueue') for (const rel of message.rels) {
      const priority = message.priority === 'prefetch' ? 'prefetch' : 'visible';
      session.promoted.visible.delete(rel); session.promoted.prefetch.delete(rel); session.promoted[priority].add(rel);
    }
  }
  pump();
});
