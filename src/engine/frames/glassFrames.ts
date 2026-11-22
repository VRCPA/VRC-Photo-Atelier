/**
 * Translucent optical-glass & minimal procedural frames.
 * Every glass frame uses even-odd cutouts so the inner photo area remains 100% clear,
 * supports adjustable border frost opacity (0..100%), adaptive high-contrast captions,
 * and optional photo metadata / custom text slots.
 */
import type { FrameRenderer } from './primitives';
import {
  MONO_FONT,
  UI_FONT,
  drawGlassPill,
  drawGlassText,
  ellipsisText,
  hexLuminance,
  hexToRgba,
} from './primitives';
import { resolveFrameField, resolveGlassOpacity } from './config';

/** Minimal hairline border (original VRCPA classic behavior). */
export const drawSimpleFrame: FrameRenderer = (ctx, { W, H, line }) => {
  ctx.lineWidth = line;
  const pad = Math.max(line / 2, 1);
  ctx.strokeRect(pad, pad, Math.max(0, W - pad * 2), Math.max(0, H - pad * 2));
};

/** Helper: fill only the outer frame ring using even-odd clipping so the window stays transparent. */
function fillGlassMatRing(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  winX: number,
  winY: number,
  winW: number,
  winH: number,
  outerR: number,
  innerR: number,
  fillHex: string,
  strokeHex: string,
  baseAlpha: number,
  sheenAlpha: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, outerR);
  ctx.roundRect(winX, winY, winW, winH, innerR);

  const baseGrad = ctx.createLinearGradient(0, 0, W, H);
  baseGrad.addColorStop(0, hexToRgba(fillHex, Math.min(1, baseAlpha * 1.06)));
  baseGrad.addColorStop(0.5, hexToRgba(fillHex, Math.min(1, baseAlpha * 0.94)));
  baseGrad.addColorStop(1, hexToRgba(fillHex, Math.min(1, baseAlpha * 1.02)));
  ctx.fillStyle = baseGrad;
  ctx.fill('evenodd');

  if (sheenAlpha > 0.01) {
    const sheenGrad = ctx.createLinearGradient(0, 0, W * 0.9, H * 0.8);
    sheenGrad.addColorStop(0, hexToRgba(strokeHex, sheenAlpha));
    sheenGrad.addColorStop(0.28, hexToRgba(strokeHex, sheenAlpha * 0.14));
    sheenGrad.addColorStop(0.52, hexToRgba(strokeHex, sheenAlpha * 0.48));
    sheenGrad.addColorStop(0.75, hexToRgba(strokeHex, 0.02));
    sheenGrad.addColorStop(1, hexToRgba(strokeHex, sheenAlpha * 0.56));
    ctx.fillStyle = sheenGrad;
    ctx.fill('evenodd');
  }
  ctx.restore();
}

/**
 * Adaptive high-contrast caption helper for frosted glass / Polaroid borders:
 * - On bright milky frost (alpha >= 0.42), near-white stroke auto-switches to crisp charcoal ink.
 * - On sheer crystal glass (alpha < 0.42), wraps the caption in a subtle translucent dark glass pill
 *   so text remains effortless to read over bright skies or busy scenes.
 */
function drawAdaptiveBorderCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  cy: number,
  align: 'left' | 'right',
  font: string,
  maxWidth: number,
  fillHex: string,
  strokeHex: string,
  baseAlpha: number,
  hairline: number,
  prominence: 'primary' | 'secondary',
): void {
  const clipped = ellipsisText(ctx, text, font, maxWidth);
  if (!clipped) return;

  const isLightMat = hexLuminance(fillHex) > 0.52;
  const isNearWhiteStroke = hexLuminance(strokeHex) > 0.72;

  if (baseAlpha >= 0.42 && isLightMat) {
    // Crisp printed / frosted-acrylic ink directly on milky bright glass
    const inkColor = isNearWhiteStroke ? '#1e232d' : strokeHex;
    const alpha = prominence === 'primary' ? 0.86 : 0.68;
    ctx.save();
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = hexToRgba(inkColor, alpha);
    ctx.fillText(clipped, x, cy);
    ctx.restore();
    return;
  }

  if (baseAlpha < 0.42) {
    // Sheer transparent glass: add a delicate smoked-glass backing pill for guaranteed legibility
    ctx.save();
    ctx.font = font;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const pillH = Math.max(10, parseFloat(font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '10') * 1.72);
    const padX = pillH * 0.45;
    const pillW = Math.min(maxWidth, tw + padX * 2);
    const px = align === 'left' ? x - padX * 0.5 : x - pillW + padX * 0.5;
    drawGlassPill(ctx, px, cy - pillH / 2, pillW, pillH, {
      tint: '#0d1118',
      alpha: 0.4,
      rimColor: strokeHex,
      rimAlpha: 0.36,
      sheen: 0.14,
      borderWidth: hairline * 0.8,
    });
    drawGlassText(ctx, clipped, align === 'left' ? px + padX : px + pillW - padX, cy, {
      font,
      color: strokeHex,
      alpha: prominence === 'primary' ? 0.96 : 0.86,
      align,
      shadowBlur: 2,
    });
    return;
  }

  // Dark tinted frosted mat: crisp luminous stroke text
  drawGlassText(ctx, clipped, x, cy, {
    font,
    color: strokeHex,
    alpha: prominence === 'primary' ? 0.94 : 0.78,
    align,
    shadowBlur: 3,
  });
}

const GLASS_CARD_SCHEMA = { defaultOpacity: 58, labelKey: 'layers.frameBorderOpacity' as const };
const POLAROID_SCHEMA = { defaultOpacity: 74, labelKey: 'layers.frameBorderOpacity' as const };

/** Liquid Glass: layered translucent frosted mat with specular optical bevel and customizable caption pill. */
export const drawGlassCardFrame: FrameRenderer = (ctx, { W, H, S, hairline }, layer) => {
  const glassPct = resolveGlassOpacity(GLASS_CARD_SCHEMA, layer);
  const baseAlpha = 0.06 + (glassPct / 100) * 0.92;
  const sheenAlpha = Math.max(0.05, 0.24 * (1 - (glassPct / 100) * 0.55));

  const border = S * 0.052;
  const outerR = S * 0.036;
  const innerR = S * 0.022;
  const winX = border;
  const winY = border;
  const winW = Math.max(1, W - border * 2);
  const winH = Math.max(1, H - border * 2);

  fillGlassMatRing(ctx, W, H, winX, winY, winW, winH, outerR, innerR, layer.fill, layer.stroke, baseAlpha, sheenAlpha);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(winX, winY, winW, winH, innerR);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.lineWidth = hairline * 2.1;
  ctx.stroke();

  const innerGrad = ctx.createLinearGradient(winX, winY, winX + winW, winY + winH);
  innerGrad.addColorStop(0, hexToRgba(layer.stroke, 0.76));
  innerGrad.addColorStop(0.5, hexToRgba(layer.stroke, 0.28));
  innerGrad.addColorStop(1, hexToRgba(layer.stroke, 0.58));
  ctx.strokeStyle = innerGrad;
  ctx.lineWidth = hairline * 1.15;
  ctx.stroke();

  const outerInset = hairline * 0.7;
  const outerGrad = ctx.createLinearGradient(0, 0, W, H);
  outerGrad.addColorStop(0, hexToRgba(layer.stroke, 0.72));
  outerGrad.addColorStop(0.5, hexToRgba(layer.stroke, 0.24));
  outerGrad.addColorStop(1, hexToRgba(layer.stroke, 0.52));
  ctx.beginPath();
  ctx.roundRect(outerInset, outerInset, W - outerInset * 2, H - outerInset * 2, Math.max(1, outerR - outerInset));
  ctx.strokeStyle = outerGrad;
  ctx.lineWidth = hairline * 1.1;
  ctx.stroke();
  ctx.restore();

  const bottomCenter = resolveFrameField(layer, 'bottomCenter', '35mm · F1.8 · 1/250s', true);
  const bottomLeft = resolveFrameField(layer, 'bottomLeft', '', false);
  const bottomRight = resolveFrameField(layer, 'bottomRight', '', false);

  // Floating high-contrast translucent smoked-glass metadata pill at bottom center
  if (bottomCenter.enabled) {
    const pillH = Math.max(11, S * 0.044);
    const fontSize = Math.max(6.5, pillH * 0.48);
    const font = `500 ${fontSize}px ${UI_FONT}`;
    const iconR = pillH * 0.24;
    const padX = pillH * 0.52;
    const gap = pillH * 0.34;
    const maxPillW = winW * (bottomLeft.enabled || bottomRight.enabled ? 0.52 : 0.82);
    const clipped = ellipsisText(ctx, bottomCenter.text, font, Math.max(18, maxPillW - padX * 2 - iconR * 2 - gap));

    ctx.save();
    ctx.font = font;
    const textW = ctx.measureText(clipped).width;
    ctx.restore();

    const pillW = Math.min(maxPillW, padX * 2 + iconR * 2 + gap + textW);
    const pillX = (W - pillW) / 2;
    const pillY = H - border - pillH * 0.55;

    drawGlassPill(ctx, pillX, pillY, pillW, pillH, {
      tint: '#0d1118',
      alpha: 0.48,
      rimColor: '#ffffff',
      rimAlpha: 0.56,
      sheen: 0.2,
      borderWidth: hairline * 0.95,
    });

    const ix = pillX + padX + iconR;
    const iy = pillY + pillH / 2;
    ctx.save();
    ctx.strokeStyle = hexToRgba('#ffffff', 0.92);
    ctx.lineWidth = hairline * 0.9;
    ctx.beginPath();
    ctx.arc(ix, iy, iconR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix, iy, iconR * 0.45, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawGlassText(ctx, clipped, ix + iconR + gap, iy + fontSize * 0.03, {
      font,
      color: '#ffffff',
      alpha: 0.96,
      shadowBlur: 2,
    });
  }

  // Optional bottom-left / bottom-right corner captions along the glass mat
  const cornerFs = Math.max(6.5, S * 0.019);
  const cornerFont = `500 ${cornerFs}px ${UI_FONT}`;
  const cornerY = H - border * 0.5;
  const sideMaxW = bottomCenter.enabled ? W * 0.24 : W * 0.42;

  if (bottomLeft.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomLeft.text,
      border + S * 0.008,
      cornerY,
      'left',
      cornerFont,
      sideMaxW,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
  }
  if (bottomRight.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomRight.text,
      W - border - S * 0.008,
      cornerY,
      'right',
      cornerFont,
      sideMaxW,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
};

/** Frosted Instant: translucent frosted-glass Polaroid frame with crisp adaptive bottom captions. */
export const drawFrostedPolaroidFrame: FrameRenderer = (ctx, { W, H, S, hairline }, layer) => {
  const glassPct = resolveGlassOpacity(POLAROID_SCHEMA, layer);
  const baseAlpha = 0.08 + (glassPct / 100) * 0.9;
  const sheenAlpha = Math.max(0.05, 0.24 * (1 - (glassPct / 100) * 0.58));

  const side = S * 0.048;
  const top = S * 0.048;
  const chin = S * 0.145;
  const outerR = S * 0.028;
  const innerR = S * 0.012;
  const winX = side;
  const winY = top;
  const winW = Math.max(1, W - side * 2);
  const winH = Math.max(1, H - top - chin);

  fillGlassMatRing(ctx, W, H, winX, winY, winW, winH, outerR, innerR, layer.fill, layer.stroke, baseAlpha, sheenAlpha);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(winX, winY, winW, winH, innerR);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.2)';
  ctx.lineWidth = hairline * 1.8;
  ctx.stroke();

  const innerGrad = ctx.createLinearGradient(winX, winY, winX + winW, winY + winH);
  innerGrad.addColorStop(0, hexToRgba(layer.stroke, 0.48));
  innerGrad.addColorStop(1, hexToRgba(layer.stroke, 0.82));
  ctx.strokeStyle = innerGrad;
  ctx.lineWidth = hairline * 1.0;
  ctx.stroke();

  const inset = hairline * 0.65;
  ctx.beginPath();
  ctx.roundRect(inset, inset, W - inset * 2, H - inset * 2, Math.max(1, outerR - inset));
  const rimGrad = ctx.createLinearGradient(0, 0, W, H);
  rimGrad.addColorStop(0, hexToRgba(layer.stroke, 0.78));
  rimGrad.addColorStop(0.5, hexToRgba(layer.stroke, 0.3));
  rimGrad.addColorStop(1, hexToRgba(layer.stroke, 0.6));
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = hairline * 1.1;
  ctx.stroke();

  // Subtle decorative corner tick
  const tickColor = baseAlpha >= 0.42 && hexLuminance(layer.fill) > 0.52 && hexLuminance(layer.stroke) > 0.72
    ? '#1e232d'
    : layer.stroke;
  ctx.strokeStyle = hexToRgba(tickColor, 0.28);
  ctx.lineWidth = hairline * 0.8;
  ctx.beginPath();
  ctx.moveTo(side * 0.55, top * 0.5);
  ctx.lineTo(side * 0.55 + S * 0.045, top * 0.5);
  ctx.stroke();
  ctx.restore();

  const bottomLeft = resolveFrameField(layer, 'bottomLeft', 'NO. 01', true);
  const bottomRight = resolveFrameField(layer, 'bottomRight', 'GLASS INSTANT', true);

  const chinY = H - chin * 0.5;
  const fs = Math.max(7.5, S * 0.024);
  const subFs = Math.max(6.5, S * 0.02);
  const availW = W - side * 2 - S * 0.04;
  const maxEach = bottomLeft.enabled && bottomRight.enabled ? availW * 0.46 : availW * 0.88;

  if (bottomLeft.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomLeft.text,
      side + S * 0.01,
      chinY,
      'left',
      `600 ${fs}px ${MONO_FONT}`,
      maxEach,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
  }

  // Minimal optical dot trio when neither side overlaps the center
  if (bottomLeft.enabled && bottomRight.enabled && W > S * 1.05) {
    ctx.save();
    ctx.fillStyle = hexToRgba(tickColor, 0.34);
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(W / 2 + i * S * 0.015, chinY, Math.max(1, S * 0.0034), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (bottomRight.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomRight.text,
      W - side - S * 0.01,
      chinY,
      'right',
      `500 ${subFs}px ${UI_FONT}`,
      maxEach,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
};
