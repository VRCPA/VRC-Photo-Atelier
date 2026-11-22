// Scan-only baseline/regression. Fixtures stay inside the ignored tmp directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { deflateSync } = require('node:zlib');
const { scanPhotos } = require('../electron/workspace-scan.cjs');

function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (const byte of body) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const len = Buffer.alloc(4), sum = Buffer.alloc(4);
    len.writeUInt32BE(data.length); sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(360); header.writeUInt32BE(240, 4); header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc(240 * (360 * 3 + 1), 100);
  for (let y = 0; y < 240; y++) pixels[y * (360 * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('tEXt', Buffer.from('Description\0VRChat;world:wrld_fixture,Fixture world')), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function run() {
  const root = path.resolve('tmp/discovery-library');
  await fs.promises.mkdir(root, { recursive: true });
  const image = png();
  const sidecar = JSON.stringify({ rating: 4, history: [{ params: {} }, { params: {} }], overlayAssets: { fixture: 'x'.repeat(65536) } });
  for (let i = 0; i < 10000; i++) {
    const name = `VRChat_2026-11-17_12-${String(Math.floor(i / 1000)).padStart(2, '0')}-${String(i % 60).padStart(2, '0')}.${String(i).padStart(5, '0')}_360x240.png`;
    const abs = path.join(root, name);
    if (!fs.existsSync(abs)) await fs.promises.writeFile(abs, image);
    if (i % 20 === 0 && !fs.existsSync(abs + '.vrcpa')) await fs.promises.writeFile(abs + '.vrcpa', sidecar);
  }
  const main = await fs.promises.readFile(path.resolve('electron/main.cjs'), 'utf8');
  const modern = main.includes('async function discoverEntry(');
  const first = main.indexOf(modern ? 'async function discoverEntry(' : 'async function readSidecar(');
  const last = main.indexOf(modern ? 'const indexer =' : 'async function scanWorkspace()', first);
  const context = { fs, path, Buffer, workspace: root, SIDECAR_EXT: '.vrcpa' };
  vm.createContext(context); vm.runInContext(main.slice(first, last), context);
  let opens = 0, reads = 0;
  const open = fs.promises.open, readFile = fs.promises.readFile;
  fs.promises.open = (...args) => { opens++; return open.apply(fs.promises, args); };
  fs.promises.readFile = (...args) => { reads++; return readFile.apply(fs.promises, args); };
  const runs = [];
  try {
    for (let trial = 0; trial < 3; trial++) {
      const start = performance.now(); let firstMs, count = 0, sidecars = 0;
      const result = await scanPhotos({ root, isPhoto: name => name.endsWith('.png'),
        readEntry: modern ? context.discoverEntry : context.entryFor,
        onProgress: ({ entries }) => {
          if (entries.length && firstMs === undefined) firstMs = performance.now() - start;
          count += entries.length;
          sidecars += entries.filter(e => e.hasSidecar).length;
          if (modern) for (const e of entries) assert.deepEqual(Object.keys(e).sort(), ['hasSidecar', 'mtime', 'name', 'rel', 'size']);
        },
      });
      assert.equal(count, 10000); assert.equal(result.loaded, 10000);
      if (modern) assert.equal(sidecars, 500);
      runs.push({ firstMs: +firstMs.toFixed(1), totalMs: +(performance.now() - start).toFixed(1) });
    }
  } finally { fs.promises.open = open; fs.promises.readFile = readFile; }
  if (modern) { assert.equal(opens, 0); assert.equal(reads, 0); }
  const result = { mode: modern ? 'discovery' : 'baseline', photos: 10000, sidecars: 500,
    fixture: '360x240 PNG, 5% sidecars with 64KiB embedded asset; filesystem cache warm', runs, opens, reads };
  console.log(JSON.stringify(result, null, 2));
  if (process.argv[2]) {
    await fs.promises.mkdir(path.dirname(path.resolve(process.argv[2])), { recursive: true });
    await fs.promises.writeFile(process.argv[2], JSON.stringify(result, null, 2) + '\n');
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
