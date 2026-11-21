/**
 * 好友动态（todo-80 C）：严格按 todo-80 给定数值排版，左方圆角头像 + 右侧动态与点赞栏。
 * 遵守 todo-70 §3 与 todo-80 红线：不使用平台专属色值或 Logo。
 */
import { drawPhoto } from '../draw/photo';
import { drawIcon, roundRectPath } from '../draw/shapes';
import { drawLines, drawTextInBox } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';
import { SOCIAL_ACCENT_SWATCHES, SOCIAL_COLORS, drawInitialAvatar, type SocialTheme } from './socialTheme';

const K = {
  p: 3.0,
  avatar: 7.0,
  colGap: 1.8,
  nameTopOff: 0.2,
  nameSize: 2.2,
  nameH: 2.8,
  textGap: 0.8,
  textSize: 2.1,
  textLineH: 3.1,
  textMaxLines: 8,
  photoGap: 1.2,
  locGap: 1.2,
  locSize: 1.7,
  locIconGap: 0.5,
  locH: 2.2,
  timeGap: 0.8,
  timeH: 2.8,
  timeSize: 1.6,
  pillW: 3.6,
  pillH: 2.2,
  pillR: 0.4,
  dotD: 0.45,
  dotGap: 0.7,
  likesGap: 1.0,
  likesR: 0.4,
  likesPad: 1.0,
  likesHeart: 1.6,
  likesHeartGap: 0.6,
  likesSize: 1.6,
  likesLineH: 2.4,
  likesMaxLines: 3,
  triX: 2.0,
  triH: 0.9,
  triBase: 1.8,
} as const;

const NAME_COLOR_SWATCHES = ['#4f6a9a', '#3f7f73', '#8a5a9e', '#a0603d'] as const;

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options, measure } = p;
  const pad = Math.round(K.p * u);
  const av = K.avatar * u;
  const x0 = Math.round(pad + av + K.colGap * u);
  const width = x0 + photoW + pad;

  const hasName = !!texts.name;
  const hasText = !!texts.text;
  const hasLoc = !!texts.location;
  const hasTime = !!texts.time;
  const hasLikes = !!texts.likes;

  const boxes: BorderLayout['boxes'] = {
    avatar: { x: pad, y: pad, w: av, h: av },
  };

  let curY = pad;
  let hasAbove = false;

  if (hasName) {
    const ny = pad + K.nameTopOff * u;
    boxes.name = { x: x0, y: ny, w: photoW, h: K.nameH * u };
    curY = ny + K.nameH * u;
    hasAbove = true;
  }

  if (hasText) {
    const lines = measure.wrap(texts.text, font(K.textSize * u, 400, FONT_SANS), photoW, K.textMaxLines);
    if (lines.length) {
      const ty = hasAbove ? curY + K.textGap * u : pad;
      const th = lines.length * K.textLineH * u;
      boxes.text = { x: x0, y: ty, w: photoW, h: th };
      curY = ty + th;
      hasAbove = true;
    }
  }

  const photoY = Math.round(hasAbove ? curY + K.photoGap * u : pad);
  const photo: Rect = { x: x0, y: photoY, w: photoW, h: photoH };
  curY = photoY + photoH;

  if (hasLoc) {
    curY += K.locGap * u;
    boxes.location = { x: x0, y: curY, w: photoW, h: K.locH * u };
    curY += K.locH * u;
  }

  if (hasTime) {
    curY += K.timeGap * u;
    boxes.timeRow = { x: x0, y: curY, w: photoW, h: K.timeH * u };
    curY += K.timeH * u;
  }

  if (hasLikes) {
    const listX = K.likesPad * u + K.likesHeart * u + K.likesHeartGap * u;
    const listW = Math.max(1, photoW - listX - K.likesPad * u);
    const lines = measure.wrap(texts.likes, font(K.likesSize * u, 500, FONT_SANS), listW, K.likesMaxLines);
    if (lines.length) {
      curY += K.likesGap * u;
      const lh = lines.length * K.likesLineH * u + K.likesPad * u * 2;
      boxes.likes = { x: x0, y: curY, w: photoW, h: lh };
      curY += lh;
    }
  }

  const height = Math.round(Math.max(pad + av, curY) + pad);
  const theme: SocialTheme = options.theme === 'dark' ? 'dark' : 'light';
  return { width, height, photo, boxes, photoRadius: 0, stampAnchorRect: photo, tone: theme };
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const theme: SocialTheme = d.options.theme === 'dark' ? 'dark' : 'light';
  const c = SOCIAL_COLORS[theme];
  const nameColor = String(d.options.nameColor);
  const accent = String(d.options.accent);
  const { boxes, photo } = d.layout;

  // 1. 画布底色（无外圈、无圆角）
  ctx.fillStyle = c.card;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 2. 左列圆角方形头像
  if (boxes.avatar) {
    drawInitialAvatar(ctx, boxes.avatar.x, boxes.avatar.y, boxes.avatar.w, d.texts.name || '', accent, 'rounded', u);
  }

  // 3. 名字 + 正文
  if (boxes.name && d.texts.name) {
    drawTextInBox(ctx, d.texts.name, boxes.name, {
      size: K.nameSize * u, weight: 600, family: FONT_SANS, color: nameColor, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.text && d.texts.text) {
    const fStr = font(K.textSize * u, 400, FONT_SANS);
    const lines = d.measure.wrap(d.texts.text, fStr, boxes.text.w, K.textMaxLines);
    drawLines(ctx, lines, boxes.text, K.textLineH * u, fStr, c.fg, 'left');
  }

  // 4. 照片（直角）
  drawPhoto(ctx, d.photo, photo, 0);

  // 5. 地点行（前导 location 图标）
  if (boxes.location && d.texts.location) {
    const lb = boxes.location;
    const iconS = K.locSize * u;
    drawIcon(ctx, 'location', lb.x, lb.y + (lb.h - iconS) / 2, iconS, nameColor, { fill: false, lineWidth: 1.8 });
    const tx = lb.x + iconS + K.locIconGap * u;
    drawTextInBox(ctx, d.texts.location, { x: tx, y: lb.y, w: Math.max(1, lb.x + lb.w - tx), h: lb.h }, {
      size: K.locSize * u, weight: 400, family: FONT_SANS, color: nameColor, align: 'left', minScale: 0.75,
    });
  }

  // 6. 时间行 + 右侧两点胶囊
  if (boxes.timeRow && d.texts.time) {
    const tb = boxes.timeRow;
    const pw = K.pillW * u;
    const ph = K.pillH * u;
    const px = tb.x + tb.w - pw;
    const py = tb.y + (tb.h - ph) / 2;

    drawTextInBox(ctx, d.texts.time, { x: tb.x, y: tb.y, w: Math.max(1, tb.w - pw - 1.0 * u), h: tb.h }, {
      size: K.timeSize * u, weight: 400, family: FONT_SANS, color: c.muted, align: 'left', minScale: 0.75,
    });

    ctx.save();
    roundRectPath(ctx, px, py, pw, ph, K.pillR * u);
    ctx.fillStyle = c.soft;
    ctx.fill();
    const dotR = (K.dotD * u) / 2;
    const halfSpan = (K.dotGap * u + K.dotD * u) / 2;
    const cx = px + pw / 2;
    const cy = py + ph / 2;
    ctx.fillStyle = nameColor;
    ctx.beginPath();
    ctx.arc(cx - halfSpan, cy, dotR, 0, Math.PI * 2);
    ctx.arc(cx + halfSpan, cy, dotR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 7. 点赞框 + 左上小三角 + 线框爱心 + 名单（最多 3 行）
  if (boxes.likes && d.texts.likes) {
    const lb = boxes.likes;
    ctx.save();
    roundRectPath(ctx, lb.x, lb.y, lb.w, lb.h, K.likesR * u);
    ctx.fillStyle = c.soft;
    ctx.fill();

    // 左上小三角
    const tx = lb.x + K.triX * u;
    const halfBase = (K.triBase * u) / 2;
    ctx.beginPath();
    ctx.moveTo(tx, lb.y - K.triH * u);
    ctx.lineTo(tx - halfBase, lb.y + 0.5);
    ctx.lineTo(tx + halfBase, lb.y + 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const pad = K.likesPad * u;
    const heartS = K.likesHeart * u;
    const lineH = K.likesLineH * u;
    drawIcon(ctx, 'heart', lb.x + pad, lb.y + pad + (lineH - heartS) / 2, heartS, nameColor, { fill: false, lineWidth: 1.8 });

    const listX = lb.x + pad + heartS + K.likesHeartGap * u;
    const listW = Math.max(1, lb.x + lb.w - listX - pad);
    const fStr = font(K.likesSize * u, 500, FONT_SANS);
    const lines = d.measure.wrap(d.texts.likes, fStr, listW, K.likesMaxLines);
    drawLines(ctx, lines, { x: listX, y: lb.y + pad, w: listW, h: lb.h - pad * 2 }, lineH, fStr, nameColor, 'left');
  }
}

export const momentsStyle: BorderStyleDef = {
  id: 'moments',
  category: 'social',
  labelKey: 'border.style.moments',
  descKey: 'border.styleDesc.moments',
  slots: [
    { id: 'name', labelKey: 'border.slot.moments.name', defaultTemplate: '{author}' },
    { id: 'text', labelKey: 'border.slot.moments.text', defaultTemplate: '', multiline: true },
    { id: 'location', labelKey: 'border.slot.moments.location', defaultTemplate: '{world}' },
    { id: 'time', labelKey: 'border.slot.moments.time', defaultTemplate: '{datetime}' },
    { id: 'likes', labelKey: 'border.slot.moments.likes', defaultTemplate: '{players}' },
  ],
  options: [
    {
      kind: 'choice', id: 'theme', labelKey: 'border.opt.moments.theme', default: 'light',
      choices: [
        { id: 'light', labelKey: 'border.opt.moments.theme.light' },
        { id: 'dark', labelKey: 'border.opt.moments.theme.dark' },
      ],
    },
    { kind: 'color', id: 'nameColor', labelKey: 'border.opt.moments.nameColor', default: '#4f6a9a', swatches: NAME_COLOR_SWATCHES },
    { kind: 'color', id: 'accent', labelKey: 'border.opt.moments.accent', default: '#7c8cf8', swatches: SOCIAL_ACCENT_SWATCHES },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'tr' },
  fonts: [font(20, 400, FONT_SANS), font(20, 500, FONT_SANS), font(20, 600, FONT_SANS)],
  layout,
  draw,
};
