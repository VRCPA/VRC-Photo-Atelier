/**
 * VRChat 截图摘要解析（纯函数，Node 环境）
 *
 * 输入 parsePngHead().text 和文件名，结果必须与 src/vrchat/metadata.ts 的
 * parseVrcMeta 完全一致。Node 环境没有 DOMParser，因此用正则读取 XMP：
 *  - 命名空间前缀从 xmlns 声明中查找，不写死 xmp:/vrc:；
 *  - 同时支持元素写法 <vrc:WorldID>…</vrc:WorldID> 和属性写法 vrc:WorldID="…"；
 *  - 解码 XML 实体。
 * 只依赖 node:zlib 之外的零依赖，可在 utilityProcess 中加载。
 */

const NS_VRC = 'http://ns.vrchat.com/vrc/1.0/';
const NS_XMP = 'http://ns.adobe.com/xap/1.0/';
/** 与 src/vrchat/metadata.ts 的 FILE_RE 保持一致（文件名提供拍摄时间） */
const FILE_RE = /^VRChat_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:\.(\d{1,3}))?/;

/**
 * 转义正则元字符。
 * @param {string} s
 * @returns {string}
 */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 解码 XML 实体：&amp; &lt; &gt; &quot; &apos; &#NNN; &#xHH;
 * @param {string} value
 * @returns {string}
 */
function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    switch (entity) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
    }
  });
}

/**
 * 从 xmlns 声明中找出某个命名空间实际使用的前缀。
 * @param {string} xml
 * @param {string} namespace 命名空间 URL
 * @returns {string | null} 前缀（默认命名空间返回空字符串）；未声明时返回 null
 */
function findPrefix(xml, namespace) {
  const re = new RegExp(`xmlns(?::([A-Za-z_][\\w.-]*))?\\s*=\\s*(?:"${escapeRe(namespace)}"|'${escapeRe(namespace)}')`);
  const m = re.exec(xml);
  if (!m) return null;
  return m[1] || '';
}

/** 缓存每个前缀/字段编译后的正则，批量解析 1 万张时避免重复构造。 */
const elementReCache = new Map();
const attributeReCache = new Map();

/**
 * 删除标签但保留文本（近似 DOMParser 的 textContent）。
 * @param {string} s
 * @returns {string}
 */
function textContent(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '');
}

/**
 * 读取一个带命名空间的属性值：优先元素写法，其次属性写法。
 * @param {string} xml
 * @param {string} prefix 已解析出的实际前缀
 * @param {string} local 本地名
 * @returns {string | undefined}
 */
function readValue(xml, prefix, local) {
  const tag = prefix ? `${escapeRe(prefix)}:${escapeRe(local)}` : escapeRe(local);
  let elementRe = elementReCache.get(tag);
  if (!elementRe) {
    elementRe = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}\\s*>`);
    elementReCache.set(tag, elementRe);
  }
  const element = elementRe.exec(xml);
  if (element) {
    const value = decodeXmlEntities(textContent(element[1])).trim();
    return value || undefined;
  }
  // 无前缀的属性不属于任何命名空间，DOMParser 也取不到。
  if (!prefix) return undefined;
  let attrRe = attributeReCache.get(tag);
  if (!attrRe) {
    attrRe = new RegExp(`(?:\\s|^)${tag}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    attributeReCache.set(tag, attrRe);
  }
  const attr = attrRe.exec(xml);
  if (!attr) return undefined;
  const value = decodeXmlEntities(attr[1] ?? attr[2]).trim();
  return value || undefined;
}

/**
 * VRChat 本体写入的 XMP。字段与命名空间处理对照 parseVrcMeta 的 parseXmp。
 * @param {string} xml XMP 文本
 * @param {import('../../src/types/editor').VrcMeta} out
 */
function parseXmp(xml, out) {
  const xmpPrefix = findPrefix(xml, NS_XMP);
  const vrcPrefix = findPrefix(xml, NS_VRC);
  const xmp = xmpPrefix === null ? () => undefined : (local) => readValue(xml, xmpPrefix, local);
  const vrc = vrcPrefix === null ? () => undefined : (local) => readValue(xml, vrcPrefix, local);

  const worldId = vrc('WorldID');
  const authorId = vrc('AuthorID');
  // 与前端一致：不是 VRChat 写入、也没有世界/作者 ID 时视为无关 XMP。
  if (xmp('CreatorTool') !== 'VRChat' && !worldId && !authorId) return;
  out.author = out.author ?? xmp('Author');
  out.takenAt = out.takenAt ?? xmp('CreateDate');
  out.world = out.world ?? vrc('WorldDisplayName');
  out.worldId = out.worldId ?? worldId;
  out.authorId = out.authorId ?? authorId;
  out.sources.push('vrchat');
}

/**
 * VRCX 截图助手写入的 Description（JSON）。
 * @param {string} json
 * @param {import('../../src/types/editor').VrcMeta} out
 */
function parseVrcx(json, out) {
  let d;
  try {
    d = JSON.parse(json);
  } catch {
    return;
  }
  if (!d || typeof d !== 'object' || typeof d.application !== 'string' || !/^VRCX(?:$|[-_\s/])/i.test(d.application.trim())) return;
  /** @param {unknown} v @returns {string | undefined} */
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
  out.author = out.author ?? str(d.author?.displayName);
  out.authorId = out.authorId ?? str(d.author?.id);
  out.world = out.world ?? str(d.world?.name);
  out.worldId = out.worldId ?? str(d.world?.id);
  const inst = str(d.world?.instanceId);
  const region = inst?.match(/~region\(([a-z]+)\)/)?.[1];
  if (region) out.region = region;
  if (Array.isArray(d.players)) {
    out.players = d.players.map((p) => str(p?.displayName)).filter((n) => !!n).slice(0, 100);
  }
  out.sources.push('vrcx');
}

/**
 * 输入 parsePngHead().text 和文件名，返回值与 src/vrchat/metadata.ts 的 parseVrcMeta 完全一致；
 * 没有任何 VRChat 信息时返回 null。
 * @param {Record<string,string> | null | undefined} text
 * @param {string} fileName
 * @returns {import('../../src/types/editor').VrcMeta | null}
 */
function summarizeVrc(text, fileName) {
  /** @type {import('../../src/types/editor').VrcMeta} */
  const out = { sources: [] };
  const xmp = text?.['XML:com.adobe.xmp'];
  if (xmp) parseXmp(xmp, out);
  const desc = text?.['Description'];
  if (desc) parseVrcx(desc, out);
  const m = typeof fileName === 'string' ? FILE_RE.exec(fileName) : null;
  if (m) {
    if (!out.takenAt) {
      const [, y, mo, d, h, mi, s] = m;
      out.takenAt = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
    }
    out.sources.push('filename');
  }
  return out.sources.length ? out : null;
}

module.exports = { summarizeVrc, FILE_RE };
