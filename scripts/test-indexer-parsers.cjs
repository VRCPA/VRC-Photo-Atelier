#!/usr/bin/env node
/**
 * PNG 头部解析 + VRChat 摘要解析测试
 *
 * 运行：node scripts/test-indexer-parsers.cjs [--assets <真实照片目录>]
 * 不引入测试框架，输出 PASS/FAIL 列表；任何失败时退出码为 1。
 *
 * 测试用的 PNG 全部在内存中构造（自己写 IHDR / IDAT / IEND 和 CRC），
 * 不依赖真实图片或外部库。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { performance } = require('node:perf_hooks');
const { parsePngHead, TARGET_KEYS, MAX_TEXT_BLOCK_SIZE } = require('../electron/indexer/png-head.cjs');
const { summarizeVrc } = require('../electron/indexer/vrc-summary.cjs');

/* ─────────────────────────── PNG 构造工具 ─────────────────────────── */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** @param {Buffer} buf @returns {number} 标准 PNG CRC32 */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 构造一个 PNG 块（长度 + 类型 + 数据 + CRC）。 */
function chunk(type, data = Buffer.alloc(0)) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function ihdr(width, height) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8; // bit depth
  data[9] = 2; // color type: truecolor RGB
  return chunk('IHDR', data);
}

/** 一小张渐变图（RGB），保证 IDAT 是合法 zlib 流。 */
function imageData(width, height) {
  const rowBytes = 1 + width * 3;
  const raw = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      raw[p] = (x * 255 / Math.max(1, width - 1)) | 0;
      raw[p + 1] = (y * 255 / Math.max(1, height - 1)) | 0;
      raw[p + 2] = 128;
    }
  }
  return raw;
}

function iend() {
  return chunk('IEND');
}

function tEXt(key, value) {
  return chunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(value, 'latin1')]));
}

function zTXt(key, value) {
  return chunk('zTXt', Buffer.concat([
    Buffer.from(key, 'latin1'),
    Buffer.from([0, 0]), // keyword 结束 + 压缩方法 0
    zlib.deflateSync(Buffer.from(value, 'latin1')),
  ]));
}

function iTXt(key, value, compressed = false) {
  const body = Buffer.from(value, 'utf8');
  return chunk('iTXt', Buffer.concat([
    Buffer.from(key, 'latin1'),
    Buffer.from([0, compressed ? 1 : 0, 0]), // keyword 结束 + 压缩标志 + 压缩方法
    Buffer.from([0]), // 语言标签为空
    Buffer.from([0]), // 翻译关键字为空
    compressed ? zlib.deflateSync(body) : body,
  ]));
}

/**
 * 组装 PNG：签名 + IHDR + before… + IDAT(可拆分) + after… + IEND。
 * @param {{ width?: number, height?: number, before?: Buffer[], after?: Buffer[], idatChunks?: number }} [options]
 */
function buildPng({ width = 8, height = 8, before = [], after = [], idatChunks = 1 } = {}) {
  const deflated = zlib.deflateSync(imageData(width, height));
  const parts = [SIGNATURE, ihdr(width, height), ...before];
  if (idatChunks <= 1) {
    parts.push(chunk('IDAT', deflated));
  } else {
    const step = Math.ceil(deflated.length / idatChunks);
    for (let i = 0; i < deflated.length; i += step) parts.push(chunk('IDAT', deflated.subarray(i, i + step)));
  }
  parts.push(...after, iend());
  return Buffer.concat(parts);
}

/**
 * 模拟调用方：从文件开头分块补读，直到解析完成或拿到 IDAT。
 * @param {Buffer} file 完整文件
 * @param {number} initialSize 第一次传入的字节数
 */
function parseWithGrowth(file, initialSize = 16 * 1024) {
  let take = Math.min(initialSize, file.length);
  let result = parsePngHead(file.subarray(0, take), file.length);
  const steps = [result];
  let guard = 0;
  while (result.needMore) {
    if (++guard > 1000) throw new Error('needMore 循环没有推进');
    const { offset, length } = result.needMore;
    assert.equal(offset, take, 'needMore.offset 应等于当前 buffer 长度');
    take = Math.min(file.length, offset + length);
    result = parsePngHead(file.subarray(0, take), file.length);
    steps.push(result);
  }
  return { result, steps };
}

/* ─────────────────────────── XMP / VRCX 构造 ─────────────────────────── */

const WORLD_ID = 'wrld_00000000-0000-0000-0000-000000000001';
const AUTHOR_ID = 'usr_00000000-0000-0000-0000-000000000002';

/** 元素写法；前缀固定为 xmp/vrc（真实 VRChat 文件常见形式）。 */
function xmpElements({ creatorTool = 'VRChat', author = 'Author', createDate = '2025-01-02T03:04:05', world = 'The Black Cat', worldId = WORLD_ID, authorId = AUTHOR_ID } = {}) {
  const lines = [];
  lines.push('<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 5.6-c140">');
  lines.push(' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">');
  lines.push('  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:vrc="http://ns.vrchat.com/vrc/1.0/">');
  if (creatorTool != null) lines.push(`   <xmp:CreatorTool>${creatorTool}</xmp:CreatorTool>`);
  if (author != null) lines.push(`   <xmp:Author>${author}</xmp:Author>`);
  if (createDate != null) lines.push(`   <xmp:CreateDate>${createDate}</xmp:CreateDate>`);
  if (worldId != null) lines.push(`   <vrc:WorldID>${worldId}</vrc:WorldID>`);
  if (world != null) lines.push(`   <vrc:WorldDisplayName>${world}</vrc:WorldDisplayName>`);
  if (authorId != null) lines.push(`   <vrc:AuthorID>${authorId}</vrc:AuthorID>`);
  lines.push('  </rdf:Description>');
  lines.push(' </rdf:RDF>');
  lines.push('</x:xmpmeta>');
  return lines.join('\n');
}

function vrcxDescription({ author = '小明', authorId = AUTHOR_ID, world = '夜のカフェ', worldId = WORLD_ID, instanceId = '12345~region(jp)', players = ['小明', 'さくら', 'Alice 🎮'] } = {}) {
  return JSON.stringify({ application: 'VRCX', author: { displayName: author, id: authorId }, world: { name: world, id: worldId, instanceId }, players: players.map((displayName) => ({ displayName })) });
}

const FILE = 'VRChat_2025-01-02_03-04-05.678_1920x1080.png';

/* ─────────────────────────── 测试运行器 ─────────────────────────── */

let passed = 0;
const failures = [];
const skipped = [];

/**
 * @param {string} name
 * @param {() => void} fn
 */
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`FAIL  ${name}`);
    console.log(String(error && error.stack ? error.stack : error).split('\n').map((l) => `      ${l}`).join('\n'));
  }
}

/* ─────────────────────────── 1 ~ 8 ─────────────────────────── */

test('1. 只有 IHDR + IDAT：reachedIdat=true，text 为空，宽高正确', () => {
  const png = buildPng({ width: 1920, height: 1080 });
  const r = parsePngHead(png, png.length);
  assert.equal(r.ok, true);
  assert.equal(r.reachedIdat, true);
  assert.deepEqual(r.text, {});
  assert.equal(r.width, 1920);
  assert.equal(r.height, 1080);
  assert.equal(r.needMore, undefined);
});

test('2. 未压缩 iTXt 中的 VRChat XMP：各字段正确', () => {
  const xmp = xmpElements();
  const png = buildPng({ before: [iTXt('XML:com.adobe.xmp', xmp)] });
  const r = parsePngHead(png, png.length);
  assert.equal(r.ok, true);
  assert.equal(r.reachedIdat, true);
  assert.equal(r.text['XML:com.adobe.xmp'], xmp);
  assert.deepEqual(Object.keys(r.text), ['XML:com.adobe.xmp']);

  const summary = summarizeVrc(r.text, FILE);
  assert.deepEqual(summary, {
    author: 'Author',
    takenAt: '2025-01-02T03:04:05',
    world: 'The Black Cat',
    worldId: WORLD_ID,
    authorId: AUTHOR_ID,
    sources: ['vrchat', 'filename'],
  });
});

test('3. 压缩 iTXt / zTXt 与未压缩结果相同', () => {
  const xmp = xmpElements({ world: 'The Black Cat' });
  const plain = summarizeVrc(parsePngHead(buildPng({ before: [iTXt('XML:com.adobe.xmp', xmp)] }), 99999).text, FILE);
  const compressedPng = buildPng({ before: [iTXt('XML:com.adobe.xmp', xmp, true)] });
  const ztxtPng = buildPng({ before: [zTXt('XML:com.adobe.xmp', xmp)] });

  const compressed = parsePngHead(compressedPng, compressedPng.length);
  assert.equal(compressed.text['XML:com.adobe.xmp'], xmp);
  assert.deepEqual(summarizeVrc(compressed.text, FILE), plain);

  const ztxt = parsePngHead(ztxtPng, ztxtPng.length);
  assert.equal(ztxt.text['XML:com.adobe.xmp'], xmp);
  assert.deepEqual(summarizeVrc(ztxt.text, FILE), plain);

  // zTXt 的压缩数据损坏时不应抛异常，只是跳过该块。
  const broken = chunk('zTXt', Buffer.concat([Buffer.from('Description', 'latin1'), Buffer.from([0, 0, 1, 2, 3, 4])]));
  const brokenPng = buildPng({ before: [broken] });
  assert.doesNotThrow(() => parsePngHead(brokenPng, brokenPng.length));
  assert.deepEqual(parsePngHead(brokenPng, brokenPng.length).text, {});
});

test('4. VRCX Description：中文、日文、emoji 玩家名正确', () => {
  const players = ['小明', 'さくら', 'Alice 🎮', 'Δelta'];
  const desc = vrcxDescription({ players });
  const png = buildPng({ before: [iTXt('Description', desc)] });
  const r = parsePngHead(png, png.length);
  assert.equal(r.text.Description, desc);
  const summary = summarizeVrc(r.text, FILE);
  assert.deepEqual(summary, {
    author: '小明',
    authorId: AUTHOR_ID,
    world: '夜のカフェ',
    worldId: WORLD_ID,
    region: 'jp',
    players,
    takenAt: '2025-01-02T03:04:05',
    sources: ['vrcx', 'filename'],
  });

  // 玩家列表最多 100 个；字段截断到 200 字（与 parseVrcMeta 一致）。
  const many = vrcxDescription({ players: Array.from({ length: 120 }, (_, i) => `玩家${i}`) });
  const manyText = { Description: many };
  assert.equal(summarizeVrc(manyText, FILE).players.length, 100);
  const long = vrcxDescription({ author: 'A'.repeat(260), players: [] });
  assert.equal(summarizeVrc({ Description: long }, FILE).author.length, 200);

  // VRCX-0 等兼容变体的 application 同样应解析玩家与 region；无关应用应跳过。
  const vrcx0 = JSON.stringify({
    application: 'VRCX-0',
    version: 1,
    author: { displayName: '撮影者', id: AUTHOR_ID },
    world: { name: 'VRCX0 World', id: WORLD_ID, instanceId: `${WORLD_ID}:123~region(jp)` },
    players: [{ displayName: '玩家A', id: 'usr_1' }, { displayName: '玩家B', id: 'usr_2' }],
  });
  const s0 = summarizeVrc({ Description: vrcx0 }, FILE);
  assert.deepEqual(s0.players, ['玩家A', '玩家B']);
  assert.equal(s0.region, 'jp');
  assert.ok(s0.sources.includes('vrcx'));
  const unrelated = JSON.stringify({ application: 'OtherTool', players: [{ displayName: 'Ignored' }] });
  assert.equal(summarizeVrc({ Description: unrelated }, FILE).players, undefined);
});

test('5. 文本块跨越 16KB 边界：先返回 needMore，补读后结果正确', () => {
  const xmp = xmpElements({ world: '境界のワールド' });
  // 用未压缩、非目标的 tEXt 把 XMP 块推到 16KB 边界上。
  const fillerLen = 16147;
  const filler = tEXt('Comment', 'x'.repeat(fillerLen));
  const png = buildPng({ before: [filler, iTXt('XML:com.adobe.xmp', xmp)] });
  const xmpStart = png.indexOf(Buffer.from('XML:com.adobe.xmp'));
  assert.ok(xmpStart > 16000 && xmpStart < 16384, `XMP 块应跨过 16KB 边界（实际 ${xmpStart}）`);

  const first = parsePngHead(png.subarray(0, 16 * 1024), png.length);
  assert.equal(first.ok, true);
  assert.equal(first.reachedIdat, false);
  assert.ok(first.needMore, '第一次只给 16KB 时应返回 needMore');

  const { result } = parseWithGrowth(png, 16 * 1024);
  assert.equal(result.reachedIdat, true);
  assert.equal(result.text['XML:com.adobe.xmp'], xmp);
  assert.equal(summarizeVrc(result.text, FILE).world, '境界のワールド');
});

test('6. IDAT 之后的文本块不会被读取（有意的设计）', () => {
  // 头部读到第一个 IDAT 仍未找到文本块，就判定“没有 VRChat 信息”。
  // VRChat / VRCX 总是把文本块写在第一个 IDAT 之前；继续遍历 IDAT 等于读完整个文件，
  // 1 万张会产生数百 GB 的 IO，所以这里明确不读取 IDAT 之后的块。
  const png = buildPng({ after: [iTXt('XML:com.adobe.xmp', xmpElements())] });
  const r = parsePngHead(png, png.length);
  assert.equal(r.ok, true);
  assert.equal(r.reachedIdat, true);
  assert.deepEqual(r.text, {});
  assert.equal(summarizeVrc(r.text, FILE).world, undefined);
});

test('7. 截断 / 非 PNG / 异常块长度：都不抛异常', () => {
  const png = buildPng({ before: [iTXt('XML:com.adobe.xmp', xmpElements())] });

  const notPng = Buffer.from('this is definitely not a png file');
  const r1 = parsePngHead(notPng, notPng.length);
  assert.equal(r1.ok, false);
  assert.equal(r1.reachedIdat, false);

  assert.doesNotThrow(() => parsePngHead(Buffer.alloc(0), 0));
  assert.doesNotThrow(() => parsePngHead(SIGNATURE.subarray(0, 4), 4));
  assert.equal(parsePngHead(SIGNATURE.subarray(0, 4), 4).ok, false);

  // 文件声明长度 40，但实际只读到 40 字节：不抛异常。
  const truncated = png.subarray(0, 40);
  const r2 = parsePngHead(truncated, truncated.length);
  assert.equal(r2.ok, true);
  assert.equal(r2.reachedIdat, false);
  assert.equal(r2.needMore, undefined);

  // chunk 声明的长度超过文件剩余长度。
  const header = Buffer.alloc(8);
  header.writeUInt32BE(0xfffffff0, 0);
  header.write('tEXt', 4, 'latin1');
  const badLength = Buffer.concat([SIGNATURE, header]);
  const r3 = parsePngHead(badLength, badLength.length);
  assert.equal(r3.ok, true);
  assert.equal(r3.reachedIdat, false);
  assert.equal(r3.needMore, undefined);

  // 块类型不是 4 个字母。
  const badTypePng = Buffer.concat([SIGNATURE, chunk('ab1c', Buffer.from('x'))]);
  const r4 = parsePngHead(badTypePng, badTypePng.length);
  assert.equal(r4.ok, true);
  assert.equal(r4.reachedIdat, false);

  // buffer 比文件短：返回 needMore 而不是异常。
  const partial = parsePngHead(png.subarray(0, 20), png.length);
  assert.ok(partial.needMore);
  assert.doesNotThrow(() => parsePngHead(null, 0));
});

test('8. XMP 使用非默认前缀（ns1/ns2）和属性写法', () => {
  const xmp = [
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about=""',
    '    xmlns:ns2="http://ns.adobe.com/xap/1.0/"',
    '    xmlns:ns1="http://ns.vrchat.com/vrc/1.0/"',
    '    ns2:CreatorTool="VRChat"',
    '    ns2:Author="Alice &amp; Bob"',
    '    ns2:CreateDate="2025-01-02T03:04:05"',
    `    ns1:WorldID="${WORLD_ID}"`,
    '    ns1:WorldDisplayName="Caf&#233; &quot;Neko&quot; &amp; Bar">',
    '  </rdf:Description>',
    ' </rdf:RDF>',
    '</x:xmpmeta>',
  ].join('\n');
  const summary = summarizeVrc({ 'XML:com.adobe.xmp': xmp }, FILE);
  assert.deepEqual(summary, {
    author: 'Alice & Bob',
    takenAt: '2025-01-02T03:04:05',
    world: 'Café "Neko" & Bar',
    worldId: WORLD_ID,
    authorId: undefined,
    sources: ['vrchat', 'filename'],
  });

  // 元素写法：前缀仍然是自定义的，且使用十六进制实体。
  const elementXmp = [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description xmlns:q="http://ns.vrchat.com/vrc/1.0/" xmlns:p="http://ns.adobe.com/xap/1.0/">',
    '   <p:CreatorTool>VRChat</p:CreatorTool>',
    '   <q:WorldID>wrld_00000000-0000-0000-0000-000000000009</q:WorldID>',
    '   <q:WorldDisplayName>Game &#x1F3AE; Center</q:WorldDisplayName>',
    '  </rdf:Description>',
    ' </rdf:RDF>',
    '</x:xmpmeta>',
  ].join('\n');
  const elementSummary = summarizeVrc({ 'XML:com.adobe.xmp': elementXmp }, 'other.png');
  assert.deepEqual(elementSummary, {
    author: undefined,
    takenAt: undefined,
    world: 'Game 🎮 Center',
    worldId: 'wrld_00000000-0000-0000-0000-000000000009',
    authorId: undefined,
    sources: ['vrchat'],
  });
});

/* ─────────────────────────── 9 ─────────────────────────── */

// 真实相册可以用 --assets <目录> 指定；未指定时检查 tmp/test-assets（不存在则跳过）。
const assetsArgIndex = process.argv.indexOf('--assets');
const assetsDir = path.resolve(
  assetsArgIndex >= 0 && process.argv[assetsArgIndex + 1]
    ? process.argv[assetsArgIndex + 1]
    : path.join(__dirname, '..', 'tmp', 'test-assets'),
);

/** 只读文件开头 256KB；文本块按设计总在第一个 IDAT 之前。 */
function readPngHeadFromFile(file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const first = Buffer.alloc(Math.min(256 * 1024, size));
  const bytesRead = fs.readSync(fd, first, 0, first.length, 0);
  fs.closeSync(fd);
  let head = parsePngHead(first.subarray(0, bytesRead), size);
  if (head.needMore) {
    const full = fs.readFileSync(file);
    head = parsePngHead(full, size);
  }
  return head;
}

const assetPngs = [];
const walkAssets = (dir) => {
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const item of items) {
    const abs = path.join(dir, item.name);
    if (item.isDirectory()) walkAssets(abs);
    else if (item.name.toLowerCase().endsWith('.png')) assetPngs.push(abs);
  }
};
walkAssets(assetsDir);

const assetFiles = [];
for (const file of assetPngs) {
  const head = readPngHeadFromFile(file);
  if (!head.ok || !(head.text['XML:com.adobe.xmp'] || head.text.Description)) continue;
  assetFiles.push({ file, head, summary: summarizeVrc(head.text, path.basename(file)) });
}

if (!assetFiles.length) {
  skipped.push(`9. ${assetsDir} 中没有带 VRChat 文本块的 PNG，跳过（用 --assets <目录> 指定真实相册）`);
  console.log(`SKIP  9. ${assetsDir} 中没有带 VRChat 文本块的 PNG，跳过`);
} else {
  test('9. 真实 VRChat PNG 摘要解析', () => {
    const xmpCount = assetFiles.filter((f) => f.head.text['XML:com.adobe.xmp']).length;
    const descCount = assetFiles.filter((f) => f.head.text.Description).length;
    const missing = assetFiles.filter((f) => !f.summary);
    assert.equal(missing.length, 0, `有 VRChat 文本块但返回 null：${missing.slice(0, 3).map((f) => f.file).join(', ')}`);
    assert.ok(assetFiles.every((f) => f.head.reachedIdat || f.head.needMore), '应读到 IDAT 或按需补读');
    for (const { file, summary } of assetFiles.slice(0, 5)) {
      const shown = {
        world: summary.world ?? null,
        author: summary.author ?? null,
        sources: summary.sources,
        players: summary.players?.length ?? 0,
        region: summary.region ?? null,
      };
      console.log(`      ${path.relative(process.cwd(), file)} → ${JSON.stringify(shown)}`);
    }
    console.log(`      共 ${assetFiles.length} 个 PNG：XMP ${xmpCount}，Description ${descCount}`);
    console.log('      逐字段与前端 parseVrcMeta 对比请运行：npx electron scripts/verify-vrc-real.cjs <目录>');
  });
}

/* ─────────────────────────── 附加：大文本块跳过 ─────────────────────────── */

test('附加：超过 2MB 的非目标文本块被跳过，后续目标块仍能读取', () => {
  const huge = tEXt('Comment', 'x'.repeat(2 * 1024 * 1024 + 100));
  const png = buildPng({ before: [huge, iTXt('XML:com.adobe.xmp', xmpElements({ world: 'After Huge' }))] });
  const r = parsePngHead(png, png.length);
  assert.equal(r.reachedIdat, true);
  assert.equal(summarizeVrc(r.text, FILE).world, 'After Huge');
});

/* ─────────────────────────── 10 ─────────────────────────── */

test('压缩炸弹：zTXt/iTXt 输出超限被跳过，仍解析后续目标块', () => {
  const bomb = 'x'.repeat(MAX_TEXT_BLOCK_SIZE * 8);
  for (const make of [zTXt, (key, value) => iTXt(key, value, true)]) {
    const compressed = make('Description', bomb);
    assert.ok(compressed.length < MAX_TEXT_BLOCK_SIZE / 100);
    const png = buildPng({ before: [compressed, tEXt('Description', 'safe')] });
    assert.equal(parsePngHead(png, png.length).text.Description, 'safe');
    const boundary = buildPng({ before: [make('Description', 'x'.repeat(MAX_TEXT_BLOCK_SIZE))] });
    assert.equal(parsePngHead(boundary, boundary.length).text.Description.length, MAX_TEXT_BLOCK_SIZE);
  }
});

test('非目标 zTXt/iTXt 在解压前过滤，目标块显式传输出上限', () => {
  const png = buildPng({ before: [zTXt('Comment', 'ignored'), iTXt('Other', 'ignored', true),
    zTXt('Description', 'safe'), iTXt('XML:com.adobe.xmp', 'safe', true)] });
  const original = zlib.inflateSync, calls = [];
  Object.defineProperty(zlib, 'inflateSync', { configurable: true, value: (body, options) => {
    calls.push(options);
    return original(body, options);
  } });
  try {
    const result = parsePngHead(png, png.length);
    assert.deepEqual(result.text, { Description: 'safe', 'XML:com.adobe.xmp': 'safe' });
    assert.deepEqual(calls, [{ maxOutputLength: MAX_TEXT_BLOCK_SIZE }, { maxOutputLength: MAX_TEXT_BLOCK_SIZE }]);
  } finally { Object.defineProperty(zlib, 'inflateSync', { configurable: true, value: original }); }
});

test('10. 性能：1 万个典型头部 buffer < 1s', () => {
  const samples = [];
  for (let i = 0; i < 20; i++) {
    const xmp = xmpElements({ world: `World ${i}`, worldId: `wrld_${String(i).padStart(8, '0')}-0000-0000-0000-000000000000` });
    const png = buildPng({ before: [iTXt('XML:com.adobe.xmp', xmp), iTXt('Description', vrcxDescription())] });
    // 模拟从 20MB 文件读取的 64KB 头部：IDAT 头之后是未读取的文件数据。
    const head = Buffer.concat([png, Buffer.alloc(64 * 1024 - png.length)]);
    samples.push({ head, fileSize: 20 * 1024 * 1024 });
  }
  const iterations = 10000;
  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    const sample = samples[i % samples.length];
    const parsed = parsePngHead(sample.head, sample.fileSize);
    summarizeVrc(parsed.text, FILE);
  }
  const elapsed = performance.now() - start;
  console.log(`      实测 ${iterations} 次：${elapsed.toFixed(1)} ms（${(elapsed / iterations * 1000).toFixed(2)} µs/次）`);
  assert.ok(elapsed < 1000, `耗时 ${elapsed.toFixed(1)} ms，应小于 1000 ms`);
});

/* ─────────────────────────── 汇总 ─────────────────────────── */

console.log('');
if (skipped.length) skipped.forEach((s) => console.log(`SKIP  ${s}`));
console.log(`结果：${passed} 通过，${failures.length} 失败，${skipped.length} 跳过`);
if (failures.length) {
  process.exitCode = 1;
}
