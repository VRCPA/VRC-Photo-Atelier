import { localBlurValue } from '../engine/maskBlur';
import { sanitizeOverlays } from '../engine/overlays';
import {
  AiMaskKind,
  DevelopParams,
  HSLColorBand,
  HSLSettings,
  LocalAdjustments,
  MaskComponent,
  MaskComponentType,
  MaskLayer,
  MaskSettingsClip,
  PresetItem,
  XPanelRatio,
  XSplitSettings,
} from '../types/editor';

import { t, hasKey, DictKey } from '../i18n';
export const HSL_BANDS: Array<{
  key: HSLColorBand;
  short: string;
  color: string;
  hueCenter: number;
}> = [
  { key: 'red', short: 'R', color: '#ff4d4f', hueCenter: 0 },
  { key: 'orange', short: 'O', color: '#ff8c38', hueCenter: 30 },
  { key: 'yellow', short: 'Y', color: '#fadb14', hueCenter: 60 },
  { key: 'green', short: 'G', color: '#52c41a', hueCenter: 120 },
  { key: 'aqua', short: 'A', color: '#13c2c2', hueCenter: 180 },
  { key: 'blue', short: 'B', color: '#1677ff', hueCenter: 240 },
  { key: 'purple', short: 'P', color: '#9254de', hueCenter: 270 },
  { key: 'magenta', short: 'M', color: '#eb2f96', hueCenter: 300 },
];

export function createDefaultHSL(): HSLSettings {
  return {
    red: { hue: 0, sat: 0, lum: 0 },
    orange: { hue: 0, sat: 0, lum: 0 },
    yellow: { hue: 0, sat: 0, lum: 0 },
    green: { hue: 0, sat: 0, lum: 0 },
    aqua: { hue: 0, sat: 0, lum: 0 },
    blue: { hue: 0, sat: 0, lum: 0 },
    purple: { hue: 0, sat: 0, lum: 0 },
    magenta: { hue: 0, sat: 0, lum: 0 },
  };
}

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
  };
}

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
    blur: 0,
    blurFeather: 0,
    skinSmooth: 0,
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

function sanitizeComponent(c: any): MaskComponent {
  const out: MaskComponent = { ...createMaskComponent(c.type), ...c };
  if (out.type === 'group') out.children = Array.isArray(c.children) ? c.children.map(sanitizeComponent) : [];
  else delete out.children;
  return out;
}

/** 兼容旧版本数据（旧蒙版结构 / 缺失的新参数） */
export function sanitizeParams(input: any): DevelopParams {
  const base = createDefaultParams();
  const p: any = { ...base, ...(input || {}) };
  p.toneCurve = { ...base.toneCurve, ...(input?.toneCurve || {}) };
  p.hsl = { ...base.hsl, ...(input?.hsl || {}) };
  p.colorGrading = { ...base.colorGrading, ...(input?.colorGrading || {}) };
  if (!p.colorGrading.global) p.colorGrading.global = { hue: 0, sat: 0, lum: 0 };
  p.crop = { ...base.crop, ...(input?.crop || {}) };
  p.crop.xSplit = sanitizeXSplit(p.crop.xSplit);
  if (!p.crop.xSplit && p.crop.aspectRatio === 'x') p.crop.aspectRatio = 'free';
  const masks: any[] = Array.isArray(input?.masks) ? input.masks : [];
  p.overlays = sanitizeOverlays(input?.overlays);
  p.masks = masks
    .map((m, i) => {
      if (Array.isArray(m.components)) {
        return {
          ...m,
          amount: m.amount ?? 100,
          effect: m.effect === 'holyLight' || m.effect === 'mosaic' ? m.effect : undefined,
          effectAmount: typeof m.effectAmount === 'number' ? Math.max(0, Math.min(100, m.effectAmount)) : 50,
          adjustments: { ...createDefaultLocalAdjustments(), ...(m.adjustments || {}), blur: localBlurValue(m.adjustments?.blur), blurFeather: localBlurValue(m.adjustments?.blurFeather) },
          components: m.components.map(sanitizeComponent),
        } as MaskLayer;
      }
      // 旧结构：type/x1.../strokes 在蒙版本身
      if (m.type === 'linear' || m.type === 'radial' || m.type === 'brush') {
        const comp = createMaskComponent(m.type, {
          x1: m.x1, y1: m.y1, x2: m.x2, y2: m.y2,
          cx: m.cx, cy: m.cy, rx: m.rx, ry: m.ry,
          feather: m.type === 'radial' ? m.feather ?? 50 : 0,
          strokes: (m.strokes || []).map((s: any) => ({ flow: 1, ...s, radius: (s.radius ?? 0.05) * 0.5 })),
        });
        const mk = createMask(comp, i + 1, m.name);
        mk.inverted = !!m.inverted;
        mk.enabled = m.enabled !== false;
        mk.adjustments = { ...createDefaultLocalAdjustments(), ...(m.adjustments || {}), blur: localBlurValue(m.adjustments?.blur), blurFeather: localBlurValue(m.adjustments?.blurFeather) };
        return mk;
      }
      return null;
    })
    .filter(Boolean);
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
  if (!v || typeof v !== 'object') return undefined;
  const count = Math.round(Number(v.count));
  if (!Number.isFinite(count) || count < 2) return undefined;
  const ratio = v.ratio === 'auto' || v.ratio in X_PANEL_RATIOS ? (v.ratio as XPanelRatio) : 'auto';
  return { count: Math.min(20, count), ratio };
}

export const BUILTIN_PRESETS: PresetItem[] = [
  /* -------- VRChat：适合 Avatar 与 VRChat 世界光照的预设 -------- */
  {
    id: 'vrc-clear',
    name: 'Clear Air',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: -6,
      tint: 4,
      exposure: 0.15,
      contrast: -6,
      highlights: -30,
      shadows: 24,
      whites: 10,
      blacks: 6,
      clarity: -4,
      dehaze: 8,
      vibrance: 18,
      saturation: -4,
      glowSoft: 16,
      glowSize: 45,
      hsl: { ...createDefaultHSL(), blue: { hue: -4, sat: 6, lum: 8 }, aqua: { hue: 0, sat: 8, lum: 6 } },
    },
  },
  {
    id: 'vrc-night',
    name: 'Night Glow',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: -14,
      tint: 10,
      exposure: -0.1,
      contrast: 14,
      highlights: -12,
      shadows: 10,
      blacks: -14,
      vibrance: 14,
      glowBloom: 45,
      glowSize: 60,
      vignetteAmount: -18,
      colorGrading: {
        shadows: { hue: 232, sat: 22, lum: -4 },
        midtones: { hue: 280, sat: 6, lum: 0 },
        highlights: { hue: 320, sat: 14, lum: 0 },
        global: { hue: 0, sat: 0, lum: 0 },
        blending: 60,
        balance: -6,
      },
    },
  },
  {
    id: 'vrc-airy',
    name: 'Soft Pastel',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: -4,
      tint: 6,
      exposure: 0.35,
      contrast: -18,
      highlights: -22,
      shadows: 30,
      whites: 12,
      blacks: 20,
      vibrance: 10,
      saturation: -10,
      glowSoft: 30,
      glowSize: 60,
      hsl: { ...createDefaultHSL(), red: { hue: 6, sat: -8, lum: 10 }, magenta: { hue: 0, sat: -6, lum: 10 } },
    },
  },
  {
    id: 'vrc-portrait',
    name: 'Portrait Bokeh',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      exposure: 0.1,
      contrast: 6,
      highlights: -18,
      shadows: 16,
      vibrance: 12,
      bgBlur: 55,
      glowSoft: 12,
      glowBloom: 18,
      glowSize: 50,
      vignetteAmount: -10,
    },
  },

  /* -------- VRChat 场景：按常见世界光照与配色整理 -------- */
  {
    id: 'vrc-hazy-room',
    name: 'Pale Curtain',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: -3,
      tint: 7,
      exposure: 0.3,
      contrast: -16,
      highlights: -28,
      shadows: 30,
      whites: 4,
      blacks: 24,
      texture: -6,
      clarity: -10,
      dehaze: -6,
      vibrance: -6,
      saturation: -14,
      glowSoft: 24,
      glowSize: 55,
      toneCurve: {
        parametricHighlights: -10,
        parametricLights: 6,
        parametricDarks: 12,
        parametricShadows: 20,
        rgb: [
          { x: 0, y: 0.06 },
          { x: 0.3, y: 0.31 },
          { x: 0.75, y: 0.79 },
          { x: 1, y: 0.97 },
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
          { x: 0, y: 0.05 },
          { x: 1, y: 0.97 },
        ],
      },
      hsl: {
        ...createDefaultHSL(),
        red: { hue: 0, sat: -6, lum: 8 },
        orange: { hue: 0, sat: -12, lum: 16 },
        yellow: { hue: 0, sat: -18, lum: 10 },
        blue: { hue: -6, sat: -14, lum: 14 },
        purple: { hue: 0, sat: -10, lum: 10 },
      },
      colorGrading: {
        shadows: { hue: 265, sat: 10, lum: 2 },
        midtones: { hue: 40, sat: 0, lum: 0 },
        highlights: { hue: 300, sat: 6, lum: 2 },
        global: { hue: 0, sat: 0, lum: 0 },
        blending: 55,
        balance: -4,
      },
    },
  },
  {
    id: 'vrc-garden-day',
    name: 'Garden Day',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: -2,
      tint: 2,
      exposure: 0.32,
      contrast: 2,
      highlights: -32,
      shadows: 20,
      whites: 14,
      blacks: -2,
      texture: 4,
      clarity: 4,
      dehaze: 6,
      vibrance: 16,
      saturation: 2,
      glowSoft: 14,
      glowSize: 45,
      skinSmooth: 18,
      hsl: {
        ...createDefaultHSL(),
        red: { hue: 0, sat: 6, lum: 4 },
        orange: { hue: 0, sat: -6, lum: 10 },
        green: { hue: 0, sat: 10, lum: 6 },
        aqua: { hue: 0, sat: 12, lum: 4 },
        blue: { hue: 0, sat: 14, lum: 4 },
      },
    },
  },
  {
    id: 'vrc-pale-sky',
    name: 'Pale Sky',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: -5,
      tint: 3,
      exposure: 0.38,
      contrast: -10,
      highlights: -34,
      shadows: 24,
      whites: 8,
      blacks: 12,
      clarity: -6,
      dehaze: -4,
      vibrance: 8,
      saturation: -8,
      glowSoft: 26,
      glowSize: 55,
      hsl: {
        ...createDefaultHSL(),
        orange: { hue: 0, sat: 8, lum: 8 },
        yellow: { hue: 0, sat: 8, lum: 6 },
        aqua: { hue: 0, sat: -10, lum: 12 },
        blue: { hue: -4, sat: -16, lum: 20 },
      },
      colorGrading: {
        shadows: { hue: 220, sat: 0, lum: 0 },
        midtones: { hue: 40, sat: 0, lum: 0 },
        highlights: { hue: 210, sat: 8, lum: 4 },
        global: { hue: 0, sat: 0, lum: 0 },
        blending: 50,
        balance: 0,
      },
    },
  },
  {
    id: 'vrc-daylight-room',
    name: 'Daylight Room',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: 3,
      tint: -2,
      exposure: 0.1,
      contrast: 6,
      highlights: -18,
      shadows: 14,
      whites: 6,
      blacks: -2,
      texture: 4,
      clarity: 6,
      vibrance: 10,
      skinSmooth: 22,
      hsl: {
        ...createDefaultHSL(),
        orange: { hue: 0, sat: -4, lum: 6 },
        blue: { hue: 0, sat: 6, lum: 0 },
      },
    },
  },
  {
    id: 'vrc-afternoon-sun',
    name: 'Afternoon Sun',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: 14,
      tint: 3,
      exposure: 0.12,
      contrast: 8,
      highlights: -40,
      shadows: 22,
      whites: -8,
      blacks: 14,
      texture: -4,
      clarity: -4,
      dehaze: -6,
      vibrance: 8,
      saturation: -4,
      glowSoft: 30,
      glowSize: 62,
      grainAmount: 6,
      toneCurve: {
        parametricHighlights: -8,
        parametricLights: 6,
        parametricDarks: 8,
        parametricShadows: 14,
        rgb: [
          { x: 0, y: 0.03 },
          { x: 0.25, y: 0.26 },
          { x: 0.75, y: 0.81 },
          { x: 1, y: 0.98 },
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
      hsl: {
        ...createDefaultHSL(),
        orange: { hue: -4, sat: 6, lum: 6 },
        yellow: { hue: 0, sat: -6, lum: 4 },
        green: { hue: -6, sat: -10, lum: 4 },
        blue: { hue: 0, sat: -12, lum: 0 },
      },
      colorGrading: {
        shadows: { hue: 150, sat: 12, lum: -2 },
        midtones: { hue: 35, sat: 10, lum: 0 },
        highlights: { hue: 44, sat: 20, lum: 0 },
        global: { hue: 0, sat: 0, lum: 0 },
        blending: 60,
        balance: 8,
      },
    },
  },
  {
    id: 'vrc-neon-night',
    name: 'Neon Pink',
    category: 'vrchat',
    categoryLabel: 'VRChat',
    badge: 'VRC',
    description: '',
    params: {
      temp: 4,
      tint: 9,
      exposure: -0.06,
      contrast: 22,
      highlights: -16,
      shadows: -8,
      whites: 4,
      blacks: -18,
      clarity: 8,
      vibrance: 18,
      saturation: 4,
      glowBloom: 32,
      glowSize: 55,
      vignetteAmount: -22,
      hsl: {
        ...createDefaultHSL(),
        red: { hue: 4, sat: 10, lum: 6 },
        magenta: { hue: 0, sat: 10, lum: 6 },
        blue: { hue: 0, sat: 6, lum: -6 },
      },
      colorGrading: {
        shadows: { hue: 228, sat: 20, lum: -6 },
        midtones: { hue: 340, sat: 8, lum: 0 },
        highlights: { hue: 335, sat: 16, lum: 0 },
        global: { hue: 0, sat: 0, lum: 0 },
        blending: 55,
        balance: -8,
      },
    },
  },
  {
    id: 'pt-cold-white',
    name: '冷白皮通透感',
    category: 'portrait',
    categoryLabel: '人像',
    badge: 'HOT',
    description: '提亮橙黄肤色明度、微降饱和度，搭配双频磨皮与眼神光增强',
    params: {
      temp: -8,
      tint: 6,
      exposure: 0.28,
      contrast: -8,
      highlights: -26,
      shadows: 32,
      whites: 14,
      blacks: 8,
      clarity: -6,
      vibrance: 14,
      saturation: -4,
      skinSmooth: 58,
      skinUnify: 50,
      skinWhiten: 48,
      skinRuddy: 12,
      eyeBrighten: 35,
      hsl: {
        ...createDefaultHSL(),
        red: { hue: 4, sat: -6, lum: 12 },
        orange: { hue: 6, sat: -18, lum: 28 },
        yellow: { hue: -8, sat: -22, lum: 18 },
      },
    },
  },
  {
    id: 'pt-cream-portrait',
    name: '奶油柔焦写真',
    category: 'portrait',
    categoryLabel: '人像',
    badge: 'SOFT',
    description: '温暖柔和的高光过渡，暗部微提灰调，适合室内与逆光人像',
    params: {
      temp: 10,
      tint: 4,
      exposure: 0.2,
      contrast: -16,
      highlights: -38,
      shadows: 42,
      whites: -10,
      blacks: 22,
      texture: -12,
      clarity: -10,
      vibrance: 10,
      skinSmooth: 65,
      skinUnify: 42,
      skinWhiten: 32,
      toneCurve: {
        parametricHighlights: -12,
        parametricLights: 8,
        parametricDarks: 10,
        parametricShadows: 18,
        rgb: [
          { x: 0, y: 0.05 },
          { x: 0.25, y: 0.27 },
          { x: 0.75, y: 0.78 },
          { x: 1, y: 0.96 },
        ],
        r: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        g: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        b: [{ x: 0, y: 0.03 }, { x: 1, y: 0.97 }],
      },
    },
  },
  {
    id: 'pt-korean-studio',
    name: '韩系画报质感',
    category: 'portrait',
    categoryLabel: '人像',
    description: '干净低饱和底色，强化五官立体度与发丝锐度，商业级棚拍利器',
    params: {
      temp: -4,
      tint: 2,
      exposure: 0.15,
      contrast: 12,
      highlights: -20,
      shadows: 18,
      whites: 18,
      blacks: -8,
      texture: 15,
      clarity: 8,
      vibrance: -8,
      saturation: -10,
      skinSmooth: 48,
      skinUnify: 60,
      skinWhiten: 36,
      faceSlim: 25,
      eyeBrighten: 40,
      teethWhiten: 35,
    },
  },
  {
    id: 'pt-hk-vintage',
    name: '复古港风胶片',
    category: 'portrait',
    categoryLabel: '人像',
    description: '浓郁暖红唇色与复古暗部绿调，搭配微弱胶片颗粒与暗角',
    params: {
      temp: 14,
      tint: -4,
      exposure: 0.05,
      contrast: 18,
      highlights: -32,
      shadows: -12,
      whites: -6,
      blacks: 14,
      clarity: 10,
      vibrance: 16,
      skinSmooth: 42,
      skinRuddy: 22,
      vignetteAmount: -28,
      grainAmount: 18,
      colorGrading: {
        shadows: { hue: 165, sat: 18, lum: -5 },
        midtones: { hue: 32, sat: 14, lum: 0 },
        highlights: { hue: 42, sat: 22, lum: 0 },
        blending: 60,
        balance: 10,
      },
    },
  },
  {
    id: 'film-classic-neg',
    name: '经典负片',
    category: 'filmsim',
    categoryLabel: '胶片模拟',
    badge: 'FILM',
    description: '硬朗反差、青绿暗部与暖洋红肤色过渡的负片色彩',
    params: {
      temp: 4,
      tint: -6,
      exposure: 0.1,
      contrast: 22,
      highlights: -28,
      shadows: -16,
      whites: 10,
      blacks: -12,
      clarity: 12,
      vibrance: 8,
      saturation: -8,
      grainAmount: 14,
      hsl: {
        ...createDefaultHSL(),
        red: { hue: 8, sat: 10, lum: -4 },
        orange: { hue: 5, sat: -8, lum: 10 },
        green: { hue: 22, sat: -32, lum: -18 },
        aqua: { hue: -12, sat: 14, lum: -8 },
        blue: { hue: -10, sat: -16, lum: -12 },
      },
      colorGrading: {
        shadows: { hue: 190, sat: 16, lum: -6 },
        midtones: { hue: 28, sat: 8, lum: 0 },
        highlights: { hue: 48, sat: 14, lum: 4 },
        blending: 55,
        balance: -8,
      },
    },
  },
  {
    id: 'film-reportage',
    name: '纪实正片',
    category: 'filmsim',
    categoryLabel: '胶片模拟',
    badge: 'FILM',
    description: '纪实杂志感色调，压暗天空与绿叶明度，呈现稳重克制的胶片叙事感',
    params: {
      temp: -2,
      tint: -4,
      exposure: 0,
      contrast: 16,
      highlights: -35,
      shadows: 12,
      whites: -12,
      blacks: -15,
      clarity: 16,
      vibrance: -12,
      saturation: -14,
      hsl: {
        ...createDefaultHSL(),
        yellow: { hue: -14, sat: -24, lum: -8 },
        green: { hue: 18, sat: -42, lum: -22 },
        blue: { hue: -14, sat: -20, lum: -20 },
      },
    },
  },
  {
    id: 'jp-hamada',
    name: '日系空气感',
    category: 'film',
    categoryLabel: '日系与胶片',
    badge: 'POP',
    description: '高明度过曝清透感，树叶偏青翠、天空偏粉青，阳光空气感拉满',
    params: {
      temp: -6,
      tint: -5,
      exposure: 0.55,
      contrast: -26,
      highlights: -42,
      shadows: 58,
      whites: 22,
      blacks: 34,
      clarity: -12,
      vibrance: 18,
      saturation: -8,
      hsl: {
        ...createDefaultHSL(),
        orange: { hue: 4, sat: -14, lum: 22 },
        yellow: { hue: 16, sat: -28, lum: 18 },
        green: { hue: 28, sat: -24, lum: 24 },
        aqua: { hue: 8, sat: 20, lum: 16 },
        blue: { hue: -18, sat: -12, lum: 22 },
      },
      toneCurve: {
        parametricHighlights: -10,
        parametricLights: 16,
        parametricDarks: 18,
        parametricShadows: 24,
        rgb: [
          { x: 0, y: 0.07 },
          { x: 0.3, y: 0.38 },
          { x: 0.75, y: 0.84 },
          { x: 1, y: 0.98 },
        ],
        r: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        g: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        b: [{ x: 0, y: 0.04 }, { x: 1, y: 1 }],
      },
    },
  },
  {
    id: 'cine-teal-orange',
    name: '青橙电影感',
    category: 'cinematic',
    categoryLabel: '电影感调色',
    badge: 'LUT',
    description: '经典冷青色暗部与暖金橙肤色高光强烈冷暖对比，瞬间提升大片质感',
    params: {
      temp: -4,
      tint: 0,
      exposure: 0.05,
      contrast: 24,
      highlights: -30,
      shadows: 16,
      whites: 12,
      blacks: -18,
      clarity: 18,
      dehaze: 14,
      vibrance: 16,
      vignetteAmount: -22,
      hsl: {
        ...createDefaultHSL(),
        orange: { hue: -4, sat: 24, lum: 10 },
        yellow: { hue: -28, sat: -18, lum: 4 },
        green: { hue: -35, sat: -55, lum: -15 },
        aqua: { hue: 12, sat: 30, lum: -6 },
        blue: { hue: -18, sat: 26, lum: -16 },
      },
      colorGrading: {
        shadows: { hue: 202, sat: 34, lum: -8 },
        midtones: { hue: 34, sat: 12, lum: 0 },
        highlights: { hue: 38, sat: 28, lum: 4 },
        blending: 65,
        balance: 5,
      },
    },
  },
  {
    id: 'land-golden-hour',
    name: '落日熔金 · 黄金时刻',
    category: 'landscape',
    categoryLabel: '风光与建筑',
    description: '强化晚霞紫金渐变与暗部细节，去朦胧通透度大幅提升',
    params: {
      temp: 22,
      tint: 14,
      exposure: 0.12,
      contrast: 16,
      highlights: -48,
      shadows: 46,
      whites: 20,
      blacks: -10,
      texture: 18,
      clarity: 22,
      dehaze: 24,
      vibrance: 32,
      saturation: 10,
      colorGrading: {
        shadows: { hue: 265, sat: 18, lum: -4 },
        midtones: { hue: 28, sat: 22, lum: 4 },
        highlights: { hue: 42, sat: 35, lum: 6 },
        blending: 60,
        balance: 15,
      },
    },
  },
  {
    id: 'bw-silver',
    name: '银盐黑白',
    category: 'bw',
    categoryLabel: '黑白银盐',
    badge: 'B&W',
    description: '高阶银盐质感：深邃黑位、绵密高光灰阶与细腻光学银盐颗粒',
    params: {
      temp: 0,
      tint: 0,
      exposure: 0.1,
      contrast: 32,
      highlights: -24,
      shadows: -14,
      whites: 24,
      blacks: -22,
      texture: 24,
      clarity: 28,
      dehaze: 12,
      vibrance: -100,
      saturation: -100,
      vignetteAmount: -30,
      grainAmount: 26,
      grainSize: 32,
      toneCurve: {
        parametricHighlights: 12,
        parametricLights: 14,
        parametricDarks: -16,
        parametricShadows: -10,
        rgb: [
          { x: 0, y: 0.02 },
          { x: 0.22, y: 0.16 },
          { x: 0.78, y: 0.85 },
          { x: 1, y: 0.99 },
        ],
        r: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        g: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        b: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      },
    },
  },
];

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
  };
}

/** 内置预设的本地化名称 / 说明（自定义预设原样显示） */
export function presetName(p: PresetItem): string {
  const k = `preset.${p.id}.name`;
  return hasKey(k) ? t(k) : p.name;
}
export function presetDesc(p: PresetItem): string {
  const k = `preset.${p.id}.desc`;
  return hasKey(k) ? t(k) : p.description;
}
