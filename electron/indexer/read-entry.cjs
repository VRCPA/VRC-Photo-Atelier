const fs = require('node:fs/promises');
const path = require('node:path');
const { parsePngHead } = require('./png-head.cjs');
const { summarizeVrc } = require('./vrc-summary.cjs');
const { summarizeSidecar } = require('./sidecar-summary.cjs');
const { readSidecarFile } = require('./sidecar-file.cjs');
const { sidecarExt: SIDECAR_EXT } = require('../brand.json');
const MAX_HEAD = 4 * 1024 * 1024;

function imageDimensions(b) {
  if (b.length >= 20 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const type = b.toString('ascii', 12, 16);
    if (type === 'VP8X' && b.length >= 30) return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    if (type === 'VP8 ' && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (type === 'VP8L' && b.length >= 25 && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
  }
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i++] !== 0xff) continue;
      while (b[i] === 0xff) i++;
      const marker = b[i++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (i + 2 > b.length) return { needBytes: i + 2 };
      const length = b.readUInt16BE(i);
      if (length < 2) break;
      if ((marker === 0xc0 || marker === 0xc2) && i + 7 <= b.length)
        return { width: b.readUInt16BE(i + 5), height: b.readUInt16BE(i + 3) };
      if (i + length > b.length) return { needBytes: i + length + 8 };
      i += length;
    }
  }
  return {};
}

async function readEntry(root, entry, onRecord) {
  const resolvedRoot = path.resolve(root);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  const abs = path.resolve(root, entry.rel);
  const patch = { rel: entry.rel, size: entry.size, mtime: entry.mtime, status: 'ready',
    vrc: summarizeVrc(null, entry.name), sidecar: null };
  let fh, sideStat = null;
  try {
    if (!abs.startsWith(prefix)) throw new Error('Invalid photo path');
    fh = await fs.open(abs, 'r');
    const stat = await fh.stat(); patch.size = stat.size; patch.mtime = stat.mtimeMs;
    let buffer = Buffer.alloc(Math.min(65536, stat.size));
    const first = await fh.read(buffer, 0, buffer.length, 0);
    buffer = buffer.subarray(0, first.bytesRead);
    const png = path.extname(abs).toLowerCase() === '.png';
    let head = png ? parsePngHead(buffer, stat.size) : imageDimensions(buffer);
    for (let extra = 0; extra < 8; extra++) {
      const target = png ? head.needMore && head.needMore.offset + head.needMore.length : head.needBytes;
      if (!target || target <= buffer.length || target > MAX_HEAD || target > stat.size) break;
      const added = Buffer.alloc(Math.min(stat.size, MAX_HEAD, Math.max(target, buffer.length + 65536)) - buffer.length);
      const result = await fh.read(added, 0, added.length, buffer.length);
      if (!result.bytesRead) break;
      buffer = Buffer.concat([buffer, added.subarray(0, result.bytesRead)]);
      head = png ? parsePngHead(buffer, stat.size) : imageDimensions(buffer);
    }
    if (png && (!head.ok || !head.reachedIdat || !head.width || !head.height)) throw new Error('Incomplete PNG header');
    if (head.width) patch.width = head.width;
    if (head.height) patch.height = head.height;
    if (png) patch.vrc = summarizeVrc(head.text, entry.name);
    if (entry.hasSidecar) {
      const side = await readSidecarFile(abs + SIDECAR_EXT);
      sideStat = side.stat;
      patch.sidecar = summarizeSidecar(side.text);
      if (!patch.sidecar) throw new Error('Invalid sidecar JSON');
      const after = await fs.stat(abs + SIDECAR_EXT);
      if (after.size !== sideStat.size || after.mtimeMs !== sideStat.mtimeMs) throw new Error('Sidecar changed during indexing');
    }
  } catch (error) { patch.status = 'error'; patch.error = error.message; }
  finally { await fh?.close().catch(() => {}); }
  if (onRecord) await onRecord(patch, sideStat);
  return patch;
}
module.exports = { readEntry, imageDimensions, MAX_HEAD };
