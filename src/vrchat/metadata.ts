/**
 * VRChat 截图元数据
 *  - VRChat 本体：iTXt "XML:com.adobe.xmp"，命名空间 http://ns.vrchat.com/vrc/1.0/
 *    （xmp:Author / xmp:CreateDate / vrc:WorldID / vrc:WorldDisplayName / vrc:AuthorID）
 *    相机 UI 中的元数据开关默认开启；私有世界不写入世界信息。
 *  - VRCX 截图助手：iTXt "Description"，JSON（author / world / players）
 *  - 文件名：VRChat_YYYY-MM-DD_HH-MM-SS.mmm_WxH.png（无元数据时用于拍摄时间）
 */
import type { VrcMeta } from '../types/editor';

const NS_VRC = 'http://ns.vrchat.com/vrc/1.0/';
const NS_XMP = 'http://ns.adobe.com/xap/1.0/';

function parseXmp(xml: string, out: VrcMeta) {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml');
  } catch {
    return;
  }
  if (doc.getElementsByTagName('parsererror').length) return;
  const text = (ns: string, local: string) => {
    const el = doc.getElementsByTagNameNS(ns, local)[0];
    const v = el?.textContent?.trim();
    return v || undefined;
  };
  if (text(NS_XMP, 'CreatorTool') !== 'VRChat' && !text(NS_VRC, 'WorldID') && !text(NS_VRC, 'AuthorID')) return;
  out.author = out.author ?? text(NS_XMP, 'Author');
  out.takenAt = out.takenAt ?? text(NS_XMP, 'CreateDate');
  out.world = out.world ?? text(NS_VRC, 'WorldDisplayName');
  out.worldId = out.worldId ?? text(NS_VRC, 'WorldID');
  out.authorId = out.authorId ?? text(NS_VRC, 'AuthorID');
  out.sources.push('vrchat');
}

function parseVrcx(json: string, out: VrcMeta) {
  let d: any;
  try {
    d = JSON.parse(json);
  } catch {
    return;
  }
  if (!d || typeof d !== 'object' || typeof d.application !== 'string' || !/^VRCX(?:$|[-_\s/])/i.test(d.application.trim())) return;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
  out.author = out.author ?? str(d.author?.displayName);
  out.authorId = out.authorId ?? str(d.author?.id);
  out.world = out.world ?? str(d.world?.name);
  out.worldId = out.worldId ?? str(d.world?.id);
  const inst = str(d.world?.instanceId);
  const region = inst?.match(/~region\(([a-z]+)\)/)?.[1];
  if (region) out.region = region;
  if (Array.isArray(d.players)) {
    out.players = d.players
      .map((p: any) => str(p?.displayName))
      .filter((n: string | undefined): n is string => !!n)
      .slice(0, 100);
  }
  out.sources.push('vrcx');
}

const FILE_RE = /^VRChat_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:\.(\d{1,3}))?/;

/** 从 PNG 文本块（与文件名）解析；没有任何 VRChat 信息时返回 null */
export function parseVrcMeta(pngText: Record<string, string> | null | undefined, fileName: string): VrcMeta | null {
  const out: VrcMeta = { sources: [] };
  const xmp = pngText?.['XML:com.adobe.xmp'];
  if (xmp) parseXmp(xmp, out);
  const desc = pngText?.['Description'];
  if (desc) parseVrcx(desc, out);
  const m = FILE_RE.exec(fileName);
  if (m) {
    if (!out.takenAt) {
      const [, y, mo, d, h, mi, s] = m;
      out.takenAt = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
    }
    out.sources.push('filename');
  }
  return out.sources.length ? out : null;
}

/* ---------------- 网页版：从 File 读取 PNG 文本块 ---------------- */

/** 读取 PNG 中 IDAT 之前的 tEXt / iTXt 块（未压缩） */
export function readPngTextChunks(buf: ArrayBuffer): Record<string, string> | null {
  const b = new Uint8Array(buf);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 16 || sig.some((v, i) => b[i] !== v)) return null;
  const dv = new DataView(buf);
  const latin1 = new TextDecoder('latin1');
  const utf8 = new TextDecoder('utf-8');
  const out: Record<string, string> = {};
  let i = 8;
  while (i + 8 <= b.length) {
    const len = dv.getUint32(i);
    const type = latin1.decode(b.subarray(i + 4, i + 8));
    if (type === 'IDAT' || type === 'IEND') break;
    const start = i + 8;
    const end = start + len;
    if (end > b.length) break;
    const d = b.subarray(start, end);
    if (type === 'tEXt' || type === 'iTXt') {
      const k0 = d.indexOf(0);
      if (k0 > 0) {
        const key = latin1.decode(d.subarray(0, k0));
        if (type === 'tEXt') out[key] = latin1.decode(d.subarray(k0 + 1));
        else if (d[k0 + 1] === 0) {
          // iTXt：压缩标志 0 才读取；跳过语言标签与翻译关键字
          let p = k0 + 3;
          p = d.indexOf(0, p) + 1;
          p = d.indexOf(0, p) + 1;
          if (p > 0) out[key] = utf8.decode(d.subarray(p));
        }
      }
    }
    i = end + 4;
  }
  return Object.keys(out).length ? out : null;
}

export const vrchatWorldUrl = (worldId: string) =>
  /^wrld_[0-9a-f-]{36}$/i.test(worldId) ? `https://vrchat.com/home/world/${worldId}` : null;
