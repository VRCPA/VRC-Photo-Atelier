/**
 * 推文卡片（todo-80 A）：严格按 todo-80 给定数值排版。
 */
import { drawPhoto } from '../draw/photo';
import { drawIcon, hairline, roundRectPath, type IconName } from '../draw/shapes';
import { drawLines, drawTextInBox } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';
import { SOCIAL_ACCENT_SWATCHES, SOCIAL_COLORS, drawInitialAvatar, type SocialTheme } from './socialTheme';

const K = {
  m: 3.0,
  p: 3.2,
  cardRadius: 1.6,
  headerH: 6.4,
  avatar: 6.4,
  nameX: 8.0,
  nameTop: 0.5,
  nameSize: 2.2,
  nameH: 2.6,
  metaTop: 3.5,
  metaSize: 1.8,
  metaH: 2.3,
  moreSize: 2.4,
  moreCenterY: 1.6,
  gap: 1.6,
  textSize: 2.4,
  textLineH: 3.4,
  textMaxLines: 6,
  photoRadius: 1.6,
  actTopGap: 1.2,
  actH: 4.0,
  actIcon: 2.3,
  actNumGap: 0.8,
  actNumSize: 1.8,
} as const;

const ACTIONS: readonly { icon: IconName; slot: string }[] = [
  { icon: 'comment', slot: 'replies' },
  { icon: 'repost', slot: 'reposts' },
  { icon: 'heart', slot: 'likes' },
  { icon: 'bookmark', slot: 'saves' },
];

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options, measure } = p;
  const m = Math.round(K.m * u);
  const pad = Math.round(K.p * u);
  const x0 = m + pad;
  const innerW = photoW;
  const cardW = photoW + pad * 2;
  const width = cardW + m * 2;

  const hasName = !!texts.name;
  const hasMeta = !!texts.meta;
  const hasHeader = hasName || hasMeta;
  const hasText = !!texts.text;

  const boxes: BorderLayout['boxes'] = {};
  let curY = m + pad;

  if (hasHeader) {
    const hTop = curY;
    const hH = K.headerH * u;
    boxes.avatar = { x: x0, y: hTop, w: K.avatar * u, h: K.avatar * u };
    const tx = x0 + K.nameX * u;
    const tw = Math.max(1, innerW - K.nameX * u - 3 * u);
    if (hasName && hasMeta) {
      boxes.name = { x: tx, y: hTop + K.nameTop * u, w: tw, h: K.nameH * u };
      boxes.meta = { x: tx, y: hTop + K.metaTop * u, w: tw, h: K.metaH * u };
    } else if (hasName) {
      boxes.name = { x: tx, y: hTop + (hH - K.nameH * u) / 2, w: tw, h: K.nameH * u };
    } else {
      boxes.meta = { x: tx, y: hTop + (hH - K.metaH * u) / 2, w: tw, h: K.metaH * u };
    }
    const ms = K.moreSize * u;
    boxes.more = { x: x0 + innerW - ms, y: hTop + K.moreCenterY * u - ms / 2, w: ms, h: ms };
    curY = hTop + hH;
  }

  if (hasText) {
    const lines = measure.wrap(texts.text, font(K.textSize * u, 400, FONT_SANS), innerW, K.textMaxLines);
    if (lines.length) {
      if (hasHeader) curY += K.gap * u;
      const th = lines.length * K.textLineH * u;
      boxes.text = { x: x0, y: curY, w: innerW, h: th };
      curY += th;
    }
  }

  const hasAbove = hasHeader || !!boxes.text;
  const photoY = Math.round(curY + (hasAbove ? K.gap * u : 0));
  const photo: Rect = { x: x0, y: photoY, w: photoW, h: photoH };
  const photoRadius = options.rounded ? Math.min(K.photoRadius * u, 0.02 * Math.min(photoW, photoH)) : 0;

  const actTop = photoY + photoH + K.actTopGap * u;
  const actH = K.actH * u;
  boxes.actions = { x: x0, y: actTop, w: innerW, h: actH };

  const cardBottom = actTop + actH + pad - K.actTopGap * u;
  const height = Math.round(cardBottom + m);
  boxes._card = { x: m, y: m, w: cardW, h: height - m * 2 };

  const theme: SocialTheme = options.theme === 'dark' ? 'dark' : 'light';
  return { width, height, photo, boxes, photoRadius, stampAnchorRect: photo, tone: theme };
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const theme: SocialTheme = d.options.theme === 'dark' ? 'dark' : 'light';
  const c = SOCIAL_COLORS[theme];
  const rounded = Boolean(d.options.rounded);
  const accent = String(d.options.accent);
  const { boxes, photo, photoRadius } = d.layout;
  const lw = hairline(u);

  // 1. 外边距背景
  ctx.fillStyle = c.outer;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 2. 卡片主体 + hairline 描边
  const card = boxes._card;
  const cardR = rounded ? K.cardRadius * u : 0;
  ctx.save();
  roundRectPath(ctx, card.x, card.y, card.w, card.h, cardR);
  ctx.fillStyle = c.card;
  ctx.fill();
  ctx.strokeStyle = c.line;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();

  // 3. 头部
  if (boxes.avatar) {
    drawInitialAvatar(ctx, boxes.avatar.x, boxes.avatar.y, boxes.avatar.w, d.texts.name || '', accent, 'circle', u);
  }
  if (boxes.name && d.texts.name) {
    drawTextInBox(ctx, d.texts.name, boxes.name, {
      size: K.nameSize * u, weight: 700, family: FONT_SANS, color: c.fg, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.meta && d.texts.meta) {
    drawTextInBox(ctx, d.texts.meta, boxes.meta, {
      size: K.metaSize * u, weight: 400, family: FONT_SANS, color: c.muted, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.more) {
    drawIcon(ctx, 'more', boxes.more.x, boxes.more.y, boxes.more.w, c.muted);
  }

  // 4. 正文（最多 6 行）
  if (boxes.text && d.texts.text) {
    const fStr = font(K.textSize * u, 400, FONT_SANS);
    const lines = d.measure.wrap(d.texts.text, fStr, boxes.text.w, K.textMaxLines);
    drawLines(ctx, lines, boxes.text, K.textLineH * u, fStr, c.fg, 'left');
  }

  // 5. 照片 + hairline 描边
  drawPhoto(ctx, d.photo, photo, photoRadius);
  ctx.save();
  roundRectPath(ctx, photo.x, photo.y, photo.w, photo.h, photoRadius);
  ctx.strokeStyle = c.line;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();

  // 6. 操作行（4 组图标 + 可选数字）
  if (boxes.actions) {
    const a = boxes.actions;
    const iconS = K.actIcon * u;
    const groupW = a.w / 4;
    const iconY = a.y + (a.h - iconS) / 2;
    ACTIONS.forEach(({ icon, slot }, i) => {
      const gx = a.x + i * groupW;
      drawIcon(ctx, icon, gx, iconY, iconS, c.muted);
      const val = d.texts[slot];
      if (val) {
        const nx = gx + iconS + K.actNumGap * u;
        const nw = Math.max(1, groupW - iconS - K.actNumGap * u - 0.6 * u);
        drawTextInBox(ctx, val, { x: nx, y: a.y, w: nw, h: a.h }, {
          size: K.actNumSize * u, weight: 400, family: FONT_SANS, color: c.muted, align: 'left', minScale: 0.75,
        });
      }
    });
  }
}

export const postStyle: BorderStyleDef = {
  id: 'post',
  category: 'social',
  labelKey: 'border.style.post',
  descKey: 'border.styleDesc.post',
  slots: [
    { id: 'name', labelKey: 'border.slot.post.name', defaultTemplate: '{author}' },
    { id: 'meta', labelKey: 'border.slot.post.meta', defaultTemplate: '{datetime}' },
    { id: 'text', labelKey: 'border.slot.post.text', defaultTemplate: '{world}', multiline: true },
    { id: 'replies', labelKey: 'border.slot.post.replies', defaultTemplate: '', defaultHidden: true },
    { id: 'reposts', labelKey: 'border.slot.post.reposts', defaultTemplate: '', defaultHidden: true },
    { id: 'likes', labelKey: 'border.slot.post.likes', defaultTemplate: '', defaultHidden: true },
    { id: 'saves', labelKey: 'border.slot.post.saves', defaultTemplate: '', defaultHidden: true },
  ],
  options: [
    {
      kind: 'choice', id: 'theme', labelKey: 'border.opt.post.theme', default: 'light',
      choices: [
        { id: 'light', labelKey: 'border.opt.post.theme.light' },
        { id: 'dark', labelKey: 'border.opt.post.theme.dark' },
      ],
    },
    { kind: 'color', id: 'accent', labelKey: 'border.opt.post.accent', default: '#7c8cf8', swatches: SOCIAL_ACCENT_SWATCHES },
    { kind: 'toggle', id: 'rounded', labelKey: 'border.opt.post.rounded', default: true },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'tr' },
  fonts: [font(20, 400, FONT_SANS), font(20, 600, FONT_SANS), font(20, 700, FONT_SANS)],
  layout,
  draw,
};
