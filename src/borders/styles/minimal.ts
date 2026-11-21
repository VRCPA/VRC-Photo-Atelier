/**
 * 简约：四周等宽纸边 + 底部一两行细字。也是其他样式的参考写法：
 *  - 常量集中在 K（单位 u）
 *  - layout 只算 rect（纯函数），draw 只画
 */
import { isDarkColor } from '../draw/color';
import { drawPhoto } from '../draw/photo';
import { drawTextInBox } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams } from '../types';

const K = {
  pad: 4,            // 四周纸边
  padTight: 3,       // 超宽图左右 / 超长图上下
  textBoth: 6,       // 两行文字时底部额外高度
  textOne: 4,        // 一行文字时
  caption: 2.2,      // 标题字号
  sub: 1.7,          // 副标题字号
  lineK: 1.25,       // 行高 = 字号 × lineK
  gap: 0.5,          // 两行间距
} as const;

const PAPER_SWATCHES = ['#ffffff', '#f6f3ee', '#111111', '#e9eef3'] as const;

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, aspect, texts } = p;
  const padX = Math.round((aspect === 'ultraWide' ? K.padTight : K.pad) * u);
  const padY = Math.round((aspect === 'ultraTall' ? K.padTight : K.pad) * u);
  const hasCaption = !!texts.caption, hasSub = !!texts.sub;
  const extra = Math.round((hasCaption && hasSub ? K.textBoth : hasCaption || hasSub ? K.textOne : 0) * u);
  const width = photoW + padX * 2;
  const height = photoH + padY * 2 + extra;
  const photo = { x: padX, y: padY, w: photoW, h: photoH };

  const capH = hasCaption ? K.caption * K.lineK * u : 0;
  const subH = hasSub ? K.sub * K.lineK * u : 0;
  const blockH = capH + subH + (hasCaption && hasSub ? K.gap * u : 0);
  const regionTop = padY + photoH;
  let y = regionTop + (height - regionTop - blockH) / 2;
  const boxes: BorderLayout['boxes'] = {};
  if (hasCaption) { boxes.caption = { x: padX, y, w: photoW, h: capH }; y += capH + K.gap * u; }
  if (hasSub) boxes.sub = { x: padX, y, w: photoW, h: subH };

  const paper = String(p.options.paper);
  return { width, height, photo, boxes, photoRadius: 0, stampAnchorRect: photo, tone: isDarkColor(paper) ? 'dark' : 'light' };
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const paper = String(d.options.paper);
  const dark = isDarkColor(paper);
  ctx.fillStyle = paper;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);
  drawPhoto(ctx, d.photo, d.layout.photo);
  const { caption, sub } = d.layout.boxes;
  if (caption) drawTextInBox(ctx, d.texts.caption, caption, { size: K.caption * d.u, weight: 500, color: dark ? '#f5f5f7' : '#1d1d1f', align: 'center' });
  if (sub) drawTextInBox(ctx, d.texts.sub, sub, { size: K.sub * d.u, weight: 400, color: dark ? '#a1a1a6' : '#86868b', align: 'center', minScale: 1.6 / K.sub });
}

export const minimalStyle: BorderStyleDef = {
  id: 'minimal',
  category: 'print',
  labelKey: 'border.style.minimal',
  descKey: 'border.styleDesc.minimal',
  slots: [
    { id: 'caption', labelKey: 'border.slot.minimal.caption', defaultTemplate: '{world}' },
    { id: 'sub', labelKey: 'border.slot.minimal.sub', defaultTemplate: '{datetime}  ·  {author}' },
  ],
  options: [
    { kind: 'color', id: 'paper', labelKey: 'border.opt.minimal.paper', default: '#ffffff', swatches: PAPER_SWATCHES },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'br' },
  fonts: [font(20, 500, FONT_SANS), font(20, 400, FONT_SANS)],
  layout,
  draw,
};
