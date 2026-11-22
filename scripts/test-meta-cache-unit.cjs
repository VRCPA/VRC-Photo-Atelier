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
  console.log(JSON.stringify({ok:true,peakSidecarStatConcurrency:peak,sidecarContentReads:contents,
    checks:['Append journal roundtrip','30-percent atomic compaction','Deletion tombstone','Ready only','Obsolete read cannot resurrect deleted record','Photo size/mtime and sidecar presence invalidation','Invalid record count discarded','Storage stats count live records and cleanup invalidates memory and disk']}));
}
run().catch(error => {console.error(error);process.exitCode=1});
