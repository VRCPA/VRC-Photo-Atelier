import { modelCapabilities, componentsAvailable, requireMask, ensureModels, modelInstalled } from '../ai/optionalModels';
/**
 * MCP 工具在页面里的实现。主进程把 AI 客户端的 tools/call 转发过来，这里读写照片参数并渲染预览。
 *
 * 所有修改都走正常的历史记录（标签前缀 “AI ·”），用户可以随时撤销，界面实时显示。
 * 发给 AI 的数据只包含完成调色所需的内容：不发送完整路径、拍摄者与同实例玩家的名字。
 */
import type { McpContent, McpToolResult } from '../platform/bridge';
import { BOKEH_SHAPES, STAR_POINTS } from '../types/editor';
import type {
  AiMaskKind,
  BokehShape,
  DevelopParams,
  LocalAdjustments,
  MaskLayer,
  ModuleMode,
  PhotoItem,
  PresetItem,
  StarPoints,
  TagDef,
} from '../types/editor';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import type { AiStatus } from '../components/MaskingPanel';
import {
  cloneParams,
  createDefaultLocalAdjustments,
  createDefaultParams,
  createMask,
  createMaskComponent,
  presetDesc,
  presetName,
  sanitizeParams,
} from '../constants/defaults';
import { isPhotoDirty } from '../workspace/workspace';
import { createComicTools } from './comicAgent';
import { createLiveCamTools } from './livecamAgent';
import { getComicController } from './comicBridge';
import { getSettings } from '../settings/settings';
import { getLut } from '../lut/lutStore';
import { aiViewContent, buildAiView, toJpeg } from '../ai/aiPrivacy/redact';
import { resolveAiPrivacyMode } from '../ai/aiPrivacy/pure';
export { toJpeg };

/** 由 App 每次渲染时更新，工具在 await 之后重新读取，拿到最新状态 */
export interface AgentContext {
  workspace: string | null;
  photos: PhotoItem[];
  currentPhoto: PhotoItem;
  hasPhoto: boolean;
  params: DevelopParams;
  moduleMode: ModuleMode;
  presets: PresetItem[];
  tags: TagDef[];
  aiStatus: Partial<Record<AiMaskKind, AiStatus>>;
  engine: WebGLPhotoEngine | null;
  loadedPhotoId: string | null;
  selectPhoto: (id: string) => void;
  setModuleMode: (m: ModuleMode) => void;
  commit: (label: string, next: DevelopParams) => void;
  undo: () => void;
  redo: () => void;
  applyPreset: (p: PresetItem) => void;
  autoTone: () => Promise<void>;
  save: (ids: string[]) => Promise<number>;
  ensureHydrated?: (id: string) => Promise<PhotoItem>;
  updateMeta: (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'tags'>>) => void;
  createTag: (name: string) => string | null;
}

type Ctx = () => AgentContext;
type Args = Record<string, any>;

const AI_KINDS: AiMaskKind[] = [
  'subject',
  'background',
  'sky',
  'person',
  'faceSkin',
  'bodySkin',
  'hair',
  'eyebrows',
  'sclera',
  'iris',
  'lips',
  'teeth',
  'clothes',
  'vegetation',
  'water',
  'mountain',
  'architecture',
  'ground',
];

/* ------------------------------ 参数范围 ------------------------------ */

const GLOBAL_RANGES: Record<string, [number, number]> = {
  temp: [-100, 100],
  tint: [-100, 100],
  exposure: [-5, 5],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  whites: [-100, 100],
  blacks: [-100, 100],
  texture: [-100, 100],
  clarity: [-100, 100],
  dehaze: [-100, 100],
  vibrance: [-100, 100],
  saturation: [-100, 100],
  skinSmooth: [0, 100],
  skinUnify: [0, 100],
  skinWhiten: [0, 100],
  skinRuddy: [-50, 50],
  faceSlim: [0, 100],
  eyeBrighten: [0, 100],
  teethWhiten: [0, 100],
  sharpenAmount: [0, 150],
  sharpenRadius: [0.5, 3],
  sharpenDetail: [0, 100],
  sharpenMasking: [0, 100],
  noiseLuminance: [0, 100],
  noiseLumDetail: [0, 100],
  noiseColor: [0, 100],
  vignetteAmount: [-100, 100],
  vignetteMidpoint: [0, 100],
  vignetteRoundness: [-100, 100],
  vignetteFeather: [0, 100],
  vignetteHighlights: [0, 100],
  grainAmount: [0, 100],
  grainSize: [0, 100],
  grainRoughness: [0, 100],
  lensDistortion: [-100, 100],
  lensVignette: [-100, 100],
  chromaticAberration: [-100, 100],
  bgBlur: [0, 100],
  glowSoft: [0, 100],
  glowBloom: [0, 100],
  glowSize: [0, 100],
  lightX: [-0.5, 1.5],
  lightY: [-0.5, 1.5],
  flareAmount: [0, 100],
  flareRainbow: [0, 100],
  flareGhosts: [0, 100],
  flareSize: [0, 100],
  flareDust: [0, 100],
  leakAmount: [0, 100],
  leakHue: [0, 360],
  raysAmount: [0, 100],
  raysLength: [0, 100],
  raysThreshold: [0, 100],
  starAmount: [0, 100],
  starLength: [0, 100],
  starAngle: [0, 180],
  starRainbow: [0, 100],
  streakAmount: [0, 100],
  streakLength: [0, 100],
  streakHue: [0, 360],
  glintThreshold: [0, 100],
  bokehHighlights: [0, 100],
  rimAmount: [0, 100],
  rimAngle: [0, 360],
  rimWidth: [0, 100],
  rimFeather: [0, 100],
  rimHue: [0, 360],
  rimSat: [0, 100],
  antialias: [0, 100],
  deband: [0, 100],
  presetIntensity: [0, 150],
};

const LOCAL_RANGES: Record<string, [number, number]> = {
  blur: [0, 100],
  blurFeather: [0, 100],
  exposure: [-4, 4],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  whites: [-100, 100],
  blacks: [-100, 100],
  temp: [-100, 100],
  tint: [-100, 100],
  hue: [-100, 100],
  saturation: [-100, 100],
  vibrance: [-100, 100],
  texture: [-100, 100],
  clarity: [-100, 100],
  dehaze: [-100, 100],
  sharpness: [-100, 100],
  noise: [-100, 100],
  noiseColor: [0, 100],
  skinSmooth: [0, 100],
  skinUnify: [0, 100],
  skinWhiten: [0, 100],
  skinRuddy: [-50, 50],
  glowSoft: [0, 100],
  glowBloom: [0, 100],
  grain: [0, 100],
  rimAmount: [0, 100],
  rimAngle: [0, 360],
  rimWidth: [0, 100],
  rimFeather: [0, 100],
  rimHue: [0, 360],
  rimSat: [0, 100],
  colorHue: [0, 360],
  colorSat: [0, 100],
};

const HSL_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
const CG_WHEELS = ['shadows', 'midtones', 'highlights', 'global'] as const;
const CURVE_PARAMS = ['parametricHighlights', 'parametricLights', 'parametricDarks', 'parametricShadows'] as const;
const CURVE_CHANNELS = ['rgb', 'r', 'g', 'b'] as const;

const round = (v: number, step: number) => Math.round(v / step) * step;

function clampNum(key: string, v: unknown, range: [number, number], notes: string[]): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${key} must be a number`);
  const c = Math.max(range[0], Math.min(range[1], n));
  if (c !== n) notes.push(`${key} clamped to ${c}`);
  return range[1] - range[0] <= 10 ? Number(c.toFixed(2)) : round(c, 1);
}

function isObj(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** 把 AI 传来的部分参数合并到 base 上；未知键直接报错，让 AI 知道写错了哪里 */
function applyGlobalPatch(base: DevelopParams, patch: Record<string, any>, notes: string[]): DevelopParams {
  const next = cloneParams(base);
  const unknown: string[] = [];
  for (const [key, val] of Object.entries(patch)) {
    if (key in GLOBAL_RANGES) {
      (next as any)[key] = clampNum(key, val, GLOBAL_RANGES[key], notes);
    } else if (key === 'bokehShape') {
      if (!(BOKEH_SHAPES as readonly unknown[]).includes(val)) throw new Error(`bokehShape must be one of ${BOKEH_SHAPES.join(', ')}`);
      next.bokehShape = val as BokehShape;
    } else if (key === 'starPoints') {
      if (!(STAR_POINTS as readonly unknown[]).includes(val)) throw new Error(`starPoints must be one of ${STAR_POINTS.join(', ')}`);
      next.starPoints = val as StarPoints;
    } else if (key === 'hsl') {
      if (!isObj(val)) throw new Error('hsl must be an object');
      for (const [band, ch] of Object.entries(val)) {
        if (!(HSL_BANDS as readonly string[]).includes(band) || !isObj(ch)) {
          unknown.push(`hsl.${band}`);
          continue;
        }
        const cur = (next.hsl as any)[band];
        for (const [k, v] of Object.entries(ch)) {
          if (!['hue', 'sat', 'lum'].includes(k)) unknown.push(`hsl.${band}.${k}`);
          else cur[k] = clampNum(`hsl.${band}.${k}`, v, [-100, 100], notes);
        }
      }
    } else if (key === 'colorGrading') {
      if (!isObj(val)) throw new Error('colorGrading must be an object');
      const cg = next.colorGrading as any;
      for (const [k, v] of Object.entries(val)) {
        if ((CG_WHEELS as readonly string[]).includes(k) && isObj(v)) {
          cg[k] = cg[k] ?? { hue: 0, sat: 0, lum: 0 };
          for (const [wk, wv] of Object.entries(v)) {
            const r: [number, number] | null = wk === 'hue' ? [0, 360] : wk === 'sat' ? [0, 100] : wk === 'lum' ? [-100, 100] : null;
            if (!r) unknown.push(`colorGrading.${k}.${wk}`);
            else cg[k][wk] = clampNum(`colorGrading.${k}.${wk}`, wv, r, notes);
          }
        } else if (k === 'blending') cg.blending = clampNum('colorGrading.blending', v, [0, 100], notes);
        else if (k === 'balance') cg.balance = clampNum('colorGrading.balance', v, [-100, 100], notes);
        else unknown.push(`colorGrading.${k}`);
      }
    } else if (key === 'toneCurve') {
      if (!isObj(val)) throw new Error('toneCurve must be an object');
      const tc = next.toneCurve as any;
      for (const [k, v] of Object.entries(val)) {
        if ((CURVE_PARAMS as readonly string[]).includes(k)) tc[k] = clampNum(`toneCurve.${k}`, v, [-100, 100], notes);
        else if ((CURVE_CHANNELS as readonly string[]).includes(k)) {
          if (!Array.isArray(v) || v.length < 2 || v.length > 16) throw new Error(`toneCurve.${k} needs 2-16 points`);
          const pts = v
            .map((p: any) => ({ x: Math.max(0, Math.min(1, Number(p?.x))), y: Math.max(0, Math.min(1, Number(p?.y))) }))
            .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
            .sort((a, b) => a.x - b.x);
          if (pts.length < 2) throw new Error(`toneCurve.${k} has invalid points`);
          tc[k] = pts;
        } else unknown.push(`toneCurve.${k}`);
      }
    } else if (key === 'lut') {
      notes.push('lut can only be changed with apply_preset');
    } else unknown.push(key);
  }
  if (unknown.length) throw new Error(`Unknown adjustment keys: ${unknown.join(', ')}. See the set_adjustments description for valid keys.`);
  return sanitizeParams(next);
}

function applyLocalPatch(base: LocalAdjustments, patch: unknown, notes: string[]): LocalAdjustments {
  if (patch === undefined) return base;
  if (!isObj(patch)) throw new Error('adjustments must be an object');
  const next: any = { ...base };
  const unknown: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (k in LOCAL_RANGES) next[k] = clampNum(k, v, LOCAL_RANGES[k], notes);
    else unknown.push(k);
  }
  if (unknown.length) throw new Error(`Unknown mask adjustment keys: ${unknown.join(', ')}. Valid: ${Object.keys(LOCAL_RANGES).join(', ')}`);
  return next;
}

/* ------------------------------ 摘要（发给 AI 的文本） ------------------------------ */

function diffFromDefault(p: DevelopParams): Record<string, unknown> {
  const d = createDefaultParams();
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(GLOBAL_RANGES)) {
    const v = (p as any)[k];
    if (typeof v === 'number' && Math.abs(v - (d as any)[k]) > 1e-6) out[k] = v;
  }
  const hsl: Record<string, unknown> = {};
  HSL_BANDS.forEach((b) => {
    const c = p.hsl[b];
    if (c && (c.hue || c.sat || c.lum)) hsl[b] = c;
  });
  if (Object.keys(hsl).length) out.hsl = hsl;
  const cg = p.colorGrading as any;
  const cgOut: Record<string, unknown> = {};
  CG_WHEELS.forEach((w) => {
    if (cg[w] && (cg[w].sat || cg[w].lum)) cgOut[w] = cg[w];
  });
  if (Object.keys(cgOut).length) out.colorGrading = { ...cgOut, blending: cg.blending, balance: cg.balance };
  const tc = p.toneCurve as any;
  const tcOut: Record<string, unknown> = {};
  CURVE_PARAMS.forEach((k) => tc[k] && (tcOut[k] = tc[k]));
  CURVE_CHANNELS.forEach((k) => {
    const pts = tc[k] as Array<{ x: number; y: number }>;
    const identity = pts.length === 2 && pts[0].x === 0 && pts[0].y === 0 && pts[1].x === 1 && pts[1].y === 1;
    if (!identity) tcOut[k] = pts;
  });
  if (Object.keys(tcOut).length) out.toneCurve = tcOut;
  if (p.bokehShape !== d.bokehShape) out.bokehShape = p.bokehShape;
  if (p.starPoints !== d.starPoints) out.starPoints = p.starPoints;
  return out;
}

function maskSummary(m: MaskLayer) {
  const adj: Record<string, number> = {};
  for (const [k, v] of Object.entries(m.adjustments)) {
    if (typeof v === 'number' && k in LOCAL_RANGES && (k === 'colorHue' ? false : Math.abs(v) > 1e-6)) adj[k] = v;
  }
  if (m.adjustments.colorSat) adj.colorHue = m.adjustments.colorHue;
  return {
    mask_id: m.id,
    name: m.name,
    enabled: m.enabled,
    available: componentsAvailable(m.components),
    inverted: m.inverted,
    amount: m.amount,
    shape: m.components.map((c) => (c.type === 'ai' ? `ai:${c.aiKind}` : c.type) + (c.mode !== 'add' ? `(${c.mode})` : '')).join(' '),
    effect: m.effect,
    adjustments: adj,
  };
}

const photoIdOf = (p: PhotoItem) => p.relPath ?? p.name;

function photoSummary(c: AgentContext, p: PhotoItem) {
  return {
    photo_id: photoIdOf(p),
    name: p.name,
    rating: p.rating,
    flag: p.flag,
    tags: (p.tags ?? []).map((id) => c.tags.find((t) => t.id === id)?.name).filter(Boolean),
    edited: p.history.length > 1 || p.historyIndex > 0,
    unsaved: isPhotoDirty(p),
    world: p.vrc?.world,
    taken_at: p.vrc?.takenAt,
  };
}

const text = (t: unknown): McpContent => ({ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 1) });

/* ------------------------------ 等待 / 渲染 ------------------------------ */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, timeout: number, what: string) {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > timeout) throw new Error(`Timed out waiting for ${what}`);
    await sleep(40);
  }
}

/** 确保处于修改照片模块且当前照片已载入引擎 */
async function ensureLoaded(ctx: Ctx) {
  const c = ctx();
  if (!c.hasPhoto) throw new Error('No photo is open. Use list_photos and select_photo first.');
  if (c.moduleMode !== 'develop') c.setModuleMode('develop');
  await waitFor(() => {
    const x = ctx();
    return x.moduleMode === 'develop' && !!x.engine && x.loadedPhotoId === x.currentPhoto.id;
  }, 30000, 'the photo to load');
}

/** 等到参数已经生效、需要的 AI 蒙版也算完 */
async function settle(ctx: Ctx, next?: DevelopParams) {
  if (next) await waitFor(() => ctx().params === next, 5000, 'the edit to apply');
  await sleep(60);
  await waitFor(() => !Object.values(ctx().aiStatus).some((s) => s === 'loading'), 90000, 'AI masks');
  await sleep(60);
}

async function previewContent(ctx: Ctx, size: number, view: 'after' | 'before' | 'both' = 'after', region?: Args): Promise<McpContent[]> {
  await ensureLoaded(ctx);
  await settle(ctx);
  const c = ctx();
  const engine = c.engine!;
  const r =
    region && isObj(region)
      ? {
          x: Math.max(0, Math.min(0.98, Number(region.x) || 0)),
          y: Math.max(0, Math.min(0.98, Number(region.y) || 0)),
          w: Math.max(0.02, Math.min(1, Number(region.w) || 1)),
          h: Math.max(0.02, Math.min(1, Number(region.h) || 1)),
        }
      : undefined;
  if (r) {
    r.w = Math.min(r.w, 1 - r.x);
    r.h = Math.min(r.h, 1 - r.y);
  }
  const max = Math.max(256, Math.min(2048, Math.round(size)));
  const before = { ...createDefaultParams(), crop: c.params.crop, masks: [] };
  const out: McpContent[] = [];
  if (view === 'before' || view === 'both') {
    out.push(text('Before (no adjustments):'));
    const image = engine.renderPreview(before, max, r);
    const report = await buildAiView({
      image,
      photo: c.currentPhoto,
      crop: c.params.crop,
      region: r,
      fullFrame: r ? () => engine.renderPreview(before, 1024) : undefined,
    });
    out.push(...aiViewContent(report, 'image/jpeg'));
  }
  if (view === 'after' || view === 'both') {
    if (view === 'both') out.push(text('After (current edit):'));
    const image = engine.renderPreview(c.params, max, r);
    const report = await buildAiView({
      image,
      photo: c.currentPhoto,
      crop: c.params.crop,
      region: r,
      fullFrame: r ? () => engine.renderPreview(c.params, 1024) : undefined,
    });
    out.push(...aiViewContent(report, 'image/jpeg'));
  }
  return out;
}

/** 修改类工具的统一收尾：等生效 → 可选附带预览 */
async function finishEdit(ctx: Ctx, next: DevelopParams | undefined, summary: unknown, args: Args): Promise<McpToolResult> {
  await settle(ctx, next);
  const content: McpContent[] = [text(summary), text({ capabilities: await modelCapabilities() })];
  if (args.return_preview !== false) content.push(...(await previewContent(ctx, 768)));
  return { content };
}

const label = (s: string) => `AI · ${s}`.slice(0, 64);

/* ------------------------------ 工具 ------------------------------ */

export function createAgent(ctx: Ctx, onActivity: (tool: string) => void) {
  // 工具串行执行，避免两个调用同时改同一张照片
  let queue: Promise<unknown> = Promise.resolve();

  const tools: Record<string, (a: Args) => Promise<McpToolResult>> = {
    ...createComicTools(mode => ctx().setModuleMode(mode)),
    ...createLiveCamTools({ setModuleMode: (mode) => ctx().setModuleMode(mode), applyPatch: applyGlobalPatch }),
    async get_editor_state() {
      const capabilities = await modelCapabilities();
      const c = ctx();
      const p = c.currentPhoto;
      const sharingMode = resolveAiPrivacyMode(getSettings().mcp.privacy, p.aiPrivacy);
      return {
        content: [
          text({
            workspace: c.workspace ? c.workspace.split(/[\\/]/).filter(Boolean).pop() : null,
            capabilities,
            photo_count: c.photos.length,
            module: c.moduleMode,
            comic: { supported: true, ready: getComicController()?.snapshot().ready ?? false, active: getComicController()?.snapshot().active ?? false,
              has_project: !!getComicController()?.snapshot().project, tools_prefix: 'comic_' },
            live_cam: { enabled: getSettings().livecam.enabled, ai_control_allowed: getSettings().mcp.livecam, tools_prefix: 'livecam_' },
            current_photo: c.hasPhoto
              ? {
                  ...photoSummary(c, p),
                  width: p.width,
                  height: p.height,
                  history_step: `${p.historyIndex + 1}/${p.history.length}`,
                  last_edit: p.history[p.historyIndex]?.label,
                  active_preset: c.params.activePresetId,
                  lut: c.params.lut ? { name: c.params.lut.name, size: c.params.lut.size, available: getLut(c.params.lut.id) !== null } : null,
                  adjustments: diffFromDefault(c.params),
                  masks: c.params.masks.map(maskSummary),
                  crop: c.params.crop.aspectRatio === 'x' ? `X split ×${c.params.crop.xSplit?.count}` : c.params.crop.aspectRatio,
                  ai_privacy: { auto_cover: sharingMode === 'auto', manual_cover: !!p.aiPrivacy?.rects.length, image_blocked: sharingMode === 'blocked' },
                }
              : null,
          }),
        ],
      };
    },

    async list_photos(a) {
      const c = ctx();
      const offset = Math.max(0, Math.floor(Number(a.offset) || 0));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(a.limit) || 50)));
      return {
        content: [
          text({
            total: c.photos.length,
            current: c.hasPhoto ? photoIdOf(c.currentPhoto) : null,
            photos: c.photos.slice(offset, offset + limit).map((p) => photoSummary(c, p)),
          }),
        ],
      };
    },

    async select_photo(a) {
      const c = ctx();
      const p = c.photos.find((x) => photoIdOf(x) === a.photo_id);
      if (!p) throw new Error(`No photo with photo_id "${a.photo_id}". Use list_photos.`);
      c.selectPhoto(p.id);
      c.setModuleMode('develop');
      await waitFor(() => ctx().currentPhoto.id === p.id, 5000, 'the photo to open');
      await ensureLoaded(ctx);
      return tools.get_editor_state({});
    },

    async get_preview(a) {
      const view = a.view === 'before' || a.view === 'both' ? a.view : 'after';
      return { content: await previewContent(ctx, Number(a.max_size) || 1024, view, a.region) };
    },

    async set_adjustments(a) {
      if (!isObj(a.adjustments)) throw new Error('adjustments must be an object');
      await ensureModels();
      if (Number(a.adjustments.bgBlur) > 0 && !modelInstalled('subject')) throw new Error('Background blur unavailable. User must download RMBG in Settings > Extra features.');
      await ensureLoaded(ctx);
      const c = ctx();
      const notes: string[] = [];
      const base = a.reset_first
        ? { ...createDefaultParams(), crop: c.params.crop, masks: c.params.masks }
        : c.params;
      const next = applyGlobalPatch(base, a.adjustments, notes);
      next.masks = c.params.masks;
      c.commit(label(String(a.label || Object.keys(a.adjustments).join(', '))), next);
      return finishEdit(ctx, next, { ok: true, changed: Object.keys(a.adjustments), notes }, a);
    },

    async list_presets() {
      const c = ctx();
      return {
        content: [
          text(
            c.presets.map((p) => ({
              preset_id: p.id,
              name: presetName(p),
              category: p.category,
              description: p.category === 'custom' ? undefined : presetDesc(p),
            }))
          ),
        ],
      };
    },

    async apply_preset(a) {
      await ensureLoaded(ctx);
      const c = ctx();
      const preset = c.presets.find((p) => p.id === a.preset_id);
      if (!preset) throw new Error(`Unknown preset_id "${a.preset_id}". Use list_presets.`);
      const before = c.params;
      c.applyPreset(preset);
      await waitFor(() => ctx().params !== before, 5000, 'the preset to apply');
      return finishEdit(ctx, undefined, { ok: true, preset: presetName(preset) }, a);
    },

    async auto_tone(a) {
      await ensureLoaded(ctx);
      const before = ctx().params;
      await ctx().autoTone();
      await waitFor(() => ctx().params !== before, 90000, 'auto tone');
      return finishEdit(ctx, undefined, { ok: true, adjustments: diffFromDefault(ctx().params) }, a);
    },

    async add_mask(a) {
      await ensureLoaded(ctx);
      const c = ctx();
      if (c.params.masks.length >= 12) throw new Error('This photo already has 12 masks (the maximum). Delete one first.');
      const kind = String(a.kind || '');
      await requireMask(kind);
      const notes: string[] = [];
      let comp;
      if ((AI_KINDS as string[]).includes(kind)) comp = createMaskComponent('ai', { aiKind: kind as AiMaskKind });
      else if (kind === 'radial') {
        const r = isObj(a.radial) ? a.radial : {};
        comp = createMaskComponent('radial', {
          cx: clampNum('cx', r.cx ?? 0.5, [0, 1], notes),
          cy: clampNum('cy', r.cy ?? 0.5, [0, 1], notes),
          rx: clampNum('rx', r.rx ?? 0.25, [0.01, 1], notes),
          ry: clampNum('ry', r.ry ?? 0.3, [0.01, 1], notes),
          angle: clampNum('angle', r.angle ?? 0, [-180, 180], notes),
          feather: clampNum('feather', r.feather ?? 50, [0, 100], notes),
        });
      } else if (kind === 'linear') {
        const l = isObj(a.linear) ? a.linear : {};
        comp = createMaskComponent('linear', {
          x1: clampNum('x1', l.x1 ?? 0.5, [0, 1], notes),
          y1: clampNum('y1', l.y1 ?? 0.1, [0, 1], notes),
          x2: clampNum('x2', l.x2 ?? 0.5, [0, 1], notes),
          y2: clampNum('y2', l.y2 ?? 0.5, [0, 1], notes),
        });
      } else throw new Error(`Unknown mask kind "${kind}". Use one of: ${[...AI_KINDS, 'radial', 'linear'].join(', ')}`);
      const mk = createMask(comp, c.params.masks.length + 1, a.name ? String(a.name).slice(0, 40) : undefined);
      mk.adjustments = applyLocalPatch(createDefaultLocalAdjustments(), a.adjustments, notes);
      mk.inverted = a.inverted === true;
      if (a.amount !== undefined) mk.amount = clampNum('amount', a.amount, [0, 100], notes);
      const next = { ...c.params, masks: [...c.params.masks, mk] };
      c.commit(label(mk.name), next);
      await settle(ctx, next);
      if (comp.type === 'ai') {
        // 识别是异步触发的：等到这一种 AI 蒙版有结果
        const k = comp.aiKind!;
        await waitFor(() => {
          const x = ctx();
          const st = x.aiStatus[k];
          return st === 'ready' || st === 'empty' || st === 'error' || !!x.engine?.hasAiMask(k);
        }, 120000, `AI detection of "${kind}"`);
        await settle(ctx);
        const st = ctx().aiStatus[comp.aiKind!];
        if (st === 'empty') notes.push(`The AI found no "${kind}" in this photo, so the mask is empty. Consider delete_mask.`);
        if (st === 'error') notes.push(`AI detection for "${kind}" failed.`);
      }
      return finishEdit(ctx, undefined, { ok: true, mask_id: mk.id, name: mk.name, notes }, a);
    },

    async update_mask(a) {
      await ensureLoaded(ctx);
      const c = ctx();
      const m = c.params.masks.find((x) => x.id === a.mask_id);
      if (!m) throw new Error(`No mask with mask_id "${a.mask_id}". get_editor_state lists the masks.`);
      const notes: string[] = [];
      const upd: MaskLayer = {
        ...m,
        adjustments: applyLocalPatch(m.adjustments, a.adjustments, notes),
        amount: a.amount !== undefined ? clampNum('amount', a.amount, [0, 100], notes) : m.amount,
        enabled: typeof a.enabled === 'boolean' ? a.enabled : m.enabled,
        inverted: typeof a.inverted === 'boolean' ? a.inverted : m.inverted,
        name: a.name ? String(a.name).slice(0, 40) : m.name,
      };
      const next = { ...c.params, masks: c.params.masks.map((x) => (x.id === m.id ? upd : x)) };
      c.commit(label(upd.name), next);
      return finishEdit(ctx, next, { ok: true, mask: maskSummary(upd), notes }, a);
    },

    async delete_mask(a) {
      await ensureLoaded(ctx);
      const c = ctx();
      const m = c.params.masks.find((x) => x.id === a.mask_id);
      if (!m) throw new Error(`No mask with mask_id "${a.mask_id}".`);
      const next = { ...c.params, masks: c.params.masks.filter((x) => x.id !== m.id) };
      c.commit(label(`− ${m.name}`), next);
      await settle(ctx, next);
      return { content: [text({ ok: true, deleted: m.name })] };
    },

    async undo(a) {
      return stepHistory(-1, a);
    },
    async redo(a) {
      return stepHistory(1, a);
    },

    async set_photo_marks(a) {
      let c = ctx();
      let p = a.photo_id ? c.photos.find((x) => photoIdOf(x) === a.photo_id) : c.hasPhoto ? c.currentPhoto : null;
      if (!p) throw new Error(a.photo_id ? `No photo with photo_id "${a.photo_id}".` : 'No photo is open.');
      const id = p.id;
      await c.ensureHydrated?.(id);
      await waitFor(() => ctx().photos.find(photo => photo.id === id)?.sidecarState !== 'summary', 5000, 'saved photo history');
      c = ctx(); p = c.photos.find(photo => photo.id === id)!;
      const patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'tags'>> = {};
      if (a.rating !== undefined) patch.rating = Math.max(0, Math.min(5, Math.round(Number(a.rating) || 0)));
      if (a.flag !== undefined) {
        if (!['picked', 'rejected', 'none'].includes(a.flag)) throw new Error('flag must be picked, rejected or none');
        patch.flag = a.flag;
      }
      if (Array.isArray(a.add_tags) || Array.isArray(a.remove_tags)) {
        let list = [...(p.tags ?? [])];
        for (const n of (a.add_tags ?? []).slice(0, 10)) {
          const id = c.createTag(String(n));
          if (id && !list.includes(id)) list.push(id);
        }
        const removeNames = new Set((a.remove_tags ?? []).map((n: unknown) => String(n).trim()));
        list = list.filter((id) => !removeNames.has(ctx().tags.find((t) => t.id === id)?.name ?? ''));
        patch.tags = list;
      }
      c.updateMeta(p.id, patch);
      await sleep(80);
      const after = ctx().photos.find((x) => x.id === p.id)!;
      return { content: [text({ ok: true, photo: photoSummary(ctx(), after) })] };
    },

    async save_photo() {
      const c = ctx();
      if (!c.hasPhoto) throw new Error('No photo is open.');
      const n = await c.save([c.currentPhoto.id]);
      if (!n) throw new Error('Saving failed (see the app for details).');
      return { content: [text({ ok: true, saved: c.currentPhoto.name })] };
    },
  };

  async function stepHistory(dir: 1 | -1, a: Args): Promise<McpToolResult> {
    await ensureLoaded(ctx);
    const steps = Math.max(1, Math.min(50, Math.floor(Number(a.steps) || 1)));
    let done = 0;
    for (let i = 0; i < steps; i++) {
      const c = ctx();
      const p = c.currentPhoto;
      const can = dir < 0 ? p.historyIndex > 0 : p.historyIndex < p.history.length - 1;
      if (!can) break;
      const before = p.historyIndex;
      dir < 0 ? c.undo() : c.redo();
      await waitFor(() => ctx().currentPhoto.historyIndex !== before, 3000, 'history');
      done++;
    }
    const p = ctx().currentPhoto;
    return finishEdit(ctx, undefined, { ok: true, steps: done, now_at: p.history[p.historyIndex]?.label }, a);
  }

  return (name: string, args: Args): Promise<McpToolResult> => {
    const run = async () => {
      const fn = tools[name];
      if (!fn) throw new Error(`Unknown tool ${name}`);
      // Recheck when the queued call starts, including calls cached by clients.
      if (getSettings().mcp.disabledTools.includes(name)) {
        throw new Error(`Tool "${name}" is disabled in Settings > AI Access.`);
      }
      onActivity(name);
      if (!name.startsWith('comic_') && !name.startsWith('livecam_') && !['list_photos', 'get_editor_state', 'select_photo'].includes(name) && ctx().hasPhoto) {
        await ctx().ensureHydrated?.(ctx().currentPhoto.id);
        await waitFor(() => ctx().currentPhoto.sidecarState !== 'summary', 5000, 'saved photo history');
      }
      return fn(args ?? {});
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  };
}
