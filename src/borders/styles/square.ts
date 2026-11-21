/**
 * 方格贴文（todo-80 B）：严格按 todo-80 给定数值排版，照片左右不留白，禁止渐变圆环。
 */
import { drawPhoto } from '../draw/photo';
import { drawIcon } from '../draw/shapes';
import { drawLines, drawTextInBox } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';
import { SOCIAL_ACCENT_SWATCHES, SOCIAL_COLORS, drawInitialAvatar, type SocialTheme } from './socialTheme';

const K = {
  headerH: 7.2,
  padX: 1.6,
  avatar: 4.6,
  ringGap: 0.35,
  ringW: 0.28,
  nameGap: 1.4,
  nameTop: 1.5,
  nameSize: 1.9,
  nameH: 2.2,
  locTop: 3.9,
  locSize: 1.6,
  locH: 2.0,
  moreSize: 2.4,
  actH: 5.6,
  actIcon: 2.8,
  actLineW: 0.2,
  likesSize: 1.8,
  likesH: 2.6,
  boldNameGap: 0.6,
  boldNameH: 2.3,
  capGapAfterName: 0.3,
  capSize: 1.8,
  capLineH: 2.6,
  capMaxLines: 4,
  dateGap: 0.8,
  dateSize: 1.5,
  dateH: 2.0,
  bottomPad: 2.0,
} as const;

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options, measure } = p;
  const padX = K.padX * u;
  const contentW = Math.max(1, photoW - padX * 2);

  const hasName = !!texts.name;
  const hasLoc = !!texts.location;
  const hasHeader = hasName || hasLoc;
  const hasLikes = !!texts.likes;
  const hasCaption = !!texts.caption;
  const hasDate = !!texts.date;

  const boxes: BorderLayout['boxes'] = {};
  const headerH = hasHeader ? Math.round(K.headerH * u) : 0;

  if (hasHeader) {
    const av = K.avatar * u;
    boxes.avatar = { x: padX, y: (headerH - av) / 2, w: av, h: av };
    const tx = padX + av + K.nameGap * u;
    const ms = K.moreSize * u;
    boxes.more = { x: photoW - padX - ms, y: (headerH - ms) / 2, w: ms, h: ms };
    const tw = Math.max(1, boxes.more.x - tx - 0.8 * u);
    if (hasName && hasLoc) {
      boxes.name = { x: tx, y: K.nameTop * u, w: tw, h: K.nameH * u };
      boxes.location = { x: tx, y: K.locTop * u, w: tw, h: K.locH * u };
    } else if (hasName) {
      boxes.name = { x: tx, y: (headerH - K.nameH * u) / 2, w: tw, h: K.nameH * u };
    } else {
      boxes.location = { x: tx, y: (headerH - K.locH * u) / 2, w: tw, h: K.locH * u };
    }
  }

  const photo: Rect = { x: 0, y: headerH, w: photoW, h: photoH };
  const actTop = headerH + photoH;
  const actH = K.actH * u;
  boxes.actions = { x: 0, y: actTop, w: photoW, h: actH };

  let curY = actTop + actH;

  if (hasLikes) {
    boxes.likes = { x: padX, y: curY, w: contentW, h: K.likesH * u };
    curY += K.likesH * u;
  }

  if (hasCaption) {
    const lines = measure.wrap(texts.caption, font(K.capSize * u, 400, FONT_SANS), contentW, K.capMaxLines);
    if (lines.length) {
      if (hasName) {
        curY += K.boldNameGap * u;
        boxes.captionAuthor = { x: padX, y: curY, w: contentW, h: K.boldNameH * u };
        curY += K.boldNameH * u + K.capGapAfterName * u;
      } else {
        curY += K.boldNameGap * u;
      }
      const ch = lines.length * K.capLineH * u;
      boxes.caption = { x: padX, y: curY, w: contentW, h: ch };
      curY += ch;
    }
  }

  if (hasDate) {
    curY += K.dateGap * u;
    boxes.date = { x: padX, y: curY, w: contentW, h: K.dateH * u };
    curY += K.dateH * u;
  }

  const height = Math.round(curY + K.bottomPad * u);
  const theme: SocialTheme = options.theme === 'dark' ? 'dark' : 'light';
  return { width: photoW, height, photo, boxes, photoRadius: 0, stampAnchorRect: photo, tone: theme };
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const theme: SocialTheme = d.options.theme === 'dark' ? 'dark' : 'light';
  const c = SOCIAL_COLORS[theme];
  const accent = String(d.options.accent);
  const ring = Boolean(d.options.ring);
  const { boxes, photo } = d.layout;

  // 1. 卡片铺满画布（无外边距、直角）
  ctx.fillStyle = c.card;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 2. 头部
  if (boxes.avatar) {
    const a = boxes.avatar;
    drawInitialAvatar(ctx, a.x, a.y, a.w, d.texts.name || '', accent, 'circle', u);
    if (ring) {
      const rw = K.ringW * u;
      const r = a.w / 2 + K.ringGap * u + rw / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(a.x + a.w / 2, a.y + a.h / 2, r, 0, Math.PI * 2);
      ctx.strokeStyle = accent;
      ctx.lineWidth = rw;
      ctx.stroke();
      ctx.restore();
    }
  }
  if (boxes.name && d.texts.name) {
    drawTextInBox(ctx, d.texts.name, boxes.name, {
      size: K.nameSize * u, weight: 700, family: FONT_SANS, color: c.fg, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.location && d.texts.location) {
    drawTextInBox(ctx, d.texts.location, boxes.location, {
      size: K.locSize * u, weight: 400, family: FONT_SANS, color: c.fg, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.more) {
    drawIcon(ctx, 'more', boxes.more.x, boxes.more.y, boxes.more.w, c.fg);
  }

  // 3. 整宽照片（直角）
  drawPhoto(ctx, d.photo, photo, 0);

  // 4. 操作行
  if (boxes.actions) {
    const a = boxes.actions;
    const iconS = K.actIcon * u;
    const iy = a.y + (a.h - iconS) / 2;
    const lw24 = (K.actLineW / K.actIcon) * 24;
    drawIcon(ctx, 'heart', a.x + 1.6 * u, iy, iconS, c.fg, { fill: false, lineWidth: lw24 });
    drawIcon(ctx, 'comment', a.x + 5.8 * u, iy, iconS, c.fg, { fill: false, lineWidth: lw24 });
    drawIcon(ctx, 'send', a.x + 10.0 * u, iy, iconS, c.fg, { fill: false, lineWidth: lw24 });
    drawIcon(ctx, 'bookmark', a.x + a.w - K.padX * u - iconS, iy, iconS, c.fg, { fill: false, lineWidth: lw24 });
  }

  // 5. likes / 加粗名字 / 说明文字 / 日期
  if (boxes.likes && d.texts.likes) {
    drawTextInBox(ctx, d.texts.likes, boxes.likes, {
      size: K.likesSize * u, weight: 700, family: FONT_SANS, color: c.fg, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.captionAuthor && d.texts.name) {
    drawTextInBox(ctx, d.texts.name, boxes.captionAuthor, {
      size: K.capSize * u, weight: 700, family: FONT_SANS, color: c.fg, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.caption && d.texts.caption) {
    const fStr = font(K.capSize * u, 400, FONT_SANS);
    const lines = d.measure.wrap(d.texts.caption, fStr, boxes.caption.w, K.capMaxLines);
    drawLines(ctx, lines, boxes.caption, K.capLineH * u, fStr, c.fg, 'left');
  }
  if (boxes.date && d.texts.date) {
    drawTextInBox(ctx, d.texts.date, boxes.date, {
      size: K.dateSize * u, weight: 400, family: FONT_SANS, color: c.muted, align: 'left',
      letterSpacing: '0.04em', minScale: 0.75,
    });
  }
}

export const squareStyle: BorderStyleDef = {
  id: 'square',
  category: 'social',
  labelKey: 'border.style.square',
  descKey: 'border.styleDesc.square',
  slots: [
    { id: 'name', labelKey: 'border.slot.square.name', defaultTemplate: '{author}' },
    { id: 'location', labelKey: 'border.slot.square.location', defaultTemplate: '{world}' },
    { id: 'likes', labelKey: 'border.slot.square.likes', defaultTemplate: '', defaultHidden: true },
    { id: 'caption', labelKey: 'border.slot.square.caption', defaultTemplate: '', multiline: true },
    { id: 'date', labelKey: 'border.slot.square.date', defaultTemplate: '{date}' },
  ],
  options: [
    {
      kind: 'choice', id: 'theme', labelKey: 'border.opt.square.theme', default: 'light',
      choices: [
        { id: 'light', labelKey: 'border.opt.square.theme.light' },
        { id: 'dark', labelKey: 'border.opt.square.theme.dark' },
      ],
    },
    { kind: 'color', id: 'accent', labelKey: 'border.opt.square.accent', default: '#7c8cf8', swatches: SOCIAL_ACCENT_SWATCHES },
    { kind: 'toggle', id: 'ring', labelKey: 'border.opt.square.ring', default: true },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'tr' },
  fonts: [font(20, 400, FONT_SANS), font(20, 600, FONT_SANS), font(20, 700, FONT_SANS)],
  layout,
  draw,
};
