import { modelCapabilities, componentsAvailable, requireMask, ensureModels, modelInstalled } from '../ai/optionalModels';
/**
 * MCP 工具在页面里的实现。主进程把 AI 客户端的 tools/call 转发过来，这里读写照片参数并渲染预览。
 *
 * 所有修改都走正常的历史记录（标签前缀 “AI ·”），用户可以随时撤销，界面实时显示。
 * 发给 AI 的数据只包含完成调色所需的内容：不发送完整路径、拍摄者与同实例玩家的名字。
 */
import type { McpContent, McpToolResult } from '../platform/bridge';
import type {
  AiMaskKind,
  DevelopParams,
  LocalAdjustments,
  MaskLayer,
  ModuleMode,
  PhotoItem,
  PresetItem,
  TagDef,
} from '../types/editor';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import type { AiStatus } from '../components/MaskingPanel';
import {
  createDefaultLocalAdjustments,
  createDefaultParams,
  createMask,
  createMaskComponent,
  presetDesc,
  presetName,
} from '../constants/defaults';
import {
  CG_WHEELS,
  CURVE_CHANNELS, CURVE_PARAMS,
  GLOBAL_RANGES, LOCAL_RANGES,
} from '../constants/paramRanges';
import { HSL_BANDS as HSL_BAND_DEFS } from '../constants/hsl';
import { mergePresetParams } from '../develop/presets';
import { isPhotoDirty } from '../workspace/workspace';
import { createComicTools } from './comicAgent';
import { createLiveCamTools } from './livecamAgent';
import { applyGlobalPatch, clampParamNum as clampNum } from './patchParams';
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

const HSL_BANDS = HSL_BAND_DEFS.map((band) => band.key);

function isObj(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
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

/** 全局与蒙版共用的可选曲线 / 色彩摘要；未启用的调整不输出。 */
function colorAdjustmentsSummary(p: Pick<LocalAdjustments, 'hsl' | 'colorGrading' | 'toneCurve'>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const hsl: Record<string, unknown> = {};
  HSL_BANDS.forEach((b) => {
    const c = p.hsl?.[b];
    if (c && (c.hue || c.sat || c.lum)) hsl[b] = c;
  });
  if (Object.keys(hsl).length) out.hsl = hsl;
  const cg = p.colorGrading;
  const cgOut: Record<string, unknown> = {};
  if (cg) {
    CG_WHEELS.forEach((w) => {
      const wheel = cg[w];
      if (wheel && (wheel.sat || wheel.lum)) cgOut[w] = wheel;
    });
    const hasCgExtra = cg.blending !== 50 || cg.balance !== 0;
    if (Object.keys(cgOut).length || hasCgExtra) out.colorGrading = { ...cgOut, blending: cg.blending, balance: cg.balance };
  }
  const tc = p.toneCurve;
  if (tc) {
    const tcOut: Record<string, unknown> = {};
    CURVE_PARAMS.forEach((k) => tc[k] && (tcOut[k] = tc[k]));
    CURVE_CHANNELS.forEach((k) => {
      const pts = tc[k];
      const identity = pts.length === 2 && pts[0].x === 0 && pts[0].y === 0 && pts[1].x === 1 && pts[1].y === 1;
      if (!identity) tcOut[k] = pts;
    });
    if (Object.keys(tcOut).length) out.toneCurve = tcOut;
  }
  return out;
}

function diffFromDefault(p: DevelopParams): Record<string, unknown> {
  const d = createDefaultParams();
  const out = colorAdjustmentsSummary(p);
  for (const k of Object.keys(GLOBAL_RANGES)) {
    const v = (p as any)[k];
    if (typeof v === 'number' && Math.abs(v - (d as any)[k]) > 1e-6) out[k] = v;
  }
  if (p.bokehShape !== d.bokehShape) out.bokehShape = p.bokehShape;
  if (p.starPoints !== d.starPoints) out.starPoints = p.starPoints;
  return out;
}

function maskSummary(m: MaskLayer): Record<string, unknown> {
  const adj = colorAdjustmentsSummary(m.adjustments);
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
    edited: p.sidecarState === 'summary' ? Boolean(p.savedEdits) : (p.history.length > 1 || p.historyIndex > 0),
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
async function settle(ctx: Ctx, beforeParams?: DevelopParams) {
  if (beforeParams) await waitFor(() => ctx().params !== beforeParams, 5000, 'the edit to apply');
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
async function finishEdit(ctx: Ctx, beforeParams: DevelopParams | undefined, summary: unknown, args: Args): Promise<McpToolResult> {
  await settle(ctx, beforeParams);
  const content: McpContent[] = [text(summary), text({ capabilities: await modelCapabilities() })];
  if (args.return_preview !== false) content.push(...(await previewContent(ctx, 768)));
  return { content };
}

const label = (s: string) => `AI · ${s}`.slice(0, 64);

/** 参数是普通数据；引用快速比较后只遍历有差异的分支，避免序列化大蒙版。 */
function sameValues(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, i) => sameValues(value, b[i]));
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  // 历史 JSON 快照省略 undefined；可选键缺省与 undefined 应视为同值。
  return Object.keys(left).every((key) => sameValues(left[key], Object.hasOwn(right, key) ? right[key] : undefined)) &&
    Object.keys(right).every((key) => Object.hasOwn(left, key) || right[key] === undefined);
}

/** 无变更时不提交、不等待新引用，兼容历史记录去重。返回需要等待的修改前参数。 */
function commitEdit(c: AgentContext, editLabel: string, next: DevelopParams): DevelopParams | undefined {
  const before = c.params;
  if (sameValues(before, next)) return undefined;
  c.commit(editLabel, next);
  return before;
}

const SNAPSHOT_TOOLS = new Set(['get_editor_state', 'list_photos', 'list_presets', 'comic_get_state', 'livecam_get_state']);

/* ------------------------------ 工具 ------------------------------ */

export function createAgent(ctx: Ctx, onActivity: (tool: string) => void) {
  // 快照直接读取；其余工具在所属域内串行，耗时识别不会阻塞其他域。
  const queues: Record<'photo' | 'comic' | 'livecam', Promise<unknown>> = {
    photo: Promise.resolve(), comic: Promise.resolve(), livecam: Promise.resolve(),
  };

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
      const before = commitEdit(c, label(String(a.label || Object.keys(a.adjustments).join(', '))), next);
      return finishEdit(ctx, before, { ok: true, changed: Object.keys(a.adjustments), notes }, a);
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
      if (!sameValues(before, mergePresetParams(before, preset))) {
        c.applyPreset(preset);
        await waitFor(() => ctx().params !== before, 5000, 'the preset to apply');
      }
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
      const before = commitEdit(c, label(mk.name), next);
      await settle(ctx, before);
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
      const before = commitEdit(c, label(upd.name), next);
      return finishEdit(ctx, before, { ok: true, mask: maskSummary(upd), notes }, a);
    },

    async delete_mask(a) {
      await ensureLoaded(ctx);
      const c = ctx();
      const m = c.params.masks.find((x) => x.id === a.mask_id);
      if (!m) throw new Error(`No mask with mask_id "${a.mask_id}".`);
      const next = { ...c.params, masks: c.params.masks.filter((x) => x.id !== m.id) };
      const before = commitEdit(c, label(`− ${m.name}`), next);
      await settle(ctx, before);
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
      const workspace = c.workspace;
      const findPhoto = (current: AgentContext) => {
        const photo = current.photos.find(photo => photo.id === id);
        if (current.workspace !== workspace || !photo) throw new Error('Photo is no longer available.');
        return photo;
      };
      await c.ensureHydrated?.(id);
      await waitFor(() => findPhoto(ctx()).sidecarState !== 'summary', 5000, 'saved photo history');
      c = ctx(); p = findPhoto(c);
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
      c = ctx();
      const after = findPhoto(c);
      return { content: [text({ ok: true, photo: photoSummary(c, after) })] };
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
      if (!SNAPSHOT_TOOLS.has(name) && !name.startsWith('comic_') && !name.startsWith('livecam_') && !['select_photo', 'set_photo_marks'].includes(name) && ctx().hasPhoto) {
        await ctx().ensureHydrated?.(ctx().currentPhoto.id);
        await waitFor(() => ctx().currentPhoto.sidecarState !== 'summary', 5000, 'saved photo history');
      }
      return fn(args ?? {});
    };
    if (SNAPSHOT_TOOLS.has(name)) return run();
    const domain = name.startsWith('comic_') ? 'comic' : name.startsWith('livecam_') ? 'livecam' : 'photo';
    const p = queues[domain].then(run, run);
    queues[domain] = p.catch(() => {});
    return p;
  };
}
