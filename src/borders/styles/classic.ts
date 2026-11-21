/**
 * 古典（todo-77 B）：美术馆卡纸装裱、斜切内缘、双细线、衬线标题与对称卷草花饰、极弱纸纹。
 */
import { mixHex, withAlpha } from '../draw/color';
import { drawPhoto } from '../draw/photo';
import { hairline, seededRandom } from '../draw/shapes';
import { drawTextInBox, fitText } from '../draw/text';
import { FONT_SERIF, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';

const K = {
  mat: 6,              // 四周卡纸基准宽
  extra: 11,           // 底部额外文字区基准高
  extraWide: 8,        // 超宽图底部额外文字区基准高
  ruleInner: 1.6,      // 内细线距照片外缘
  ruleOuter: 2.0,      // 外细线距照片外缘
  title: 3.0,          // 标题字号
  sub: 1.8,            // 副标题字号
  note: 1.6,           // 落款字号
  lineK: 1.24,         // 行高倍率
  gap1: 0.7,           // 标题与副标题间距
  gap2: 0.6,           // 副标题与落款间距
  ornMaxW: 6.0,        // 单侧花饰最大宽
  ornMinW: 3.0,        // 单侧花饰最小宽
  ornGap: 1.2,         // 花饰与标题间距
} as const;

interface PaperPalette {
  bg: string;
  fg: string;
  muted: string;
  rule: string;
  bevelLight: string;
  bevelDark: string;
  tone: 'light' | 'dark';
}

const PAPERS: Record<string, PaperPalette> = {
  ivory: {
    bg: '#f4efe3',
    fg: '#2c2620',
    muted: '#6e6457',
    rule: mixHex('#f4efe3', '#000000', 0.35),
    bevelLight: '#fcfaf3',
    bevelDark: '#cdc3ae',
    tone: 'light',
  },
  sepia: {
    bg: '#e9dcc3',
    fg: '#33281d',
    muted: '#6c5b46',
    rule: mixHex('#e9dcc3', '#000000', 0.35),
    bevelLight: '#f5ecd9',
    bevelDark: '#b9a382',
    tone: 'light',
  },
  charcoal: {
    bg: '#2a2826',
    fg: '#ede6d8',
    muted: '#aca395',
    rule: '#c4a66a',
    bevelLight: '#49443f',
    bevelDark: '#161413',
    tone: 'dark',
  },
};

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, aspect, texts, options } = p;
  const matScale = Number(options.mat) / 100;
  const pad = Math.round(K.mat * u * matScale);
  const baseExtra = Math.round((aspect === 'ultraWide' ? K.extraWide : K.extra) * u * matScale);

  const hasTitle = !!texts.title;
  const hasSub = !!texts.subtitle;
  const hasNote = !!texts.note;

  const titleH = hasTitle ? K.title * K.lineK * u : 0;
  const subH = hasSub ? K.sub * K.lineK * u : 0;
  const noteH = hasNote ? K.note * K.lineK * u : 0;

  let blockH = titleH + subH + noteH;
  if (hasTitle && (hasSub || hasNote)) blockH += K.gap1 * u;
  if (hasSub && hasNote) blockH += K.gap2 * u;

  const ruleClear = (K.ruleOuter + 0.9) * u;
  const minBottom = blockH > 0 ? Math.ceil(ruleClear + blockH + Math.max(1.2 * u, pad * 0.35)) : pad;
  const bottomBand = Math.max(pad + baseExtra, minBottom);

  const width = photoW + pad * 2;
  const height = pad + photoH + bottomBand;
  const photo: Rect = { x: pad, y: pad, w: photoW, h: photoH };

  const boxes: BorderLayout['boxes'] = {};
  if (blockH > 0) {
    const regionTop = pad + photoH + ruleClear;
    const regionH = height - regionTop - Math.max(0.8 * u, pad * 0.25);
    let y = regionTop + Math.max(0, (regionH - blockH) / 2);
    const textX = pad;
    const textW = photoW;
    if (hasTitle) {
      boxes.title = { x: textX, y, w: textW, h: titleH };
      y += titleH + (hasSub || hasNote ? K.gap1 * u : 0);
    }
    if (hasSub) {
      boxes.subtitle = { x: textX, y, w: textW, h: subH };
      y += subH + (hasNote ? K.gap2 * u : 0);
    }
    if (hasNote) {
      boxes.note = { x: textX, y, w: textW, h: noteH };
    }
  }

  const palette = PAPERS[String(options.paper)] ?? PAPERS.ivory;
  return { width, height, photo, boxes, photoRadius: 0, stampAnchorRect: photo, tone: palette.tone };
}

/** 与 u 同比例缩放的确定性纸纹噪点（强度 ≤ 3% 亮度，预览与导出一致） */
function drawPaperGrain(ctx: CanvasRenderingContext2D, canvas: Rect, u: number, seed: number, dark: boolean): void {
  const tileSize = 96;
  const tile = document.createElement('canvas');
  tile.width = tileSize;
  tile.height = tileSize;
  const tctx = tile.getContext('2d');
  if (!tctx) return;
  const img = tctx.createImageData(tileSize, tileSize);
  const rand = seededRandom(seed ^ 0x434c5343);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = rand();
    const bright = v > 0.5;
    const mag = Math.abs(v - 0.5) * 2;
    const c = bright ? (dark ? 255 : 240) : (dark ? 0 : 40);
    d[i] = c;
    d[i + 1] = c;
    d[i + 2] = c;
    d[i + 3] = Math.round(mag * 7); // ≤ 2.75% alpha
  }
  tctx.putImageData(img, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) { tile.width = tile.height = 0; return; }
  const scale = (18 * u) / tileSize;
  ctx.save();
  ctx.translate(canvas.x, canvas.y);
  ctx.scale(scale, scale);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, canvas.w / scale, canvas.h / scale);
  ctx.restore();
  tile.width = tile.height = 0;
}

/** 标题两侧的对称程序卷草花饰（bezier + seededRandom 微调形态） */
function drawFlourish(
  ctx: CanvasRenderingContext2D,
  xEdge: number, cy: number, width: number, dir: -1 | 1,
  u: number, color: string, seed: number,
): void {
  const rand = seededRandom(seed ^ 0x6f726e31);
  const curlAmp = (0.72 + rand() * 0.24) * u;
  const tailAmp = (0.42 + rand() * 0.16) * u;
  const lw = Math.max(hairline(u), 0.11 * u);

  ctx.save();
  ctx.translate(xEdge, cy);
  ctx.scale(dir, 1);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 近标题端小菱形
  const dr = 0.26 * u;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(dr, -dr * 0.72);
  ctx.lineTo(dr * 2, 0);
  ctx.lineTo(dr, dr * 0.72);
  ctx.closePath();
  ctx.fill();

  // 主 S 形卷草曲线
  const x0 = dr * 2.5;
  const span = Math.max(u, width - x0);
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  ctx.bezierCurveTo(x0 + span * 0.28, -curlAmp, x0 + span * 0.56, curlAmp * 0.9, x0 + span * 0.86, -tailAmp * 0.35);
  ctx.bezierCurveTo(x0 + span * 0.98, -tailAmp * 0.7, x0 + span, tailAmp * 0.35, x0 + span * 0.84, tailAmp * 0.45);
  ctx.stroke();

  // 上方精致小枝卷
  ctx.beginPath();
  ctx.lineWidth = lw * 0.82;
  ctx.moveTo(x0 + span * 0.18, -curlAmp * 0.32);
  ctx.quadraticCurveTo(x0 + span * 0.38, -curlAmp * 1.05, x0 + span * 0.52, -curlAmp * 0.52);
  ctx.stroke();

  // 末端小点
  ctx.beginPath();
  ctx.arc(x0 + span * 0.76, tailAmp * 0.35, lw * 0.95, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBevel(ctx: CanvasRenderingContext2D, photo: Rect, u: number, pal: PaperPalette): void {
  const b = Math.max(1.5, 0.34 * u);
  const x = photo.x, y = photo.y, w = photo.w, h = photo.h;
  ctx.save();
  // 上、左暗斜切面（卡纸开窗内影）
  ctx.fillStyle = pal.bevelDark;
  ctx.beginPath();
  ctx.moveTo(x - b, y - b);
  ctx.lineTo(x + w + b, y - b);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(x - b, y - b);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x - b, y + h + b);
  ctx.closePath();
  ctx.fill();

  // 下、右亮斜切面（受光面）
  ctx.fillStyle = pal.bevelLight;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w + b, y + h + b);
  ctx.lineTo(x - b, y + h + b);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(x + w, y);
  ctx.lineTo(x + w + b, y - b);
  ctx.lineTo(x + w + b, y + h + b);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const pal = PAPERS[String(d.options.paper)] ?? PAPERS.ivory;
  const { photo, boxes } = d.layout;
  const u = d.u;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);
  drawPaperGrain(ctx, d.canvas, u, d.seed, pal.tone === 'dark');

  // 照片外双细线（1.6u 与 2.0u）
  ctx.save();
  ctx.strokeStyle = pal.rule;
  ctx.lineWidth = hairline(u);
  for (const dist of [K.ruleInner * u, K.ruleOuter * u]) {
    ctx.strokeRect(photo.x - dist, photo.y - dist, photo.w + dist * 2, photo.h + dist * 2);
  }
  ctx.restore();

  if (d.options.bevel) drawBevel(ctx, photo, u, pal);
  drawPhoto(ctx, d.photo, photo);

  if (boxes.title && d.texts.title) {
    const titleStyle = {
      size: K.title * u, weight: 400, family: FONT_SERIF, color: pal.fg, align: 'center' as const,
      minScale: Math.min(0.75, 1.6 / K.title),
    };
    // 先测未缩放标题宽度，决定是否放花饰（标题过长先去花饰再缩字）
    ctx.save();
    const rawFit = fitText(ctx, d.texts.title, titleStyle, boxes.title.w * 10);
    ctx.restore();
    const sideAvail = (boxes.title.w - rawFit.width) / 2 - K.ornGap * u;
    const showOrn = Boolean(d.options.ornament) && sideAvail >= K.ornMinW * u;
    const drawnW = drawTextInBox(ctx, d.texts.title, boxes.title, titleStyle);
    if (showOrn && drawnW > 0) {
      const ornW = Math.min(K.ornMaxW * u, sideAvail);
      const cx = boxes.title.x + boxes.title.w / 2;
      const cy = boxes.title.y + boxes.title.h / 2;
      const ornColor = withAlpha(pal.rule, pal.tone === 'dark' ? 0.92 : 0.85);
      drawFlourish(ctx, cx - drawnW / 2 - K.ornGap * u, cy, ornW, -1, u, ornColor, d.seed);
      drawFlourish(ctx, cx + drawnW / 2 + K.ornGap * u, cy, ornW, 1, u, ornColor, d.seed);
    }
  }

  if (boxes.subtitle && d.texts.subtitle) {
    drawTextInBox(ctx, d.texts.subtitle, boxes.subtitle, {
      size: K.sub * u, weight: 400, family: FONT_SERIF, italic: true, color: pal.muted,
      align: 'center', letterSpacing: '0.15em', minScale: 1.6 / K.sub,
    });
  }

  if (boxes.note && d.texts.note) {
    drawTextInBox(ctx, d.texts.note, boxes.note, {
      size: K.note * u, weight: 400, family: FONT_SERIF, color: withAlpha(pal.muted, 0.85),
      align: 'center', letterSpacing: '0.08em', minScale: 1,
    });
  }
}

export const classicStyle: BorderStyleDef = {
  id: 'classic',
  category: 'print',
  labelKey: 'border.style.classic',
  descKey: 'border.styleDesc.classic',
  slots: [
    { id: 'title', labelKey: 'border.slot.classic.title', defaultTemplate: '{world}' },
    { id: 'subtitle', labelKey: 'border.slot.classic.subtitle', defaultTemplate: '{date}' },
    { id: 'note', labelKey: 'border.slot.classic.note', defaultTemplate: '{author}' },
  ],
  options: [
    {
      kind: 'choice', id: 'paper', labelKey: 'border.opt.classic.paper', default: 'ivory',
      choices: [
        { id: 'ivory', labelKey: 'border.opt.classic.paper.ivory' },
        { id: 'sepia', labelKey: 'border.opt.classic.paper.sepia' },
        { id: 'charcoal', labelKey: 'border.opt.classic.paper.charcoal' },
      ],
    },
    { kind: 'range', id: 'mat', labelKey: 'border.opt.classic.mat', default: 100, min: 60, max: 160, step: 5, unit: '%' },
    { kind: 'toggle', id: 'ornament', labelKey: 'border.opt.classic.ornament', default: true },
    { kind: 'toggle', id: 'bevel', labelKey: 'border.opt.classic.bevel', default: true },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'br' },
  fonts: [font(20, 400, FONT_SERIF), font(20, 400, FONT_SERIF, true)],
  layout,
  draw,
};
