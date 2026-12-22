const { utilityProcess } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { summarizeVrc } = require('./vrc-summary.cjs');
const BRAND = require('../brand.json');

function createIndexer({ onPatches, beforeEnqueue, cacheDirectory }) {
  let child, context, disposed = false;
  let nextRequest = 0, disposing;
  const requests = new Map();
  function request(type, data = {}) {
    spawn();
    return new Promise((resolve, reject) => {
      const id = ++nextRequest;
      const timer = setTimeout(() => { requests.delete(id); reject(new Error('Metadata cache timeout')); }, 15000);
      requests.set(id, { resolve, reject, timer }); post({ type, id, ...data });
    });
  }
  let lastRange = { generation: -1, visible: [], prefetch: [] };
  function post(message) { child?.postMessage(message); }
  function postPromoted(ctx) {
    for (const priority of ['visible', 'prefetch']) {
      const rels = [...ctx.promoted].filter(([, level]) => level === priority).map(([rel]) => rel);
      if (rels.length) post({ type: 'enqueue', scanId: ctx.scanId, rels, priority });
    }
  }
  function schedule(ctx) {
    if (ctx !== context || ctx.timer || disposed) return;
    const delay = ctx.lastSent == null ? 0 : Math.max(0, 150 - (performance.now() - ctx.lastSent));
    if (!delay) flush(ctx); else ctx.timer = setTimeout(() => { ctx.timer = null; flush(ctx); }, delay);
  }
  function flush(ctx) {
    if (ctx !== context || disposed) return;
    const prioritized = new Map();
    for (const rel of [...lastRange.visible, ...lastRange.prefetch]) {
      if (ctx.outgoing.has(rel)) prioritized.set(rel, ctx.outgoing.get(rel));
    }
    for (const [rel, patch] of ctx.outgoing) prioritized.set(rel, patch);
    const patches = [...prioritized.values()].slice(0, 500);
    for (const patch of patches) ctx.outgoing.delete(patch.rel);
    ctx.lastSent = performance.now();
    onPatches({ scanId: ctx.scanId, patches, progress: { done: ctx.done.size, total: ctx.entries.size,
      errors: [...ctx.done.values()].filter(p => p.status === 'error').length } });
    if (ctx.outgoing.size) schedule(ctx);
  }
  function accept(ctx, patches, fromCache = false) {
    if (ctx !== context) return;
    for (const patch of patches) {
      const entry = ctx.entries.get(patch.rel);
      if (!entry) continue;
      if (fromCache && (patch.mtime < entry.mtime || (patch.mtime === entry.mtime && patch.size !== entry.size))) continue;
      if (!fromCache && typeof patch.mtime === 'number' && typeof patch.size === 'number') {
        entry.mtime = patch.mtime;
        entry.size = patch.size;
      }
      ctx.done.set(patch.rel, patch); ctx.outgoing.set(patch.rel, patch);
    }
    schedule(ctx);
  }
  function spawn() {
    if (disposed || child) return;
    let script = path.join(__dirname, 'indexer-process.cjs');
    const unpacked = script.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
    if (fs.existsSync(unpacked)) script = unpacked;
    const instance = utilityProcess.fork(script, [], { serviceName: `${BRAND.shortName} metadata indexer`, stdio: 'ignore' });
    child = instance;
    if (cacheDirectory) post({ type: 'cache:configure', directory: cacheDirectory });
    instance.on('message', message => {
      if (instance !== child) return;
      if (message.type === 'cache:reply') {
        const pending = requests.get(message.id);
        if (pending) { requests.delete(message.id); clearTimeout(pending.timer);
          if (message.error) pending.reject(new Error(message.error)); else pending.resolve(message.value); }
        return;
      }
      if (instance !== child || message.type !== 'results' || message.scanId !== context?.scanId) return;
      context.concurrency = message.concurrency;
      accept(context, message.patches);
    });
    instance.once('exit', () => {
      if (instance !== child) return;
      child = null;
      for (const pending of requests.values()) { clearTimeout(pending.timer); pending.reject(new Error('Metadata worker stopped')); }
      requests.clear();
      const ctx = context;
      if (disposed || !ctx) return;
      const remaining = [...ctx.entries.values()].filter(entry => !ctx.done.has(entry.rel));
      if (!remaining.length) return;
      if (ctx.restarts < 1) {
        ctx.restarts++;
        spawn(); post({ type: 'start', scanId: ctx.scanId, root: ctx.root, entries: remaining });
        post({ type: 'visible', scanId: ctx.scanId, ...lastRange });
        postPromoted(ctx);
      } else {
        ctx.failed = true;
        accept(ctx, remaining.map(entry => ({ rel: entry.rel, size: entry.size, mtime: entry.mtime,
          status: 'error', vrc: summarizeVrc(null, entry.name), sidecar: null, error: 'Metadata worker stopped' })));
      }
    });
  }
  const service = {
    warmup() { if (cacheDirectory) spawn(); },
    start(scanId, root, entries) {
      if (disposed) return;
      if (!context || context.scanId !== scanId || context.root !== root) {
        if (context) service.cancel(context.scanId);
        context = { scanId, root, entries: new Map(), done: new Map(), outgoing: new Map(),
          restarts: 0, concurrency: 4, lastSent: null, timer: null, failed: false, promoted: new Map() };
      }
      const ctx = context, fresh = [];
      for (const entry of entries) {
        const old = ctx.entries.get(entry.rel);
        if (old && old.size === entry.size && old.mtime === entry.mtime && old.hasSidecar === entry.hasSidecar) continue;
        ctx.entries.set(entry.rel, entry); ctx.done.delete(entry.rel); ctx.outgoing.delete(entry.rel); fresh.push(entry);
      }
      if (!fresh.length) return;
      Promise.resolve(beforeEnqueue ? beforeEnqueue(fresh) : cacheDirectory ? request('cache:check', { root, entries: fresh })
        .catch(() => ({ hits: [], misses: fresh })) : { hits: [], misses: fresh }).then(({ hits, misses }) => {
        if (ctx !== context) return;
        if (hits.length) accept(ctx, hits, true);
        if (ctx.failed) {
          accept(ctx, misses.map(e => ({ rel: e.rel, size: e.size, mtime: e.mtime, status: 'error', vrc: summarizeVrc(null, e.name), sidecar: null, error: 'Metadata worker stopped' })));
        } else if (misses.length) {
          spawn(); post({ type: 'start', scanId, root, entries: misses });
          post({ type: 'visible', scanId, ...lastRange });
          postPromoted(ctx);
        }
      }).catch(error => accept(ctx, fresh.map(e => ({ rel: e.rel, size: e.size, mtime: e.mtime, status: 'error',
        vrc: summarizeVrc(null, e.name), sidecar: null, error: error.message }))));
    },
    async loadCache(scanId, root, options = {}) {
      service.start(scanId, root, []);
      return cacheDirectory ? request('cache:load', { root, ...options }).catch(() => []) : [];
    },
    finish(scanId, complete = true) {
      if (cacheDirectory && complete && context?.scanId === scanId)
        return request('cache:reconcile', { root: context.root, rels: [...context.entries.keys()] }).catch(() => {});
    },
    updateSidecar(root, rel) { return cacheDirectory ? request('cache:save', { root, rel }).catch(() => {}) : Promise.resolve(); },
    remove(root, rel) {
      if (context?.root === root) { context.entries.delete(rel); context.done.delete(rel); context.outgoing.delete(rel); }
      return cacheDirectory ? request('cache:remove', { root, rel }).catch(() => {}) : Promise.resolve();
    },
    cacheStats(root) { return request('cache:stats', { root }); },
    storageUsage() { return request('cache:storageUsage'); },
    clearStorage() { return request('cache:clearStorage'); },
    enqueue(rels, priority = 'visible') {
      if (context && priority !== 'background') {
        for (const rel of rels) context.promoted.set(rel, priority);
        post({ type: 'enqueue', scanId: context.scanId, rels, priority });
      }
    },
    setVisible(range) {
      if (range.generation < lastRange.generation) return;
      lastRange = range;
      if (context) post({ type: 'visible', scanId: context.scanId, ...range });
    },
    retry(rels) {
      if (!context) return;
      const entries = rels.map(rel => context.entries.get(rel)).filter(Boolean);
      for (const entry of entries) {
        const previous = context.done.get(entry.rel);
        context.done.delete(entry.rel);
        context.outgoing.set(entry.rel, { rel: entry.rel, size: entry.size, mtime: entry.mtime,
          ...previous, status: 'pending', error: undefined, vrc: previous?.vrc ?? summarizeVrc(null, entry.name), sidecar: previous?.sidecar ?? null });
      }
      if (!entries.length) return;
      context.failed = false;
      if (!child) context.restarts = 0;
      schedule(context);
      spawn(); post({ type: 'start', scanId: context.scanId, root: context.root, entries });
      service.enqueue(rels);
    },
    cancel(scanId) {
      if (context?.scanId !== scanId) return;
      clearTimeout(context.timer); post({ type: 'cancel', scanId }); context = null;
      lastRange = { generation: -1, visible: [], prefetch: [] };
    },
    getStats() { return { pid: child?.pid, concurrency: context?.concurrency, total: context?.entries.size,
      done: context?.done.size, restarts: context?.restarts }; },
    dispose() {
      if (disposing) return disposing;
      if (context) service.cancel(context.scanId);
      const finish = () => { disposed = true; child?.kill(); child = null; };
      if (!cacheDirectory || !child) { finish(); return Promise.resolve(); }
      disposing = request('cache:flush').catch(() => {}).then(finish); return disposing;
    },
  };
  return service;
}
module.exports = { createIndexer };
