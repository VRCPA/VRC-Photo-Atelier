/**
 * OSC 1.0 编解码（纯函数，无依赖）
 * 支持类型标签：i (int32 BE), f (float32 BE), s (UTF-8 string), T (true), F (false)
 */
'use strict';

/** @param {number} v */
function int(v) {
  return { type: 'i', value: Math.trunc(Number(v)) | 0 };
}

/** @param {number} v */
function float(v) {
  return { type: 'f', value: Number(v) };
}

/** @param {boolean} v */
function bool(v) {
  return { type: v ? 'T' : 'F', value: Boolean(v) };
}

/** @param {string} v */
function str(v) {
  return { type: 's', value: String(v) };
}

/**
 * 编码 OSC 字符串：UTF-8 字节 + 至少 1 个 0x00，补零到 4 字节对齐。
 * @param {string} text
 * @returns {Buffer}
 */
function encodeOscString(text) {
  const raw = Buffer.from(text, 'utf8');
  if (raw.includes(0)) throw new Error('OSC string cannot contain NUL byte');
  const len = (raw.length + 1 + 3) & ~3;
  const buf = Buffer.alloc(len);
  raw.copy(buf, 0);
  return buf;
}

/**
 * 从 buffer 的 offset 处解码一个 OSC 字符串（4 字节对齐）。
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ value: string, nextOffset: number }}
 */
function decodeOscString(buf, offset) {
  if (offset >= buf.length) throw new Error('Unexpected end of OSC buffer while reading string');
  const nul = buf.indexOf(0, offset);
  if (nul === -1) throw new Error('Unterminated OSC string');
  const value = buf.toString('utf8', offset, nul);
  const nextOffset = (nul + 1 + 3) & ~3;
  if (nextOffset > buf.length) throw new Error('Truncated OSC string padding');
  return { value, nextOffset };
}

/**
 * 编码单条 OSC 消息。
 * @param {string} address
 * @param {Array<{ type: 'i' | 'f' | 's' | 'T' | 'F', value?: unknown }>} [args]
 * @returns {Buffer}
 */
function encodeMessage(address, args = []) {
  if (typeof address !== 'string' || !address.startsWith('/')) {
    throw new Error(`Invalid OSC address: ${String(address)}`);
  }
  const parts = [encodeOscString(address)];
  let tags = ',';
  const payloads = [];
  for (const arg of args) {
    if (!arg || typeof arg !== 'object') throw new Error('Invalid OSC argument');
    const tag = arg.type;
    if (tag === 'i') {
      tags += 'i';
      const b = Buffer.alloc(4);
      b.writeInt32BE(Math.trunc(Number(arg.value)) | 0, 0);
      payloads.push(b);
    } else if (tag === 'f') {
      const n = Number(arg.value);
      if (!Number.isFinite(n)) throw new Error(`Non-finite OSC float: ${String(arg.value)}`);
      tags += 'f';
      const b = Buffer.alloc(4);
      b.writeFloatBE(n, 0);
      payloads.push(b);
    } else if (tag === 's') {
      tags += 's';
      payloads.push(encodeOscString(String(arg.value ?? '')));
    } else if (tag === 'T' || tag === 'F') {
      tags += tag;
    } else {
      throw new Error(`Unsupported OSC type tag: ${String(tag)}`);
    }
  }
  parts.push(encodeOscString(tags), ...payloads);
  return Buffer.concat(parts);
}

/**
 * 解码单条 OSC 消息。
 * @param {Buffer | Uint8Array} input
 * @returns {{ address: string, args: Array<{ type: 'i' | 'f' | 's' | 'T' | 'F', value: number | string | boolean }> }}
 */
function decodeMessage(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const addrRes = decodeOscString(buf, 0);
  if (!addrRes.value.startsWith('/')) {
    throw new Error(`Invalid OSC address: ${addrRes.value}`);
  }
  const tagRes = decodeOscString(buf, addrRes.nextOffset);
  if (!tagRes.value.startsWith(',')) {
    throw new Error(`Invalid OSC type tag string: ${tagRes.value}`);
  }
  let offset = tagRes.nextOffset;
  const args = [];
  for (let i = 1; i < tagRes.value.length; i++) {
    const tag = tagRes.value[i];
    if (tag === 'i') {
      if (offset + 4 > buf.length) throw new Error('Truncated OSC int32');
      args.push({ type: 'i', value: buf.readInt32BE(offset) });
      offset += 4;
    } else if (tag === 'f') {
      if (offset + 4 > buf.length) throw new Error('Truncated OSC float32');
      args.push({ type: 'f', value: buf.readFloatBE(offset) });
      offset += 4;
    } else if (tag === 's') {
      const strRes = decodeOscString(buf, offset);
      args.push({ type: 's', value: strRes.value });
      offset = strRes.nextOffset;
    } else if (tag === 'T') {
      args.push({ type: 'T', value: true });
    } else if (tag === 'F') {
      args.push({ type: 'F', value: false });
    } else {
      throw new Error(`Unsupported OSC type tag: ${tag}`);
    }
  }
  return { address: addrRes.value, args };
}

module.exports = {
  int,
  float,
  bool,
  str,
  encodeMessage,
  decodeMessage,
};
