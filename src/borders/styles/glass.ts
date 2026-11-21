/**
 * 玻璃（todo-78 A）：照片模糊铺满背景、圆角浮起投影、底部二次模糊磨砂胶囊信息条。
 * 遵守 todo-70 §3：不含任何品牌 Logo 或字样。
 */
import { isDarkColor } from '../draw/color';
import { averageColor, drawBlurredCover, drawPhoto } from '../draw/photo';
import { drawIcon, hairline, roundRectPath, withShadow } from '../draw/shapes';
import { drawTextInBox } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';

const K = {
  margin: 6,         // 照片四周基础留白
  bottomExtra: 9,    // 有胶囊时底部额外空间
  pillH: 5.0,        // 底部胶囊高
  pillMinW: 24,      // 胶囊最小宽
  pillMaxRatio: 0.92,// 胶囊最大宽 / photoW
  pillPadX: 2.2,     // 胶囊左右内边距
  textSize: 2.0,     // 胶囊文字字号
  iconSize: 2.0,     // 胶囊图标大小
  iconGap: 0.75,     // 图标与文字间距
  sepGap: 1.4,       // 两段文字之间分隔宽
  cornerH: 3.4,      // 左上角小胶囊高
  cornerText: 1.65,  // 左上角小胶囊字号
  photoRadius: 2.2,  // 照片目标圆角（受 §6.7 2% 短边上限约束）
} as const;

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options, measure } = p;
  const marginScale = Number(options.margin) / 100;
  const pad = Math.round(K.margin * u * marginScale);

  const primary = texts.primary || '';
  const secondary = texts.secondary || '';
  const corner = texts.corner || '';
  const hasPill = !!(primary || secondary);
  const hasCorner = !!corner;

  const topPad = hasCorner ? Math.max(pad, Math.round((K.cornerH + 1.4) * u)) : pad;
  const bottomPad = pad + (hasPill ? Math.round(K.bottomExtra * u) : 0);

  const width = photoW + pad * 2;
  const height = topPad + photoH + bottomPad;
  const photo: Rect = { x: pad, y: topPad, w: photoW, h: photoH };
  const photoRadius = options.rounded ? Math.min(K.photoRadius * u, Math.min(photoW, photoH) * 0.02) : 0;

  const boxes: BorderLayout['boxes'] = {};

  if (hasCorner) {
    const cFont = font(K.cornerText * u, 500, FONT_SANS);
    const maxCW = Math.min(photoW * 0.55, width - pad * 2);
    const cw = Math.max(8 * u, Math.min(maxCW, measure.width(corner, cFont) + 2.8 * u));
    const ch = K.cornerH * u;
    const cy = Math.max(0.4 * u, (topPad - ch) / 2);
    boxes.corner = { x: pad, y: cy, w: cw, h: ch };
  }

  if (hasPill) {
    const pW = primary ? K.iconSize * u + K.iconGap * u + measure.width(primary, font(K.textSize * u, 600, FONT_SANS)) : 0;
    const sW = secondary ? K.iconSize * u + K.iconGap * u + measure.width(secondary, font(K.textSize * u, 400, FONT_SANS)) : 0;
    const sepW = primary && secondary ? K.sepGap * u * 2 : 0;
    const desiredW = pW + sW + sepW + K.pillPadX * u * 2;
    const maxW = photoW * K.pillMaxRatio;
    const minW = Math.min(K.pillMinW * u, maxW);
    const pillW = Math.max(minW, Math.min(maxW, desiredW));
    const pillH = K.pillH * u;
    const regionTop = topPad + photoH;
    const pillY = regionTop + (height - regionTop - pillH) / 2;
    boxes.pill = { x: pad + (photoW - pillW) / 2, y: pillY, w: pillW, h: pillH };
  }

  const toneOpt = String(options.tone);
  return {
    width, height, photo, boxes, photoRadius, stampAnchorRect: photo,
    tone: toneOpt === 'light' ? 'light' : 'dark',
  };
}

/** 对已画背景的局部区域取样做二次模糊 + 玻璃高光与内描边 */
function drawFrostedPill(
  ctx: CanvasRenderingContext2D,
  pill: Rect,
  dark: boolean,
  u: number,
  quality: 'preview' | 'export',
): void {
  const r = pill.h / 2;

  // 柔和外阴影
  withShadow(ctx, { blur: 1.8 * u, y: 0.6 * u, color: dark ? 'rgba(0,0,0,0.30)' : 'rgba(0,0,0,0.14)' }, () => {
    roundRectPath(ctx, pill.x, pill.y, pill.w, pill.h, r);
    ctx.fillStyle = dark ? 'rgba(18, 20, 26, 0.22)' : 'rgba(255, 255, 255, 0.22)';
    ctx.fill();
  });

  // 从主画布对应像素区域取样，缩到小离屏画布做二次模糊
  const t = ctx.getTransform();
  const sx = Math.abs(t.a) || 1;
  const sy = Math.abs(t.d) || 1;
  const px = Math.max(0, Math.floor(pill.x * sx + t.e));
  const py = Math.max(0, Math.floor(pill.y * sy + t.f));
  const pw = Math.min(ctx.canvas.width - px, Math.ceil(pill.w * sx));
  const ph = Math.min(ctx.canvas.height - py, Math.ceil(pill.h * sy));

  ctx.save();
  roundRectPath(ctx, pill.x, pill.y, pill.w, pill.h, r);
  ctx.clip();

  if (pw > 1 && ph > 1) {
    const cap = quality === 'preview' ? 96 : 160;
    const k = Math.min(1, cap / Math.max(pw, ph));
    const sw = Math.max(2, Math.round(pw * k));
    const sh = Math.max(2, Math.round(ph * k));
    const blur = Math.max(1.5, 1.4 * u * sx * k);
    const pad = Math.ceil(blur * 2);

    const src = document.createElement('canvas');
    src.width = sw + pad * 2;
    src.height = sh + pad * 2;
    const sctx = src.getContext('2d');
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const octx = out.getContext('2d');
    if (sctx && octx) {
      // 边缘拉伸避免模糊漏黑边
      sctx.imageSmoothingEnabled = true;
      sctx.drawImage(ctx.canvas, px, py, pw, ph, 0, 0, src.width, src.height);
      sctx.drawImage(ctx.canvas, px, py, pw, ph, pad, pad, sw, sh);
      octx.filter = `blur(${blur.toFixed(1)}px)`;
      octx.drawImage(src, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(out, pad, pad, sw, sh, pill.x, pill.y, pill.w, pill.h);
    }
    src.width = src.height = out.width = out.height = 0;
  }

  // 20% 亮/暗玻璃叠加
  ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.22)' : 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(pill.x, pill.y, pill.w, pill.h);

  // 顶部 1px 玻璃边缘高光
  const hl = ctx.createLinearGradient(pill.x, pill.y, pill.x, pill.y + pill.h * 0.45);
  hl.addColorStop(0, dark ? 'rgba(255, 255, 255, 0.20)' : 'rgba(255, 255, 255, 0.55)');
  hl.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = hl;
  ctx.fillRect(pill.x, pill.y, pill.w, pill.h * 0.45);
  ctx.restore();

  // 顶部高光细线 + 0.08u 白 35% 内描边
  const lw = hairline(u);
  ctx.save();
  roundRectPath(ctx, pill.x + lw / 2, pill.y + lw / 2, pill.w - lw, pill.h - lw, Math.max(0, r - lw / 2));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = lw;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(pill.x + r, pill.y + lw);
  ctx.lineTo(pill.x + pill.w - r, pill.y + lw);
  ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.32)' : 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = Math.max(1 / sy, lw * 0.9);
  ctx.stroke();
  ctx.restore();
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const toneOpt = String(d.options.tone);
  const dark = toneOpt === 'dark' ? true : toneOpt === 'light' ? false : isDarkColor(averageColor(d.photo));

  // 1. 强模糊背景 + 明暗蒙层
  const blurStrength = Number(d.options.blur) / 100;
  drawBlurredCover(ctx, d.photo, d.canvas, blurStrength * 6.5 * u, dark ? 'dark' : 'light', d.quality);

  // 2. 顶部到底部的极弱渐变高光（≤ 6%）
  const gloss = ctx.createLinearGradient(d.canvas.x, d.canvas.y, d.canvas.x, d.canvas.y + d.canvas.h);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);

  // 3. 浮起照片 + 柔和投影
  const { photo, photoRadius, boxes } = d.layout;
  withShadow(ctx, { blur: 3 * u, y: 1.2 * u, color: dark ? 'rgba(0, 0, 0, 0.28)' : 'rgba(0, 0, 0, 0.16)' }, () => {
    roundRectPath(ctx, photo.x, photo.y, photo.w, photo.h, photoRadius);
    ctx.fillStyle = dark ? '#111111' : '#ffffff';
    ctx.fill();
  });
  drawPhoto(ctx, d.photo, photo, photoRadius);

  const fg = dark ? '#f5f5f7' : '#1d1d1f';
  const muted = dark ? 'rgba(245, 245, 247, 0.78)' : 'rgba(29, 29, 31, 0.76)';

  // 4. 背景左上角小胶囊（可选）
  if (boxes.corner && d.texts.corner) {
    drawFrostedPill(ctx, boxes.corner, dark, u, d.quality);
    const padX = 1.2 * u;
    drawTextInBox(ctx, d.texts.corner, {
      x: boxes.corner.x + padX, y: boxes.corner.y, w: Math.max(1, boxes.corner.w - padX * 2), h: boxes.corner.h,
    }, {
      size: K.cornerText * u, weight: 500, family: FONT_SANS, color: fg, align: 'center', minScale: 1.6 / K.cornerText,
    });
  }

  // 5. 底部磨砂玻璃胶囊
  if (boxes.pill) {
    const pill = boxes.pill;
    drawFrostedPill(ctx, pill, dark, u, d.quality);

    const primary = d.texts.primary || '';
    const secondary = d.texts.secondary || '';
    const padX = K.pillPadX * u;
    const innerX = pill.x + padX;
    const innerW = Math.max(1, pill.w - padX * 2);
    const iconS = K.iconSize * u;
    const iconGap = K.iconGap * u;
    const cy = pill.y + pill.h / 2;

    if (primary && secondary) {
      const sepW = K.sepGap * u * 2;
      const pRaw = d.measure.width(primary, font(K.textSize * u, 600, FONT_SANS));
      const sRaw = d.measure.width(secondary, font(K.textSize * u, 400, FONT_SANS));
      const pSegRaw = iconS + iconGap + pRaw;
      const sSegRaw = iconS + iconGap + sRaw;
      const totalRaw = pSegRaw + sepW + sSegRaw;

      let pTextMax = pRaw;
      let sTextMax = sRaw;
      let startX = innerX + Math.max(0, (innerW - totalRaw) / 2);

      if (totalRaw > innerW) {
        startX = innerX;
        const availText = Math.max(2 * u, innerW - sepW - (iconS + iconGap) * 2);
        // 次要信息（日期时间）优先保完整，最多占 45%，其余给主标题
        sTextMax = Math.min(sRaw, availText * 0.45);
        pTextMax = Math.max(1 * u, availText - sTextMax);
      }

      drawIcon(ctx, 'globe', startX, cy - iconS / 2, iconS, fg, { lineWidth: 1.7 });
      const pW = drawTextInBox(ctx, primary, {
        x: startX + iconS + iconGap, y: pill.y, w: pTextMax, h: pill.h,
      }, { size: K.textSize * u, weight: 600, family: FONT_SANS, color: fg, align: 'left', minScale: 0.75 });

      const sepCenter = startX + iconS + iconGap + pW + sepW / 2;
      drawTextInBox(ctx, '·', { x: sepCenter - sepW / 2, y: pill.y, w: sepW, h: pill.h }, {
        size: K.textSize * u, weight: 600, family: FONT_SANS, color: muted, align: 'center',
      });

      const sStart = sepCenter + sepW / 2;
      drawIcon(ctx, 'clock', sStart, cy - iconS / 2, iconS, muted, { lineWidth: 1.7 });
      drawTextInBox(ctx, secondary, {
        x: sStart + iconS + iconGap, y: pill.y, w: Math.max(1, innerX + innerW - (sStart + iconS + iconGap)), h: pill.h,
      }, { size: K.textSize * u, weight: 400, family: FONT_SANS, color: muted, align: 'left', minScale: 0.75 });
    } else {
      const text = primary || secondary;
      const iconName = primary ? 'globe' : 'clock';
      const weight = primary ? 600 : 400;
      const color = primary ? fg : muted;
      const rawW = d.measure.width(text, font(K.textSize * u, weight, FONT_SANS));
      const textMax = Math.max(1, innerW - iconS - iconGap);
      const shownW = Math.min(rawW, textMax);
      const startX = innerX + Math.max(0, (innerW - (iconS + iconGap + shownW)) / 2);
      drawIcon(ctx, iconName, startX, cy - iconS / 2, iconS, color, { lineWidth: 1.7 });
      drawTextInBox(ctx, text, {
        x: startX + iconS + iconGap, y: pill.y, w: textMax, h: pill.h,
      }, { size: K.textSize * u, weight, family: FONT_SANS, color, align: 'left', minScale: 0.75 });
    }
  }
}

export const glassStyle: BorderStyleDef = {
  id: 'glass',
  category: 'modern',
  labelKey: 'border.style.glass',
  descKey: 'border.styleDesc.glass',
  slots: [
    { id: 'primary', labelKey: 'border.slot.glass.primary', defaultTemplate: '{world}' },
    { id: 'secondary', labelKey: 'border.slot.glass.secondary', defaultTemplate: '{datetime}' },
    { id: 'corner', labelKey: 'border.slot.glass.corner', defaultTemplate: '{author}', defaultHidden: true },
  ],
  options: [
    {
      kind: 'choice', id: 'tone', labelKey: 'border.opt.glass.tone', default: 'auto',
      choices: [
        { id: 'auto', labelKey: 'border.opt.glass.tone.auto' },
        { id: 'light', labelKey: 'border.opt.glass.tone.light' },
        { id: 'dark', labelKey: 'border.opt.glass.tone.dark' },
      ],
    },
    { kind: 'range', id: 'blur', labelKey: 'border.opt.glass.blur', default: 60, min: 0, max: 100, step: 5 },
    { kind: 'toggle', id: 'rounded', labelKey: 'border.opt.glass.rounded', default: true },
    { kind: 'range', id: 'margin', labelKey: 'border.opt.glass.margin', default: 100, min: 60, max: 160, step: 5, unit: '%' },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'tr' },
  fonts: [font(20, 400, FONT_SANS), font(20, 500, FONT_SANS), font(20, 600, FONT_SANS)],
  layout,
  draw,
};
