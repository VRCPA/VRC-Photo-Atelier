/**
 * 相机底栏（todo-77 A）：照片下方干净的信息栏，左主信息、右拍摄参数，中间细竖线与可选自定义标识。
 * 遵守 todo-70 §3：不含任何品牌 Logo、红点或默认品牌字样。
 */
import { isDarkColor, mixHex, withAlpha } from '../draw/color';
import { averageColor, drawPhoto } from '../draw/photo';
import { hairline, roundRectPath } from '../draw/shapes';
import { drawTextInBox, setTabularNums } from '../draw/text';
import { FONT_SANS, font } from '../fonts';
import { aspectClass } from '../layout';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';

const K = {
  barW: 0.09,            // 横/方图底栏高度 = photoW × barW
  barWPortrait: 0.13,    // 竖/超长图底栏高度 = photoW × barWPortrait
  barMin: 7,             // 底栏最小高（u）
  barMax: 14,            // 底栏最大高（u）
  barMaxWide: 11,        // 超宽图底栏最大高（u）
  frameRatio: 0.32,      // 四周白边 = 底栏高度 × 0.32
  padXRatio: 0.42,       // 左右内边距 = 底栏高度 × 0.42
  topRatio: 0.24,        // 上行字号 = 底栏高度 × 0.24
  botRatio: 0.18,        // 下行字号 = 底栏高度 × 0.18
  gapRatio: 0.10,        // 两行间距 = 底栏高度 × 0.10
  markRatio: 0.20,       // 标识字号 = 底栏高度 × 0.20
  lineK: 1.18,           // 行框高度倍率
  minFont: 1.6,          // todo-70 §6.3 最小可读字号
} as const;

interface BarMetrics {
  barH: number;
  pad: number;
  padX: number;
  topSize: number;
  botSize: number;
  topH: number;
  botH: number;
  lineGap: number;
  markSize: number;
  effectiveAlign: 'split' | 'center';
  detailText: string;
  markText: string;
  centerLine1: string;
  centerLine2: string;
}

function computeBar(p: LayoutParams): BarMetrics {
  const { photoW, u, aspect, texts, options, measure } = p;
  const raw = (aspect === 'portrait' || aspect === 'ultraTall') ? photoW * K.barWPortrait : photoW * K.barW;
  const maxH = (aspect === 'ultraWide' ? K.barMaxWide : K.barMax) * u;
  const barH = Math.round(Math.max(K.barMin * u, Math.min(maxH, raw)));
  const pad = options.frame === 'full' ? Math.round(barH * K.frameRatio) : 0;
  const padX = barH * K.padXRatio;

  const topSize = Math.max(K.minFont * u, barH * K.topRatio);
  const botSize = Math.max(K.minFont * u, barH * K.botRatio);
  const topH = topSize * K.lineK;
  const botH = botSize * K.lineK;
  const lineGap = Math.min(barH * K.gapRatio, Math.max(0.2 * u, barH * 0.84 - topH - botH));
  const markSize = Math.max(K.minFont * u, barH * K.markRatio);

  const title = texts.title || '';
  const subtitle = texts.subtitle || '';
  const params = texts.params || '';
  const detailText = texts.detail && texts.detail !== params ? texts.detail : '';
  const markStyle = String(options.markStyle);
  const markText = markStyle !== 'none' ? (texts.mark || '') : '';

  const innerW = Math.max(0, photoW - padX * 2);
  const hasLeft = !!(title || subtitle);
  const hasRight = !!(params || detailText);

  let effectiveAlign: 'split' | 'center' = options.align === 'center' ? 'center' : 'split';
  if (effectiveAlign === 'split' && hasLeft && hasRight) {
    const rightW = Math.max(
      params ? measure.width(params, font(topSize, 600, FONT_SANS)) : 0,
      detailText ? measure.width(detailText, font(botSize, 400, FONT_SANS)) : 0,
    );
    const markW = markText
      ? measure.width(markText, font(markSize, 700, FONT_SANS)) + (markStyle === 'outline' ? 1.4 * u : 0)
      : 0;
    const overhead = (markW > 0 ? markW + 2.4 * u : 0) + 2.4 * u;
    const remLeft = innerW - rightW - overhead;
    if (remLeft < Math.min(12 * u, innerW * 0.25)) effectiveAlign = 'center';
  }

  let centerLine1 = '';
  let centerLine2 = '';
  if (effectiveAlign === 'center') {
    let paramsUsed = false;
    const l1 = [markText, title].filter(Boolean);
    if (!l1.length && params) { l1.push(params); paramsUsed = true; }
    centerLine1 = l1.join('  ·  ');
    const l2 = [subtitle, paramsUsed ? '' : params, detailText].filter(Boolean);
    centerLine2 = l2.join('  ·  ');
    if (!centerLine1 && centerLine2) { centerLine1 = centerLine2; centerLine2 = ''; }
  }

  return {
    barH, pad, padX, topSize, botSize, topH, botH, lineGap, markSize,
    effectiveAlign, detailText, markText, centerLine1, centerLine2,
  };
}

function stackTwo(
  barTop: number, barH: number, x: number, w: number,
  hasTop: boolean, topH: number, hasBot: boolean, botH: number, gap: number,
): { top?: Rect; bot?: Rect; spanTop: number; spanH: number } {
  if (hasTop && hasBot) {
    const total = topH + gap + botH;
    const y = barTop + (barH - total) / 2;
    return {
      top: { x, y, w, h: topH },
      bot: { x, y: y + topH + gap, w, h: botH },
      spanTop: y,
      spanH: total,
    };
  }
  if (hasTop) {
    const y = barTop + (barH - topH) / 2;
    return { top: { x, y, w, h: topH }, spanTop: y, spanH: topH };
  }
  if (hasBot) {
    const y = barTop + (barH - botH) / 2;
    return { bot: { x, y, w, h: botH }, spanTop: y, spanH: botH };
  }
  return { spanTop: barTop + barH * 0.25, spanH: barH * 0.5 };
}

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts, options, measure } = p;
  const m = computeBar(p);
  const width = photoW + m.pad * 2;
  const height = m.pad + photoH + m.barH;
  const photo: Rect = { x: m.pad, y: m.pad, w: photoW, h: photoH };
  const barTop = m.pad + photoH;
  const leftEdge = m.pad + m.padX;
  const innerW = Math.max(1, photoW - m.padX * 2);
  const boxes: BorderLayout['boxes'] = {
    _bar: { x: m.pad, y: barTop, w: photoW, h: m.barH },
  };

  if (m.effectiveAlign === 'center') {
    const st = stackTwo(barTop, m.barH, leftEdge, innerW, !!m.centerLine1, m.topH, !!m.centerLine2, m.botH, m.lineGap);
    if (st.top) boxes.centerTop = st.top;
    if (st.bot) boxes.centerBot = st.bot;
  } else {
    const title = texts.title || '';
    const subtitle = texts.subtitle || '';
    const params = texts.params || '';
    const detail = m.detailText;
    const mark = m.markText;
    const markStyle = String(options.markStyle);
    const hasLeft = !!(title || subtitle);
    const hasRight = !!(params || detail);

    const rawRightW = Math.max(
      params ? measure.width(params, font(m.topSize, 600, FONT_SANS)) : 0,
      detail ? measure.width(detail, font(m.botSize, 400, FONT_SANS)) : 0,
    );
    const rawMarkW = mark
      ? measure.width(mark, font(m.markSize, 700, FONT_SANS)) + (markStyle === 'outline' ? 1.4 * u : 0.2 * u)
      : 0;
    const markH = markStyle === 'outline' ? Math.min(m.barH * 0.72, m.markSize + 1.1 * u) : m.markSize * K.lineK;

    const divW = Math.max(1, 0.1 * u);
    const divGap = 1.1 * u;
    const showDivider = hasRight && (hasLeft || !!mark);

    // 优先保证右侧参数完整，再给标识与左侧块分配剩余宽度
    const rightCap = hasLeft ? innerW * 0.62 : innerW * 0.85;
    const rightW = hasRight ? Math.min(rawRightW + 0.4 * u, rightCap) : 0;
    let cursorR = leftEdge + innerW;

    let divSpanTop = barTop + m.barH * 0.24;
    let divSpanH = m.barH * 0.52;

    if (hasRight) {
      const rx = cursorR - rightW;
      const stR = stackTwo(barTop, m.barH, rx, rightW, !!params, m.topH, !!detail, m.botH, m.lineGap);
      if (stR.top) boxes.params = stR.top;
      if (stR.bot) boxes.detail = stR.bot;
      divSpanTop = stR.spanTop;
      divSpanH = stR.spanH;
      cursorR = rx;
    }

    if (showDivider) {
      const divX = cursorR - divGap - divW;
      if (divX > leftEdge + 1 * u) {
        boxes.divider = { x: divX, y: divSpanTop, w: divW, h: Math.max(1, divSpanH) };
        cursorR = divX - divGap;
      }
    }

    if (mark) {
      const maxMarkW = Math.max(0, cursorR - leftEdge - (hasLeft ? 1.6 * u : 0));
      const markW = Math.min(rawMarkW, Math.min(innerW * 0.24, maxMarkW));
      if (markW > 0.5 * u) {
        const mx = cursorR - markW;
        boxes.mark = { x: mx, y: barTop + (m.barH - markH) / 2, w: markW, h: markH };
        cursorR = mx - 1.4 * u;
      }
    }

    if (hasLeft) {
      const leftW = Math.max(0, cursorR - leftEdge);
      if (leftW > 0.5 * u) {
        const stL = stackTwo(barTop, m.barH, leftEdge, leftW, !!title, m.topH, !!subtitle, m.botH, m.lineGap);
        if (stL.top) boxes.title = stL.top;
        if (stL.bot) boxes.subtitle = stL.bot;
      }
    }
  }

  const toneOpt = String(options.tone);
  return {
    width, height, photo, boxes, photoRadius: 0, stampAnchorRect: photo,
    tone: toneOpt === 'dark' ? 'dark' : 'light',
  };
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const toneOpt = String(d.options.tone);
  let bg = '#ffffff';
  let dark = false;
  if (toneOpt === 'dark') {
    bg = '#111316';
    dark = true;
  } else if (toneOpt === 'auto') {
    const avg = averageColor(d.photo);
    bg = mixHex('#ffffff', avg, 0.16);
    dark = isDarkColor(bg);
  }
  const fg = dark ? '#f4f5f7' : '#141619';
  const muted = dark ? '#98a0aa' : '#68707a';

  ctx.fillStyle = bg;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);
  drawPhoto(ctx, d.photo, d.layout.photo);

  const m = computeBar({
    photoW: d.photoW, photoH: d.photoH, u: d.u,
    aspect: aspectClass(d.photoW, d.photoH),
    texts: d.texts, options: d.options, measure: d.measure,
  });
  const { boxes } = d.layout;
  const minScaleTop = Math.min(0.75, (K.minFont * d.u) / m.topSize);
  const minScaleBot = Math.min(0.75, (K.minFont * d.u) / m.botSize);

  if (boxes.centerTop) {
    drawTextInBox(ctx, m.centerLine1, boxes.centerTop, {
      size: m.topSize, weight: 600, family: FONT_SANS, color: fg, align: 'center', minScale: minScaleTop,
    });
  }
  if (boxes.centerBot) {
    ctx.save();
    setTabularNums(ctx);
    drawTextInBox(ctx, m.centerLine2, boxes.centerBot, {
      size: m.botSize, weight: 400, family: FONT_SANS, color: muted, align: 'center', minScale: minScaleBot,
    });
    ctx.restore();
  }

  if (boxes.title) {
    drawTextInBox(ctx, d.texts.title, boxes.title, {
      size: m.topSize, weight: 600, family: FONT_SANS, color: fg, align: 'left', minScale: minScaleTop,
    });
  }
  if (boxes.subtitle) {
    drawTextInBox(ctx, d.texts.subtitle, boxes.subtitle, {
      size: m.botSize, weight: 400, family: FONT_SANS, color: muted, align: 'left', minScale: minScaleBot,
    });
  }
  if (boxes.params) {
    ctx.save();
    setTabularNums(ctx);
    drawTextInBox(ctx, d.texts.params, boxes.params, {
      size: m.topSize, weight: 600, family: FONT_SANS, color: fg, align: 'right', minScale: minScaleTop,
    });
    ctx.restore();
  }
  if (boxes.detail) {
    ctx.save();
    setTabularNums(ctx);
    drawTextInBox(ctx, m.detailText, boxes.detail, {
      size: m.botSize, weight: 400, family: FONT_SANS, color: muted, align: 'right', minScale: minScaleBot,
    });
    ctx.restore();
  }
  if (boxes.divider) {
    ctx.fillStyle = withAlpha(fg, 0.25);
    ctx.fillRect(boxes.divider.x, boxes.divider.y, boxes.divider.w, boxes.divider.h);
  }
  if (boxes.mark && m.markText) {
    const markStyle = String(d.options.markStyle);
    const b = boxes.mark;
    if (markStyle === 'outline') {
      ctx.save();
      roundRectPath(ctx, b.x, b.y, b.w, b.h, Math.min(0.6 * d.u, b.h * 0.28));
      ctx.strokeStyle = withAlpha(fg, 0.55);
      ctx.lineWidth = Math.max(hairline(d.u), 0.1 * d.u);
      ctx.stroke();
      ctx.restore();
      const inset = 0.5 * d.u;
      drawTextInBox(ctx, m.markText, { x: b.x + inset, y: b.y, w: Math.max(1, b.w - inset * 2), h: b.h }, {
        size: m.markSize, weight: 700, family: FONT_SANS, color: fg, align: 'center', minScale: 0.75,
      });
    } else {
      drawTextInBox(ctx, m.markText, b, {
        size: m.markSize, weight: 700, family: FONT_SANS, color: fg, align: 'center', minScale: 0.75,
      });
    }
  }
}

export const cameraBarStyle: BorderStyleDef = {
  id: 'cameraBar',
  category: 'print',
  labelKey: 'border.style.cameraBar',
  descKey: 'border.styleDesc.cameraBar',
  slots: [
    { id: 'title', labelKey: 'border.slot.cameraBar.title', defaultTemplate: '{camera|world}' },
    { id: 'subtitle', labelKey: 'border.slot.cameraBar.subtitle', defaultTemplate: '{lens|author}' },
    { id: 'params', labelKey: 'border.slot.cameraBar.params', defaultTemplate: '{exposure|datetime}' },
    { id: 'detail', labelKey: 'border.slot.cameraBar.detail', defaultTemplate: '{datetime|resolution}' },
    { id: 'mark', labelKey: 'border.slot.cameraBar.mark', defaultTemplate: '', maxLength: 6 },
  ],
  options: [
    {
      kind: 'choice', id: 'tone', labelKey: 'border.opt.cameraBar.tone', default: 'light',
      choices: [
        { id: 'light', labelKey: 'border.opt.cameraBar.tone.light' },
        { id: 'dark', labelKey: 'border.opt.cameraBar.tone.dark' },
        { id: 'auto', labelKey: 'border.opt.cameraBar.tone.auto' },
      ],
    },
    {
      kind: 'choice', id: 'frame', labelKey: 'border.opt.cameraBar.frame', default: 'bar',
      choices: [
        { id: 'bar', labelKey: 'border.opt.cameraBar.frame.bar' },
        { id: 'full', labelKey: 'border.opt.cameraBar.frame.full' },
      ],
    },
    {
      kind: 'choice', id: 'markStyle', labelKey: 'border.opt.cameraBar.markStyle', default: 'outline',
      choices: [
        { id: 'none', labelKey: 'border.opt.cameraBar.markStyle.none' },
        { id: 'outline', labelKey: 'border.opt.cameraBar.markStyle.outline' },
        { id: 'text', labelKey: 'border.opt.cameraBar.markStyle.text' },
      ],
    },
    {
      kind: 'choice', id: 'align', labelKey: 'border.opt.cameraBar.align', default: 'split',
      choices: [
        { id: 'split', labelKey: 'border.opt.cameraBar.align.split' },
        { id: 'center', labelKey: 'border.opt.cameraBar.align.center' },
      ],
    },
  ],
  stamp: { defaultEnabled: false, defaultAnchor: 'br' },
  fonts: [font(20, 400, FONT_SANS), font(20, 600, FONT_SANS), font(20, 700, FONT_SANS)],
  layout,
  draw,
};
