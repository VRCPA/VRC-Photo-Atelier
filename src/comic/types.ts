/** Comic document contract. All geometry uses design page pixels, never screen pixels. */
export type Vec2 = { x: number; y: number };
export type PanelSide = 'top' | 'right' | 'bottom' | 'left';
/** 所有坐标均为「页面像素」，原点左上，范围 [0, page.width] × [0, page.height] */

export interface ComicPage {
  width: number;            // 设计分辨率，如 1800
  height: number;           // 如 2546（≈A 系列比例）；四格常用竖长条
  background: string;       // 纸张色，默认 '#ffffff'
  margin: number;           // 页边距
  gutter: number;           // 分格间隙
  border: { width: number; color: string };   // 分格描边
}

/** 递归二分树：每次用一条（可倾斜的）直线把凸多边形切成两半，保证分格永远是凸多边形且完全铺满 */
export type SplitNode =
  | { kind: 'leaf'; panelId: string }
  | {
      kind: 'split';
      dir: 'h' | 'v';       // h：横切（上下两块）；v：竖切（左右两块）
      ratio: number;        // 0..1，切线中点位置
      tilt: number;         // -0.5..0.5，切线两端相对偏移（占该方向尺寸的比例），0 为水平/垂直
      children: [SplitNode, SplitNode];
    };

export interface PanelImage {
  photoId: string | null;   // 来自图库时的 PhotoItem.id；本地上传为 null
  src: string;              // 图库 URL、上传图片键或工作目录文件引用键
  fileName?: string;         // 不含路径的文件名，用于导出仅引用的项目
  naturalWidth: number;
  naturalHeight: number;
  scale: number;            // 1 = 正好 cover 该分格外接矩形
  offset: Vec2;             // 图像中心相对分格外接矩形中心的偏移（页面像素）
  rotation: number;         // 弧度
  flipX: boolean;
}

export type PanelImageSize = Pick<PanelImage, 'naturalWidth' | 'naturalHeight'>;

export interface ComicPanel {
  id: string;
  image: PanelImage | null;
  fill: string;             // 无图时底色
}

export type BubbleShape = 'oval' | 'shout' | 'thought' | 'box' | 'wavy' | 'flash';
export type ComicFont = 'gothic' | 'mincho' | 'rounded' | 'heavy';

export interface TextStyle {
  font: ComicFont;
  /** Installed system family. Empty or absent keeps the preset stack in `font`. */
  family?: string;
  size: number;             // 页面像素
  color: string;
  vertical: boolean;        // 竖排
  lineHeight: number;       // 倍数
  letterSpacing: number;    // 页面像素
  align: 'start' | 'center' | 'end';
  bold: boolean;
}

export interface ComicBubble {
  kind: 'bubble';
  id: string;
  shape: BubbleShape;
  center: Vec2;
  size: { w: number; h: number };
  rotation: number;
  tail: { tip: Vec2; baseWidth: number } | null;  // tip 为页面坐标
  fill: string;
  stroke: string;
  strokeWidth: number;
  text: string;
  style: TextStyle;
  padding: number;
}

export interface ComicSfx {
  kind: 'sfx';
  id: string;
  text: string;
  center: Vec2;
  rotation: number;
  skewX: number;            // 弧度，斜体冲击感
  scale: Vec2;
  style: TextStyle;
  fill: string;
  stroke: { color: string; width: number };
  outerStroke: { color: string; width: number } | null;  // 双层描边
  shadow: { color: string; dx: number; dy: number } | null;
  jitter?: number;          // 页面像素；按 id 固定种子的逐字错落，默认 0
}

export type ComicTextItem = ComicBubble | ComicSfx;

export interface ComicProject {
  version: 1;
  id: string;
  name: string;
  templateId: string;
  page: ComicPage;
  layout: SplitNode;
  panels: Record<string, ComicPanel>;
  texts: ComicTextItem[];   // 数组顺序 = 绘制顺序（后者在上）
  updatedAt: number;
}

export interface ComicTemplate {
  id: string;
  category: 'collage' | 'yonkoma';
  nameKey: string;          // i18n key，如 'comic.tpl.slash3'
  page: Partial<ComicPage> & { width: number; height: number };
  layout: SplitNode;
}
