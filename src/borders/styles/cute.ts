/**
 * 可爱（todo-79 C）：马卡龙手账风，白色衬边 + 缝线虚线 + 泊松盘分布贴纸 + 圆体手写感文字。
 */
import { hexToRgb, mixHex, rgbToHex } from '../draw/color';
import { drawPhoto } from '../draw/photo';
import { drawIcon, roundRectPath, seededRandom } from '../draw/shapes';
import { drawTextInBox, fitText } from '../draw/text';
import { FONT_ROUND, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';

const K = {
  outerPad: 6.4,      // 照片四周马卡龙底边宽（留出贴纸空间）
  liner: 1.4,         // 照片外白色衬边
  stitchGap: 1.2,     // 缝线距白衬边外缘
  stitchDash: 1.2,    // 虚线段长
  stitchSpace: 0.8,   // 虚线间隔
  stitchW: 0.18,      // 虚线线宽
  textArea: 10,       // 有文字时底部额外高度
  caption: 2.8,       // 主标题字号
  sub: 1.7,           // 副标题字号
  lineK: 1.26,        // 行高倍率
  textGap: 0.7,       // 两行文字间距
  heartSize: 1.65,    // 标题两侧小爱心大小
  heartGap: 1.0,      // 小爱心与标题间距
  photoRadius: 1.6,   // 照片目标圆角（受 §6.7 上限约束）
} as const;

const PASTEL_SWATCHES = ['#ffd6e3', '#d7f2e6', '#e3dcff', '#fff1c4', '#d6ecff'] as const;

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options } = p;
  const pad = Math.round(K.outerPad * u);
  const hasCap = !!texts.caption;
  const hasSub = !!texts.sub;
  const extra = (hasCap || hasSub) ? Math.round(K.textArea * u) : 0;

  const width = photoW + pad * 2;
  const height = photoH + pad * 2 + extra;
  const photo: Rect = { x: pad, y: pad, w: photoW, h: photoH };
  const photoRadius = options.rounded ? Math.min(K.photoRadius * u, Math.min(photoW, photoH) * 0.02) : 0;

  const boxes: BorderLayout['boxes'] = {};
  if (hasCap || hasSub) {
    const capH = hasCap ? K.caption * K.lineK * u : 0;
    const subH = hasSub ? K.sub * K.lineK * u : 0;
    const blockH = capH + subH + (hasCap && hasSub ? K.textGap * u : 0);
    // 避开照片下方白色衬边与缝线（1.4u + 1.2u = 2.6u）
    const regionTop = pad + photoH + (K.liner + K.stitchGap + 0.6) * u;
    const regionBottom = height - 1.0 * u;
    let y = regionTop + Math.max(0, (regionBottom - regionTop - blockH) / 2);
    if (hasCap) {
      boxes.caption = { x: pad, y, w: photoW, h: capH };
      y += capH + K.textGap * u;
    }
    if (hasSub) {
      boxes.sub = { x: pad, y, w: photoW, h: subH };
    }
  }

  return { width, height, photo, boxes, photoRadius, stampAnchorRect: photo, tone: 'light' };
}

/** 从底色生成一组互补与粉彩贴纸色 + 白色 */
function stickerPalette(bgHex: string): string[] {
  const { r, g, b } = hexToRgb(bgHex);
  // 旋转 RGB 与反色方向，再柔化到清新的粉彩色系
  const comp1 = mixHex(rgbToHex({ r: 255 - r, g: 255 - g, b: 255 - b }), '#ffffff', 0.25);
  const comp2 = mixHex(rgbToHex({ r: g, g: b, b: r }), '#ffd46b', 0.35);
  const comp3 = mixHex(rgbToHex({ r: b, g: r, b: g }), '#ffffff', 0.18);
  const deeper = mixHex(bgHex, '#c84b7a', 0.36);
  return ['#ffffff', comp1, comp2, comp3, deeper];
}

function drawCloud(ctx: CanvasRenderingContext2D, s: number, fill: string, outlineW: number): void {
  const path = () => {
    ctx.beginPath();
    ctx.arc(-s * 0.24, s * 0.06, s * 0.22, Math.PI * 0.5, Math.PI * 1.55);
    ctx.arc(0, -s * 0.08, s * 0.26, Math.PI * 1.08, Math.PI * 1.92);
    ctx.arc(s * 0.25, s * 0.06, s * 0.21, Math.PI * 1.45, Math.PI * 0.5);
    ctx.closePath();
  };
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = outlineW * 2;
  path();
  ctx.stroke();
  ctx.fillStyle = fill;
  path();
  ctx.fill();
  ctx.restore();
}

function drawDotSticker(ctx: CanvasRenderingContext2D, s: number, fill: string, outlineW: number): void {
  const r = s * 0.32;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r + outlineW, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

function drawStickerShape(
  ctx: CanvasRenderingContext2D,
  kind: 'star' | 'heart' | 'sparkle' | 'cloud' | 'dot',
  x: number, y: number, s: number, angle: number, color: string, u: number,
): void {
  const outline = 0.12 * u;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (kind === 'cloud') {
    drawCloud(ctx, s, color, outline);
  } else if (kind === 'dot') {
    drawDotSticker(ctx, s, color, outline);
  } else {
    // 贴纸白边：先用加粗白描边垫底，再填充本体
    const strokeIn24 = (outline * 2 * 24) / s;
    drawIcon(ctx, kind, -s / 2, -s / 2, s, '#ffffff', { fill: false, lineWidth: Math.max(2.2, strokeIn24) });
    drawIcon(ctx, kind, -s / 2, -s / 2, s, color, { fill: true });
  }
  ctx.restore();
}

function intersectsExpanded(px: number, py: number, rad: number, r: Rect, margin: number): boolean {
  return (
    px + rad > r.x - margin &&
    px - rad < r.x + r.w + margin &&
    py + rad > r.y - margin &&
    py - rad < r.y + r.h + margin
  );
}

/** 泊松盘采样放置贴纸，严格避开照片（含白边+缝线）、文字框及彼此 */
function drawStickers(ctx: CanvasRenderingContext2D, d: DrawContext, bg: string): void {
  const density = Number(d.options.stickers);
  if (density <= 0) return;

  const u = d.u;
  const rand = seededRandom(d.seed ^ 0x63757465);
  const palette = stickerPalette(bg);
  const kinds: readonly ('star' | 'heart' | 'sparkle' | 'cloud' | 'dot')[] = ['star', 'heart', 'sparkle', 'cloud', 'dot'];

  const { photo, boxes } = d.layout;
  const c = d.canvas;
  const edgePad = 0.8 * u;
  const photoClear = (K.liner + K.stitchGap + 0.25) * u;
  const textBoxes: Rect[] = [];
  if (boxes.caption) textBoxes.push(boxes.caption);
  if (boxes.sub) textBoxes.push(boxes.sub);

  const minDist = (9.5 - 0.052 * density) * u;
  const borderArea = Math.max(0, c.w * c.h - photo.w * photo.h);
  const targetCount = Math.min(72, Math.max(6, Math.round((borderArea / (minDist * minDist)) * 0.75)));
  const maxAttempts = targetCount * 40;

  const placed: { x: number; y: number; r: number }[] = [];

  // 只在边框带（上/下/左/右空白区）内采样，避免大量尝试浪费在照片区域内
  const strips: Rect[] = [
    { x: c.x + edgePad, y: c.y + edgePad, w: Math.max(0, c.w - edgePad * 2), h: Math.max(0, photo.y - photoClear - c.y - edgePad) },
    { x: c.x + edgePad, y: photo.y + photo.h + photoClear, w: Math.max(0, c.w - edgePad * 2), h: Math.max(0, c.y + c.h - edgePad - (photo.y + photo.h + photoClear)) },
    { x: c.x + edgePad, y: photo.y - photoClear, w: Math.max(0, photo.x - photoClear - c.x - edgePad), h: photo.h + photoClear * 2 },
    { x: photo.x + photo.w + photoClear, y: photo.y - photoClear, w: Math.max(0, c.x + c.w - edgePad - (photo.x + photo.w + photoClear)), h: photo.h + photoClear * 2 },
  ].filter(st => st.w > 1.2 * u && st.h > 1.2 * u);

  if (!strips.length) return;
  const weights = strips.map(st => st.w * st.h);
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  for (let attempt = 0; attempt < maxAttempts && placed.length < targetCount; attempt++) {
    let pick = rand() * totalWeight;
    let strip = strips[0];
    for (let i = 0; i < strips.length; i++) {
      pick -= weights[i];
      if (pick <= 0) { strip = strips[i]; break; }
    }
    const maxFitS = Math.min(3.4 * u, Math.min(strip.w, strip.h) * 0.92);
    if (maxFitS < 1.6 * u) continue;
    const s = 1.6 * u + rand() * (maxFitS - 1.6 * u); // 1.6u–3.4u
    const rad = s * 0.52;
    const availW = Math.max(0, strip.w - rad * 2);
    const availH = Math.max(0, strip.h - rad * 2);
    const x = strip.x + rad + rand() * availW;
    const y = strip.y + rad + rand() * availH;

    if (intersectsExpanded(x, y, rad, photo, photoClear)) continue;
    let blocked = false;
    for (const tb of textBoxes) {
      if (intersectsExpanded(x, y, rad, tb, 1.0 * u)) { blocked = true; break; }
    }
    if (blocked) continue;
    for (const p of placed) {
      if (Math.hypot(x - p.x, y - p.y) < Math.max(minDist, rad + p.r + 0.8 * u)) { blocked = true; break; }
    }
    if (blocked) continue;

    placed.push({ x, y, r: rad });
    const kind = kinds[Math.floor(rand() * kinds.length)];
    const color = palette[Math.floor(rand() * palette.length)];
    const angle = ((rand() * 40 - 20) * Math.PI) / 180; // ±20°
    drawStickerShape(ctx, kind, x, y, s, angle, color, u);
  }
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const bg = String(d.options.color);
  const stitchColor = mixHex(bg, '#000000', 0.30);
  const textColor = mixHex(bg, '#2b1f27', 0.72);
  const subColor = mixHex(bg, '#4a3a44', 0.54);
  const { photo, photoRadius, boxes } = d.layout;

  // 1. 马卡龙底色铺满整个画布
  ctx.fillStyle = bg;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 2. 边框空白区贴纸（在照片和文字之外）
  drawStickers(ctx, d, bg);

  // 3. 白色衬边 1.4u
  const liner = K.liner * u;
  const linerR = photoRadius > 0 ? photoRadius + liner * 0.6 : 0;
  ctx.save();
  roundRectPath(ctx, photo.x - liner, photo.y - liner, photo.w + liner * 2, photo.h + liner * 2, linerR);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // 4. 缝线虚线（距白衬边外缘 1.2u）
  if (d.options.stitch) {
    const off = (K.liner + K.stitchGap) * u;
    const sr = photoRadius > 0 ? linerR + K.stitchGap * u * 0.6 : 0;
    ctx.save();
    roundRectPath(ctx, photo.x - off, photo.y - off, photo.w + off * 2, photo.h + off * 2, sr);
    ctx.strokeStyle = stitchColor;
    ctx.lineWidth = Math.max(1, K.stitchW * u);
    ctx.lineCap = 'round';
    ctx.setLineDash([K.stitchDash * u, K.stitchSpace * u]);
    ctx.stroke();
    ctx.restore();
  }

  // 5. 照片本体
  drawPhoto(ctx, d.photo, photo, photoRadius);

  // 6. 底部手写感文字 + 两侧小爱心（文字过长先去爱心）
  if (boxes.caption && d.texts.caption) {
    const capStyle = {
      size: K.caption * u, weight: 700, family: FONT_ROUND, color: textColor, align: 'center' as const,
      minScale: Math.min(0.75, 1.6 / K.caption),
    };
    ctx.save();
    const rawFit = fitText(ctx, d.texts.caption, capStyle, boxes.caption.w * 10);
    ctx.restore();
    const heartNeed = (K.heartSize + K.heartGap) * u;
    const showHearts = rawFit.width + heartNeed * 2 <= boxes.caption.w;
    const drawnW = drawTextInBox(ctx, d.texts.caption, boxes.caption, capStyle);
    if (showHearts && drawnW > 0) {
      const hs = K.heartSize * u;
      const cx = boxes.caption.x + boxes.caption.w / 2;
      const cy = boxes.caption.y + boxes.caption.h / 2 - hs / 2;
      const heartColor = mixHex(bg, '#e05780', 0.52);
      drawIcon(ctx, 'heart', cx - drawnW / 2 - K.heartGap * u - hs, cy, hs, heartColor, { fill: true });
      drawIcon(ctx, 'heart', cx + drawnW / 2 + K.heartGap * u, cy, hs, heartColor, { fill: true });
    }
  }

  if (boxes.sub && d.texts.sub) {
    drawTextInBox(ctx, d.texts.sub, boxes.sub, {
      size: K.sub * u, weight: 500, family: FONT_ROUND, color: subColor, align: 'center',
      minScale: 1.6 / K.sub,
    });
  }
}

export const cuteStyle: BorderStyleDef = {
  id: 'cute',
  category: 'memory',
  labelKey: 'border.style.cute',
  descKey: 'border.styleDesc.cute',
  slots: [
    { id: 'caption', labelKey: 'border.slot.cute.caption', defaultTemplate: '{world}' },
    { id: 'sub', labelKey: 'border.slot.cute.sub', defaultTemplate: '{date} · {author}' },
  ],
  options: [
    { kind: 'color', id: 'color', labelKey: 'border.opt.cute.color', default: '#ffd6e3', swatches: PASTEL_SWATCHES },
    { kind: 'range', id: 'stickers', labelKey: 'border.opt.cute.stickers', default: 60, min: 0, max: 100, step: 5 },
    { kind: 'toggle', id: 'stitch', labelKey: 'border.opt.cute.stitch', default: true },
    { kind: 'toggle', id: 'rounded', labelKey: 'border.opt.cute.rounded', default: true },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'tr' },
  fonts: [font(20, 500, FONT_ROUND), font(20, 700, FONT_ROUND)],
  layout,
  draw,
};
