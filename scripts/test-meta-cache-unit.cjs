const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { createMetaCache } = require('../electron/indexer/meta-cache.cjs');
async function run() {
  const directory = await fs.mkdtemp(path.resolve('tmp/meta-cache-unit-')), root = path.join(directory, 'photos');
  await fs.mkdir(root); const cache = createMetaCache(directory);
  const patch = (i, rating = 0) => ({ rel: `${i}.png`, size: 1, mtime: 2, status: 'ready', vrc: null,
    sidecar: { rating, tags: [], tagDefs: [], flag: 'none', colorLabel: 'none', hasEdits: false } });
  for (let i = 0; i < 100; i++) await cache.put(root, { ...patch(i), sidecar: null });
  await cache.flush(true); const store = await cache.load(root), original = await fs.readFile(store.file);
  for (let i = 0; i < 20; i++) await cache.put(root, { ...patch(i), sidecar: null, width: 20 });
  await cache.flush(); const appended = await fs.readFile(store.file);
  assert.ok(appended.length > original.length); assert.ok(appended.subarray(0, original.length).equals(original));
  assert.equal((await createMetaCache(directory).load(root)).records.get('1.png').width, 20);
  for (let i = 20; i < 31; i++) await cache.put(root, { ...patch(i), sidecar: null, width: 30 });
  await cache.flush(); const compacted = await fs.readFile(store.file);
  assert.equal(compacted.length, 24 + compacted.readUInt32LE(20));
  assert.equal(compacted.readUInt32LE(16), 100);
  await cache.put(root, { ...patch(150), status: 'error' }); assert.equal(store.records.has('150.png'), false);
  await cache.remove(root, '1.png'); await cache.flush();
  assert.equal(store.revisions.has('1.png'), false);
  assert.equal((await createMetaCache(directory).load(root)).records.has('1.png'), false);
  // A result started before an in-app save/delete cannot resurrect the old summary.
  const version = store.revisions.get('1.png') ?? 0;
  await cache.remove(root, '1.png'); await cache.put(root, patch(1), null, version);
  assert.equal(store.records.has('1.png'), false);
  for (let i = 0; i < 80; i++) {
    const file = path.join(root, `${i}.png.vrcpa`); await fs.writeFile(file, '{}');
    await cache.put(root, patch(i), await fs.stat(file));
  }
  await cache.flush();
  let active = 0, peak = 0, contents = 0;
  const stat = fs.stat, readFile = fs.readFile;
  fs.stat = async (...args) => { active++; peak = Math.max(peak, active); try {
    await new Promise(resolve => setTimeout(resolve, 2)); return await stat(...args);
  } finally { active--; } };
  fs.readFile = async (...args) => { if (String(args[0]).endsWith('.vrcpa')) contents++; return readFile(...args); };
  let checked;
  try { checked = await Promise.all([0, 20, 40, 60].map(offset => cache.check(root,
    Array.from({length:20}, (_, i) => ({ rel: `${offset+i}.png`, size:1, mtime:2, hasSidecar:true }))))); }
  finally { fs.stat = stat; fs.readFile = readFile; }
  assert.equal(peak, 8); assert.equal(contents, 0); assert.equal(checked.flatMap(result => result.hits).length, 80);
  const mismatch = await cache.check(root, [{ rel:'0.png', size:2, mtime:2, hasSidecar:true },
    { rel:'2.png', size:1, mtime:3, hasSidecar:true }, { rel:'3.png', size:1, mtime:2, hasSidecar:false }]);
  assert.equal(mismatch.misses.length, 3);
  await cache.flush(true); const badCount = await fs.readFile(store.file); badCount.writeUInt32LE(999,16); await fs.writeFile(store.file,badCount);
  assert.equal((await createMetaCache(directory).entries(root)).length,0);
  const cleanup = createMetaCache(directory);
  await cleanup.put(root, patch(1));
  await cleanup.put(root, patch(2));
  await cleanup.flush(true);
  await cleanup.remove(root, '2.png');
  await cleanup.flush();
  const usage = await cleanup.storageUsage();
  assert.deepEqual(usage, { count: 1, bytes: (await fs.stat(store.file)).size });
  assert.deepEqual(await cleanup.clearStorage(), { ...usage, failed: 0 });
  assert.deepEqual(await cleanup.storageUsage(), { count: 0, bytes: 0 });
  assert.deepEqual(await cleanup.entries(root), []);
  assert.ok(await fs.stat(path.join(root, '0.png.vrcpa')));
  const govDir = await fs.mkdtemp(path.resolve('tmp/meta-cache-govern-'));
  const gov = createMetaCache(govDir, { maxStores: 1, maxDiskBytes: 150 });
  const roots = ['a', 'b', 'c'].map(name => path.join(govDir, name));
  await Promise.all(roots.map(dir => fs.mkdir(dir)));
  await gov.put(roots[0], patch(1));
  await gov.put(roots[0], patch(2));
  await gov.put(roots[0], patch(3));
  const resident = await gov.load(roots[0]);
  resident.revisions.set('2.png', 9);
  resident.revisions.set('3.png', 6);
  await gov.remove(roots[0], '2.png');
  assert.equal(resident.revisions.has('2.png'), false);
  await gov.put(roots[0], patch(2), null, 9);
  assert.equal(resident.records.has('2.png'), false);
  await gov.reconcile(roots[0], ['1.png']);
  assert.equal(resident.records.has('3.png'), false);
  assert.equal(resident.revisions.has('3.png'), false);
  await gov.put(roots[0], patch(3), null, 6);
  assert.equal(resident.records.has('3.png'), false);
  assert.equal(resident.revisions.get('1.png'), undefined);
  await gov.put(roots[1], patch(1));
  await gov.put(roots[2], patch(1));
  const revived = await gov.load(roots[0]);
  assert.notStrictEqual(revived, resident);
  assert.equal(revived.records.get('1.png').size, 1);
  assert.equal(revived.records.has('3.png'), false);
  const stamp = async (dir, name, bytes, age) => {
    const file = path.join(dir, name);
    await fs.writeFile(file, Buffer.alloc(bytes, 7));
    const when = new Date(Date.now() - age);
    await fs.utimes(file, when, when);
    return file;
  };
  const diskDir = await fs.mkdtemp(path.resolve('tmp/meta-cache-disk-'));
  const disk = createMetaCache(diskDir, { maxDiskBytes: 150 });
  const oldest = await stamp(diskDir, 'a'.repeat(40) + '.bin', 80, 90_000);
  const middle = await stamp(diskDir, 'b'.repeat(40) + '.bin', 80, 60_000);
  const newest = await stamp(diskDir, 'c'.repeat(40) + '.bin', 80, 30_000);
  await disk.cleanup();
  await assert.rejects(fs.stat(oldest));
  await assert.rejects(fs.stat(middle));
  assert.equal((await fs.stat(newest)).size, 80);
  const activeFile = revived.file;
  await fs.utimes(activeFile, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
  const extra = await stamp(govDir, 'd'.repeat(40) + '.bin', 80, 10_000);
  await gov.cleanup();
  assert.ok(await fs.stat(activeFile));
  await assert.rejects(fs.stat(extra));
  console.log(JSON.stringify({ok:true,peakSidecarStatConcurrency:peak,sidecarContentReads:contents,
    checks:['Append journal roundtrip','30-percent atomic compaction','Deletion tombstone','Ready only','Obsolete read cannot resurrect deleted record','Photo size/mtime and sidecar presence invalidation','Invalid record count discarded','Storage stats count live records and cleanup invalidates memory and disk','Removed revisions stay cleared','Inactive workspace stores are evicted after flush','Oldest metadata cache files are deleted past the byte cap']}));
}
run().catch(error => {console.error(error);process.exitCode=1});
