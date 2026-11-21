/**
 * VR 相纸相框（拍立得式打印卡片）：宽留白相纸 + 底部留言区 + 冰青色分隔条与拍摄者脚标。
 * 遵守 todo-70 §3 / §6：不含任何官方 Logo 或品牌名，全部尺寸按 u 缩放，照片完整不裁切。
 */
import { isDarkColor, mixHex, withAlpha } from '../draw/color';
import { drawPhoto } from '../draw/photo';
import { hairline, roundRectPath, seededRandom, withShadow } from '../draw/shapes';
import { drawTextInBox, setTabularNums } from '../draw/text';
import { FONT_MONO, FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';

const K = {
  outer: 3.0,
  side: 4.2,
  sideTight: 3.2,
  chinEmpty: 10.5,
  chinTop: 3.2,
  chinBot: 3.8,
  noteSize: 2.95,
  noteH: 3.8,
  dateSize: 1.85,
  dateH: 2.5,
  divGapTop: 1.8,
  divGapBot: 1.8,
  authorSize: 1.9,
  authorH: 2.5,
  subSize: 1.65,
  subH: 2.2,
  subGap: 0.5,
  tagSize: 1.65,
  tagH: 3.0,
  tagPadX: 1.3,
  cardRadius: 1.8,
  photoRadius: 0.9,
} as const;

const ACCENT_SWATCHES = ['#22c3e6', '#6f82f5', '#f07aa6', '#4ac795', '#f0a74f'] as const;

interface PaperPalette {
  outer: string;
  card: string;
  fg: string;
  muted: string;
  dark: boolean;
}

const PAPERS: Record<string, PaperPalette> = {
  white: { outer: '#e7eaef', card: '#faf9f5', fg: '#171b22', muted: '#5d6673', dark: false },
  warm:  { outer: '#e3dcd0', card: '#f4eee2', fg: '#26201a', muted: '#6d6358', dark: false },
  ice:   { outer: '#dce6ee', card: '#eef5f9', fg: '#15202b', muted: '#556778', dark: false },
  dark:  { outer: '#0b0e14', card: '#161b23', fg: '#eef2f7', muted: '#8b96a6', dark: true },
};

function paletteOf(paperOpt: unknown): PaperPalette {
  return PAPERS[String(paperOpt)] ?? PAPERS.white;
}

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, aspect, texts, options, measure } = p;
  const rounded = Boolean(options.rounded);
  const outer = rounded ? Math.round(K.outer * u) : 0;
  const side = Math.round((aspect === 'ultraTall' ? K.sideTight : K.side) * u);

  const photo: Rect = { x: outer + side, y: outer + side, w: photoW, h: photoH };
  const cardW = photoW + side * 2;
  const width = cardW + outer * 2;
  const innerX = photo.x;
  const innerW = photoW;

  const hasNote = !!texts.note;
  const hasDate = !!texts.date;
  const hasAuthor = !!texts.author;
  const hasSub = !!texts.sub;
  const hasTag = !!texts.tag;
  const hasRow1 = hasNote || hasDate;
  const hasLeft2 = hasAuthor || hasSub;
  const hasRow2 = hasLeft2 || hasTag;

  const boxes: BorderLayout['boxes'] = {};
  let curY = photo.y + photoH;

  if (hasRow1) {
    curY += K.chinTop * u;
    const noteH = K.noteH * u;
    const dateH = K.dateH * u;
    const stacked = hasNote && hasDate && innerW < 36 * u;

    if (hasNote && hasDate && !stacked) {
      const rawDateW = measure.width(texts.date, font(K.dateSize * u, 500, FONT_MONO));
      const dateW = Math.min(innerW * 0.36, Math.max(8 * u, rawDateW + 0.8 * u));
      const gap = 1.6 * u;
      const noteW = Math.max(1, innerW - dateW - gap);
      boxes.note = { x: innerX, y: curY, w: noteW, h: noteH };
      boxes.date = { x: innerX + innerW - dateW, y: curY + (noteH - dateH) / 2, w: dateW, h: dateH };
      curY += noteH;
    } else if (hasNote && hasDate && stacked) {
      boxes.note = { x: innerX, y: curY, w: innerW, h: noteH };
      curY += noteH + 0.7 * u;
      boxes.date = { x: innerX, y: curY, w: innerW, h: dateH };
      curY += dateH;
    } else if (hasNote) {
      boxes.note = { x: innerX, y: curY, w: innerW, h: noteH };
      curY += noteH;
    } else {
      boxes.date = { x: innerX, y: curY, w: innerW, h: dateH };
      curY += dateH;
    }
  }

  if (hasRow1 && hasRow2) {
    curY += K.divGapTop * u;
    const divH = Math.max(1, 0.24 * u);
    boxes.divider = { x: innerX, y: curY, w: innerW, h: divH };
    curY += divH;
  }

  if (hasRow2) {
    curY += (hasRow1 ? K.divGapBot : K.chinTop) * u;
    const authorH = K.authorH * u;
    const subH = K.subH * u;
    const subGap = K.subGap * u;
    const tagH = K.tagH * u;
    const leftBlockH = (hasAuthor ? authorH : 0) + (hasAuthor && hasSub ? subGap : 0) + (hasSub ? subH : 0);

    let tagW = 0;
    if (hasTag) {
      const rawTagW = measure.width(texts.tag, font(K.tagSize * u, 600, FONT_SANS));
      tagW = Math.min(innerW * 0.34, Math.max(5.5 * u, rawTagW + K.tagPadX * 2 * u + 1.8 * u));
    }

    const stackTag = hasLeft2 && hasTag && innerW - tagW - 1.6 * u < 14 * u;
    if (stackTag) {
      let ly = curY;
      if (hasAuthor) { boxes.author = { x: innerX, y: ly, w: innerW, h: authorH }; ly += authorH + subGap; }
      if (hasSub) { boxes.sub = { x: innerX, y: ly, w: innerW, h: subH }; ly += subH; }
      curY = ly + 1.0 * u;
      boxes.tag = { x: innerX, y: curY, w: Math.min(innerW, tagW), h: tagH };
      curY += tagH;
    } else {
      const rowH = Math.max(leftBlockH, hasTag ? tagH : 0);
      const leftW = hasTag ? Math.max(1, innerW - tagW - 1.6 * u) : innerW;
      if (hasLeft2) {
        let ly = curY + (rowH - leftBlockH) / 2;
        if (hasAuthor) {
          boxes.author = { x: innerX, y: ly, w: leftW, h: authorH };
          ly += authorH + subGap;
        }
        if (hasSub) {
          boxes.sub = { x: innerX, y: ly, w: leftW, h: subH };
        }
      }
      if (hasTag) {
        boxes.tag = { x: innerX + innerW - tagW, y: curY + (rowH - tagH) / 2, w: tagW, h: tagH };
      }
      curY += rowH;
    }
  }

  const minBottom = photo.y + photoH + Math.round(K.chinEmpty * u);
  const cardBottom = Math.max(minBottom, Math.round(curY + K.chinBot * u));
  const height = cardBottom + outer;
  boxes._card = { x: outer, y: outer, w: cardW, h: cardBottom - outer };

  const photoRadius = rounded ? Math.min(K.photoRadius * u, Math.min(photoW, photoH) * 0.02) : 0;
  const pal = paletteOf(options.paper);
  return {
    width, height, photo, boxes, photoRadius, stampAnchorRect: photo,
    tone: pal.dark ? 'dark' : 'light',
  };
}

/** 纸面极淡颗粒质感（跳过照片区域） */
function drawPaperGrain(
  ctx: CanvasRenderingContext2D, card: Rect, photo: Rect, u: number, dark: boolean, seed: number,
): void {
  const rand = seededRandom(seed ^ 0x51a7c3d1);
  const count = 140;
  ctx.save();
  ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.032)' : 'rgba(20, 24, 32, 0.028)';
  for (let i = 0; i < count; i++) {
    const x = card.x + rand() * card.w;
    const y = card.y + rand() * card.h;
    if (x >= photo.x && x <= photo.x + photo.w && y >= photo.y && y <= photo.y + photo.h) continue;
    const r = (0.10 + rand() * 0.16) * u;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 相纸四角取景刻度（画在留白内，不压照片） */
function drawCornerMarks(
  ctx: CanvasRenderingContext2D, card: Rect, photo: Rect, u: number, color: string,
): void {
  const gap = 0.85 * u;
  const maxLen = Math.min(photo.x - card.x - gap * 1.4, photo.y - card.y - gap * 1.4);
  const len = Math.max(0.9 * u, Math.min(1.6 * u, maxLen));
  if (len <= 0) return;

  const x0 = photo.x - gap;
  const y0 = photo.y - gap;
  const x1 = photo.x + photo.w + gap;
  const y1 = photo.y + photo.h + gap;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(hairline(u), 0.14 * u);
  ctx.lineCap = 'round';
  ctx.beginPath();
  // TL
  ctx.moveTo(x0, y0 + len); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0);
  // TR
  ctx.moveTo(x1 - len, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + len);
  // BL
  ctx.moveTo(x0, y1 - len); ctx.lineTo(x0, y1); ctx.lineTo(x0 + len, y1);
  // BR
  ctx.moveTo(x1 - len, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - len);
  ctx.stroke();
  ctx.restore();
}

/** 原创双层相片小图标（仅用于脚标胶囊内） */
function drawMiniPrintGlyph(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string, lw: number,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'round';
  // 外相纸框 + 底部较宽下巴
  roundRectPath(ctx, x, y, s, s, s * 0.14);
  ctx.stroke();
  ctx.beginPath();
  ctx.rect(x + s * 0.18, y + s * 0.16, s * 0.64, s * 0.48);
  ctx.stroke();
  ctx.restore();
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const pal = paletteOf(d.options.paper);
  const rounded = Boolean(d.options.rounded);
  const texture = Boolean(d.options.texture);
  const accent = String(d.options.accent);
  const accentText = pal.dark ? accent : (isDarkColor(accent) ? accent : mixHex(accent, '#0a1622', 0.36));

  // 1. 铺满整个画布背景
  ctx.fillStyle = rounded ? pal.outer : pal.card;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 2. 实体相纸卡片主体
  const card = d.layout.boxes._card;
  const cardR = rounded ? K.cardRadius * u : 0;
  if (rounded) {
    withShadow(ctx, {
      color: pal.dark ? 'rgba(0, 0, 0, 0.46)' : 'rgba(18, 24, 34, 0.14)',
      blur: 2.2 * u,
      y: 0.7 * u,
    }, () => {
      roundRectPath(ctx, card.x, card.y, card.w, card.h, cardR);
      ctx.fillStyle = pal.card;
      ctx.fill();
    });
    ctx.save();
    roundRectPath(ctx, card.x, card.y, card.w, card.h, cardR);
    ctx.strokeStyle = pal.dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 20, 30, 0.07)';
    ctx.lineWidth = hairline(u);
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.fillStyle = pal.card;
    ctx.fillRect(card.x, card.y, card.w, card.h);
  }

  if (texture) {
    ctx.save();
    roundRectPath(ctx, card.x, card.y, card.w, card.h, cardR);
    ctx.clip();
    drawPaperGrain(ctx, card, d.layout.photo, u, pal.dark, d.seed);
    ctx.restore();
  }

  // 3. 留白四角微刻度 + 照片嵌入槽
  const { boxes, photo, photoRadius } = d.layout;
  drawCornerMarks(ctx, card, photo, u, withAlpha(accent, pal.dark ? 0.55 : 0.48));
  drawPhoto(ctx, d.photo, photo, photoRadius);

  // 照片外围细内嵌边（不遮挡照片内部）
  ctx.save();
  const lw = hairline(u);
  roundRectPath(ctx, photo.x - lw / 2, photo.y - lw / 2, photo.w + lw, photo.h + lw, photoRadius);
  ctx.strokeStyle = pal.dark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 20, 30, 0.10)';
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();

  // 4. 留言行 & 日期
  if (boxes.note && d.texts.note) {
    drawTextInBox(ctx, d.texts.note, boxes.note, {
      size: K.noteSize * u, weight: 600, family: FONT_SANS, color: pal.fg, align: 'left', minScale: 0.72,
    });
  }
  if (boxes.date && d.texts.date) {
    ctx.save();
    setTabularNums(ctx);
    const stacked = boxes.note && boxes.date.y > boxes.note.y + boxes.note.h * 0.5;
    drawTextInBox(ctx, d.texts.date, boxes.date, {
      size: K.dateSize * u, weight: 500, family: FONT_MONO, color: pal.muted,
      align: stacked ? 'left' : 'right', minScale: 1.6 / K.dateSize,
    });
    ctx.restore();
  }

  // 5. 冰青强调分隔条
  if (boxes.divider) {
    const db = boxes.divider;
    const cy = db.y + db.h / 2;
    const barW = Math.min(8.5 * u, db.w * 0.22);
    ctx.save();
    ctx.fillStyle = withAlpha(pal.fg, pal.dark ? 0.12 : 0.10);
    ctx.fillRect(db.x, cy - hairline(u) / 2, db.w, hairline(u));
    roundRectPath(ctx, db.x, db.y, barW, db.h, db.h / 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();
  }

  // 6. 脚标：拍摄者 + 附加信息 + 右侧胶囊标
  if (boxes.author && d.texts.author) {
    const ab = boxes.author;
    const dotR = 0.42 * u;
    const dotGap = 0.85 * u;
    ctx.save();
    ctx.beginPath();
    ctx.arc(ab.x + dotR, ab.y + ab.h / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();
    drawTextInBox(ctx, d.texts.author, {
      x: ab.x + dotR * 2 + dotGap, y: ab.y, w: Math.max(1, ab.w - dotR * 2 - dotGap), h: ab.h,
    }, { size: K.authorSize * u, weight: 600, family: FONT_SANS, color: pal.fg, align: 'left', minScale: 1.6 / K.authorSize });
  }

  if (boxes.sub && d.texts.sub) {
    drawTextInBox(ctx, d.texts.sub, boxes.sub, {
      size: K.subSize * u, weight: 400, family: FONT_SANS, color: pal.muted, align: 'left', minScale: 1.6 / K.subSize,
    });
  }

  if (boxes.tag && d.texts.tag) {
    const tb = boxes.tag;
    ctx.save();
    roundRectPath(ctx, tb.x, tb.y, tb.w, tb.h, tb.h / 2);
    ctx.fillStyle = withAlpha(accent, pal.dark ? 0.15 : 0.12);
    ctx.fill();
    ctx.strokeStyle = withAlpha(accent, pal.dark ? 0.45 : 0.42);
    ctx.lineWidth = hairline(u);
    ctx.stroke();
    ctx.restore();

    const glyphS = 1.45 * u;
    const padX = 1.0 * u;
    const glyphX = tb.x + padX;
    const glyphY = tb.y + (tb.h - glyphS) / 2;
    drawMiniPrintGlyph(ctx, glyphX, glyphY, glyphS, accentText, Math.max(hairline(u), 0.12 * u));

    const textX = glyphX + glyphS + 0.55 * u;
    drawTextInBox(ctx, d.texts.tag, {
      x: textX, y: tb.y, w: Math.max(1, tb.x + tb.w - padX - textX), h: tb.h,
    }, { size: K.tagSize * u, weight: 600, family: FONT_SANS, color: accentText, align: 'center', minScale: 1.6 / K.tagSize });
  }
}

export const vrcPrintStyle: BorderStyleDef = {
  id: 'vrcPrint',
  category: 'print',
  labelKey: 'border.style.vrcPrint',
  descKey: 'border.styleDesc.vrcPrint',
  slots: [
    { id: 'note', labelKey: 'border.slot.vrcPrint.note', defaultTemplate: '{world}' },
    { id: 'date', labelKey: 'border.slot.vrcPrint.date', defaultTemplate: '{date}' },
    { id: 'author', labelKey: 'border.slot.vrcPrint.author', defaultTemplate: '{author}' },
    { id: 'sub', labelKey: 'border.slot.vrcPrint.sub', defaultTemplate: '{time} · {players}' },
    { id: 'tag', labelKey: 'border.slot.vrcPrint.tag', defaultTemplate: '{region}' },
  ],
  options: [
    {
      kind: 'choice', id: 'paper', labelKey: 'border.opt.vrcPrint.paper', default: 'white',
      choices: [
        { id: 'white', labelKey: 'border.opt.vrcPrint.paper.white' },
        { id: 'warm', labelKey: 'border.opt.vrcPrint.paper.warm' },
        { id: 'ice', labelKey: 'border.opt.vrcPrint.paper.ice' },
        { id: 'dark', labelKey: 'border.opt.vrcPrint.paper.dark' },
      ],
    },
    { kind: 'color', id: 'accent', labelKey: 'border.opt.vrcPrint.accent', default: '#22c3e6', swatches: ACCENT_SWATCHES },
    { kind: 'toggle', id: 'rounded', labelKey: 'border.opt.vrcPrint.rounded', default: true },
    { kind: 'toggle', id: 'texture', labelKey: 'border.opt.vrcPrint.texture', default: true },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'br' },
  fonts: [
    font(20, 400, FONT_SANS),
    font(20, 600, FONT_SANS),
    font(20, 500, FONT_MONO),
  ],
  layout,
  draw,
};
