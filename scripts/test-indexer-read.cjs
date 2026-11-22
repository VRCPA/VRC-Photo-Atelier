const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path');
const { readEntry, imageDimensions, MAX_HEAD } = require('../electron/indexer/read-entry.cjs');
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
      assert.equal(opens, 1); assert.equal(closes, 1); assert.ok(bytes <= MAX_HEAD); assert.ok(reads <= 9);
      assert.equal(patch.status, ['huge.png', 'broken.png'].includes(rel) ? 'error' : 'ready');
      assert.ok(patch.mtime > 0 && patch.size > 0);
      if (rel === 'extra.png') assert.ok(reads > 1);
      if (rel === 'valid.png') { assert.equal(patch.width, 360); assert.equal(patch.sidecar.rating, 4); assert.ok(patch.sidecar.hasEdits); }
    }
    opens = 0; assert.equal((await readEntry(root, entry('../escape.png'))).status, 'error'); assert.equal(opens, 0);
  } finally { fs.open = open; }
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
    'File-handle stat refreshes versions', 'Malformed header closes handle', 'Sidecar summary', 'Path escape rejected', 'JPEG SOF0/SOF2 and WebP VP8/VP8L/VP8X'] }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
