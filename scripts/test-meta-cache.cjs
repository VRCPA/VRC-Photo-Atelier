const { app, nativeImage } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { createIndexer } = require('../electron/indexer/index.cjs');
const { createMetaCache, PARSER_VERSION } = require('../electron/indexer/meta-cache.cjs');
const { scanPhotos } = require('../electron/workspace-scan.cjs');
app.setPath('userData', path.resolve('tmp/meta-cache-test-bootstrap'));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const services = [];
const timeout = setTimeout(() => { console.error('Cache test timeout'); app.exit(1); }, 120000);
app.whenReady().then(async () => {
  const base = await fs.mkdtemp(path.resolve('tmp/meta-cache-test-'));
  const root = path.join(base, 'photos'), profile = path.join(base, 'profile'), directory = path.join(profile, 'meta-cache', 'v1');
  await fs.mkdir(root, { recursive: true });
  const png = nativeImage.createFromBitmap(Buffer.alloc(32 * 24 * 4, 150), { width: 32, height: 24 }).toPNG();
  const name = i => `VRChat_2026-11-17_12-00-${String(Math.floor(i / 1000)).padStart(2,'0')}.${String(i % 1000).padStart(3,'0')}_32x24.png`;
  const sidecar = rating => JSON.stringify({ rating, tags: ['saved'], flag: 'none', colorLabel: 'none', tagDefs: [], history: [{id:'a',params:{}},{id:'b',params:{exposure:1}}], snapshots: [] });
  let cursor = 0;
  await Promise.all(Array.from({ length: 16 }, async () => { while (cursor < 10000) { const i = cursor++; await fs.writeFile(path.join(root, name(i)), png);
    if (i % 1000 === 0) await fs.writeFile(path.join(root, name(i) + '.vrcpa'), sidecar(3)); } }));
  async function discover() {
    const entries = [];
    await scanPhotos({ root, limit: 20000, isPhoto: value => value.endsWith('.png'), readEntry: async (abs, captured, names) => {
      const stat = await fs.stat(abs); return { rel: path.relative(captured, abs), name: path.basename(abs), size: stat.size, mtime: stat.mtimeMs, hasSidecar: names.has(path.basename(abs) + '.vrcpa') };
    }, onProgress: event => entries.push(...event.entries) }); return entries;
  }
  async function index(id, entries) {
    let resolve; const complete = new Promise(done => resolve = done), patches = new Map();
    const service = createIndexer({ cacheDirectory: directory, onPatches: batch => {
      for (const patch of batch.patches) patches.set(patch.rel, patch);
      if (patches.size === entries.length && batch.progress.done === entries.length) resolve();
    } }); services.push(service); service.warmup();
    const start = performance.now(), predicted = await service.loadCache(id, root), predictionMs = performance.now() - start;
    for (let i = 0; i < entries.length; i += 200) service.start(id, root, entries.slice(i, i + 200));
    await service.finish(id); await complete;
    const stats = await service.cacheStats(root); await service.dispose();
    return { predicted, patches, stats, predictionMs };
  }
  const entries = await discover(), cold = await index('cold', entries), hot = await index('hot', entries);
  assert.equal(cold.stats.reads, 10000); assert.equal(hot.stats.reads, 0); assert.equal(hot.stats.hits, 10000);
  assert.equal(hot.predicted.length, 10000); assert.ok(hot.predicted.every(e => e.meta.status === 'ready'));
  assert.ok(hot.stats.loadMs < 100, `load: ${hot.stats.loadMs}ms`);
  await pause(25);
  for (let i = 0; i < 5; i++) await fs.appendFile(path.join(root, name(i + 20)), Buffer.from([0]));
  for (let i = 0; i < 3; i++) await fs.writeFile(path.join(root, name(i * 1000) + '.vrcpa'), sidecar(5));
  for (let i = 10000; i < 10010; i++) await fs.writeFile(path.join(root, name(i)), png);
  for (let i = 9996; i < 10000; i++) await fs.unlink(path.join(root, name(i)));
  const changed = await index('changed', await discover());
  console.log(JSON.stringify({ stage: 'incremental', stats: changed.stats, entries: changed.patches.size }));
  assert.equal(changed.stats.reads, 18); assert.equal(changed.patches.size, 10006);
  assert.equal(changed.patches.get(name(1000)).sidecar.rating, 5);
  const store = createMetaCache(directory); assert.equal((await store.entries(root)).length, 10006);
  const record = (await store.load(root)).records.get(name(3000));
  assert.ok(!JSON.stringify(record).includes('history'));
  const saver = createIndexer({ cacheDirectory: directory, onPatches() {} }); services.push(saver);
  await fs.writeFile(path.join(root, name(3000) + '.vrcpa'), sidecar(4)); await saver.updateSidecar(root, name(3000));
  await saver.dispose();
  const saved = createMetaCache(directory); assert.equal((await saved.load(root)).records.get(name(3000)).sidecar.rating, 4);
  const remover = createIndexer({ cacheDirectory: directory, onPatches() {} }); services.push(remover);
  await remover.remove(root, name(7000)); await remover.dispose();
  assert.equal((await createMetaCache(directory).load(root)).records.has(name(7000)), false);
  // Corrupt framing and incompatible parsers are discarded without throwing.
  const file = (await saved.load(root)).file, bytes = await fs.readFile(file);
  for (const broken of [bytes.subarray(0, bytes.length - 7), Buffer.from('not a cache')]) {
    await fs.writeFile(file, broken);
    assert.equal((await createMetaCache(directory).entries(root)).length, 0);
    const rebuilt = await index('rebuild', await discover()); assert.equal(rebuilt.stats.reads, 10006);
  }
  assert.equal((await createMetaCache(directory, { parserVersion: PARSER_VERSION + 1 }).entries(root)).length, 0);
  const rebuilt = await index('parser-rebuild', await discover()); assert.equal(rebuilt.stats.reads, 10006);
  // Cleanup uses last-open mtime, and does not remove unrelated or recent files.
  const stale = path.join(directory, 'a'.repeat(40) + '.bin'), recent = path.join(directory, 'b'.repeat(40) + '.bin');
  await fs.writeFile(stale, 'old'); await fs.writeFile(recent, 'recent');
  await fs.utimes(stale, new Date(0), new Date(0)); await createMetaCache(directory).cleanup();
  await assert.rejects(fs.stat(stale), /ENOENT/); assert.ok(await fs.stat(recent));
  const bounded = createMetaCache(directory, { maxDiskBytes: 64 });
  const protectedFile = (await bounded.load(root)).file;
  const oldExtra = path.join(directory, 'c'.repeat(40) + '.bin'), newExtra = path.join(directory, 'd'.repeat(40) + '.bin');
  await fs.writeFile(oldExtra, Buffer.alloc(128, 1)); await fs.writeFile(newExtra, Buffer.alloc(128, 2));
  await fs.utimes(oldExtra, new Date(Date.now() - 80_000), new Date(Date.now() - 80_000));
  await fs.utimes(newExtra, new Date(Date.now() - 40_000), new Date(Date.now() - 40_000));
  await fs.utimes(protectedFile, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
  await bounded.cleanup();
  assert.ok(await fs.stat(protectedFile));
  await assert.rejects(fs.stat(oldExtra), /ENOENT/); await assert.rejects(fs.stat(newExtra), /ENOENT/);
  // Keep the desktop fixture within the application's documented 10000-card cap.
  for (let i = 10004; i < 10010; i++) await fs.unlink(path.join(root, name(i)));
  await index('desktop-prime', await discover());
  const fixture = { root, profile, directory, base, name0: name(0) };
  await fs.writeFile('tmp/meta-cache-fixture.json', JSON.stringify(fixture));
  const result = { ok: true, fixture, coldReads: cold.stats.reads, hot: { ...hot.stats, predictionMs: hot.predictionMs },
    incremental: changed.stats, checks: ['10000 ready predictions', '18 changed reads only', 'Saved rating survives worker restart', 'Deletion persisted', 'Truncation and garbage rebuild', 'Parser upgrade rebuild', '90-day cleanup', 'Disk byte cap keeps the active workspace file', 'No full history cached'] };
  await fs.mkdir('tmp/bench/meta-cache', { recursive: true }); await fs.writeFile('tmp/bench/meta-cache/cache.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2)); clearTimeout(timeout); app.exit(0);
}).catch(async error => { console.error(error); await Promise.all(services.map(service => service.dispose())); clearTimeout(timeout); app.exit(1); });
