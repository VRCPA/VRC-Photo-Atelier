#!/usr/bin/env node
/**
 * todo-21 第一部分：测试相册生成器
 *
 * 用纯 Node 生成 PNG（自己写 IHDR / IDAT / IEND 和 CRC），不依赖外部图片库。
 * 按比例混合 VRChat XMP、VRCX Description、.vrcpa 保存文件、损坏文件等类型，
 * 并输出 manifest.json（每个文件的期望结果），供验收脚本自动对比。
 *
 * 用法：
 *   node scripts/gen-test-library.mjs --out <目录> --count 10000 [--big 200] [--seed 1]
 *
 * 选项：
 *   --out <目录>        输出目录（必填；非空时需要 --force）
 *   --count <数量>      照片数量，默认 100
 *   --big <数量>        其中 N 张生成约 20MB 的大图，默认 0
 *   --seed <整数>       随机种子，默认 1（相同 seed 生成结果完全可复现）
 *   --ratios <比例>     类型比例，默认 A=60,B=15,C=10,D=5,E=3,F=2,G=3,H=2
 *   --force             输出目录非空时先清空（仅限目录本身，不递归上级）
 *
 * 类型：
 *   A  VRChat XMP（iTXt 未压缩）
 *   B  A + VRCX Description（中日文 / emoji 玩家名）
 *   C  没有任何文本块
 *   D  压缩 iTXt 或 zTXt
 *   E  文本块在 IDAT 之后（按设计不会被读取）
 *   F  IDAT 拆成 3000 个小块
 *   G  带 .vrcpa（多条历史 + 内嵌 PNG 素材）
 *   H  损坏文件（截断 / 错误签名）
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

/* ─────────────────────────── 参数 ─────────────────────────── */

const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
function option(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

if (has('help') || has('h')) {
  const text = await fs.readFile(new URL(import.meta.url), 'utf8');
  console.log(text.slice(text.indexOf('/**') + 3, text.indexOf('*/')).split('\n').map((l) => l.replace(/^ \* ?/, '')).join('\n').trim());
  process.exit(0);
}

const outDir = option('out');
if (!outDir) {
  console.error('缺少 --out <目录>。用 --help 查看用法。');
  process.exit(1);
}
const rawCount = Number(option('count', '100'));
const rawBig = Number(option('big', '0'));
const rawSeed = Number(option('seed', '1'));
if (!Number.isFinite(rawCount) || !Number.isFinite(rawBig) || !Number.isFinite(rawSeed)) {
  console.error('--count / --big / --seed 必须是数字。');
  process.exit(1);
}
const count = Math.max(0, Math.floor(rawCount));
const bigCount = Math.max(0, Math.floor(rawBig));
const seed = Math.floor(rawSeed) >>> 0;
const force = has('force');

const DEFAULT_RATIOS = { A: 60, B: 15, C: 10, D: 5, E: 3, F: 2, G: 3, H: 2 };
const TYPES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ratios = { ...DEFAULT_RATIOS };
const rawRatios = option('ratios');
if (rawRatios) {
  for (const part of rawRatios.split(',')) {
    const [key, value] = part.split('=').map((s) => s.trim());
    if (!TYPES.includes(key) || !Number.isFinite(Number(value)) || Number(value) < 0) {
      console.error(`无效比例 "${part}"，格式例如 A=60,B=15。`);
      process.exit(1);
    }
    ratios[key] = Number(value);
  }
}
const totalWeight = TYPES.reduce((sum, key) => sum + ratios[key], 0);
if (!(totalWeight > 0)) {
  console.error('类型比例之和必须大于 0。');
  process.exit(1);
}

/* ─────────────────────────── 固定素材 ─────────────────────────── */

const WORLD_NAMES = [
  'The Black Cat', '夜のカフェ', '星降る丘', '猫咪咖啡馆', 'Neon District',
  '花見の庭', 'Virtual Market', '海底図書館', 'Midnight Club', '雪の温泉',
  'Sunset Beach', '月面基地', '雨の路地', 'Panda Garden', 'Cyber Alley',
  '桜舞う公園', 'Cloud Nine', '熊猫乐园', 'Secret Base', 'Frozen Lake',
  '夏祭り会場', 'Arcade Forever', '竹林茶屋', 'Zero Gravity', '猫の城',
  'Neon Onsen', '星光天文台', 'Pixel Town', '黄昏の駅', 'Rooftop Party',
  'Moonlight Studio', '深夜食堂', 'Jazz Lounge', '雪国列車', 'Aqua Garden',
  'Retro Diner', '紅葉の谷', 'Space Station 7', '海辺の家', 'Dream Garden',
  'どきどきカラオケ', 'Velvet Room', '雲の上', 'Book Café', 'タイムトラベル',
  'Lucky Street', '星屑の広場', 'Tea House 21', '真夜中のプール', 'Cloud Workshop',
];

const PLAYER_BASES = [
  '小明', '小红', '阿杰', '美咲', 'さくら', '大和', 'はるか', '莲', '莉莉', 'Alice',
  'Bob', 'Chloe', 'Daniel', 'Elena', 'Felix', 'Gina', 'Haru', 'Iris', 'Jin', 'Kira',
  'Leo', 'Mika', 'Nana', 'Oliver', 'Pia', 'Quinn', 'Rin', 'Sora', 'Taro', 'Uma',
  'Vera', 'Wataru', 'Yuki', 'Zoe', '小龙', '阿雪', '悠斗', '阳菜', '枫', '铃',
];
const PLAYER_SUFFIXES = ['', '🌸', '🐱', '🎮', '✨'];
const PLAYER_NAMES = Array.from({ length: 200 }, (_, i) => {
  const base = PLAYER_BASES[i % PLAYER_BASES.length];
  const tag = PLAYER_SUFFIXES[Math.floor(i / PLAYER_BASES.length) % PLAYER_SUFFIXES.length];
  return `${base}${tag}`;
});

const AUTHORS = [
  'Rom', 'Mika', '小明', 'さくら', 'Alice', 'Kaito', 'Neon', '夜色', 'Hana', 'Ren',
  'Luna', '阿光', 'Yui', 'Pixel', 'Sora', 'Neko', 'Tomo', '星野', 'Rin', 'Elio',
];

const TAG_DEFS = [
  { id: 'tag-1', name: '风景', color: '#4f9cf9' },
  { id: 'tag-2', name: '好友', color: '#f97b4f' },
  { id: 'tag-3', name: '夜景', color: '#9c6cf9' },
  { id: 'tag-4', name: '留念', color: '#4fd39c' },
];

const REGIONS = ['jp', 'us', 'eu'];

/** 1x1 透明 PNG，用作 .vrcpa 里的内嵌素材。 */
const PIXEL_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/* ─────────────────────────── 随机数 ─────────────────────────── */

/** mulberry32：小而稳定的可复现 PRNG。 */
function mulberry32(initialSeed) {
  let a = initialSeed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeRng(s) {
  const next = mulberry32(s);
  return {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

/* ─────────────────────────── PNG 写入 ─────────────────────────── */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data = Buffer.alloc(0)) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IEND = chunk('IEND');

function ihdr(width, height) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8; // bit depth
  data[9] = 2; // truecolor RGB
  return chunk('IHDR', data);
}

/** 一张带轻微抖动的渐变图（16:9），不同 variant 色调不同。 */
function gradientRaw(width, height, variant) {
  const rowBytes = 1 + width * 3;
  const raw = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      const t = x / Math.max(1, width - 1);
      const u = y / Math.max(1, height - 1);
      raw[p] = Math.max(0, Math.min(255, (t * 200 + variant * 17) | 0));
      raw[p + 1] = Math.max(0, Math.min(255, (u * 180 + 40) | 0));
      raw[p + 2] = Math.max(0, Math.min(255, ((1 - t) * 160 + variant * 13) | 0));
    }
  }
  return raw;
}

/** 20MB 级别的随机像素（无法压缩），模拟真实 4K 截图。用确定性字节流保证同 seed 可复现。 */
function randomRaw(width, height, streamSeed, index) {
  const bytes = deterministicBytes(width * 3 * height, streamSeed, index);
  const rowBytes = 1 + width * 3;
  const raw = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    raw[row] = 0;
    bytes.copy(raw, row + 1, y * width * 3, (y + 1) * width * 3);
  }
  return raw;
}

/** AES-CTR 生成可复现的伪随机字节（比逐字节 PRNG 快，1 万张时只用于大图）。 */
function deterministicBytes(length, streamSeed, index) {
  const key = crypto.createHash('sha256').update(`${streamSeed}:${index}`).digest();
  const iv = crypto.createHash('sha256').update(`iv:${streamSeed}:${index}`).digest().subarray(0, 16);
  const cipher = crypto.createCipheriv('aes-256-ctr', key, iv);
  return Buffer.concat([cipher.update(Buffer.alloc(length)), cipher.final()]);
}

const SMALL_WIDTH = 240;
const SMALL_HEIGHT = 135;
const BIG_WIDTH = 3200;
const BIG_HEIGHT = 2160;

// 预生成 8 个小图 IDAT（不同色调），避免为 1 万张文件重复压缩。
const SMALL_IDAT = Array.from({ length: 8 }, (_, i) => zlib.deflateSync(gradientRaw(SMALL_WIDTH, SMALL_HEIGHT, i)));
// F 类需要 IDAT 足够大以便拆成 3000 个非空块：用 stored 模式，约 100KB。
const SPLIT_IDAT = zlib.deflateSync(gradientRaw(SMALL_WIDTH, SMALL_HEIGHT, 3), { level: 0 });

/** 把 deflate 后的 IDAT 拆成指定数量的小块（不足时允许零长度块）。 */
function splitIdat(idat, parts) {
  const out = [];
  for (let k = 0; k < parts; k++) {
    const start = Math.floor((idat.length * k) / parts);
    const end = Math.floor((idat.length * (k + 1)) / parts);
    out.push(chunk('IDAT', idat.subarray(start, end)));
  }
  return out;
}

/**
 * 组装 PNG：签名 + IHDR + before… + IDAT + after… + IEND。
 * @param {{ width: number, height: number, idat: Buffer, before?: Buffer[], after?: Buffer[], idatChunks?: number }} o
 */
function assemblePng({ width, height, idat, before = [], after = [], idatChunks = 1 }) {
  const parts = [SIGNATURE, ihdr(width, height), ...before];
  if (idatChunks > 1) parts.push(...splitIdat(idat, idatChunks));
  else parts.push(chunk('IDAT', idat));
  parts.push(...after, IEND);
  return Buffer.concat(parts);
}

/* ─────────────────────────── 文本块 ─────────────────────────── */

function iTXt(key, value, compressed = false) {
  const body = Buffer.from(value, 'utf8');
  return chunk('iTXt', Buffer.concat([
    Buffer.from(key, 'latin1'),
    Buffer.from([0, compressed ? 1 : 0, 0]),
    Buffer.from([0]),
    Buffer.from([0]),
    compressed ? zlib.deflateSync(body) : body,
  ]));
}

/** zTXt 是 latin1：把非 ASCII 字符写成 XML 数字实体，保证仍是合法 XMP。 */
function latin1Xml(xml) {
  return xml.replace(/[^\x00-\x7f]/gu, (ch) => `&#${ch.codePointAt(0)};`);
}

function zTXt(key, value) {
  return chunk('zTXt', Buffer.concat([
    Buffer.from(key, 'latin1'),
    Buffer.from([0, 0]),
    zlib.deflateSync(Buffer.from(value, 'latin1')),
  ]));
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** VRChat 本体写入的 XMP（元素写法，与现有前端的 DOMParser 读取方式一致）。 */
function buildXmp({ author, authorId, createDate, world, worldId }) {
  return [
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 5.6-c140 79.160451">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:vrc="http://ns.vrchat.com/vrc/1.0/">',
    '   <xmp:CreatorTool>VRChat</xmp:CreatorTool>',
    `   <xmp:Author>${xmlEscape(author)}</xmp:Author>`,
    `   <xmp:CreateDate>${createDate}</xmp:CreateDate>`,
    `   <vrc:WorldID>${worldId}</vrc:WorldID>`,
    `   <vrc:WorldDisplayName>${xmlEscape(world)}</vrc:WorldDisplayName>`,
    `   <vrc:AuthorID>${authorId}</vrc:AuthorID>`,
    '  </rdf:Description>',
    ' </rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('\n');
}

function buildVrcx({ author, authorId, world, worldId, region, players }) {
  return JSON.stringify({
    application: 'VRCX',
    author: { displayName: author, id: authorId },
    world: { name: world, id: worldId, instanceId: `12345~region(${region})` },
    players: players.map((displayName) => ({ displayName })),
  });
}

/* ─────────────────────────── .vrcpa ─────────────────────────── */

function buildSidecar({ fileName, rating, flag, colorLabel, tags, historyCount, withAsset }) {
  const overlay = withAsset
    ? [{
        id: 'ov-1', name: 'Sticker', kind: 'image', visible: true, locked: false,
        x: 0.62, y: 0.12, w: 0.2, h: 0.2, rotation: 0, opacity: 1,
        behindMaskId: null, src: 'asset:png-1', text: '', fontFamily: '',
        fontSize: 10, bold: false, vertical: false, align: 'left',
        color: '#ffffff', fill: '', stroke: '', strokeWidth: 0,
      }]
    : [];
  const params = { exposure: 0.35, overlays: overlay };
  const history = Array.from({ length: historyCount }, (_, i) => ({
    id: `h-${i + 1}`,
    label: i === 0 ? '打开照片' : `编辑 ${i}`,
    timestamp: `2025-01-0${(i % 9) + 1}T10:0${i}:00.000Z`,
    params: { exposure: i * 0.1, overlays: overlay },
  }));
  return {
    overlayAssets: withAsset ? { 'png-1': PIXEL_PNG } : {},
    app: 'VRC Photo Atelier',
    version: 1,
    file: fileName,
    savedAt: '2025-01-09T10:00:00.000Z',
    width: SMALL_WIDTH,
    height: SMALL_HEIGHT,
    rating,
    flag,
    colorLabel,
    tags,
    tagDefs: TAG_DEFS.filter((t) => tags.includes(t.id)),
    params,
    history,
    historyIndex: history.length - 1,
    snapshots: [{ id: 's-1', name: '快照 1', timestamp: '2025-01-09T09:00:00.000Z', params }],
  };
}

/* ─────────────────────────── 时间与文件名 ─────────────────────────── */

const BASE_TIME = Date.UTC(2024, 0, 1, 0, 0, 0);
const pad2 = (n) => String(n).padStart(2, '0');
const pad4 = (n) => String(n).padStart(4, '0');

function fileStamp(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, day = d.getUTCDate();
  const h = d.getUTCHours(), mi = d.getUTCMinutes(), s = d.getUTCSeconds(), milli = d.getUTCMilliseconds();
  return {
    dateDir: `${pad4(y)}-${pad2(mo)}`,
    name: `VRChat_${pad4(y)}-${pad2(mo)}-${pad2(day)}_${pad2(h)}-${pad2(mi)}-${pad2(s)}.${String(milli).padStart(3, '0')}_1920x1080.png`,
    takenAt: `${pad4(y)}-${pad2(mo)}-${pad2(day)}T${pad2(h)}:${pad2(mi)}:${pad2(s)}`,
  };
}

/* ─────────────────────────── 输出目录 ─────────────────────────── */

const resolvedOut = path.resolve(outDir);
if (resolvedOut === path.parse(resolvedOut).root) {
  console.error('拒绝把文件系统根目录作为 --out。');
  process.exit(1);
}
await fs.mkdir(resolvedOut, { recursive: true });
const existing = await fs.readdir(resolvedOut);
if (existing.length && !force) {
  console.error(`输出目录非空：${resolvedOut}\n换一个目录，或加 --force 清空后重新生成。`);
  process.exit(1);
}
if (existing.length && force) {
  for (const name of existing) await fs.rm(path.join(resolvedOut, name), { recursive: true, force: true });
}

/* ─────────────────────────── 生成 ─────────────────────────── */

const rng = makeRng(seed);

// 先固定每张照片的类型（独立 PRNG，保证可复现）。
const typeRng = makeRng(seed ^ 0x5bf03635);
const types = Array.from({ length: count }, () => {
  let r = typeRng.next() * totalWeight;
  for (const type of TYPES) {
    r -= ratios[type];
    if (r < 0) return type;
  }
  return TYPES[TYPES.length - 1];
});

// 大图只从 A~E 里选（损坏文件和 .vrcpa 文件保持小而快）。
const bigCandidates = types
  .map((type, index) => ('ABCDE'.includes(type) ? index : -1))
  .filter((index) => index >= 0);
const bigRng = makeRng(seed ^ 0x9e3779b9);
for (let i = bigCandidates.length - 1; i > 0; i--) {
  const j = bigRng.int(i + 1);
  [bigCandidates[i], bigCandidates[j]] = [bigCandidates[j], bigCandidates[i]];
}
const bigIndexes = new Set(bigCandidates.slice(0, Math.min(bigCount, bigCandidates.length)));
if (bigCount > bigIndexes.size) {
  console.warn(`注意：可放大的文件只有 ${bigIndexes.size} 张（--big ${bigCount} 超出计划数量），按 ${bigIndexes.size} 生成。`);
}

const files = [];
let cursor = BASE_TIME;
const usedNames = new Set();

const progressEvery = Math.max(1, Math.floor(count / 20));
let written = 0;

for (let i = 0; i < count; i++) {
  const type = types[i];
  cursor += (45 + rng.int(121)) * 60 * 1000 + rng.int(1000); // 45 ~ 165 分钟
  const stamp = fileStamp(cursor);
  let name = stamp.name;
  // 理论上时间戳已唯一；防御性地处理重复。
  for (let n = 1; usedNames.has(name); n++) name = stamp.name.replace(/(\d{3})_1920x1080/, `${String((n + 1) % 1000).padStart(3, '0')}_1920x1080`);
  usedNames.add(name);

  const rel = `${stamp.dateDir}/${name}`;
  const abs = path.join(resolvedOut, stamp.dateDir, name);
  const world = rng.pick(WORLD_NAMES);
  const worldId = `wrld_${hex(rng, 8)}-${hex(rng, 4)}-${hex(rng, 4)}-${hex(rng, 4)}-${hex(rng, 12)}`;
  const author = rng.pick(AUTHORS);
  const authorId = `usr_${hex(rng, 8)}-${hex(rng, 4)}-${hex(rng, 4)}-${hex(rng, 4)}-${hex(rng, 12)}`;
  const players = Array.from({ length: 2 + rng.int(5) }, () => rng.pick(PLAYER_NAMES));
  const region = rng.pick(REGIONS);
  const isBig = bigIndexes.has(i);
  const idat = isBig ? zlib.deflateSync(randomRaw(BIG_WIDTH, BIG_HEIGHT, seed, i), { level: 0 }) : SMALL_IDAT[i % SMALL_IDAT.length];
  const width = isBig ? BIG_WIDTH : SMALL_WIDTH;
  const height = isBig ? BIG_HEIGHT : SMALL_HEIGHT;
  const xmp = buildXmp({ author, authorId, createDate: stamp.takenAt, world, worldId });
  const desc = buildVrcx({ author, authorId, world, worldId, region, players });

  const baseExpect = {
    status: 'ready',
    takenAt: stamp.takenAt,
    world: null,
    worldId: null,
    author: null,
    authorId: null,
    region: null,
    players: null,
    sources: ['filename'],
  };

  let png;
  let expect;
  let sidecar = null;

  switch (type) {
    case 'A':
      png = assemblePng({ width, height, idat, before: [iTXt('XML:com.adobe.xmp', xmp)] });
      expect = { ...baseExpect, world, worldId, author, authorId, sources: ['vrchat', 'filename'] };
      break;
    case 'B':
      png = assemblePng({ width, height, idat, before: [iTXt('XML:com.adobe.xmp', xmp), iTXt('Description', desc)] });
      expect = { ...baseExpect, world, worldId, author, authorId, region, players, sources: ['vrchat', 'vrcx', 'filename'] };
      break;
    case 'C':
      png = assemblePng({ width, height, idat });
      expect = { ...baseExpect };
      break;
    case 'D':
      if (i % 2 === 0) {
        png = assemblePng({ width, height, idat, before: [iTXt('XML:com.adobe.xmp', xmp, true)] });
      } else {
        png = assemblePng({ width, height, idat, before: [zTXt('XML:com.adobe.xmp', latin1Xml(xmp))] });
      }
      expect = { ...baseExpect, world, worldId, author, authorId, sources: ['vrchat', 'filename'] };
      break;
    case 'E':
      // 文本块写在 IDAT 之后：按 todo-11 §3 的设计不会被读取。
      png = assemblePng({ width, height, idat, after: [iTXt('XML:com.adobe.xmp', xmp), iTXt('Description', desc)] });
      expect = { ...baseExpect };
      break;
    case 'F':
      png = assemblePng({ width: SMALL_WIDTH, height: SMALL_HEIGHT, idat: SPLIT_IDAT, before: [iTXt('XML:com.adobe.xmp', xmp)], idatChunks: 3000 });
      expect = { ...baseExpect, world, worldId, author, authorId, sources: ['vrchat', 'filename'] };
      break;
    case 'G': {
      const rating = 1 + rng.int(5);
      const tags = TAG_DEFS.filter(() => rng.next() < 0.45).map((t) => t.id);
      const tagIds = tags.length ? tags : ['tag-1'];
      const historyCount = 2 + rng.int(3); // 2 ~ 4 条历史
      const flag = rng.next() < 0.3 ? 'picked' : 'none';
      const colorLabel = rng.pick(['none', 'red', 'yellow', 'green', 'blue', 'purple']);
      png = assemblePng({ width: SMALL_WIDTH, height: SMALL_HEIGHT, idat, before: [iTXt('XML:com.adobe.xmp', xmp)] });
      sidecar = buildSidecar({ fileName: name, rating, flag, colorLabel, tags: tagIds, historyCount, withAsset: i % 3 === 0 });
      expect = {
        ...baseExpect, world, worldId, author, authorId, sources: ['vrchat', 'filename'],
        sidecar: { rating, flag, colorLabel, tags: tagIds, historyCount, hasEdits: true, hasAsset: i % 3 === 0 },
      };
      break;
    }
    case 'H':
    default: {
      const valid = assemblePng({ width: SMALL_WIDTH, height: SMALL_HEIGHT, idat, before: [iTXt('XML:com.adobe.xmp', xmp)] });
      if (i % 2 === 0) {
        png = valid.subarray(0, 120); // 截断在文本块中间：块长度超过文件剩余长度
      } else {
        png = Buffer.from(valid);
        png[1] = 0x00; // 错误签名
      }
      expect = { status: 'error' };
      break;
    }
  }

  await fs.mkdir(path.join(resolvedOut, stamp.dateDir), { recursive: true });
  await fs.writeFile(abs, png);
  if (sidecar) await fs.writeFile(`${abs}.vrcpa`, JSON.stringify(sidecar, null, 2));

  files.push({ rel, name, type, big: isBig, size: png.length, expect });
  written++;
  if (written % progressEvery === 0 || written === count) {
    process.stdout.write(`\r已生成 ${written}/${count}`);
  }
}
process.stdout.write('\n');

/* ─────────────────────────── manifest ─────────────────────────── */

const manifest = {
  generator: 'scripts/gen-test-library.mjs',
  version: 1,
  seed,
  count,
  big: bigIndexes.size,
  ratios,
  files,
};
const manifestPath = path.join(resolvedOut, 'manifest.json');
await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 1));
const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
console.log(`完成：${count} 张（大图 ${bigIndexes.size} 张），共 ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
console.log(`manifest：${manifestPath}`);

/** 生成定长的十六进制串（UUID 形式）。 */
function hex(r, length) {
  let s = '';
  for (let i = 0; i < length; i++) s += '0123456789abcdef'[r.int(16)];
  return s;
}
