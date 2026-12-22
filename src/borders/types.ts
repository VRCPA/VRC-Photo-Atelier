/**
 * 纪念边框。照片外扩展画布的边框，与 src/engine/frames（画内叠加）无关。
 * 所有布局坐标单位 = 照片像素；导出时由 render.ts 统一缩放。
 */
import type { DictKey } from '../i18n';

export type BorderStyleId =
  | 'minimal' | 'cameraBar' | 'vrcPrint' | 'classic' | 'glass' | 'vrcCard'
  | 'cute' | 'passport' | 'post' | 'square' | 'moments';
export type BorderCategory = 'print' | 'modern' | 'memory' | 'social';

/** 可自动填写的元数据。值都是已经格式化好的显示文本 */
export type BorderMetaKey =
  | 'world' | 'author' | 'date' | 'time' | 'datetime'
  | 'camera' | 'lens' | 'focal' | 'aperture' | 'shutter' | 'iso' | 'exposure'
  | 'players' | 'playerCount' | 'region' | 'resolution' | 'fileName';
export type BorderMetaValues = Partial<Record<BorderMetaKey, string>>;

export type DateFormat = 'dot' | 'dash' | 'slash' | 'cjk';
export type CanvasRatio = 'auto' | '1:1' | '4:5' | '3:4' | '9:16' | '16:9';
export type AspectClass = 'ultraTall' | 'portrait' | 'square' | 'landscape' | 'ultraWide';
export type StampShape = 'circle' | 'oval' | 'hex';
export type StampAnchor = 'tl' | 'tr' | 'bl' | 'br';

export interface Rect { x: number; y: number; w: number; h: number }

export interface BorderSlotSchema {
  /** /^[a-zA-Z0-9]{1,24}$/ */
  id: string;
  labelKey: DictKey;
  /** 例：'{world}'、'{camera|world}'、'{exposure|datetime}' */
  defaultTemplate: string;
  multiline?: boolean;
  /** 默认 120；multiline 默认 500 */
  maxLength?: number;
  defaultHidden?: boolean;
}

export type BorderOptionSchema =
  | { kind: 'color'; id: string; labelKey: DictKey; default: string; swatches: readonly string[] }
  | { kind: 'toggle'; id: string; labelKey: DictKey; default: boolean }
  | { kind: 'choice'; id: string; labelKey: DictKey; default: string; choices: readonly { id: string; labelKey: DictKey }[] }
  | { kind: 'range'; id: string; labelKey: DictKey; default: number; min: number; max: number; step: number; unit?: string };
export type BorderOptionValue = string | number | boolean;

export interface MeasureFn {
  /** 按给定字体与最大宽度折行；超出 maxLines 时最后一行以 … 结尾 */
  wrap(text: string, font: string, maxWidth: number, maxLines: number): string[];
  width(text: string, font: string): number;
}

export interface LayoutParams {
  /** 照片像素尺寸（已修图、已裁剪后的输出尺寸） */
  photoW: number; photoH: number;
  u: number;
  aspect: AspectClass;
  /** 已解析的文字；'' = 隐藏 */
  texts: Readonly<Record<string, string>>;
  hiddenSlots?: Readonly<Record<string, boolean>>;
  options: Readonly<Record<string, BorderOptionValue>>;
  measure: MeasureFn;
}

/**
 * 样式布局结果，坐标单位 = 照片像素。
 * boxes 中以 '_' 开头的是容器（如卡片底板），不参与「不重叠」检查。
 */
export interface BorderLayout {
  width: number; height: number;
  /** 宽高必须等于 photoW/photoH，x/y 必须为整数 */
  photo: Rect;
  boxes: Record<string, Rect>;
  photoRadius: number;
  stampAnchorRect: Rect;
  /** 纪念章混合方式参考：边框整体是浅色还是深色（默认 light） */
  tone?: 'light' | 'dark';
}

export interface DrawContext {
  /** 已经过 applyCanvasRatio 平移后的布局 */
  layout: BorderLayout;
  /** 整个画布（含比例补边） */
  canvas: Rect;
  photo: CanvasImageSource; photoW: number; photoH: number;
  texts: Readonly<Record<string, string>>;
  hiddenSlots?: Readonly<Record<string, boolean>>;
  options: Readonly<Record<string, BorderOptionValue>>;
  meta: BorderMetaValues;
  u: number;
  /** 由照片 id 哈希得到；装饰随机必须用它 */
  seed: number;
  quality: 'preview' | 'export';
  measure: MeasureFn;
}

export interface BorderStyleDef {
  id: BorderStyleId;
  category: BorderCategory;
  labelKey: DictKey;
  descKey: DictKey;
  slots: readonly BorderSlotSchema[];
  options: readonly BorderOptionSchema[];
  stamp: { defaultEnabled: boolean; defaultAnchor: StampAnchor };
  /** 需要预加载的字体（CSS font 简写） */
  fonts: readonly string[];
  /** 纯函数，不得访问 DOM / canvas */
  layout(p: LayoutParams): BorderLayout;
  /** 必须先铺满 d.canvas 背景，再画照片与文字 */
  draw(ctx: CanvasRenderingContext2D, d: DrawContext): void;
}

export interface BorderStyleState {
  /** 只存与默认不同的部分 */
  slots: Record<string, { template?: string; hidden?: boolean }>;
  options: Record<string, BorderOptionValue>;
}

export interface StampState {
  /** null = 跟随样式默认 */
  enabled: boolean | null;
  shape: StampShape;
  /** null = 跟随样式默认 */
  anchor: StampAnchor | null;
  /** 50..160 (%) */
  size: number;
  color: string;
  /** -30..30 (deg) */
  rotation: number;
  ringTemplate: string;
  centerTemplate: string;
}

export interface BorderDraft {
  version: 1;
  styleId: BorderStyleId;
  photoId: string | null;
  ratio: CanvasRatio;
  dateFormat: DateFormat;
  perStyle: Partial<Record<BorderStyleId, BorderStyleState>>;
  stamp: StampState;
}

export interface BorderRenderRequest {
  style: BorderStyleDef;
  /** photo 的实际像素可以小于 photoW/H（预览），布局永远按 photoW/H */
  photo: CanvasImageSource; photoW: number; photoH: number;
  photoId: string;
  meta: BorderMetaValues;
  state: BorderStyleState;
  ratio: CanvasRatio;
  stamp: StampState;
  /** 输出长边像素；省略 = 原始尺寸（scale 1） */
  longEdge?: number;
  quality: 'preview' | 'export';
}

export interface BorderRenderResult {
  canvas: HTMLCanvasElement;
  width: number; height: number;
  /** 因超出尺寸上限被自动缩小 */
  clamped: boolean;
}

/** 纪念章绘制输入（drawer 经 registerStampDrawer 注入 render.ts） */
export interface StampRenderInput {
  anchorRect: Rect;
  canvas: Rect;
  anchor: StampAnchor;
  shape: StampShape;
  size: number;
  color: string;
  rotation: number;
  ring: string;
  center: string;
  u: number;
  seed: number;
  tone: 'light' | 'dark';
}
export type StampDrawer = (ctx: CanvasRenderingContext2D, input: StampRenderInput) => void;
