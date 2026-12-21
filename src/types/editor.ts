import type { LutAssetPayload } from '../lut/types';

/** Top-level application modules; feature editors own their local tools and history. */
export type ModuleMode = 'library' | 'develop' | 'livecam' | 'more';

export type HSLColorBand =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'aqua'
  | 'blue'
  | 'purple'
  | 'magenta';

export interface HSLChannelValues {
  hue: number; // -100 to 100
  sat: number; // -100 to 100
  lum: number; // -100 to 100
}

export type HSLSettings = Record<HSLColorBand, HSLChannelValues>;

export interface CurvePoint {
  x: number; // 0 to 1
  y: number; // 0 to 1
}

export interface ToneCurveSettings {
  parametricHighlights: number; // -100 to 100
  parametricLights: number; // -100 to 100
  parametricDarks: number; // -100 to 100
  parametricShadows: number; // -100 to 100
  /** 参数曲线的三个分区点 (0..1)，默认 0.25 / 0.5 / 0.75 */
  splitShadows?: number;
  splitMidtones?: number;
  splitHighlights?: number;
  rgb: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

export interface ColorWheelState {
  hue: number; // 0 to 360
  sat: number; // 0 to 100
  lum: number; // -100 to 100
}

export interface ColorGradingSettings {
  shadows: ColorWheelState;
  midtones: ColorWheelState;
  highlights: ColorWheelState;
  global?: ColorWheelState;
  blending: number; // 0 to 100
  balance: number; // -100 to 100
}

/** 局部调整（所有值都是叠加在全局参数上的增量） */
export interface LocalAdjustments {
  blur?: number; // 0..100 独立景深虚化
  blurFeather?: number; // 0..100 仅作用于虚化的边缘羽化
  exposure: number; // -4 to 4
  contrast: number; // -100 to 100
  highlights: number; // -100 to 100
  shadows: number; // -100 to 100
  whites: number; // -100 to 100
  blacks: number; // -100 to 100
  temp: number; // -100 to 100
  tint: number; // -100 to 100
  hue: number; // -100 to 100 (色相偏移)
  saturation: number; // -100 to 100
  texture: number; // -100 to 100
  clarity: number; // -100 to 100
  dehaze: number; // -100 to 100
  sharpness: number; // -100 to 100
  noise: number; // -100 to 100 (正值 = 降噪)
  noiseColor?: number; // 0 to 100 (局部彩色降噪)
  skinSmooth: number; // 0 to 100 (局部柔肤)
  skinUnify?: number; // 0 to 100 (局部肤色统一)
  skinWhiten?: number; // 0 to 100 (局部美白提亮)
  skinRuddy?: number; // -50 to 50 (局部红润)
  glowSoft?: number; // 0 to 100 (局部柔光)
  glowBloom?: number; // 0 to 100 (局部光晕)
  grain?: number; // 0 to 100 (局部颗粒)
  rimAmount?: number; // 0 to 100 (蒙版边缘光/轮廓光)
  rimAngle?: number; // 0 to 360 度，0 = 右，90 = 上
  rimWidth?: number; // 0 to 100
  rimFeather?: number; // 0 to 100
  rimHue?: number; // 0 to 360
  rimSat?: number; // 0 to 100
  colorHue: number; // 0..360 着色色相
  colorSat: number; // 0..100 着色饱和度 (0 = 不着色)
  vibrance?: number; // -100 to 100
  /** 蒙版独立色调曲线（未设置 = 不作用） */
  toneCurve?: ToneCurveSettings;
  /** 蒙版独立 HSL 混色器（增量叠加在全局上） */
  hsl?: HSLSettings;
  /** 蒙版独立色彩分级（增量叠加在全局上） */
  colorGrading?: ColorGradingSettings;
}

export interface BrushStroke {
  points: Array<{ x: number; y: number }>; // 原图 UV 坐标 (0..1)
  radius: number; // 相对原图长边的半径 0.005 .. 0.3
  feather: number; // 0 .. 1
  flow: number; // 0 .. 1
  erase?: boolean;
}

export type BokehShape = 'circle' | 'hexagon' | 'heart';
export type StarPoints = 4 | 6 | 8;
export const BOKEH_SHAPES: readonly BokehShape[] = ['circle', 'hexagon', 'heart'];
export const STAR_POINTS: readonly StarPoints[] = [4, 6, 8];

export type AiMaskKind =
  | 'subject'
  | 'background'
  | 'sky'
  | 'person'
  | 'faceSkin'
  | 'bodySkin'
  | 'hair'
  | 'clothes'
  | 'eyebrows'
  | 'sclera'
  | 'iris'
  | 'lips'
  | 'teeth'
  | 'vegetation'
  | 'water'
  | 'mountain'
  | 'architecture'
  | 'ground';

export type MaskComponentType =
  | 'linear'
  | 'radial'
  | 'brush'
  | 'ai'
  | 'colorRange'
  | 'lumRange'
  /** 组合形状：内嵌另一个蒙版的全部组件（由蒙版并集 / 交集 / 差集生成） */
  | 'group';

export type MaskCombineMode = 'add' | 'subtract' | 'intersect';

export interface MaskComponent {
  id: string;
  type: MaskComponentType;
  mode: MaskCombineMode;
  inverted: boolean;
  /** 0..100 */
  feather: number;
  // linear (原图 UV)
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  // radial (原图 UV，rx/ry 为相对宽/高的半径)
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number; // 度
  // brush
  strokes: BrushStroke[];
  // ai
  aiKind?: AiMaskKind;
  // color range (取样颜色，sRGB 0..1)
  samples?: Array<{ r: number; g: number; b: number }>;
  /** 颜色/亮度范围的容差 0..100 */
  refine?: number;
  // luminance range (0..1)
  lumMin?: number;
  lumMax?: number;
  lumFeather?: number; // 0..1
  // group：子组件按自身的模式依次合成；inverted 对应来源蒙版的反相
  children?: MaskComponent[];
  /** group：来源蒙版的名称 */
  groupName?: string;
}

export interface MaskLayer {
  id: string;
  name: string;
  enabled: boolean;
  inverted: boolean;
  /** 整体蒙版强度 0..100 */
  amount: number;
  components: MaskComponent[];
  adjustments: LocalAdjustments;
  /** 遮挡效果：光修正（圣光）/ 马赛克 */
  effect?: MaskEffect;
  /** 0..100：光晕范围 / 格子大小 */
  effectAmount?: number;
  /** 圣光亮度 0..100，默认 100 */
  lightBrightness?: number;
  /** 圣光不透明度 0..100，默认 100 */
  lightOpacity?: number;
}

export type MaskEffect = 'holyLight' | 'mosaic';

/** 复制的蒙版参数（不含形状 / 组件、反相、名称） */
export interface MaskSettingsClip {
  sourceName: string;
  adjustments: LocalAdjustments;
  amount: number;
  effect?: MaskEffect;
  effectAmount?: number;
  lightBrightness?: number;
  lightOpacity?: number;
}

/** X 多图分割：每张图的比例。auto = 保持裁剪框高度，只按宽度等分 */
export type XPanelRatio = 'auto' | '3:4' | '4:5' | '1:1' | '20:17' | '9:16';

export interface XSplitSettings {
  count: number; // 2..20
  ratio: XPanelRatio;
}

export interface CropSettings {
  aspectRatio: 'original' | 'free' | '1:1' | '4:3' | '3:2' | '16:9' | '4:5' | '9:16' | 'x';
  /** 按 X 多图轮播横向等分（导出为多张图片） */
  xSplit?: XSplitSettings;
  rotate90: 0 | 90 | 180 | 270;
  straighten: number; // -45 to 45 degrees
  flipH: boolean;
  flipV: boolean;
  x: number; // 0 to 1
  y: number; // 0 to 1
  w: number; // 0 to 1
  h: number; // 0 to 1
  /** 'canvas' 表示 x/y/w/h 直接处于旋转画布 UV 空间（u_kStraight = 1）；缺省为旧版 straightenScale 空间以向后兼容。 */
  space?: 'canvas';
}

export interface LutRef {
  id: string;     // 'lut-' + 16 位小写十六进制（规范化 u16 数据的 SHA-256 前 8 字节）
  name: string;   // 显示名：TITLE，没有 TITLE 时用文件名去掉扩展名
  size: number;   // 3D 边长 N
}

export interface DevelopParams {
  /** Bottom to top; normalized to the cropped output. Embedded PNGs travel with .vrcpa files. */
  overlays?: OverlayLayer[];
  // White Balance
  temp: number; // -100 to 100
  tint: number; // -100 to 100

  // Basic Tone
  exposure: number; // -5.0 to 5.0
  contrast: number; // -100 to 100
  highlights: number; // -100 to 100
  shadows: number; // -100 to 100
  whites: number; // -100 to 100
  blacks: number; // -100 to 100

  // Presence
  texture: number; // -100 to 100
  clarity: number; // -100 to 100
  dehaze: number; // -100 to 100
  vibrance: number; // -100 to 100
  saturation: number; // -100 to 100

  // Tone Curve
  toneCurve: ToneCurveSettings;

  // 8-channel HSL
  hsl: HSLSettings;

  // 3-Way Color Grading
  colorGrading: ColorGradingSettings;

  // AI Portrait
  skinSmooth: number; // 0 to 100
  skinUnify: number; // 0 to 100
  skinWhiten: number; // 0 to 100
  skinRuddy: number; // -50 to 50
  faceSlim: number; // 0 to 100
  eyeBrighten: number; // 0 to 100
  teethWhiten: number; // 0 to 100

  // Detail & Denoise
  sharpenAmount: number; // 0 to 150
  sharpenRadius: number; // 0.5 to 3.0
  sharpenDetail: number; // 0 to 100
  sharpenMasking: number; // 0 to 100
  noiseLuminance: number; // 0 to 100
  noiseLumDetail: number; // 0 to 100
  noiseColor: number; // 0 to 100

  // Effects & Optics
  vignetteAmount: number; // -100 to 100
  vignetteMidpoint: number; // 0 to 100
  vignetteRoundness: number; // -100 to 100
  vignetteFeather: number; // 0 to 100
  vignetteHighlights: number; // 0 to 100
  grainAmount: number; // 0 to 100
  grainSize: number; // 0 to 100
  grainRoughness: number; // 0 to 100
  lensDistortion: number; // -100 to 100
  lensVignette: number; // -100 to 100 (镜头暗角校正)
  chromaticAberration: number; // -100 to 100 (横向色差校正)

  // 背景虚化与光晕（SNS 常用效果）
  bgBlur: number; // 0..100 基于 AI 主体蒙版的背景虚化
  glowSoft: number; // 0..100 柔光（整体漫射）
  glowBloom: number; // 0..100 光晕（高光溢出）
  glowSize: number; // 0..100 光晕半径

  // 光影特效
  lightX: number; // -0.5..1.5 光源位置（输出画面 UV，可在画外）
  lightY: number; // -0.5..1.5
  flareAmount: number; // 0..100 彩色眩光
  flareRainbow: number; // 0..100
  flareGhosts: number; // 0..100
  flareSize: number; // 0..100
  flareDust: number; // 0..100
  leakAmount: number; // 0..100 漏光
  leakHue: number; // 0..360
  raysAmount: number; // 0..100 体积光
  raysLength: number; // 0..100
  raysThreshold: number; // 0..100
  starAmount: number; // 0..100 星芒
  starPoints: StarPoints; // 4 | 6 | 8
  starLength: number; // 0..100
  starAngle: number; // 0..180 度
  starRainbow: number; // 0..100
  streakAmount: number; // 0..100 横向拉丝
  streakLength: number; // 0..100
  streakHue: number; // 0..360
  glintThreshold: number; // 0..100 星芒与拉丝共用
  bokehShape: BokehShape; // 背景虚化的高光光斑形状
  bokehHighlights: number; // 0..100
  rimAmount: number; // 0..100 轮廓光
  rimAngle: number; // 0..360 度，0 = 右，90 = 上
  rimWidth: number; // 0..100
  rimFeather: number; // 0..100
  rimHue: number; // 0..360
  rimSat: number; // 0..100

  // 画质修复
  antialias: number; // 0..100 边缘抗锯齿
  deband: number; // 0..100 色带消除

  // Crop & Transform
  crop: CropSettings;

  // Local Masks
  masks: MaskLayer[];

  // Preset / LUT
  activePresetId: string | null;
  presetIntensity: number; // 0 to 100
  lut?: LutRef | null;
}

export type FrameCategory = 'camera' | 'glass' | 'portrait' | 'night';

export type FrameStyle =
  | 'mirrorless'
  | 'phonePro'
  | 'phoneVideo'
  | 'cinema'
  | 'rangefinder'
  | 'camcorder'
  | 'actionCam'
  | 'actionTelemetry'
  | 'action360'
  | 'pocketGimbal'
  | 'fpvDrone'
  | 'dashBodyCam'
  | 'mediumFormat'
  | 'slrOptical'
  | 'film35mm'
  | 'streetCompact'
  | 'digicamY2K'
  | 'broadcastLive'
  | 'glassCard'
  | 'frostedPolaroid'
  | 'frostedGallery'
  | 'frostedCinemaCard'
  | 'frostedSlide'
  | 'glassSplitDock'
  | 'simple'
  | 'kawaii'
  | 'scrapbook'
  | 'sakura'
  | 'neon'
  | 'hud'
  | 'stage';

export type FrameMetaField =
  | 'world'
  | 'date'
  | 'time'
  | 'datetime'
  | 'author'
  | 'camera'
  | 'lens'
  | 'shutter'
  | 'aperture'
  | 'iso';

export interface FrameFieldState {
  enabled?: boolean;
  text?: string;
}

export interface FrameConfig {
  /** Per-slot visibility and custom/metadata text overrides. */
  fields?: Record<string, FrameFieldState>;
  /** Toggle movable focus box / reticle on supported camera frames. */
  showFocus?: boolean;
  /** Focus box center in normalized layer coordinates (0..1). */
  focusX?: number;
  focusY?: number;
  /** Border frost / HUD glass opacity (0..100). */
  glassOpacity?: number;
  /** Per-frame visual module toggles (e.g. compass, sparkline, grid, brackets). */
  toggles?: Record<string, boolean>;
  /** Per-frame numeric visual controls (e.g. heading, gauge scale, G-force angle, battery). */
  params?: Record<string, number>;
}

export interface OverlayLayer {
  frameStyle?: FrameStyle;
  frameConfig?: FrameConfig;
  id: string;
  name: string;
  kind: 'image' | 'text' | 'bubble' | 'burst' | 'surprise' | 'anger' | 'frame';
  visible: boolean;
  locked: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  behindMaskId: string | null;
  src?: string;
  text: string;
  fontFamily: string;
  /** Font size as a percentage of output short edge. */
  fontSize: number;
  bold: boolean;
  vertical: boolean;
  align: 'left' | 'center' | 'right';
  color: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
}

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: string;
  params: DevelopParams;
}

export interface SnapshotItem {
  id: string;
  name: string;
  timestamp: string;
  params: DevelopParams;
}

export type FlagStatus = 'none' | 'picked' | 'rejected';
export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';

/** 用户自定义标签（名称与颜色存在软件设置里，照片只记 id） */
export interface TagDef {
  id: string;
  name: string;
  color: string;
}

/** 原图归一化坐标（未裁剪、未旋转、未翻转的原图，0..1） */
export interface AiPrivacyRect { x: number; y: number; w: number; h: number }
export type PhotoAiPrivacyMode = 'auto' | 'manual' | 'blocked';
export interface PhotoAiPrivacy {
  rects: AiPrivacyRect[];   // 最多 32 个，每个 w、h ≥ 0.005
  block: boolean;           // true：此照片永远不以图像形式发给 AI
  mode?: Exclude<PhotoAiPrivacyMode, 'blocked'>; // 缺省时沿用全局设置
}

export interface PhotoItem {
  id: string;
  name: string;
  url: string;
  width: number;
  height: number;
  meta: {
    camera: string;
    lens: string;
    iso: number;
    shutter: string;
    aperture: string;
    focalLength: string;
    format: string;
  };
  rating: number; // 0 to 5
  flag: FlagStatus;
  colorLabel: ColorLabel;
  /** 自定义标签（TagDef.id） */
  tags?: string[];
  /** 从保存文件里带出来的标签定义（设置里丢失时用来恢复） */
  tagDefs?: TagDef[];
  params: DevelopParams;
  history: HistoryEntry[];
  historyIndex: number;
  snapshots: SnapshotItem[];
  /** 工作目录内的相对路径（桌面版） */
  relPath?: string;
  /** 缩略图地址 */
  thumbUrl?: string;
  /** 最近一次保存时所在的历史记录 id；与当前历史 id 不同即为“未保存” */
  savedHistoryId?: string | null;
  /** 星级/旗标/色标/快照在保存后被修改 */
  metaDirty?: boolean;
  /** 参数已改动但尚未写入历史记录（如拖动滑块中） */
  pendingEdit?: boolean;
  fileSize?: number;
  mtime?: number;
  /** VRChat 截图内嵌的元数据（世界、拍摄者、时间等） */
  vrc?: VrcMeta | null;
  metaStatus: MetaStatus;
  sidecarState: 'none' | 'summary' | 'full';
  /** Saved edits reported by the summary, before full history is restored. */
  savedEdits?: boolean;
  /** 手动 AI 隐私遮挡设置（存在 .vrcpa 中，不进软件设置） */
  aiPrivacy?: PhotoAiPrivacy;
}

export type MetaStatus = 'pending' | 'ready' | 'error';

export interface SidecarSummary {
  rating: number;
  flag: PhotoItem['flag'];
  colorLabel: PhotoItem['colorLabel'];
  tags: string[];
  tagDefs: TagDef[];
  hasEdits: boolean;
  width?: number;
  height?: number;
}

export interface PhotoMetaPatch {
  rel: string;
  size: number;
  mtime: number;
  status: MetaStatus;
  width?: number;
  height?: number;
  vrc: VrcMeta | null;
  sidecar: SidecarSummary | null;
  error?: string;
}

/** VRChat / VRCX 写入 PNG 的元数据 */
export interface VrcMeta {
  author?: string;
  authorId?: string;
  world?: string;
  worldId?: string;
  /** ISO 8601 */
  takenAt?: string;
  /** 实例区域（来自 VRCX），如 jp / us */
  region?: string;
  /** 同实例玩家（来自 VRCX） */
  players?: string[];
  sources: Array<'vrchat' | 'vrcx' | 'filename'>;
}

/** 照片旁的保存文件（<文件名>.vrcpa，JSON） */
export interface SidecarFile {
  /** Deduplicated PNG data shared by current edits, history and snapshots. */
  overlayAssets?: Record<string, string>;
  lutAssets?: Record<string, LutAssetPayload>;
  app: string;
  version: 1;
  file: string;
  savedAt: string;
  width: number;
  height: number;
  rating: number;
  flag: FlagStatus;
  colorLabel: ColorLabel;
  tags?: string[];
  /** 照片上使用到的标签定义（随照片保存，换电脑也能恢复） */
  tagDefs?: TagDef[];
  /** 仅在 rects 非空或 block 为 true 时写入 */
  aiPrivacy?: PhotoAiPrivacy;
  params: DevelopParams;
  history: HistoryEntry[];
  historyIndex: number;
  snapshots: SnapshotItem[];
}

/** Discovery only reads directory listings and file attributes. */
export interface WorkspaceEntry {
  rel: string;
  name: string;
  size: number;
  mtime: number;
  hasSidecar: boolean;
  /** Legacy bridges may still supply complete metadata. */
  sidecar?: unknown | null;
  /** PNG 文本块（关键字 → 文本），用于读取 VRChat 元数据 */
  pngText?: Record<string, string> | null;
}

export interface PresetItem {
  id: string;
  name: string;
  category: 'vrchat' | 'portrait' | 'film' | 'cinematic' | 'filmsim' | 'landscape' | 'bw' | 'custom' | 'lut';
  categoryLabel: string;
  badge?: string;
  description: string;
  params: Partial<DevelopParams>;
}
