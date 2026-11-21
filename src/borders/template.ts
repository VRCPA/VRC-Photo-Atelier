/**
 * 文字模板（todo-70 §7）。
 *  {key}        元数据
 *  {a|b|c}      第一个有值的
 *  未知 key     原样保留为文字
 *  模板里有 token 但全部为空 → ''（该文字框隐藏）
 *  token 为空时清理多余分隔符（只清理模板字面量，不动元数据本身）
 */
import type { BorderMetaKey, BorderMetaValues, BorderSlotSchema, BorderStyleDef, BorderStyleState } from './types';

export const BORDER_META_KEYS: readonly BorderMetaKey[] = [
  'world', 'author', 'datetime', 'date', 'time', 'players', 'playerCount', 'region',
  'camera', 'lens', 'focal', 'exposure', 'aperture', 'shutter', 'iso', 'resolution', 'fileName',
];
const KEY_SET = new Set<string>(BORDER_META_KEYS);
const isBorderMetaKey = (v: string): v is BorderMetaKey => KEY_SET.has(v);

const TOKEN_RE = /[{｛]([^{}｛｝]*)[}｝]/g;
const SEP = '·|/,，、\\-—~';
const SEP_CLASS = `[${SEP}]`;
const LEADING_SEPS = new RegExp(`^(?:\\s*${SEP_CLASS})+\\s*`);
const TRAILING_SEPS = new RegExp(`\\s*(?:${SEP_CLASS}\\s*)+$`);
const REPEATED_SEPS = new RegExp(`(\\s*)(${SEP_CLASS})(?:\\s*${SEP_CLASS})+(\\s*)`, 'g');

type Piece = { kind: 'lit'; text: string } | { kind: 'tok'; keys: BorderMetaKey[] };

function splitParts(inner: string): string[] {
  return inner.split(/[|｜]/).map(s => s.trim());
}

function parse(tpl: string): Piece[] {
  const pieces: Piece[] = [];
  let last = 0;
  for (const m of tpl.matchAll(TOKEN_RE)) {
    const parts = splitParts(m[1]);
    if (!parts.length || !parts.every(isBorderMetaKey)) continue;   // 未知 → 当作文字
    if (m.index! > last) pieces.push({ kind: 'lit', text: tpl.slice(last, m.index) });
    pieces.push({ kind: 'tok', keys: parts as BorderMetaKey[] });
    last = m.index! + m[0].length;
  }
  if (last < tpl.length) pieces.push({ kind: 'lit', text: tpl.slice(last) });
  return pieces;
}

export function templateTokens(tpl: string): BorderMetaKey[] {
  const out = new Set<BorderMetaKey>();
  for (const p of parse(tpl)) if (p.kind === 'tok') p.keys.forEach(k => out.add(k));
  return [...out];
}

export function resolveTemplate(tpl: string, meta: BorderMetaValues): string {
  const pieces = parse(tpl);
  let hasTokens = false;
  const values: string[] = [];
  // 值用私有区字符占位，分隔符清理只作用于模板字面量
  let s = '';
  for (const p of pieces) {
    if (p.kind === 'lit') { s += p.text.replace(/[]/g, ''); continue; }
    hasTokens = true;
    const hit = p.keys.map(k => meta[k]?.trim()).find(Boolean);
    if (hit) { s += `${values.length}`; values.push(hit); }
  }
  if (hasTokens && !values.length) return '';
  s = s.replace(REPEATED_SEPS, '$1$2$3').replace(LEADING_SEPS, '').replace(TRAILING_SEPS, '').trim();
  return s.replace(/(\d+)/g, (_, i: string) => values[Number(i)]);
}

/** {world|date} → {世界|日期}（显示用）；未知 token 原样 */
export function templateToDisplay(tpl: string, label: (k: BorderMetaKey) => string): string {
  return tpl.replace(TOKEN_RE, (all, inner: string) => {
    const parts = splitParts(inner);
    return parts.length && parts.every(isBorderMetaKey) ? `{${parts.map(k => label(k as BorderMetaKey)).join('|')}}` : all;
  });
}

/** {世界} / ｛世界｝ / {World} → {world}；英文 key 优先于本地化名 */
export function displayToTemplate(text: string, label: (k: BorderMetaKey) => string): string {
  const byLabel = new Map<string, BorderMetaKey>();
  for (const k of BORDER_META_KEYS) {
    const name = label(k).trim().toLowerCase();
    if (name && !byLabel.has(name)) byLabel.set(name, k);
  }
  const toKey = (part: string): BorderMetaKey | null => {
    if (isBorderMetaKey(part)) return part;
    return byLabel.get(part.toLowerCase()) ?? null;
  };
  return text.replace(TOKEN_RE, (all, inner: string) => {
    const keys = splitParts(inner).map(toKey);
    return keys.length && keys.every(Boolean) ? `{${keys.join('|')}}` : all;
  });
}

export function slotMaxLength(slot: BorderSlotSchema): number {
  return slot.maxLength ?? (slot.multiline ? 500 : 120);
}

function clipGraphemes(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

export function isSlotHidden(slot: BorderSlotSchema, state: BorderStyleState | undefined): boolean {
  return state?.slots[slot.id]?.hidden ?? slot.defaultHidden ?? false;
}

export function slotTemplate(slot: BorderSlotSchema, state: BorderStyleState | undefined): string {
  return state?.slots[slot.id]?.template ?? slot.defaultTemplate;
}

export function resolveSlotTexts(style: BorderStyleDef, state: BorderStyleState | undefined, meta: BorderMetaValues): Record<string, string> {
  const out: Record<string, string> = {};
  for (const slot of style.slots) {
    out[slot.id] = isSlotHidden(slot, state)
      ? ''
      : clipGraphemes(resolveTemplate(slotTemplate(slot, state), meta), slotMaxLength(slot));
  }
  return out;
}
