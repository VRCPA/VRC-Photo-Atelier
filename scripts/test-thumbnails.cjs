// electron scripts/test-thumbnails.cjs [folder]
const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/thumbnail-test-profile'));
// Disposing the service closes its hidden workers. Keep the test process alive afterwards.
app.on('window-all-closed', () => {});
const { createThumbnailService, thumbnailKey, DECODE_CONCURRENCY } = require('../electron/thumbnails.cjs');
const { createThumbDiskCache, CACHE_VERSION, cacheFilePath } = require('../electron/thumb-disk-cache.cjs');
function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const file = path.join(dir, e.name);
    return e.isDirectory() ? filesIn(file) : /\.png$/i.test(file) ? [file] : [];
  });
}
app.whenReady().then(async () => {
  const service = createThumbnailService();
  const timeout = setTimeout(() => app.exit(1), 120000);
  let timer;
  try {
    const files = filesIn(process.argv[2] || 'tmp/discovery-library').slice(0, process.argv.includes('--all') ? undefined : 12);
    assert.ok(files.length);
    const gaps = []; let previous = performance.now();
    timer = setInterval(() => { const now = performance.now(); gaps.push(now - previous); previous = now; }, 10);
    const start = performance.now();
    const results = await Promise.all(files.map(file => service.get(file, 360)));
    for (let i = 0; i < results.length; i++) {
      const image = nativeImage.createFromBuffer(results[i]);
      const { width, height } = image.getSize();
      assert.ok(width > 0 && height > 0 && Math.max(width, height) <= 360);
      const src = nativeImage.createFromPath(files[i]).getSize();
      if (src.width > 0 && src.height > 0) {
        const ratioErr = Math.abs((width / height) - (src.width / src.height)) / (src.width / src.height);
        assert.ok(ratioErr < 0.03, `thumbnail aspect ratio mismatch for ${files[i]}: got ${width}x${height} for ${src.width}x${src.height}`);
      }
    }
    const coldMs = performance.now() - start;
    const warmStart = performance.now();
    const cachedStat = fs.statSync(files[0]);
    const version = cachedStat.mtimeMs;
    const promisesFs = require('node:fs/promises'), stat = promisesFs.stat;
    let cacheStats = 0;
    promisesFs.stat = (...args) => { cacheStats++; return stat(...args); };
    let cached;
    try { cached = await service.get(files[0], 360, undefined, { rel: 'first', version, fileSize: cachedStat.size }); }
    finally { promisesFs.stat = stat; }
    assert.equal(cacheStats, 0, 'versioned cache hits must not stat');
    assert.strictEqual(service.peek(thumbnailKey(files[0], version, 360, cachedStat.size)), cached);
    const decodesBeforeResize = service.getStats().decodeCount;
    const resized = await service.get(files[0], 360, undefined, { version, fileSize: cachedStat.size + 1 });
    assert.ok(service.getStats().decodeCount > decodesBeforeResize, 'same mtime with a different file size must miss memory');
    assert.notStrictEqual(resized, cached);
    assert.strictEqual(service.peek(thumbnailKey(files[0], version, 360, cachedStat.size)), cached);
    assert.deepEqual(cached, results[0]);
    const warmMs = performance.now() - warmStart;
    const [a, b] = await Promise.all([service.get(files[0], 128), service.get(files[0], 128)]);
    assert.strictEqual(a, b, 'duplicate requests must share a result');
    const controller = new AbortController(); controller.abort();
    await assert.rejects(service.get(files[0], 64, controller.signal), /cancelled/);
    await assert.rejects(service.get(__filename, 360));
    assert.ok((await service.get(files[0], 64)).length, 'queue must recover after failure');
    // 500 requests arrive together, then scrolling makes the final 20 visible.
    // Unique sizes create distinct jobs without needing 500 large source images.
    const controllers = Array.from({ length: 500 }, () => new AbortController());
    const completed = [];
    let cancelledCount = 0, peakWorkers = 0;
    const requests = controllers.map((controller, i) => service.get(files[0], 400 + i, controller.signal,
      { rel: `photo-${i}`, version }).then(() => { completed.push(i); peakWorkers = Math.max(peakWorkers, service.getStats().workers); }, error => {
      assert.match(error.message, /cancelled/); cancelledCount++;
    }));
    service.setVisible({ generation: 1, visible: Array.from({ length: 20 }, (_, i) => `photo-${480 + i}`), prefetch: [] });
    for (let i = 0; i < 480; i++) controllers[i].abort();
    await Promise.all(requests);
    assert.deepEqual(completed.slice().sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 480));
    assert.equal(cancelledCount, 480);
    assert.ok(peakWorkers <= DECODE_CONCURRENCY);
    assert.ok(service.getStats().cacheBytes <= 32 * 1024 * 1024);
    assert.equal(service.getStats().pending, 0);
    clearInterval(timer);
    await service.flushDisk();
    const finalStats = service.getStats();
    const diskDir = path.join(app.getPath('userData'), 'thumb-cache', CACHE_VERSION);
    const cachedFile = cacheFilePath(diskDir, files[0], cachedStat.size, cachedStat.mtimeMs, 360);
    assert.ok(fs.existsSync(cachedFile) && fs.statSync(cachedFile).size >= 100, 'decoded thumbnail is stored on disk');
    assert.equal(fs.readFileSync(cachedFile).subarray(0, 2).toString('hex'), 'ffd8');
    service.dispose();
    const restarted = createThumbnailService();
    const diskHit = await restarted.get(files[0], 360, undefined, { version: cachedStat.mtimeMs });
    assert.equal(restarted.getStats().decodeCount, 0, 'a new process must read the disk cache without decoding');
    assert.ok(diskHit.length >= 100 && diskHit[0] === 0xff && diskHit[1] === 0xd8);
    const sample = path.join(app.getPath('userData'), `disk-mtime-source-${process.pid}.png`);
    fs.copyFileSync(files[0], sample);
    const sampleStat = fs.statSync(sample);
    await restarted.get(sample, 200, undefined, { version: sampleStat.mtimeMs });
    assert.equal(restarted.getStats().decodeCount, 1);
    await restarted.flushDisk();
    const stamped = new Date(Date.now() + 10_000);
    fs.utimesSync(sample, stamped, stamped);
    const moved = fs.statSync(sample);
    assert.notEqual(sampleStat.mtimeMs, moved.mtimeMs);
    await restarted.get(sample, 200, undefined, { version: moved.mtimeMs });
    assert.equal(restarted.getStats().decodeCount, 2, 'a changed mtime must decode again');
    await restarted.flushDisk();
    assert.ok(fs.existsSync(cacheFilePath(diskDir, sample, moved.size, moved.mtimeMs, 200)));
    const corruptStat = fs.statSync(files[1]);
    const corruptFile = cacheFilePath(diskDir, files[1], corruptStat.size, corruptStat.mtimeMs, 360);
    fs.mkdirSync(path.dirname(corruptFile), { recursive: true });
    fs.writeFileSync(corruptFile, Buffer.from('damaged'));
    restarted.dispose();
    const repairedService = createThumbnailService();
    const repaired = await repairedService.get(files[1], 360, undefined, { version: corruptStat.mtimeMs });
    assert.equal(repairedService.getStats().decodeCount, 1, 'a damaged cache file must be regenerated');
    assert.ok(repaired[0] === 0xff && repaired[1] === 0xd8);
    await repairedService.flushDisk();
    assert.equal(fs.readFileSync(corruptFile).subarray(0, 2).toString('hex'), 'ffd8');
    repairedService.dispose();
    const sweepParent = path.join(app.getPath('userData'), 'thumb-sweep');
    fs.mkdirSync(path.join(sweepParent, 'v0'), { recursive: true });
    fs.writeFileSync(path.join(sweepParent, 'v0', 'stale.jpg'), Buffer.from('stale'));
    const sweep = createThumbDiskCache({ directory: path.join(sweepParent, 'v1'), limitBytes: 1024 * 1024, sweepDelayMs: 3_600_000 });
    await sweep.ready;
    assert.equal(fs.existsSync(path.join(sweepParent, 'v0')), false, 'old cache versions are removed');
    const blob = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(300 * 1024, 4)]);
    const planted = [];
    for (let i = 0; i < 6; i++) {
      await sweep.put(`sweep-${i}`, 10 + i, 50 + i, 128, blob);
      const file = sweep.fileFor(`sweep-${i}`, 10 + i, 50 + i, 128);
      const time = new Date(Date.now() - (6 - i) * 60_000);
      fs.utimesSync(file, time, time);
      planted.push(file);
    }
    const swept = await sweep.sweep();
    assert.ok(swept.deleted > 0);
    assert.ok(swept.total <= Math.floor(1024 * 1024 * 0.8), 'sweep stops at 80% of the limit');
    assert.equal(fs.existsSync(planted[0]), false, 'the oldest file is deleted first');
    assert.equal(fs.existsSync(planted[planted.length - 1]), true);
    const shared = createThumbDiskCache({ directory: path.join(sweepParent, 'v1'), limitBytes: 1024 * 1024, sweepDelayMs: 3_600_000 });
    const once = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(180, 9)]);
    await Promise.all([shared.put('same', 1, 2, 64, once), shared.put('same', 1, 2, 64, once)]);
    assert.equal(shared.stats().writes, 1, 'one key is written once');
    const damaged = shared.fileFor('damaged', 3, 4, 64);
    fs.mkdirSync(path.dirname(damaged), { recursive: true });
    fs.writeFileSync(damaged, Buffer.alloc(20, 1));
    assert.equal(await shared.read('damaged', 3, 4, 64), null);
    assert.equal(fs.existsSync(damaged), false);
    sweep.dispose();
    shared.dispose();
    const scopes = fs.mkdtempSync(path.resolve('tmp/thumb-scopes-'));
    const current = path.join(scopes, 'photos');
    const nested = path.join(current, 'nested', 'current.png');
    const outside = path.join(scopes, 'photos-other', 'outside.png');
    const legacy = path.join(current, 'legacy.png');
    for (const source of [nested, outside, legacy]) {
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, 'fixture');
    }
    const indexed = createThumbDiskCache({ directory: path.join(scopes, 'cache', 'v1') });
    await indexed.put(nested, 1, 2, 64, once);
    await indexed.put(outside, 1, 2, 64, once);
    for (const source of [legacy, 'unattributed']) {
      const file = indexed.fileFor(source, 1, 2, 64);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, once);
    }
    assert.equal((await indexed.storageUsage(current)).unknown.count, 2);
    assert.deepEqual(await indexed.read(legacy, 1, 2, 64), once);
    const usage = await indexed.storageUsage(current);
    assert.deepEqual(usage, { canClear: true, current: { count: 2, bytes: 2 * once.length },
      outside: { count: 1, bytes: once.length }, unknown: { count: 1, bytes: once.length } });
    await assert.rejects(indexed.clearOutside(null), /Workspace unavailable/);
    assert.deepEqual(await indexed.clearOutside(current), { count: 1, bytes: once.length, failed: 0 });
    assert.equal(fs.existsSync(indexed.fileFor(nested, 1, 2, 64)), true);
    assert.equal(fs.existsSync(indexed.fileFor('unattributed', 1, 2, 64)), true);
    assert.equal(fs.existsSync(indexed.fileFor(outside, 1, 2, 64)), false);
    indexed.dispose();
    console.log(JSON.stringify({ ok: true, images: files.length, coldMs, warmMs, cacheStats,
      priorityCompleted: completed, cancelledCount, peakWorkers, stats: finalStats, maxMainThreadIntervalMs: Math.max(...gaps),
      diskHitBytes: diskHit.length, sweep: swept, scopedCleanup: usage }, null, 2));
    clearTimeout(timeout); app.exit(0);
  } catch (e) { console.error(e); clearInterval(timer); service.dispose(); clearTimeout(timeout); app.exit(1); }
});
