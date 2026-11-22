/** 纪念边框草稿：localStorage 读写与严格清洗。 */
import { isHexColor } from './draw/color';
import { sanitizeOptionValue } from './options';
import { defaultBorderStyleId, getBorderStyle, isBorderStyleId, isRegisteredBorderStyle } from './registry';
import type {
  BorderDraft, BorderOptionValue, BorderStyleId, BorderStyleState, CanvasRatio, DateFormat, StampAnchor, StampShape, StampState,
} from './types';

export const BORDER_DRAFT_KEY = 'vrcpa.border.draft';

export const DEFAULT_STAMP: StampState = {
  enabled: null,
  shape: 'circle',
  anchor: null,
  size: 100,
  color: '#b8403a',
  rotation: -8,
  ringTemplate: '{world}',
  centerTemplate: '{date}',
};

export function createDefaultDraft(): BorderDraft {
  return {
    version: 1,
    styleId: defaultBorderStyleId(),
    photoId: null,
    ratio: 'auto',
    dateFormat: 'dot',
    perStyle: {},
    stamp: { ...DEFAULT_STAMP },
  };
}

const RATIOS: readonly CanvasRatio[] = ['auto', '1:1', '4:5', '3:4', '9:16', '16:9'];
const DATE_FORMATS: readonly DateFormat[] = ['dot', 'dash', 'slash', 'cjk'];
const SHAPES: readonly StampShape[] = ['circle', 'oval', 'hex'];
const ANCHORS: readonly StampAnchor[] = ['tl', 'tr', 'bl', 'br'];
const SLOT_ID = /^[a-zA-Z0-9]{1,24}$/;
const OPTION_ID = /^[a-zA-Z0-9]{1,32}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const pick = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (list as readonly unknown[]).includes(v) ? v as T : fallback;
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const str = (v: unknown, max: number, fallback: string) => typeof v === 'string' ? v.slice(0, max) : fallback;

function sanitizeStyleState(id: BorderStyleId, raw: unknown): BorderStyleState | null {
  if (!isObj(raw)) return null;
  const out: BorderStyleState = { slots: {}, options: {} };
  if (isObj(raw.slots)) {
    for (const [k, v] of Object.entries(raw.slots).slice(0, 32)) {
      if (!SLOT_ID.test(k) || !isObj(v)) continue;
      const slot: { template?: string; hidden?: boolean } = {};
      if (typeof v.template === 'string') slot.template = v.template.slice(0, 500);
      if (typeof v.hidden === 'boolean') slot.hidden = v.hidden;
      if (slot.template !== undefined || slot.hidden !== undefined) out.slots[k] = slot;
    }
  }
  if (isObj(raw.options)) {
    const registered = isRegisteredBorderStyle(id);
    const schemas = registered ? getBorderStyle(id).options : [];
    for (const [k, v] of Object.entries(raw.options).slice(0, 32)) {
      if (!OPTION_ID.test(k)) continue;
      let clean: BorderOptionValue | undefined;
      if (registered) {
        const schema = schemas.find(s => s.id === k);
        clean = schema ? sanitizeOptionValue(schema, v) : undefined;
      } else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) clean = v;
      else if (typeof v === 'string' && v.length <= 64) clean = v;     // 样式尚未注册：先保留原始值
      if (clean !== undefined) out.options[k] = clean;
    }
  }
  return Object.keys(out.slots).length || Object.keys(out.options).length ? out : null;
}

function sanitizeStamp(raw: unknown): StampState {
  const d = DEFAULT_STAMP;
  if (!isObj(raw)) return { ...d };
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : null,
    shape: pick(SHAPES, raw.shape, d.shape),
    anchor: (ANCHORS as readonly unknown[]).includes(raw.anchor) ? raw.anchor as StampAnchor : null,
    size: num(raw.size, 50, 160, d.size),
    color: isHexColor(raw.color) ? raw.color.toLowerCase() : d.color,
    rotation: num(raw.rotation, -30, 30, d.rotation),
    ringTemplate: str(raw.ringTemplate, 500, d.ringTemplate),
    centerTemplate: str(raw.centerTemplate, 500, d.centerTemplate),
  };
}

export function sanitizeBorderDraft(raw: unknown): BorderDraft {
  const out = createDefaultDraft();
  if (!isObj(raw)) return out;
  if (isRegisteredBorderStyle(raw.styleId)) out.styleId = raw.styleId;
  if (typeof raw.photoId === 'string' && raw.photoId.length <= 1024) out.photoId = raw.photoId;
  out.ratio = pick(RATIOS, raw.ratio, out.ratio);
  out.dateFormat = pick(DATE_FORMATS, raw.dateFormat, out.dateFormat);
  if (isObj(raw.perStyle)) {
    for (const [k, v] of Object.entries(raw.perStyle)) {
      if (!isBorderStyleId(k)) continue;
      const s = sanitizeStyleState(k, v);
      if (s) out.perStyle[k] = s;
    }
  }
  out.stamp = sanitizeStamp(raw.stamp);
  return out;
}

export function loadBorderDraft(): BorderDraft {
  try {
    const text = localStorage.getItem(BORDER_DRAFT_KEY);
    return sanitizeBorderDraft(text ? JSON.parse(text) : null);
  } catch {
    return createDefaultDraft();
  }
}

let pending: BorderDraft | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(): void {
  timer = null;
  if (!pending) return;
  const d = pending;
  pending = null;
  try { localStorage.setItem(BORDER_DRAFT_KEY, JSON.stringify(d)); } catch { /* 存储不可用时草稿只留在内存 */ }
}

/** 节流 400ms（尾部写入） */
export function saveBorderDraft(d: BorderDraft): void {
  pending = d;
  timer ??= setTimeout(flush, 400);
}

/** 立即写入尚未落盘的草稿（页面关闭前调用） */
export function flushBorderDraft(): void {
  if (timer) clearTimeout(timer);
  flush();
}
