/**
 * PNG 头部解析（纯函数）
 *
 * 只关心第一个 IDAT 之前的内容：IHDR 宽高，以及 VRChat / VRCX 写入的文本块。
 * 不解码图像、不校验 CRC，也不依赖 electron，可直接放进 utilityProcess。
 *
 * 读取策略：
 *  - 调用方先读文件开头一段（例如 64KB），传给 parsePngHead。
 *  - 当前 buffer 不足以完成下一个块时，返回 needMore，调用方补读后把从偏移 0
 *    开始的完整 buffer 再次传入重新解析（已解析的内容会重新得到，调用方直接使用新结果）。
 *  - 遇到第一个 IDAT / IEND 立即停止：之后的文本块按设计不读取。
 */
const zlib = require('node:zlib');

/** 只收集这些关键字，其他文本块的内容不进入内存。 */
const TARGET_KEYS = ['XML:com.adobe.xmp', 'Description'];

/** 单个文本块的防御上限：超过直接跳过（异常文件可能声明超大文本块）。 */
const MAX_TEXT_BLOCK_SIZE = 2 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHUNK_TYPE_RE = /^[A-Za-z]{4}$/;
const TEXT_CHUNK_TYPES = new Set(['tEXt', 'zTXt', 'iTXt']);

/**
 * 解析一个文本块的内容。
 * @param {'tEXt'|'zTXt'|'iTXt'} type
 * @param {Buffer} data 去掉长度/类型/CRC 后的块数据
 * @returns {{ key: string, value: string } | null} 无法识别或解压失败时返回 null
 */
function decodeTextChunk(type, data) {
  const keyEnd = data.indexOf(0);
  if (keyEnd <= 0 || keyEnd > 79) return null;
  const key = data.toString('latin1', 0, keyEnd);
  if (!TARGET_KEYS.includes(key)) return null;
  try {
    if (type === 'tEXt') {
      return { key, value: data.toString('latin1', keyEnd + 1) };
    }
    if (type === 'zTXt') {
      if (data[keyEnd + 1] !== 0) return null; // 只支持压缩方法 0（deflate）
      const raw = zlib.inflateSync(data.subarray(keyEnd + 2), { maxOutputLength: MAX_TEXT_BLOCK_SIZE });
      return { key, value: raw.toString('latin1') };
    }
    // iTXt: 关键字 \0 压缩标志 压缩方法 语言标签 \0 翻译关键字 \0 文本(UTF-8)
    const compressed = data[keyEnd + 1];
    const method = data[keyEnd + 2];
    if (compressed !== 0 && compressed !== 1) return null;
    if (compressed === 1 && method !== 0) return null;
    let p = data.indexOf(0, keyEnd + 3);
    if (p < 0) return null;
    p = data.indexOf(0, p + 1);
    if (p < 0) return null;
    let body = data.subarray(p + 1);
    if (compressed === 1) body = zlib.inflateSync(body, { maxOutputLength: MAX_TEXT_BLOCK_SIZE });
    return { key, value: body.toString('utf8') };
  } catch {
    // 压缩数据损坏或解压超限：跳过这个文本块，继续解析后面的块。
    return null;
  }
}

/**
 * @param {Buffer} buf 从文件偏移 0 开始读取的字节（可以只包含文件开头的一部分）
 * @param {number} fileSize 文件总字节数
 * @returns {{
 *   ok: boolean,                 // PNG 签名是否合法
 *   width?: number, height?: number,
 *   text: Record<string,string>, // 只收集 TARGET_KEYS 中的关键字
 *   reachedIdat: boolean,        // 是否已遇到第一个 IDAT 或 IEND
 *   needMore?: { offset: number, length: number }, // 需要补读的范围：从文件 offset 起再读 length 字节，和现有 buf 拼成从 0 开始的完整字节后重新调用
 * }}
 */
function parsePngHead(buf, fileSize) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf || []);
  const size = Number.isFinite(fileSize) ? Math.max(0, Math.floor(fileSize)) : buf.length;
  /** 有效可读范围：可能小于 buf.length（调用方多给了一些字节） */
  const limit = Math.min(buf.length, size);
  /** @type {{ ok: boolean, text: Record<string,string>, reachedIdat: boolean, width?: number, height?: number, needMore?: { offset: number, length: number } }} */
  const out = { ok: false, text: {}, reachedIdat: false };

  /**
   * 记录还需要读取的字节范围。调用方把这段字节追加到现有 buffer 即可得到从 0 开始的连续数据。
   * @param {number} length
   * @returns {typeof out}
   */
  const needMore = (length) => {
    out.needMore = { offset: limit, length: Math.max(1, length) };
    return out;
  };

  if (limit < 8) {
    if (size > limit) return needMore(Math.min(8, size) - limit);
    return out; // 短到连签名都不完整：不是 PNG
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return out;
  out.ok = true;

  let i = 8;
  while (i < size) {
    // 块头（长度 + 类型）不完整
    if (i + 8 > limit) {
      if (i + 8 > size) return out; // 文件尾部不足 8 字节，按截断处理
      return needMore(i + 8 - limit);
    }
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    if (!CHUNK_TYPE_RE.test(type)) return out; // 类型不是 4 个字母：调用方记为 error

    const dataStart = i + 8;
    const dataEnd = dataStart + len;
    const next = dataEnd + 4; // 块结束（含 CRC）
    if (next > size) return out; // 声明的长度超过文件剩余长度：损坏文件

    if (type === 'IDAT' || type === 'IEND') {
      out.reachedIdat = true;
      return out;
    }

    if (type === 'IHDR') {
      if (len >= 8) {
        if (dataStart + 8 > limit) return needMore(dataEnd + 4 - limit);
        if (out.width === undefined) {
          out.width = buf.readUInt32BE(dataStart);
          out.height = buf.readUInt32BE(dataStart + 4);
        }
      }
      i = next;
      continue;
    }

    if (TEXT_CHUNK_TYPES.has(type) && len <= MAX_TEXT_BLOCK_SIZE) {
      // 文本块需要完整内容才能判断关键字和取值
      if (next > limit) return needMore(next - limit);
      const parsed = decodeTextChunk(type, buf.subarray(dataStart, dataEnd));
      if (parsed && TARGET_KEYS.includes(parsed.key)) out.text[parsed.key] = parsed.value;
      i = next;
      continue;
    }

    // 其他辅助块，以及超过 2MB 的文本块：不需要内容，只按长度跳过。
    // 如果跳过的范围超出当前 buffer，下一次循环会返回 needMore（调用方补齐连续字节）。
    i = next;
  }
  return out;
}

module.exports = { parsePngHead, TARGET_KEYS, MAX_TEXT_BLOCK_SIZE };
