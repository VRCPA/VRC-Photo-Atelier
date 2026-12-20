/**
 * Schema types, configuration resolution, sanitization, and photo metadata
 * binding for customizable procedural frames.
 */
import type { DictKey } from '../../i18n';
import type {
  FrameConfig,
  FrameFieldState,
  FrameMetaField,
  OverlayLayer,
  PhotoItem,
} from '../../types/editor';

export interface FrameFieldSchema {
  readonly id: string;
  readonly labelKey: DictKey;
  readonly defaultText: string;
  /** Whether this slot is enabled by default (defaults to true). */
  readonly defaultEnabled?: boolean;
  /** Preferred metadata keys for one-click photo metadata auto-fill. */
  readonly suggestedMeta?: readonly FrameMetaField[];
}

export interface FrameFocusSchema {
  readonly defaultX: number;
  readonly defaultY: number;
  readonly portraitX?: number;
  readonly portraitY?: number;
  readonly defaultVisible?: boolean;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface FrameGlassSchema {
  readonly defaultOpacity: number;
  readonly labelKey: DictKey;
}

export interface FrameToggleSchema {
  readonly id: string;
  readonly labelKey: DictKey;
  readonly defaultValue: boolean;
}

export interface FrameParamSchema {
  readonly id: string;
  readonly labelKey: DictKey;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly defaultValue: number;
  readonly unit?: string;
  /** Hide slider when the referenced module toggle is disabled. */
  readonly dependsOnToggle?: string;
  /** Hide slider when the referenced text field is disabled. */
  readonly dependsOnField?: string;
}

export interface ResolvedFrameField {
  readonly enabled: boolean;
  readonly text: string;
}

export interface ResolvedFocusState {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
}

export const FRAME_META_ORDER: readonly FrameMetaField[] = [
  'world',
  'date',
  'time',
  'datetime',
  'author',
  'camera',
  'lens',
  'shutter',
  'aperture',
  'iso',
];

export type PhotoMetaValues = Partial<Record<FrameMetaField, string>>;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function resolveFrameField(
  layer: OverlayLayer,
  fieldId: string,
  defaultText: string,
  defaultEnabled = true,
): ResolvedFrameField {
  const state = layer.frameConfig?.fields?.[fieldId];
  const enabled = state?.enabled ?? defaultEnabled;
  const text = state?.text !== undefined ? state.text : defaultText;
  return { enabled: enabled && text.trim().length > 0, text: text.trim() };
}

/** Raw field state for UI inputs (preserves empty string while user is typing). */
export function readFrameFieldInput(
  layer: OverlayLayer,
  schema: FrameFieldSchema,
): { enabled: boolean; text: string } {
  const state = layer.frameConfig?.fields?.[schema.id];
  return {
    enabled: state?.enabled ?? (schema.defaultEnabled ?? true),
    text: state?.text !== undefined ? state.text : schema.defaultText,
  };
}

export function resolveFocusPosition(
  schema: FrameFocusSchema,
  layer: OverlayLayer,
  isPortrait: boolean,
): ResolvedFocusState {
  const cfg = layer.frameConfig;
  const visible = cfg?.showFocus ?? (schema.defaultVisible ?? true);
  const defX = isPortrait && schema.portraitX !== undefined ? schema.portraitX : schema.defaultX;
  const defY = isPortrait && schema.portraitY !== undefined ? schema.portraitY : schema.defaultY;
  const x = clamp(cfg?.focusX ?? defX, schema.minX, schema.maxX);
  const y = clamp(cfg?.focusY ?? defY, schema.minY, schema.maxY);
  return { visible, x, y };
}

export function resolveGlassOpacity(schema: FrameGlassSchema, layer: OverlayLayer): number {
  const v = layer.frameConfig?.glassOpacity;
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 100) : schema.defaultOpacity;
}

export function resolveFrameToggle(
  layer: OverlayLayer,
  toggleId: string,
  defaultValue: boolean,
): boolean {
  const v = layer.frameConfig?.toggles?.[toggleId];
  return typeof v === 'boolean' ? v : defaultValue;
}

export function resolveFrameParam(
  layer: OverlayLayer,
  paramId: string,
  defaultValue: number,
  min: number,
  max: number,
): number {
  const v = layer.frameConfig?.params?.[paramId];
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : clamp(defaultValue, min, max);
}

/** Strictly sanitize persisted FrameConfig from .vrcpa sidecars. */
export function sanitizeFrameConfig(value: unknown): FrameConfig | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const out: FrameConfig = {};
  let hasAny = false;

  if (typeof raw.showFocus === 'boolean') {
    out.showFocus = raw.showFocus;
    hasAny = true;
  }
  if (typeof raw.focusX === 'number' && Number.isFinite(raw.focusX)) {
    out.focusX = clamp(raw.focusX, 0.05, 0.95);
    hasAny = true;
  }
  if (typeof raw.focusY === 'number' && Number.isFinite(raw.focusY)) {
    out.focusY = clamp(raw.focusY, 0.05, 0.95);
    hasAny = true;
  }
  if (typeof raw.glassOpacity === 'number' && Number.isFinite(raw.glassOpacity)) {
    out.glassOpacity = clamp(raw.glassOpacity, 0, 100);
    hasAny = true;
  }
  if (raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields)) {
    const cleanFields: Record<string, FrameFieldState> = {};
    const entries = Object.entries(raw.fields as Record<string, unknown>).slice(0, 16);
    for (const [k, v] of entries) {
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k) || !v || typeof v !== 'object') continue;
      const item = v as Record<string, unknown>;
      const clean: FrameFieldState = {};
      if (typeof item.enabled === 'boolean') clean.enabled = item.enabled;
      if (typeof item.text === 'string') clean.text = item.text.slice(0, 120);
      if (clean.enabled !== undefined || clean.text !== undefined) {
        cleanFields[k] = clean;
      }
    }
    if (Object.keys(cleanFields).length > 0) {
      out.fields = cleanFields;
      hasAny = true;
    }
  }
  if (raw.toggles && typeof raw.toggles === 'object' && !Array.isArray(raw.toggles)) {
    const cleanToggles: Record<string, boolean> = {};
    const entries = Object.entries(raw.toggles as Record<string, unknown>).slice(0, 16);
    for (const [k, v] of entries) {
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k) || typeof v !== 'boolean') continue;
      cleanToggles[k] = v;
    }
    if (Object.keys(cleanToggles).length > 0) {
      out.toggles = cleanToggles;
      hasAny = true;
    }
  }
  if (raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params)) {
    const cleanParams: Record<string, number> = {};
    const entries = Object.entries(raw.params as Record<string, unknown>).slice(0, 16);
    for (const [k, v] of entries) {
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k) || typeof v !== 'number' || !Number.isFinite(v)) continue;
      cleanParams[k] = clamp(v, -10000, 10000);
    }
    if (Object.keys(cleanParams).length > 0) {
      out.params = cleanParams;
      hasAny = true;
    }
  }

  return hasAny ? out : undefined;
}

/** Deterministic string key for WebGL overlay texture caching. */
export function frameConfigCacheKey(config: FrameConfig | undefined): string {
  if (!config) return '';
  const fieldPart = config.fields
    ? Object.keys(config.fields)
        .sort()
        .map((k) => {
          const f = config.fields![k];
          return `${k}:${f.enabled ?? ''}:${f.text ?? ''}`;
        })
        .join('|')
    : '';
  const togglePart = config.toggles
    ? Object.keys(config.toggles)
        .sort()
        .map((k) => `${k}:${config.toggles![k] ? 1 : 0}`)
        .join('|')
    : '';
  const paramPart = config.params
    ? Object.keys(config.params)
        .sort()
        .map((k) => `${k}:${config.params![k]}`)
        .join('|')
    : '';
  return `${config.showFocus ?? ''};${config.focusX ?? ''};${config.focusY ?? ''};${config.glassOpacity ?? ''};${fieldPart};${togglePart};${paramPart}`;
}

export function cleanMetaString(v: string | undefined): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed === 'N/A') return undefined;
  return trimmed.slice(0, 120);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseTimestamp(photo: PhotoItem): Date | null {
  const iso = photo.vrc?.takenAt?.trim();
  if (iso) {
    const d = new Date(iso);
    if (Number.isFinite(d.getTime())) return d;
  }
  if (typeof photo.mtime === 'number' && Number.isFinite(photo.mtime) && photo.mtime > 0) {
    const d = new Date(photo.mtime);
    if (Number.isFinite(d.getTime())) return d;
  }
  return null;
}

/** Extract real, non-placeholder metadata values from a PhotoItem. */
export function extractPhotoMeta(photo?: PhotoItem | null): PhotoMetaValues {
  if (!photo) return {};
  const out: PhotoMetaValues = {};

  const world = cleanMetaString(photo.vrc?.world);
  if (world) out.world = world;

  const author = cleanMetaString(photo.vrc?.author);
  if (author) out.author = author;

  const ts = parseTimestamp(photo);
  if (ts) {
    const date = `${ts.getFullYear()}·${pad2(ts.getMonth() + 1)}·${pad2(ts.getDate())}`;
    const time = `${pad2(ts.getHours())}:${pad2(ts.getMinutes())}:${pad2(ts.getSeconds())}`;
    out.date = date;
    out.time = time;
    out.datetime = `${date} ${pad2(ts.getHours())}:${pad2(ts.getMinutes())}`;
  }

  const camera = cleanMetaString(photo.meta?.camera);
  if (camera) out.camera = camera;

  const lens = cleanMetaString(photo.meta?.lens) ?? cleanMetaString(photo.meta?.focalLength);
  if (lens) out.lens = lens;

  const shutter = cleanMetaString(photo.meta?.shutter);
  if (shutter) out.shutter = shutter;

  const aperture = cleanMetaString(photo.meta?.aperture);
  if (aperture) out.aperture = aperture;

  if (typeof photo.meta?.iso === 'number' && Number.isFinite(photo.meta.iso) && photo.meta.iso > 0) {
    out.iso = `ISO ${Math.round(photo.meta.iso)}`;
  }

  return out;
}

export function listAvailablePhotoMeta(photo?: PhotoItem | null): Array<{ key: FrameMetaField; value: string }> {
  const values = extractPhotoMeta(photo);
  const items: Array<{ key: FrameMetaField; value: string }> = [];
  for (const key of FRAME_META_ORDER) {
    const value = values[key];
    if (value) items.push({ key, value });
  }
  return items;
}

/**
 * Smart one-click fill: maps available real photo metadata (VRChat world, capture
 * date/time, author, EXIF) onto a frame's declared fields without duplicating values.
 */
export function buildPhotoMetaFields(
  fields: readonly FrameFieldSchema[],
  photo?: PhotoItem | null,
): Record<string, FrameFieldState> | null {
  const meta = extractPhotoMeta(photo);
  if (Object.keys(meta).length === 0) return null;

  const used = new Set<FrameMetaField>();
  const patch: Record<string, FrameFieldState> = {};

  for (const schema of fields) {
    if (!schema.suggestedMeta?.length) continue;
    for (const candidate of schema.suggestedMeta) {
      const value = meta[candidate];
      if (!value || used.has(candidate)) continue;
      // Avoid pairing datetime with redundant date/time if already filled
      if (candidate === 'datetime' && (used.has('date') || used.has('time'))) continue;
      if ((candidate === 'date' || candidate === 'time') && used.has('datetime')) continue;
      patch[schema.id] = { enabled: true, text: value };
      used.add(candidate);
      break;
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}
