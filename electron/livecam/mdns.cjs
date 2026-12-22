/**
 * 最小 mDNS 查询（只查询，不广播）：
 * 向 224.0.0.251:5353 发送 PTR 查询 _oscjson._tcp.local 与 _osc._udp.local，
 * 筛选实例名以 VRChat-Client- 开头的服务。
 * DNS 报文编解码为纯函数，便于单元测试。
 */
'use strict';

const dgram = require('node:dgram');

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;
const TYPE_A = 1;
const TYPE_PTR = 12;
const TYPE_TXT = 16;
const TYPE_SRV = 33;
const CLASS_IN = 0x0001;
const CLASS_IN_QU = 0x8001;

const SERVICE_OSCJSON = '_oscjson._tcp.local';
const SERVICE_OSC = '_osc._udp.local';
const VRCHAT_PREFIX = 'vrchat-client-';

/**
 * 编码 DNS 域名（不含压缩指针）。
 * @param {string} name
 * @returns {Buffer}
 */
function encodeDnsName(name) {
  const clean = name.replace(/\.$/, '');
  if (!clean) return Buffer.from([0]);
  const labels = clean.split('.');
  const parts = [];
  for (const label of labels) {
    const b = Buffer.from(label, 'utf8');
    if (b.length === 0 || b.length > 63) throw new Error(`Invalid DNS label: ${label}`);
    parts.push(Buffer.from([b.length]), b);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

/**
 * 解码 DNS 域名（支持名称压缩指针，含环路保护）。
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ name: string, nextOffset: number }}
 */
function decodeDnsName(buf, offset) {
  const labels = [];
  const visited = new Set();
  let pos = offset;
  let nextOffset = -1;
  while (pos < buf.length) {
    if (visited.has(pos)) throw new Error('DNS name compression loop');
    visited.add(pos);
    const len = buf[pos];
    if (len === 0) {
      if (nextOffset === -1) nextOffset = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new Error('Truncated DNS compression pointer');
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
      if (ptr >= buf.length) throw new Error('Out-of-bounds DNS compression pointer');
      if (nextOffset === -1) nextOffset = pos + 2;
      pos = ptr;
      continue;
    }
    if ((len & 0xc0) !== 0) throw new Error(`Invalid DNS label length byte: ${len}`);
    pos += 1;
    if (pos + len > buf.length) throw new Error('Truncated DNS label');
    labels.push(buf.toString('utf8', pos, pos + len));
    pos += len;
  }
  if (nextOffset === -1) throw new Error('Unterminated DNS name');
  return { name: labels.join('.'), nextOffset };
}

/**
 * 编码 mDNS 查询报文。
 * @param {string[]} names
 * @param {{ qtype?: number, unicastResponse?: boolean }} [opts]
 * @returns {Buffer}
 */
function encodeDnsQuery(names, opts = {}) {
  const qtype = opts.qtype ?? TYPE_PTR;
  const qclass = opts.unicastResponse === false ? CLASS_IN : CLASS_IN_QU;
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // ID
  header.writeUInt16BE(0, 2); // Flags: standard query
  header.writeUInt16BE(names.length, 4); // QDCOUNT
  const parts = [header];
  for (const name of names) {
    const encoded = encodeDnsName(name);
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(qtype, 0);
    tail.writeUInt16BE(qclass, 2);
    parts.push(encoded, tail);
  }
  return Buffer.concat(parts);
}

/**
 * 解析 DNS 响应报文中的全部记录（answer / authority / additional）。
 * @param {Buffer | Uint8Array} input
 */
function decodeDnsPacket(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 12) throw new Error('Truncated DNS header');
  const qdcount = buf.readUInt16BE(4);
  const ancount = buf.readUInt16BE(6);
  const nscount = buf.readUInt16BE(8);
  const arcount = buf.readUInt16BE(10);

  let pos = 12;
  for (let i = 0; i < qdcount; i++) {
    const q = decodeDnsName(buf, pos);
    pos = q.nextOffset + 4;
    if (pos > buf.length) throw new Error('Truncated DNS question');
  }

  const totalRecords = ancount + nscount + arcount;
  const records = [];
  for (let i = 0; i < totalRecords; i++) {
    if (pos >= buf.length) break;
    const n = decodeDnsName(buf, pos);
    pos = n.nextOffset;
    if (pos + 10 > buf.length) throw new Error('Truncated DNS resource record header');
    const type = buf.readUInt16BE(pos);
    const cls = buf.readUInt16BE(pos + 2) & 0x7fff;
    const ttl = buf.readUInt32BE(pos + 4);
    const rdlen = buf.readUInt16BE(pos + 8);
    pos += 10;
    if (pos + rdlen > buf.length) throw new Error('Truncated DNS rdata');
    const rdataStart = pos;
    pos += rdlen;

    const rec = { name: n.name, type, cls, ttl };
    if (type === TYPE_PTR) {
      rec.ptr = decodeDnsName(buf, rdataStart).name;
    } else if (type === TYPE_SRV) {
      if (rdlen < 6) throw new Error('Truncated SRV rdata');
      rec.priority = buf.readUInt16BE(rdataStart);
      rec.weight = buf.readUInt16BE(rdataStart + 2);
      rec.port = buf.readUInt16BE(rdataStart + 4);
      rec.target = decodeDnsName(buf, rdataStart + 6).name;
    } else if (type === TYPE_A && rdlen === 4) {
      rec.address = `${buf[rdataStart]}.${buf[rdataStart + 1]}.${buf[rdataStart + 2]}.${buf[rdataStart + 3]}`;
    } else if (type === TYPE_TXT) {
      const txt = [];
      let p = rdataStart;
      const end = rdataStart + rdlen;
      while (p < end) {
        const l = buf[p++];
        if (p + l > end) break;
        txt.push(buf.toString('utf8', p, p + l));
        p += l;
      }
      rec.txt = txt;
    }
    records.push(rec);
  }
  return { records };
}

function normDns(name) {
  return String(name || '').replace(/\.$/, '').toLowerCase();
}

/**
 * 从收集到的 DNS 记录中提取 VRChat 的 OSCQuery / OSC 服务。
 * @param {Array<any>} records
 * @returns {{ oscjson: { name: string, host: string, port: number } | null, osc: { name: string, host: string, port: number } | null }}
 */
function extractVrchatServices(records) {
  const aMap = new Map();
  const srvMap = new Map();
  const ptrOscjson = new Set();
  const ptrOsc = new Set();

  for (const r of records) {
    if (!r || typeof r !== 'object') continue;
    const nameKey = normDns(r.name);
    if (r.type === TYPE_A && r.address) {
      aMap.set(nameKey, r.address);
    } else if (r.type === TYPE_SRV && typeof r.port === 'number' && r.target) {
      srvMap.set(nameKey, { name: r.name, port: r.port, target: r.target });
    } else if (r.type === TYPE_PTR && r.ptr) {
      const ptrKey = normDns(r.ptr);
      if (nameKey === SERVICE_OSCJSON && ptrKey.startsWith(VRCHAT_PREFIX)) ptrOscjson.add(ptrKey);
      if (nameKey === SERVICE_OSC && ptrKey.startsWith(VRCHAT_PREFIX)) ptrOsc.add(ptrKey);
    }
  }

  // 若仅有 SRV 没有 PTR（例如多包响应中只收到了 SRV）也能匹配
  for (const [k] of srvMap) {
    if (k.startsWith(VRCHAT_PREFIX) && k.endsWith(`.${SERVICE_OSCJSON}`)) ptrOscjson.add(k);
    if (k.startsWith(VRCHAT_PREFIX) && k.endsWith(`.${SERVICE_OSC}`)) ptrOsc.add(k);
  }

  const resolveService = (instanceKeys) => {
    for (const key of instanceKeys) {
      const srv = srvMap.get(key);
      if (!srv || srv.port <= 0) continue;
      const host = aMap.get(normDns(srv.target)) || '127.0.0.1';
      return { name: srv.name, host, port: srv.port };
    }
    return null;
  };

  return {
    oscjson: resolveService(ptrOscjson),
    osc: resolveService(ptrOsc),
  };
}

/**
 * 执行一次 mDNS 查询窗口（默认 1.5s）。
 * @param {{ windowMs?: number, graceMs?: number }} [opts]
 * @returns {Promise<{ oscjson: { name: string, host: string, port: number } | null, osc: { name: string, host: string, port: number } | null }>}
 */
function queryMdns(opts = {}) {
  const windowMs = opts.windowMs ?? 1500;
  const graceMs = opts.graceMs ?? 150;
  return new Promise((resolve) => {
    const records = [];
    let activeSock = null;
    let settled = false;
    let mainTimer = null;
    let graceTimer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (mainTimer) clearTimeout(mainTimer);
      if (graceTimer) clearTimeout(graceTimer);
      try { activeSock?.close(); } catch { /* ignore */ }
      resolve(extractVrchatServices(records));
    };

    const onMessage = (msg) => {
      try {
        const parsed = decodeDnsPacket(msg);
        if (parsed.records.length) records.push(...parsed.records);
        const found = extractVrchatServices(records);
        if (found.oscjson && found.osc) {
          finish();
        } else if (found.oscjson && !graceTimer) {
          graceTimer = setTimeout(finish, graceMs);
        }
      } catch {
        /* 忽略格式不合法的局域网报文 */
      }
    };

    const sendQueries = (sock) => {
      const packet = encodeDnsQuery([SERVICE_OSCJSON, SERVICE_OSC], { unicastResponse: true });
      sock.send(packet, MDNS_PORT, MDNS_ADDR, () => {});
      mainTimer = setTimeout(finish, windowMs);
    };

    // 优先绑定 5353 + 加入组播，同时兼容单播回复与组播回复；端口受限时异步退回临时端口
    const bindSocket = (port, allowFallback) => {
      if (settled) return;
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      activeSock = sock;
      let listening = false;
      sock.on('error', () => {
        if (!listening && allowFallback && !settled) {
          try { sock.close(); } catch { /* ignore */ }
          bindSocket(0, false);
          return;
        }
        finish();
      });
      sock.on('message', onMessage);
      sock.once('listening', () => {
        listening = true;
        if (port === MDNS_PORT) {
          try { sock.addMembership(MDNS_ADDR); } catch { /* ignore */ }
        }
        sendQueries(sock);
      });
      try {
        sock.bind(port);
      } catch {
        if (allowFallback) {
          try { sock.close(); } catch { /* ignore */ }
          bindSocket(0, false);
        } else {
          finish();
        }
      }
    };
    bindSocket(MDNS_PORT, true);
  });
}

module.exports = {
  MDNS_ADDR,
  MDNS_PORT,
  TYPE_A,
  TYPE_PTR,
  TYPE_TXT,
  TYPE_SRV,
  SERVICE_OSCJSON,
  SERVICE_OSC,
  encodeDnsName,
  decodeDnsName,
  encodeDnsQuery,
  decodeDnsPacket,
  extractVrchatServices,
  queryMdns,
};
