// Worker-only cache: a JSON snapshot in a framed binary journal. No histories/assets.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { sidecarExt: SIDECAR_EXT } = require('../brand.json');
// Bump PARSER_VERSION when PNG/VRC parsing or sidecar-summary semantics change.
const FORMAT_VERSION = 1, PARSER_VERSION = 1;
const MAX_CACHED_STORES = 2;
const MAX_DISK_CACHE_BYTES = 256 * 1024 * 1024;
const MAX_RETIRED_REVISIONS = 4096;
const MAGIC = Buffer.from('VRCPAM01');
const finite = value => typeof value === 'number' && Number.isFinite(value);
function validRel(rel) {
  return typeof rel === 'string' && rel.length > 0 && !path.isAbsolute(rel) && !rel.split(/[\\/]/).some(part => part === '..' || !part);
}
function valid(record) {
  return record && validRel(record.rel) && record.status === 'ready' && finite(record.size) && finite(record.mtime)
    && (record.sidecarSize === null && record.sidecarMtime === null || finite(record.sidecarSize) && finite(record.sidecarMtime))
    && (record.vrc === null || typeof record.vrc === 'object')
    && (record.sidecar === null || typeof record.sidecar === 'object' && Array.isArray(record.sidecar.tags) && Array.isArray(record.sidecar.tagDefs));
}
function asPatch(record) {
  const { rel, size, mtime, status, width, height, vrc, sidecar } = record;
  return { rel, size, mtime, status, width, height, vrc, sidecar };
}
function prediction(record) {
  return { rel: record.rel, name: path.basename(record.rel), size: record.size, mtime: record.mtime,
    hasSidecar: record.sidecarMtime !== null, meta: asPatch(record) };
}
function decodeRecords(buffer, parserVersion) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(MAGIC) || buffer.readUInt32LE(8) !== FORMAT_VERSION
    || buffer.readUInt32LE(12) !== parserVersion) throw new Error('Cache version');
  const count = buffer.readUInt32LE(16), length = buffer.readUInt32LE(20);
  if (24 + length > buffer.length) throw new Error('Cache length');
  const base = JSON.parse(buffer.toString('utf8', 24, 24 + length));
  if (!Array.isArray(base) || base.length !== count || !base.every(valid)) throw new Error('Cache records');
  const records = new Map(base.map(record => [record.rel, record]));
  let appended = 0;
  for (let offset = 24 + length; offset < buffer.length;) {
    if (offset + 8 > buffer.length) throw new Error('Cache frame');
    const bytes = buffer.readUInt32LE(offset), entries = buffer.readUInt32LE(offset + 4); offset += 8;
    if (offset + bytes > buffer.length) throw new Error('Cache frame length');
    const changes = JSON.parse(buffer.toString('utf8', offset, offset + bytes)); offset += bytes;
    if (!Array.isArray(changes) || changes.length !== entries) throw new Error('Cache frame count');
    for (const record of changes) {
      if (record?.deleted === true && validRel(record.rel)) records.delete(record.rel);
      else if (valid(record)) records.set(record.rel, record);
      else throw new Error('Cache frame record');
    }
    appended += entries;
  }
  return { records, appended };
}

function currentRevision(store, rel) {
  if (store.revisions.has(rel)) return store.revisions.get(rel);
  return store.retired?.get(rel) ?? 0;
}
function rememberRetired(store, rel, revision) {
  if (store.retired.has(rel)) store.retired.delete(rel);
  store.retired.set(rel, revision);
  while (store.retired.size > MAX_RETIRED_REVISIONS) store.retired.delete(store.retired.keys().next().value);
}
function createMetaCache(directory, { parserVersion = PARSER_VERSION, maxDiskBytes = MAX_DISK_CACHE_BYTES, maxStores = MAX_CACHED_STORES } = {}) {
  const stores = new Map();
  let statActive = 0; const statWaiters = [];
  async function stat(file) {
    if (statActive >= 8) await new Promise(resolve => statWaiters.push(resolve));
    else statActive++;
    try { return await fs.stat(file); }
    finally { const next = statWaiters.shift(); if (next) next(); else statActive--; }
  }
  async function openStore(root, key) {
    const started = performance.now();
    const file = path.join(directory, crypto.createHash('sha1').update(key).digest('hex') + '.bin');
    const store = { root, file, records: new Map(), pending: new Map(), appended: 0, exists: false,
      chain: Promise.resolve(), timer: null, revisions: new Map(), retired: new Map(), stats: { hits: 0, reads: 0, sidecarStats: 0 } };
    try {
      Object.assign(store, decodeRecords(await fs.readFile(file), parserVersion));
      store.exists = true;
      await fs.utimes(file, new Date(), new Date()).catch(() => {});
    } catch { store.records.clear(); await fs.unlink(file).catch(() => {}); }
    store.stats.loadMs = performance.now() - started;
    return store;
  }
  // Drop stores only after their promise resolves, so two loads cannot wait on each other's eviction.
  async function retain(activeKey) {
    for (const key of [...stores.keys()]) {
      if (stores.size <= maxStores) break;
      if (key === activeKey) continue;
      const pending = stores.get(key);
      if (!pending) continue;
      const store = await pending.catch(() => null);
      if (stores.get(key) !== pending || stores.size <= maxStores) continue;
      if (!store) { stores.delete(key); continue; }
      try { await flushStore(store); }
      catch { continue; }
      if (stores.get(key) === pending && stores.size > maxStores) stores.delete(key);
    }
  }
  async function load(root) {
    const key = path.resolve(root).toLowerCase();
    const cached = stores.get(key);
    if (cached) { stores.delete(key); stores.set(key, cached); return cached; }
    const loading = openStore(root, key);
    stores.set(key, loading);
    const store = await loading;
    await retain(key);
    return store;
  }
  function retireRevision(store, rel) {
    rememberRetired(store, rel, currentRevision(store, rel) + 1);
    store.revisions.delete(rel);
    if (store.records.delete(rel)) queue(store, { rel, deleted: true });
  }
  function queue(store, record) {
    store.pending.set(record.rel, record);
    if (!store.timer) store.timer = setTimeout(() => { store.timer = null; void flushStore(store).catch(() => {}); }, 100);
  }
  function flushStore(store, compact = false) {
    clearTimeout(store.timer); store.timer = null;
    const run = async () => {
      if (!compact && !store.pending.size) return;
      const changes = [...store.pending.values()]; store.pending.clear();
      try {
        await fs.mkdir(directory, { recursive: true });
        if (compact || !store.exists || store.appended + changes.length > Math.max(1, store.records.size * .3)) {
          const records = [...store.records.values()];
          if (store.order) records.sort((a, b) => (store.order.get(a.rel) ?? Infinity) - (store.order.get(b.rel) ?? Infinity));
          const payload = Buffer.from(JSON.stringify(records));
          const header = Buffer.alloc(24); MAGIC.copy(header);
          header.writeUInt32LE(FORMAT_VERSION, 8); header.writeUInt32LE(parserVersion, 12);
          header.writeUInt32LE(store.records.size, 16); header.writeUInt32LE(payload.length, 20);
          const temporary = store.file + '.' + crypto.randomUUID() + '.tmp';
          try { await fs.writeFile(temporary, Buffer.concat([header, payload])); await fs.rename(temporary, store.file); }
          finally { await fs.unlink(temporary).catch(() => {}); }
          store.appended = 0; store.exists = true;
        } else {
          const payload = Buffer.from(JSON.stringify(changes)), header = Buffer.alloc(8);
          header.writeUInt32LE(payload.length); header.writeUInt32LE(changes.length, 4);
          await fs.appendFile(store.file, Buffer.concat([header, payload])); store.appended += changes.length;
        }
      } catch (error) {
        store.exists = false;
        for (const record of changes) if (!store.pending.has(record.rel)) store.pending.set(record.rel, record);
        throw error;
      }
    };
    store.chain = store.chain.catch(() => {}).then(run); return store.chain;
  }
  async function usageFiles() {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{40}\.bin(?:\.[a-f0-9-]+\.tmp)?$/.test(entry.name)) continue;
      const file = path.join(directory, entry.name);
      try {
        const buffer = await fs.readFile(file);
        let count = 0;
        if (entry.name.endsWith('.bin')) {
          try { count = decodeRecords(buffer, parserVersion).records.size; } catch { /* Unreadable records still occupy space. */ }
        }
        files.push({ file, count, bytes: buffer.length });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return files;
  }
  const service = {
    load,
    async entries(root) { const store = await load(root); return [...store.records.values()].map(prediction); },
    async check(root, entries) {
      const store = await load(root), hits = [], misses = [];
      await Promise.all(entries.map(async entry => {
        const record = store.records.get(entry.rel);
        let hit = record && record.size === entry.size && record.mtime === entry.mtime && (record.sidecarMtime !== null) === entry.hasSidecar;
        if (hit && entry.hasSidecar) {
          try { store.stats.sidecarStats++; const side = await stat(path.resolve(root, entry.rel) + SIDECAR_EXT);
            hit = side.size === record.sidecarSize && side.mtimeMs === record.sidecarMtime;
          } catch { hit = false; }
        }
        if (hit) { store.stats.hits++; hits.push(asPatch(record)); }
        else { misses.push(entry); service.removeFrom(store, entry.rel); }
      }));
      return { hits, misses };
    },
    async put(root, patch, side = null, revision) {
      const store = await load(root);
      if (revision !== undefined && revision !== currentRevision(store, patch.rel)) return;
      if (patch.status !== 'ready') { service.removeFrom(store, patch.rel); return; }
      const record = { ...asPatch(patch), sidecarSize: side?.size ?? null, sidecarMtime: side?.mtimeMs ?? null };
      if (!valid(record)) return;
      store.records.set(record.rel, record); queue(store, record);
    },
    removeFrom(store, rel) { if (store.records.delete(rel)) queue(store, { rel, deleted: true }); },
    async remove(root, rel) { retireRevision(await load(root), rel); },
    async reconcile(root, rels) {
      const store = await load(root), seen = new Set(rels);
      store.order = new Map(rels.map((rel, index) => [rel, index]));
      for (const rel of [...store.records.keys()]) if (!seen.has(rel)) retireRevision(store, rel);
      for (const rel of [...store.revisions.keys()]) if (!seen.has(rel)) retireRevision(store, rel);
    },
    async cleanup() {
      try {
        const active = new Set();
        for (const pending of stores.values()) {
          const store = await Promise.resolve(pending).catch(() => null);
          if (store?.file) active.add(path.resolve(store.file));
        }
        const names = await fs.readdir(directory);
        const files = [];
        for (const name of names) {
          if (!/^[a-f0-9]{40}\.bin(?:\..*\.tmp)?$/.test(name)) continue;
          const file = path.join(directory, name);
          let info;
          try { info = await fs.stat(file); } catch { continue; }
          if (Date.now() - info.mtimeMs > 90 * 86400000) {
            if (!active.has(path.resolve(file))) await fs.unlink(file).catch(() => {});
            continue;
          }
          files.push({ file, size: info.size, mtimeMs: info.mtimeMs });
        }
        let total = files.reduce((sum, file) => sum + file.size, 0);
        if (total <= maxDiskBytes) return;
        files.sort((a, b) => a.mtimeMs - b.mtimeMs || (a.file < b.file ? -1 : 1));
        for (const file of files) {
          if (total <= maxDiskBytes) break;
          if (active.has(path.resolve(file.file))) continue;
          try { await fs.unlink(file.file); total -= file.size; }
          catch (error) { if (error.code === 'ENOENT') total -= file.size; }
        }
      } catch {}
    },
    async flush(compact = false) { await Promise.all([...stores.values()].map(async value => flushStore(await value, compact))); },
    async stats(root) { return { ...(await load(root)).stats }; },
    async storageUsage() {
      const files = await usageFiles();
      return files.reduce((sum, file) => ({ count: sum.count + file.count, bytes: sum.bytes + file.bytes }), { count: 0, bytes: 0 });
    },
    /** The worker pauses cache requests and photo reads until the reset finishes. */
    async clearStorage() {
      const loaded = await Promise.all(stores.values());
      for (const store of loaded) {
        clearTimeout(store.timer); store.timer = null;
        store.pending.clear();
      }
      await Promise.allSettled(loaded.map(store => store.chain));
      stores.clear();
      const result = { count: 0, bytes: 0, failed: 0 };
      for (const { file, count, bytes } of await usageFiles()) {
        try {
          await fs.unlink(file);
          result.count += count;
          result.bytes += bytes;
        } catch (error) {
          if (error.code !== 'ENOENT') result.failed++;
        }
      }
      return result;
    },
  };
  return service;
}
module.exports = { createMetaCache, prediction, asPatch, currentRevision, PARSER_VERSION, FORMAT_VERSION, MAX_CACHED_STORES, MAX_DISK_CACHE_BYTES };
