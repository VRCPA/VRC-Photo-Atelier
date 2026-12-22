import { sanitizeOverlays } from '../engine/overlays';
import {
  AiMaskKind,
  BOKEH_SHAPES,
  ColorGradingSettings,
  DevelopParams,
  LocalAdjustments,
  MaskComponent,
  MaskComponentType,
  MaskLayer,
  MaskSettingsClip,
  PresetItem,
  STAR_POINTS,
  ToneCurveSettings,
  XPanelRatio,
  XSplitSettings,
} from '../types/editor';

import { t, hasKey, DictKey } from '../i18n';
import { createDefaultHSL } from './hsl';
import {
  CG_WHEELS, COLOR_GRADING_RANGES, COLOR_WHEEL_RANGES,
  CROP_ASPECT_RATIOS, CROP_RANGES, CROP_ROTATIONS,
  CURVE_CHANNELS, CURVE_POINT_COUNT, CURVE_POINT_RANGES,
  GLOBAL_RANGES, HSL_RANGES, LOCAL_RANGES, TONE_CURVE_RANGES, X_SPLIT_COUNT_RANGE,
} from './paramRanges';
import type { NumberRange, NumericRanges } from './paramRanges';
export { HSL_BANDS, createDefaultHSL } from './hsl';

export function createDefaultParams(): DevelopParams {
  return {
    temp: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
    vibrance: 0,
    saturation: 0,
    toneCurve: {
      parametricHighlights: 0,
      parametricLights: 0,
      parametricDarks: 0,
      parametricShadows: 0,
      rgb: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      r: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      g: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      b: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    },
    hsl: createDefaultHSL(),
    colorGrading: {
      shadows: { hue: 220, sat: 0, lum: 0 },
      midtones: { hue: 40, sat: 0, lum: 0 },
      highlights: { hue: 45, sat: 0, lum: 0 },
      global: { hue: 0, sat: 0, lum: 0 },
      blending: 50,
      balance: 0,
    },
    skinSmooth: 0,
    skinUnify: 0,
    skinWhiten: 0,
    skinRuddy: 0,
    faceSlim: 0,
    eyeBrighten: 0,
    teethWhiten: 0,
    sharpenAmount: 0,
    sharpenRadius: 1.0,
    sharpenDetail: 25,
    sharpenMasking: 0,
    noiseLuminance: 0,
    noiseLumDetail: 50,
    noiseColor: 0,
    vignetteAmount: 0,
    vignetteMidpoint: 50,
    vignetteRoundness: 0,
    vignetteFeather: 50,
    vignetteHighlights: 0,
    grainAmount: 0,
    grainSize: 25,
    grainRoughness: 50,
    lensDistortion: 0,
    lensVignette: 0,
    chromaticAberration: 0,
    bgBlur: 0,
    glowSoft: 0,
    glowBloom: 0,
    glowSize: 50,
    lightX: DEFAULT_LIGHT_POS.x,
    lightY: DEFAULT_LIGHT_POS.y,
    flareAmount: 0,
    flareRainbow: 50,
    flareGhosts: 50,
    flareSize: 50,
    flareDust: 0,
    leakAmount: 0,
    leakHue: 30,
    raysAmount: 0,
    raysLength: 50,
    raysThreshold: 50,
    starAmount: 0,
    starPoints: 4,
    starLength: 50,
    starAngle: 0,
    starRainbow: 30,
    streakAmount: 0,
    streakLength: 50,
    streakHue: 210,
    glintThreshold: 60,
    bokehShape: 'circle',
    bokehHighlights: 0,
    rimAmount: 0,
    rimAngle: 90,
    rimWidth: 30,
    rimFeather: 40,
    rimHue: 40,
    rimSat: 35,
    antialias: 0,
    deband: 0,
    crop: {
      aspectRatio: 'original',
      rotate90: 0,
      straighten: 0,
      flipH: false,
      flipV: false,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    },
    masks: [],
    overlays: [],
    activePresetId: null,
    presetIntensity: 100,
    lut: null,
  };
}

/** 「画质修复 → 一键修复」写入的值 */
export const QUALITY_FIX_PRESET = { antialias: 60, deband: 50 } as const;

/** 光影特效默认光源位置；67 用它判断「用户还没动过光源」 */
export const DEFAULT_LIGHT_POS = { x: 0.8, y: 0.15 } as const;

export function cloneParams<T = DevelopParams>(params: T): T {
  return JSON.parse(JSON.stringify(params));
}

export function createDefaultLocalAdjustments(): LocalAdjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temp: 0,
    tint: 0,
    hue: 0,
    saturation: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
    sharpness: 0,
    noise: 0,
    noiseColor: 0,
    blur: 0,
    blurFeather: 0,
    skinSmooth: 0,
    skinUnify: 0,
    skinWhiten: 0,
    skinRuddy: 0,
    glowSoft: 0,
    glowBloom: 0,
    grain: 0,
    rimAmount: 0,
    rimAngle: 90,
    rimWidth: 30,
    rimFeather: 40,
    rimHue: 40,
    rimSat: 35,
    colorHue: 30,
    colorSat: 0,
  };
}

const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export function createMaskComponent(
  type: MaskComponentType,
  opts: Partial<MaskComponent> = {}
): MaskComponent {
  return {
    id: uid('mc'),
    type,
    mode: 'add',
    inverted: false,
    feather: type === 'radial' ? 50 : 0,
    x1: 0.5,
    y1: 0.15,
    x2: 0.5,
    y2: 0.55,
    cx: 0.5,
    cy: 0.5,
    rx: 0.25,
    ry: 0.3,
    angle: 0,
    strokes: [],
    refine: 40,
    lumMin: 0.6,
    lumMax: 1,
    lumFeather: 0.15,
    samples: [],
    ...opts,
  };
}

/** AI 部件名称（随界面语言变化） */
export const aiMaskLabel = (k: AiMaskKind): string => t(`ai.${k}` as DictKey);

const COMPONENT_KEYS: Record<Exclude<MaskComponentType, 'ai'>, DictKey> = {
  linear: 'mask.linear',
  radial: 'mask.radial',
  brush: 'mask.brush',
  colorRange: 'mask.colorRange',
  lumRange: 'mask.lumRange',
  group: 'mask.group',
};

export function componentLabel(c: MaskComponent): string {
  if (c.type === 'ai') return c.aiKind ? aiMaskLabel(c.aiKind) : 'AI';
  if (c.type === 'group') return c.groupName || t('mask.group');
  return t(COMPONENT_KEYS[c.type]);
}

export function createMask(component: MaskComponent, index: number, name?: string): MaskLayer {
  return {
    id: uid('mask'),
    name: name ?? t('mask.name', { n: index, label: componentLabel(component) }),
    enabled: true,
    inverted: false,
    amount: 100,
    components: [component],
    adjustments: createDefaultLocalAdjustments(),
  };
}

const VALID_MASK_COMPONENT_TYPES = new Set<MaskComponentType>(['ai', 'linear', 'radial', 'brush', 'colorRange', 'lumRange', 'group']);
const VALID_MASK_MODES = new Set(['add', 'subtract', 'intersect']);

function sanitizeComponent(c: any): MaskComponent | null {
  if (!isRecord(c) || !VALID_MASK_COMPONENT_TYPES.has(c.type)) return null;
  const base = createMaskComponent(c.type);
  const out: MaskComponent = { ...base, ...c };
  out.id = typeof c.id === 'string' && c.id ? c.id : base.id;
  out.mode = VALID_MASK_MODES.has(c.mode) ? c.mode : 'add';
  out.inverted = typeof c.inverted === 'boolean' ? c.inverted : false;
  out.feather = sanitizeNumber(c.feather, base.feather);
  out.x1 = sanitizeNumber(c.x1, base.x1);
  out.y1 = sanitizeNumber(c.y1, base.y1);
  out.x2 = sanitizeNumber(c.x2, base.x2);
  out.y2 = sanitizeNumber(c.y2, base.y2);
  out.cx = sanitizeNumber(c.cx, base.cx);
  out.cy = sanitizeNumber(c.cy, base.cy);
  out.rx = sanitizeNumber(c.rx, base.rx);
  out.ry = sanitizeNumber(c.ry, base.ry);
  out.angle = sanitizeNumber(c.angle, base.angle);
  out.refine = sanitizeNumber(c.refine, base.refine ?? 40);
  out.lumMin = sanitizeNumber(c.lumMin, base.lumMin ?? 0.6);
  out.lumMax = sanitizeNumber(c.lumMax, base.lumMax ?? 1);
  out.lumFeather = sanitizeNumber(c.lumFeather, base.lumFeather ?? 0.15);
  out.samples = Array.isArray(c.samples)
    ? c.samples
        .filter((s: unknown): s is { r: number; g: number; b: number } =>
          isRecord(s) && finiteNumber(s.r) && finiteNumber(s.g) && finiteNumber(s.b))
        .map((s) => ({ r: s.r, g: s.g, b: s.b }))
    : [];
  out.strokes = Array.isArray(c.strokes)
    ? c.strokes
        .filter((s: unknown): s is Record<string, any> => isRecord(s) && Array.isArray(s.points))
        .map((s) => ({
          points: s.points
            .filter((pt: unknown): pt is { x: number; y: number } => isRecord(pt) && finiteNumber(pt.x) && finiteNumber(pt.y))
            .map((pt: { x: number; y: number }) => ({ x: pt.x, y: pt.y })),
          radius: sanitizeNumber(s.radius, 0.05),
          feather: sanitizeNumber(s.feather, 0.5),
          flow: sanitizeNumber(s.flow, 1),
          erase: Boolean(s.erase),
        }))
        .filter((s) => s.points.length > 0)
    : [];
  if (out.type === 'group') {
    out.children = Array.isArray(c.children)
      ? c.children.map(sanitizeComponent).filter((child): child is MaskComponent => child !== null)
      : [];
  } else {
    delete out.children;
  }
  return out;
}

function effectPercent(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : fallback;
}

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizeNumber(value: unknown, fallback: number, range?: NumberRange): number {
  if (!finiteNumber(value)) return fallback;
  return range ? Math.max(range[0], Math.min(range[1], value)) : value;
}

/** Preserve legacy extension keys, but never coerce or round known numeric values. */
function sanitizeNumbers<T extends object>(input: unknown, base: T, ranges: NumericRanges): T {
  const source = isRecord(input) ? input : {};
  const out: any = { ...base, ...source };
  for (const [key, fallback] of Object.entries(base)) {
    if (typeof fallback === 'number') out[key] = sanitizeNumber(source[key], fallback, ranges[key]);
  }
  // Optional local fields (e.g. vibrance) have a neutral zero fallback and stay absent if unset.
  for (const [key, range] of Object.entries(ranges)) {
    if (Object.hasOwn(source, key) && !Object.hasOwn(base, key)) out[key] = sanitizeNumber(source[key], 0, range);
  }
  return out;
}

function sanitizeToneCurve(input: unknown, base: ToneCurveSettings): ToneCurveSettings {
  const source = isRecord(input) ? input : {};
  const out = sanitizeNumbers(source, base, TONE_CURVE_RANGES);
  // These optional fields use the same defaults as the curve evaluator without changing saved defaults.
  const splits = { splitShadows: 0.25, splitMidtones: 0.5, splitHighlights: 0.75 } as const;
  for (const key of Object.keys(splits) as Array<keyof typeof splits>) {
    if (Object.hasOwn(source, key)) out[key] = sanitizeNumber(source[key], splits[key], TONE_CURVE_RANGES[key]);
  }
  for (const channel of CURVE_CHANNELS) {
    const points = source[channel];
    const clean = Array.isArray(points) && points.length >= CURVE_POINT_COUNT[0] && points.length <= CURVE_POINT_COUNT[1]
      ? points.filter((p) => isRecord(p) && finiteNumber(p.x) && finiteNumber(p.y))
        .map((p) => ({
          x: sanitizeNumber(p.x, 0, CURVE_POINT_RANGES.x),
          y: sanitizeNumber(p.y, 0, CURVE_POINT_RANGES.y),
        }))
        .sort((a, b) => a.x - b.x)
      : [];
    out[channel] = clean.length >= CURVE_POINT_COUNT[0] ? clean : base[channel].map((p) => ({ ...p }));
  }
  return out;
}

function sanitizeHSL(input: unknown, base: DevelopParams['hsl']): DevelopParams['hsl'] {
  const source = isRecord(input) ? input : {};
  const out = { ...base, ...source };
  for (const band of Object.keys(base) as Array<keyof typeof base>) {
    out[band] = sanitizeNumbers(source[band], base[band], HSL_RANGES);
  }
  return out;
}

function sanitizeColorGrading(input: unknown, base: ColorGradingSettings): ColorGradingSettings {
  const source = isRecord(input) ? input : {};
  const out = sanitizeNumbers(source, base, COLOR_GRADING_RANGES);
  for (const wheel of CG_WHEELS) out[wheel] = sanitizeNumbers(source[wheel], base[wheel]!, COLOR_WHEEL_RANGES);
  return out;
}

function sanitizeLocalAdjustments(input: unknown, base: DevelopParams): LocalAdjustments {
  const source = isRecord(input) ? input : {};
  const out = sanitizeNumbers(source, createDefaultLocalAdjustments(), LOCAL_RANGES);
  if (Object.hasOwn(source, 'toneCurve')) out.toneCurve = sanitizeToneCurve(source.toneCurve, base.toneCurve);
  if (Object.hasOwn(source, 'hsl')) out.hsl = sanitizeHSL(source.hsl, base.hsl);
  if (Object.hasOwn(source, 'colorGrading')) out.colorGrading = sanitizeColorGrading(source.colorGrading, base.colorGrading);
  return out;
}

/** 兼容旧版本数据（旧蒙版结构 / 缺失的新参数） */
export function sanitizeParams(input: any): DevelopParams {
  const base = createDefaultParams();
  input = isRecord(input) ? input : {};
  const p = sanitizeNumbers(input, base, GLOBAL_RANGES);
  const lut = input?.lut;
  p.lut = lut && typeof lut === 'object' && typeof lut.id === 'string' && /^lut-[0-9a-f]{16}$/.test(lut.id)
    && typeof lut.name === 'string' && Number.isInteger(lut.size) && lut.size >= 2 && lut.size <= 65
    ? { id: lut.id, name: lut.name.slice(0, 120), size: lut.size }
    : null;
  p.toneCurve = sanitizeToneCurve(input.toneCurve, base.toneCurve);
  p.hsl = sanitizeHSL(input.hsl, base.hsl);
  p.colorGrading = sanitizeColorGrading(input.colorGrading, base.colorGrading);
  p.bokehShape = (BOKEH_SHAPES as readonly unknown[]).includes(p.bokehShape) ? p.bokehShape : base.bokehShape;
  p.starPoints = (STAR_POINTS as readonly unknown[]).includes(p.starPoints) ? p.starPoints : base.starPoints;
  p.crop = sanitizeNumbers(input.crop, base.crop, CROP_RANGES);
  if (!(CROP_ASPECT_RATIOS as readonly unknown[]).includes(p.crop.aspectRatio)) p.crop.aspectRatio = base.crop.aspectRatio;
  if (!(CROP_ROTATIONS as readonly unknown[]).includes(p.crop.rotate90)) p.crop.rotate90 = base.crop.rotate90;
  p.crop.flipH = typeof p.crop.flipH === 'boolean' ? p.crop.flipH : base.crop.flipH;
  p.crop.flipV = typeof p.crop.flipV === 'boolean' ? p.crop.flipV : base.crop.flipV;
  p.crop.xSplit = sanitizeXSplit(p.crop.xSplit);
  if (!p.crop.xSplit && p.crop.aspectRatio === 'x') p.crop.aspectRatio = 'free';
  if (p.crop.space !== 'canvas') delete p.crop.space;
  const masks: any[] = Array.isArray(input?.masks) ? input.masks : [];
  p.overlays = sanitizeOverlays(input?.overlays);
  p.masks = masks
    .filter(isRecord)
    .map((m, i) => {
      if (Array.isArray(m.components)) {
        return {
          ...m,
          amount: effectPercent(m.amount, 100),
          effect: m.effect === 'holyLight' || m.effect === 'mosaic' ? m.effect : undefined,
          effectAmount: effectPercent(m.effectAmount, 50),
          lightBrightness: m.effect === 'holyLight' || m.lightBrightness !== undefined ? effectPercent(m.lightBrightness, 100) : undefined,
          lightOpacity: m.effect === 'holyLight' || m.lightOpacity !== undefined ? effectPercent(m.lightOpacity, 100) : undefined,
          adjustments: sanitizeLocalAdjustments(m.adjustments, base),
          components: m.components.map(sanitizeComponent).filter((comp): comp is MaskComponent => comp !== null),
        } as MaskLayer;
      }
      // 旧结构：type/x1.../strokes 在蒙版本身
      if (m.type === 'linear' || m.type === 'radial' || m.type === 'brush') {
        const comp = createMaskComponent(m.type, {
          x1: m.x1, y1: m.y1, x2: m.x2, y2: m.y2,
          cx: m.cx, cy: m.cy, rx: m.rx, ry: m.ry,
          feather: m.type === 'radial' ? m.feather ?? 50 : 0,
          strokes: (Array.isArray(m.strokes) ? m.strokes : []).filter(isRecord).map((s: any) => ({ flow: 1, ...s, radius: (s.radius ?? 0.05) * 0.5 })),
        });
        const mk = createMask(comp, i + 1, m.name);
        mk.inverted = !!m.inverted;
        mk.enabled = m.enabled !== false;
        mk.adjustments = sanitizeLocalAdjustments(m.adjustments, base);
        return mk;
      }
      return null;
    })
    .filter((m): m is MaskLayer => m !== null);
  return p as DevelopParams;
}

export const X_PANEL_RATIOS: Record<Exclude<XPanelRatio, 'auto'>, number> = {
  '3:4': 3 / 4,
  '4:5': 4 / 5,
  '1:1': 1,
  '20:17': 20 / 17,
  '9:16': 9 / 16,
};

function sanitizeXSplit(v: any): XSplitSettings | undefined {
  if (!isRecord(v) || !finiteNumber(v.count)) return undefined;
  const count = Math.round(v.count);
  if (count < X_SPLIT_COUNT_RANGE[0]) return undefined;
  const ratio = v.ratio === 'auto' || Object.hasOwn(X_PANEL_RATIOS, v.ratio) ? (v.ratio as XPanelRatio) : 'auto';
  return { count: Math.min(X_SPLIT_COUNT_RANGE[1], count), ratio };
}

export { BUILTIN_PRESETS } from './builtinPresets';

/** 深拷贝蒙版并为蒙版与组件生成新 id（笔触、取样、AI 部件都会保留） */
export function duplicateMask(m: MaskLayer, name: string): MaskLayer {
  const copy: MaskLayer = JSON.parse(JSON.stringify(m));
  copy.id = uid('mask');
  copy.name = name;
  copy.components = reIdComponents(copy.components);
  return copy;
}

/** 为组件（含组合形状内的子组件）生成新 id */
function reIdComponents(list: MaskComponent[]): MaskComponent[] {
  return list.map((c) => ({ ...c, id: uid('comp'), ...(c.children ? { children: reIdComponents(c.children) } : {}) }));
}

export type MaskShapeOp = 'union' | 'intersect' | 'subtract';

/** 把蒙版的形状变成一个组件。单个组件时直接展开（保留可编辑的控制点），否则包成组合形状 */
function maskAsComponent(m: MaskLayer, mode: MaskComponent['mode']): MaskComponent {
  const comps: MaskComponent[] = reIdComponents(JSON.parse(JSON.stringify(m.components)));
  if (comps.length === 1) {
    const c = comps[0];
    return { ...c, mode, inverted: c.inverted !== m.inverted };
  }
  return createMaskComponent('group', { id: uid('comp'), mode, inverted: m.inverted, groupName: m.name, children: comps });
}

/**
 * 只合成两个蒙版的形状，生成新蒙版（参数为默认值）。
 * 并集 = max(A, B)，交集 = A·B，差集 = A·(1 − B)；与组件的 添加 / 交集 / 减去 相同。
 */
export function combineMaskShapes(a: MaskLayer, b: MaskLayer, op: MaskShapeOp, name: string): MaskLayer {
  const first = maskAsComponent(a, 'add');
  const second = maskAsComponent(b, op === 'union' ? 'add' : op === 'intersect' ? 'intersect' : 'subtract');
  return {
    id: uid('mask'),
    name,
    enabled: true,
    inverted: false,
    amount: 100,
    components: [first, second],
    adjustments: createDefaultLocalAdjustments(),
  };
}

export function copyMaskSettings(m: MaskLayer): MaskSettingsClip {
  return JSON.parse(
    JSON.stringify({
      sourceName: m.name,
      adjustments: m.adjustments,
      amount: m.amount ?? 100,
      effect: m.effect,
      effectAmount: m.effectAmount,
      lightBrightness: m.lightBrightness,
      lightOpacity: m.lightOpacity,
    })
  );
}

export function pasteMaskSettings(m: MaskLayer, clip: MaskSettingsClip): MaskLayer {
  const c: MaskSettingsClip = JSON.parse(JSON.stringify(clip));
  return {
    ...m,
    adjustments: { ...createDefaultLocalAdjustments(), ...c.adjustments },
    amount: c.amount,
    effect: c.effect,
    effectAmount: c.effectAmount ?? m.effectAmount,
    lightBrightness: c.lightBrightness,
    lightOpacity: c.lightOpacity,
  };
}

/** 内置预设的本地化名称 / 说明（自定义预设原样显示） */
export function presetName(p: PresetItem): string {
  if (p.category === 'lut') return p.name;
  const k = `preset.${p.id}.name`;
  return hasKey(k) ? t(k) : p.name;
}
export function presetDesc(p: PresetItem): string {
  if (p.category === 'lut' && p.params.lut) return t('lut.presetDesc', { size: p.params.lut.size });
  const k = `preset.${p.id}.desc`;
  return hasKey(k) ? t(k) : p.description;
}
