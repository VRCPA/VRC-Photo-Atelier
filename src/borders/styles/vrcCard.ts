/**
 * 世界名片（todo-78 B）：深/浅色资料卡，头部拍摄者首字母头像 + 徽标，中间照片，底部世界名与同房玩家胶囊。
 * 遵守 todo-70 §3：不含任何官方 Logo 或照抄界面。
 */
import { mixHex, withAlpha } from '../draw/color';
import { drawPhoto } from '../draw/photo';
import { drawIcon, hairline, roundRectPath } from '../draw/shapes';
import { drawTextInBox } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, MeasureFn, Rect } from '../types';
import { drawInitialAvatar } from './socialTheme';

const K = {
  outer: 3,          // 圆角开启时的卡片外圈
  pad: 4,            // 卡片内边距
  headerH: 8,        // 头部高
  headerGap: 2.2,    // 头部与照片间距
  avatar: 6,         // 头像直径
  avatarGap: 1.8,    // 头像与名字间距
  nameSize: 2.4,     // 名字字号
  metaSize: 1.7,     // 时间/地区字号
  badgeH: 3.2,       // 右上角徽标高
  badgeSize: 1.6,    // 徽标字号
  worldTop: 3.0,     // 照片与世界行间距
  worldSize: 3.0,    // 世界名字号
  worldIcon: 2.6,    // 世界 globe 图标大小
  worldH: 3.8,       // 世界行高
  playersGap: 1.6,   // 世界行与玩家标签行间距
  pillH: 3.2,        // 玩家胶囊高
  pillSize: 1.6,     // 玩家胶囊字号
  pillPadX: 1.2,     // 玩家胶囊左右内边距
  pillGapX: 0.9,     // 胶囊水平间距
  pillGapY: 0.9,     // 胶囊行距
  cardRadius: 2.4,   // 卡片圆角
  photoRadius: 1.8,  // 照片目标圆角（受 §6.7 上限约束）
} as const;

const ACCENT_SWATCHES = ['#5ec8e5', '#8b7cf6', '#f2a65a', '#5fd08b', '#f06fa4'] as const;

interface PillItem {
  label: string;
  isMore: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 拆解 players 文本（按顿号），并正确提取末尾原有的 +N 后缀 */
function parsePlayers(raw: string): { names: string[]; extra: number } {
  const trimmed = raw.trim();
  if (!trimmed) return { names: [], extra: 0 };
  const parts = trimmed.split('、').map(s => s.trim()).filter(Boolean);
  let extra = 0;
  const names: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let tok = parts[i];
    if (i === parts.length - 1) {
      const m = /\s*\+(\d+)$/.exec(tok);
      if (m) {
        extra += parseInt(m[1], 10);
        tok = tok.slice(0, m.index).trim();
      }
    }
    if (tok) names.push(tok);
  }
  return { names, extra };
}

/** 将玩家胶囊排成最多 2 行，放不下的合并进 +N（累加原有 +N） */
function packPlayerPills(
  raw: string, x0: number, y0: number, maxW: number, u: number, measure: MeasureFn,
): { pills: PillItem[]; rows: number; height: number } {
  const { names, extra } = parsePlayers(raw);
  if (!names.length && extra <= 0) return { pills: [], rows: 0, height: 0 };

  const pillFont = font(K.pillSize * u, 500, FONT_SANS);
  const pillH = K.pillH * u;
  const padX = K.pillPadX * u;
  const gapX = K.pillGapX * u;
  const gapY = K.pillGapY * u;
  const maxPillW = Math.max(10 * u, maxW * 0.48);

  const measurePill = (label: string) => Math.min(maxPillW, Math.max(4 * u, measure.width(label, pillFont) + padX * 2));

  // 逐行排入，最多 2 行
  const placed: { label: string; isMore: boolean; row: number; x: number; w: number }[] = [];
  let row = 0;
  let cx = 0;
  let overflowCount = extra;

  for (let i = 0; i < names.length; i++) {
    const label = names[i];
    const w = measurePill(label);
    if (cx > 0 && cx + gapX + w > maxW) {
      if (row === 0) {
        row = 1;
        cx = 0;
      } else {
        overflowCount += names.length - i;
        break;
      }
    }
    const px = cx > 0 ? cx + gapX : 0;
    if (px + w > maxW && cx === 0) {
      placed.push({ label, isMore: false, row, x: 0, w: Math.min(w, maxW) });
      cx = Math.min(w, maxW);
    } else {
      placed.push({ label, isMore: false, row, x: px, w });
      cx = px + w;
    }
  }

  if (overflowCount > 0) {
    // 尝试将 +N 胶囊放入最后一行，若放不下则回退已放置的胶囊并累加 N
    for (;;) {
      const moreLabel = `+${overflowCount}`;
      const moreW = Math.min(maxW, Math.max(4.4 * u, measure.width(moreLabel, pillFont) + padX * 2));
      const last = placed[placed.length - 1];
      if (!last) {
        placed.push({ label: moreLabel, isMore: true, row: 0, x: 0, w: moreW });
        break;
      }
      const nextX = last.x + last.w + gapX;
      if (nextX + moreW <= maxW) {
        placed.push({ label: moreLabel, isMore: true, row: last.row, x: nextX, w: moreW });
        break;
      }
      if (last.row === 0) {
        placed.push({ label: moreLabel, isMore: true, row: 1, x: 0, w: moreW });
        break;
      }
      // 第 2 行放不下：退掉最后一个普通胶囊
      const popped = placed.pop();
      if (popped && !popped.isMore) overflowCount++;
      else break;
    }
  }

  const rows = placed.length ? Math.max(...placed.map(p => p.row)) + 1 : 0;
  const pills: PillItem[] = placed.map(p => ({
    label: p.label,
    isMore: p.isMore,
    x: x0 + p.x,
    y: y0 + p.row * (pillH + gapY),
    w: p.w,
    h: pillH,
  }));
  const height = rows > 0 ? rows * pillH + (rows - 1) * gapY : 0;
  return { pills, rows, height };
}

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options, measure } = p;
  const rounded = Boolean(options.rounded);
  const outer = rounded ? Math.round(K.outer * u) : 0;
  const pad = Math.round(K.pad * u);
  const x0 = outer + pad;
  const cardW = photoW + pad * 2;
  const width = cardW + outer * 2;

  const hasName = !!texts.name;
  const hasMeta = !!texts.meta;
  const hasBadge = !!texts.badge;
  const hasHeader = hasName || hasMeta || hasBadge;
  const hasWorld = !!texts.world;
  const hasPlayers = !!(texts.players && texts.players.trim());

  const boxes: BorderLayout['boxes'] = {};
  let curY = outer + pad;

  if (hasHeader) {
    const headerTop = curY;
    const headerH = K.headerH * u;
    const av = K.avatar * u;
    boxes.avatar = { x: x0, y: headerTop + (headerH - av) / 2, w: av, h: av };

    let badgeW = 0;
    if (hasBadge) {
      const bw = Math.min(photoW * 0.34, Math.max(5 * u, measure.width(texts.badge, font(K.badgeSize * u, 600, FONT_SANS)) + 2.2 * u));
      badgeW = bw;
      const bh = K.badgeH * u;
      boxes.badge = { x: x0 + photoW - bw, y: headerTop + (headerH - bh) / 2, w: bw, h: bh };
    }

    const tx = x0 + av + K.avatarGap * u;
    const tw = Math.max(1, photoW - av - K.avatarGap * u - (badgeW ? badgeW + 1.4 * u : 0));
    const nameH = K.nameSize * 1.24 * u;
    const metaH = K.metaSize * 1.24 * u;
    const lineGap = 0.45 * u;

    if (hasName && hasMeta) {
      const ny = headerTop + (headerH - (nameH + lineGap + metaH)) / 2;
      boxes.name = { x: tx, y: ny, w: tw, h: nameH };
      boxes.meta = { x: tx, y: ny + nameH + lineGap, w: tw, h: metaH };
    } else if (hasName) {
      boxes.name = { x: tx, y: headerTop + (headerH - nameH) / 2, w: tw, h: nameH };
    } else if (hasMeta) {
      boxes.meta = { x: tx, y: headerTop + (headerH - metaH) / 2, w: tw, h: metaH };
    }

    curY = headerTop + headerH + K.headerGap * u;
  }

  const photoY = Math.round(curY);
  const photo: Rect = { x: x0, y: photoY, w: photoW, h: photoH };
  curY = photoY + photoH;

  if (hasWorld) {
    curY += K.worldTop * u;
    boxes.world = { x: x0, y: curY, w: photoW, h: K.worldH * u };
    curY += K.worldH * u;
  }

  if (hasPlayers) {
    const topGap = hasWorld ? K.playersGap * u : K.worldTop * u;
    const packed = packPlayerPills(texts.players, x0, curY + topGap, photoW, u, measure);
    if (packed.height > 0) {
      curY += topGap;
      boxes.players = { x: x0, y: curY, w: photoW, h: packed.height };
      curY += packed.height;
    }
  }

  const cardBottom = Math.round(curY + pad);
  const height = cardBottom + outer;
  boxes._card = { x: outer, y: outer, w: cardW, h: height - outer * 2 };

  const photoRadius = rounded ? Math.min(K.photoRadius * u, Math.min(photoW, photoH) * 0.02) : 0;
  const dark = options.theme !== 'light';
  return {
    width, height, photo, boxes, photoRadius, stampAnchorRect: photo,
    tone: dark ? 'dark' : 'light',
  };
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const dark = d.options.theme !== 'light';
  const rounded = Boolean(d.options.rounded);
  const accent = String(d.options.accent);

  const outerBg = dark ? '#0c0f15' : '#e5eaf0';
  const cardBg = dark ? '#14181f' : '#f5f7fa';
  const fg = dark ? '#f0f3f7' : '#181d24';
  const muted = dark ? '#8b96a6' : '#636d7a';
  const pillBg = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';
  const pillFg = dark ? '#d7dee8' : '#2f3742';

  // 1. 画布背景
  ctx.fillStyle = rounded ? outerBg : cardBg;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 2. 卡片主体 + accent 5% 渐变光晕
  const card = d.layout.boxes._card;
  const cardR = rounded ? K.cardRadius * u : 0;
  ctx.save();
  roundRectPath(ctx, card.x, card.y, card.w, card.h, cardR);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.clip();

  const glow = ctx.createLinearGradient(card.x, card.y, card.x + card.w * 0.85, card.y + card.h * 0.65);
  glow.addColorStop(0, withAlpha(accent, dark ? 0.06 : 0.05));
  glow.addColorStop(0.55, withAlpha(accent, dark ? 0.02 : 0.015));
  glow.addColorStop(1, withAlpha(accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(card.x, card.y, card.w, card.h);
  ctx.restore();

  if (rounded) {
    ctx.save();
    roundRectPath(ctx, card.x, card.y, card.w, card.h, cardR);
    ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.07)';
    ctx.lineWidth = hairline(u);
    ctx.stroke();
    ctx.restore();
  }

  const { boxes, photo, photoRadius } = d.layout;

  // 3. 头部：首字母头像、名字、meta、徽标
  if (boxes.avatar) {
    const a = boxes.avatar;
    drawInitialAvatar(
      ctx, a.x, a.y, a.w, d.texts.name || '',
      mixHex(dark ? cardBg : '#222b36', accent, 0.30),
      'circle', u,
      { color: withAlpha(accent, 0.45), width: hairline(u) },
    );
  }

  if (boxes.name && d.texts.name) {
    drawTextInBox(ctx, d.texts.name, boxes.name, {
      size: K.nameSize * u, weight: 600, family: FONT_SANS, color: fg, align: 'left', minScale: 0.75,
    });
  }
  if (boxes.meta && d.texts.meta) {
    drawTextInBox(ctx, d.texts.meta, boxes.meta, {
      size: K.metaSize * u, weight: 400, family: FONT_SANS, color: muted, align: 'left', minScale: 1.6 / K.metaSize,
    });
  }
  if (boxes.badge && d.texts.badge) {
    const b = boxes.badge;
    ctx.save();
    roundRectPath(ctx, b.x, b.y, b.w, b.h, b.h / 2);
    ctx.fillStyle = withAlpha(accent, dark ? 0.16 : 0.14);
    ctx.fill();
    ctx.strokeStyle = withAlpha(accent, dark ? 0.42 : 0.45);
    ctx.lineWidth = hairline(u);
    ctx.stroke();
    ctx.restore();
    const padX = 0.8 * u;
    drawTextInBox(ctx, d.texts.badge, { x: b.x + padX, y: b.y, w: Math.max(1, b.w - padX * 2), h: b.h }, {
      size: K.badgeSize * u, weight: 600, family: FONT_SANS, color: dark ? accent : mixHex(accent, '#000000', 0.28),
      align: 'center', minScale: 1,
    });
  }

  // 4. 照片
  drawPhoto(ctx, d.photo, photo, photoRadius);

  // 5. 世界行
  if (boxes.world && d.texts.world) {
    const wb = boxes.world;
    const iconS = K.worldIcon * u;
    const gap = 1.0 * u;
    drawIcon(ctx, 'globe', wb.x, wb.y + (wb.h - iconS) / 2, iconS, accent, { lineWidth: 1.9 });
    drawTextInBox(ctx, d.texts.world, {
      x: wb.x + iconS + gap, y: wb.y, w: Math.max(1, wb.w - iconS - gap), h: wb.h,
    }, { size: K.worldSize * u, weight: 700, family: FONT_SANS, color: fg, align: 'left', minScale: 0.75 });
  }

  // 6. 玩家标签胶囊（最多 2 行 + 自动 +N）
  if (boxes.players && d.texts.players) {
    const pb = boxes.players;
    const { pills } = packPlayerPills(d.texts.players, pb.x, pb.y, pb.w, u, d.measure);
    for (const pill of pills) {
      ctx.save();
      roundRectPath(ctx, pill.x, pill.y, pill.w, pill.h, pill.h / 2);
      ctx.fillStyle = pill.isMore ? withAlpha(accent, dark ? 0.18 : 0.15) : pillBg;
      ctx.fill();
      ctx.restore();
      const padX = K.pillPadX * u * 0.75;
      drawTextInBox(ctx, pill.label, {
        x: pill.x + padX, y: pill.y, w: Math.max(1, pill.w - padX * 2), h: pill.h,
      }, {
        size: K.pillSize * u, weight: pill.isMore ? 600 : 500, family: FONT_SANS,
        color: pill.isMore ? (dark ? accent : mixHex(accent, '#000000', 0.28)) : pillFg,
        align: 'center', minScale: 1,
      });
    }
  }
}

export const vrcCardStyle: BorderStyleDef = {
  id: 'vrcCard',
  category: 'modern',
  labelKey: 'border.style.vrcCard',
  descKey: 'border.styleDesc.vrcCard',
  slots: [
    { id: 'name', labelKey: 'border.slot.vrcCard.name', defaultTemplate: '{author}' },
    { id: 'meta', labelKey: 'border.slot.vrcCard.meta', defaultTemplate: '{datetime} · {region}' },
    { id: 'world', labelKey: 'border.slot.vrcCard.world', defaultTemplate: '{world}' },
    { id: 'players', labelKey: 'border.slot.vrcCard.players', defaultTemplate: '{players}' },
    { id: 'badge', labelKey: 'border.slot.vrcCard.badge', defaultTemplate: '' },
  ],
  options: [
    { kind: 'color', id: 'accent', labelKey: 'border.opt.vrcCard.accent', default: '#5ec8e5', swatches: ACCENT_SWATCHES },
    {
      kind: 'choice', id: 'theme', labelKey: 'border.opt.vrcCard.theme', default: 'dark',
      choices: [
        { id: 'dark', labelKey: 'border.opt.vrcCard.theme.dark' },
        { id: 'light', labelKey: 'border.opt.vrcCard.theme.light' },
      ],
    },
    { kind: 'toggle', id: 'rounded', labelKey: 'border.opt.vrcCard.rounded', default: true },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'tr' },
  fonts: [font(20, 400, FONT_SANS), font(20, 500, FONT_SANS), font(20, 600, FONT_SANS), font(20, 700, FONT_SANS)],
  layout,
  draw,
};
