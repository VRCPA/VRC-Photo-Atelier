const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path');
const { readEntry, imageDimensions, MAX_HEAD } = require('../electron/indexer/read-entry.cjs');
const { MAX_SIDECAR_BYTES, readSidecarFile } = require('../electron/indexer/sidecar-file.cjs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
async function run() {
  const root = await fs.mkdtemp(path.resolve('tmp/indexer-read-'));
  const fixtureDir = path.resolve('tmp/discovery-library');
  const name = (await fs.readdir(fixtureDir)).find(name => name.endsWith('.png'));
  const png = await fs.readFile(path.join(fixtureDir, name));
  const chunk = (type, data) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)]); };
  await fs.writeFile(path.join(root, 'valid.png'), png);
  await fs.writeFile(path.join(root, 'extra.png'), Buffer.concat([png.subarray(0, 33), chunk('tEXt', Buffer.from('Other\0' + 'x'.repeat(100000))), png.subarray(33)]));
  await fs.writeFile(path.join(root, 'huge.png'), Buffer.concat([png.subarray(0, 33), chunk('tEXt', Buffer.from('Other\0' + 'x'.repeat(5 * 1024 * 1024))), png.subarray(33)]));
  await fs.writeFile(path.join(root, 'broken.png'), png.subarray(0, 20));
  await fs.writeFile(path.join(root, 'valid.png.vrcpa'), JSON.stringify({ rating: 4, tags: ['tag'], history: [{ params: {} }, { params: {} }] }));
  let opens = 0, closes = 0, bytes = 0, reads = 0;
  const open = fs.open;
  fs.open = async (...args) => {
    opens++; const fh = await open(...args), read = fh.read.bind(fh), close = fh.close.bind(fh);
    fh.read = async (...args) => { const result = await read(...args); bytes += result.bytesRead; reads++; return result; };
    fh.close = async () => { closes++; return close(); }; return fh;
  };
  try {
    const entry = rel => ({ rel, name: rel, size: 0, mtime: 0, hasSidecar: rel === 'valid.png' });
    for (const rel of ['valid.png', 'extra.png', 'huge.png', 'broken.png']) {
      opens = closes = reads = bytes = 0;
      const patch = await readEntry(root, entry(rel));
      assert.equal(opens, rel === 'valid.png' ? 2 : 1); assert.equal(closes, opens); assert.ok(bytes <= MAX_HEAD); assert.ok(reads <= 9);
      assert.equal(patch.status, ['huge.png', 'broken.png'].includes(rel) ? 'error' : 'ready');
      assert.ok(patch.mtime > 0 && patch.size > 0);
      if (rel === 'extra.png') assert.ok(reads > 1);
      if (rel === 'valid.png') { assert.equal(patch.width, 360); assert.equal(patch.sidecar.rating, 4); assert.ok(patch.sidecar.hasEdits); }
    }
    opens = 0; assert.equal((await readEntry(root, entry('../escape.png'))).status, 'error'); assert.equal(opens, 0);
  } finally { fs.open = open; }
  // A sparse oversized sidecar must be rejected before any content read/allocation.
  const sideFile = path.join(root, 'valid.png.vrcpa');
  await fs.truncate(sideFile, MAX_SIDECAR_BYTES + 1);
  const originalOpen = fs.open;
  let sideReads = 0, sideCloses = 0;
  fs.open = async (...args) => {
    const handle = await originalOpen(...args);
    if (args[0] === sideFile) {
      const read = handle.read.bind(handle), close = handle.close.bind(handle);
      handle.read = (...values) => { sideReads++; return read(...values); };
      handle.close = () => { sideCloses++; return close(); };
    }
    return handle;
  };
  try {
    const bad = await readEntry(root, { rel: 'valid.png', name: 'valid.png', hasSidecar: true });
    assert.equal(bad.status, 'error'); assert.match(bad.error, /Sidecar.*size limit/);
    await assert.rejects(readSidecarFile(sideFile), /Sidecar.*size limit/);

    // Exercise the cache:save fast path in the utility-process code as well.
    const port = new EventEmitter(), replies = [];
    port.postMessage = message => replies.push(message);
    const filename = path.resolve('electron/indexer/indexer-process.cjs'), localRequire = createRequire(filename);
    const photo = await fs.stat(path.join(root, 'valid.png'));
    const store = { revisions: new Map(), records: new Map([['valid.png', { size: photo.size, mtime: photo.mtimeMs }]]) };
    const cache = { cleanup: async () => {}, load: async () => store, put: () => assert.fail('oversized sidecar must not enter cache') };
    vm.runInNewContext(await fs.readFile(filename, 'utf8'), {
      require: name => name === './meta-cache.cjs' ? { createMetaCache: () => cache } : localRequire(name),
      process: { parentPort: port }, performance, setTimeout, clearTimeout,
    }, { filename });
    port.emit('message', { data: { type: 'cache:configure', directory: root } });
    port.emit('message', { data: { type: 'cache:save', id: 1, root, rel: 'valid.png' } });
    for (let i = 0; !replies.length && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(replies[0]?.error, /Sidecar.*size limit/);
    assert.equal(sideReads, 0); assert.equal(sideCloses, 2);
  } finally { fs.open = originalOpen; await fs.truncate(sideFile, 0); }
  // Growth after fstat cannot turn a small read into an unbounded readFile.
  let contentReads = 0, closed = false;
  fs.open = async () => ({ stat: async () => ({ size: 1, mtimeMs: 0, isFile: () => true }),
    read: async () => { contentReads++; return { bytesRead: 1 }; }, close: async () => { closed = true; } });
  try { await assert.rejects(readSidecarFile('growing'), /changed during reading/); }
  finally { fs.open = originalOpen; }
  assert.equal(contentReads, 2); assert.ok(closed);
  const jpeg = Buffer.from([255,216,255,224,0,6,0,0,0,0,255,192,0,17,8,4,56,7,128,3,1,17,0,2,17,1,3,17,1]);
  assert.deepEqual(imageDimensions(jpeg), { width: 1920, height: 1080 }); jpeg[11] = 194;
  assert.deepEqual(imageDimensions(jpeg), { width: 1920, height: 1080 });
  for (const type of ['VP8X', 'VP8L', 'VP8 ']) {
    const b = Buffer.alloc(type === 'VP8L' ? 25 : 30); b.write('RIFF', 0); b.write('WEBP', 8); b.write(type, 12);
    if (type === 'VP8X') { b.writeUIntLE(1919, 24, 3); b.writeUIntLE(1079, 27, 3); }
    if (type === 'VP8L') { b[20] = 0x2f; b.writeUInt32LE((1079 << 14) | 1919, 21); }
    if (type === 'VP8 ') { b.set([0x9d,1,0x2a], 23); b.writeUInt16LE(1920, 26); b.writeUInt16LE(1080, 28); }
    assert.deepEqual(imageDimensions(b), { width: 1920, height: 1080 });
  }
  console.log(JSON.stringify({ ok: true, checks: ['One photo open and close per file', '64KiB plus bounded supplemental reads', '4MiB/8-read cap',
    'File-handle stat refreshes versions', 'Malformed header closes handle', 'Sidecar summary', 'Oversized sidecar rejected before reading in reader and cache save',
    'Growing sidecar bounded', 'Path escape rejected', 'JPEG SOF0/SOF2 and WebP VP8/VP8L/VP8X'] }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
