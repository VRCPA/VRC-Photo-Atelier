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
  drawGlassPanel,
  drawGlassPill,
  drawGlassText,
  ellipsisText,
  hexLuminance,
  hexToRgba,
  hudAlpha,
} from './primitives';
import {
  resolveFrameField,
  resolveFrameParam,
  resolveFrameToggle,
  resolveGlassOpacity,
  type FrameGlassSchema,
} from './config';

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
  align: 'left' | 'center' | 'right',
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
    const px =
      align === 'left'
        ? x - padX * 0.5
        : align === 'center'
          ? x - pillW / 2
          : x - pillW + padX * 0.5;
    drawGlassPill(ctx, px, cy - pillH / 2, pillW, pillH, {
      tint: '#0d1118',
      alpha: 0.4,
      rimColor: strokeHex,
      rimAlpha: 0.36,
      sheen: 0.14,
      borderWidth: hairline * 0.8,
    });
    const textX =
      align === 'left' ? px + padX : align === 'center' ? px + pillW / 2 : px + pillW - padX;
    drawGlassText(ctx, clipped, textX, cy, {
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
  const borderMul = resolveFrameParam(layer, 'borderWidth', 100, 60, 145) / 100;
  const baseAlpha = 0.06 + (glassPct / 100) * 0.92;
  const sheenAlpha = Math.max(0.05, 0.24 * (1 - (glassPct / 100) * 0.55));

  const border = S * 0.052 * borderMul;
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
  const borderMul = resolveFrameParam(layer, 'borderWidth', 100, 60, 140) / 100;
  const baseAlpha = 0.08 + (glassPct / 100) * 0.9;
  const sheenAlpha = Math.max(0.05, 0.24 * (1 - (glassPct / 100) * 0.58));

  const side = S * 0.048 * borderMul;
  const top = S * 0.048 * borderMul;
  const chin = S * 0.145 * Math.max(0.8, borderMul);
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

export const FROSTED_GALLERY_GLASS: FrameGlassSchema = {
  defaultOpacity: 78,
  labelKey: 'layers.frameBorderOpacity',
};
export const FROSTED_CINEMA_GLASS: FrameGlassSchema = {
  defaultOpacity: 62,
  labelKey: 'layers.frameBorderOpacity',
};
export const FROSTED_SLIDE_GLASS: FrameGlassSchema = {
  defaultOpacity: 76,
  labelKey: 'layers.frameBorderOpacity',
};
export const GLASS_SPLIT_DOCK_GLASS: FrameGlassSchema = {
  defaultOpacity: 44,
  labelKey: 'layers.frameGlassOpacity',
};

/** Frosted Gallery: museum-grade wide translucent acrylic mat with double inner bevel and centered editorial caption. */
export const drawFrostedGalleryFrame: FrameRenderer = (ctx, { W, H, S, hairline }, layer) => {
  const glassPct = resolveGlassOpacity(FROSTED_GALLERY_GLASS, layer);
  const borderMul = resolveFrameParam(layer, 'borderWidth', 100, 60, 140) / 100;
  const baseAlpha = 0.08 + (glassPct / 100) * 0.9;
  const sheenAlpha = Math.max(0.05, 0.24 * (1 - (glassPct / 100) * 0.56));

  const side = S * 0.072 * borderMul;
  const top = S * 0.072 * borderMul;
  const chin = S * 0.15 * Math.max(0.8, borderMul);
  const outerR = S * 0.022;
  const innerR = S * 0.008;
  const winX = side;
  const winY = top;
  const winW = Math.max(1, W - side * 2);
  const winH = Math.max(1, H - top - chin);

  fillGlassMatRing(ctx, W, H, winX, winY, winW, winH, outerR, innerR, layer.fill, layer.stroke, baseAlpha, sheenAlpha);

  const isBrightMat = baseAlpha >= 0.42 && hexLuminance(layer.fill) > 0.52 && hexLuminance(layer.stroke) > 0.72;
  const accentInk = isBrightMat ? '#1e232d' : layer.stroke;

  ctx.save();
  // Recessed inner mat bevel + secondary etched museum groove
  ctx.beginPath();
  ctx.roundRect(winX, winY, winW, winH, innerR);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.lineWidth = hairline * 1.9;
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(layer.stroke, 0.72);
  ctx.lineWidth = hairline * 0.95;
  ctx.stroke();

  const groove = S * 0.015;
  ctx.beginPath();
  ctx.roundRect(winX - groove, winY - groove, winW + groove * 2, winH + groove * 2, innerR + groove * 0.5);
  ctx.strokeStyle = hexToRgba(accentInk, 0.2);
  ctx.lineWidth = hairline * 0.75;
  ctx.stroke();

  // Outer optical rim
  const rimInset = hairline * 0.7;
  ctx.beginPath();
  ctx.roundRect(rimInset, rimInset, W - rimInset * 2, H - rimInset * 2, Math.max(1, outerR - rimInset));
  const rimGrad = ctx.createLinearGradient(0, 0, W, H);
  rimGrad.addColorStop(0, hexToRgba(layer.stroke, 0.76));
  rimGrad.addColorStop(0.5, hexToRgba(layer.stroke, 0.26));
  rimGrad.addColorStop(1, hexToRgba(layer.stroke, 0.58));
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = hairline * 1.1;
  ctx.stroke();
  ctx.restore();

  const caption = resolveFrameField(layer, 'caption', 'EXHIBITION NO. 01', true);
  const bottomCenter = resolveFrameField(layer, 'bottomCenter', '35mm · F1.4 · 1/500s · ISO 100', true);
  const bottomRight = resolveFrameField(layer, 'bottomRight', '2026·11·20', true);

  const chinTop = H - chin;
  const maxCenterW = Math.max(40, winW * 0.88);
  const titleFs = Math.max(7.5, S * 0.025);
  const metaFs = Math.max(6, S * 0.0175);

  if (caption.enabled && bottomCenter.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      caption.text,
      W / 2,
      chinTop + chin * 0.38,
      'center',
      `600 ${titleFs}px ${UI_FONT}`,
      maxCenterW,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
    drawAdaptiveBorderCaption(
      ctx,
      bottomCenter.text,
      W / 2,
      chinTop + chin * 0.72,
      'center',
      `500 ${metaFs}px ${MONO_FONT}`,
      maxCenterW,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  } else if (caption.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      caption.text,
      W / 2,
      chinTop + chin * 0.54,
      'center',
      `600 ${titleFs}px ${UI_FONT}`,
      maxCenterW,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
  } else if (bottomCenter.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomCenter.text,
      W / 2,
      chinTop + chin * 0.54,
      'center',
      `500 ${metaFs}px ${MONO_FONT}`,
      maxCenterW,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
  }

  // Subtle catalogue date stamp on top-right gallery border
  if (bottomRight.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomRight.text,
      W - side,
      top * 0.5,
      'right',
      `500 ${Math.max(6, S * 0.017)}px ${MONO_FONT}`,
      winW * 0.45,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
};

/** Frosted Scope: full-width translucent frosted-glass cinema letterbox bars with specular hairline edges. */
export const drawFrostedCinemaCardFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const glassPct = resolveGlassOpacity(FROSTED_CINEMA_GLASS, layer);
  const barMul = resolveFrameParam(layer, 'barHeight', 100, 60, 150) / 100;
  const baseAlpha = 0.08 + (glassPct / 100) * 0.88;
  const sheenAlpha = Math.max(0.05, 0.22 * (1 - (glassPct / 100) * 0.5));
  const barH = Math.max(S * 0.068, Math.max(S * 0.092, H * (isPortrait ? 0.095 : 0.125)) * barMul);

  const tag = resolveFrameField(layer, 'tag', 'SCENE 04 · TAKE 2', true);
  const bottomCenter = resolveFrameField(layer, 'bottomCenter', 'A quiet moment between worlds.', true);
  const bottomLeft = resolveFrameField(layer, 'bottomLeft', '35mm ANAMORPHIC', true);
  const bottomRight = resolveFrameField(layer, 'bottomRight', '2026·11·20', true);

  // Top & bottom frosted glass letterbox bands (center window 100% clear)
  for (const [by] of [[0], [H - barH]] as const) {
    drawGlassPanel(ctx, 0, by, W, barH, 0, {
      tint: layer.fill,
      alpha: baseAlpha,
      rimColor: layer.stroke,
      rimAlpha: 0,
      sheen: sheenAlpha,
      borderWidth: 0,
    });
  }

  // Specular optical border dividers between frosted bars and clear cinema frame
  ctx.save();
  const edgeGrad = ctx.createLinearGradient(0, 0, W, 0);
  edgeGrad.addColorStop(0, hexToRgba(layer.stroke, 0.24));
  edgeGrad.addColorStop(0.5, hexToRgba(layer.stroke, 0.68));
  edgeGrad.addColorStop(1, hexToRgba(layer.stroke, 0.24));
  ctx.strokeStyle = edgeGrad;
  ctx.lineWidth = hairline * 1.05;
  for (const y of [barH, H - barH]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  const padX = S * 0.044;
  const topMidY = barH / 2;
  const botMidY = H - barH / 2;

  // Minimal left reel index bar + right scene/take label in top frosted band
  const isLightMat = baseAlpha >= 0.42 && hexLuminance(layer.fill) > 0.52 && hexLuminance(layer.stroke) > 0.72;
  const accentInk = isLightMat ? '#1e232d' : layer.stroke;
  ctx.save();
  ctx.fillStyle = hexToRgba(accentInk, 0.55);
  ctx.beginPath();
  ctx.roundRect(padX, topMidY - hairline * 1.1, S * 0.046, hairline * 2.2, hairline);
  ctx.fill();
  ctx.restore();

  if (tag.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      tag.text,
      W - padX,
      topMidY,
      'right',
      `600 ${Math.max(6.2, barH * 0.23)}px ${MONO_FONT}`,
      W * 0.6,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }

  // Bottom frosted band: centered cinematic subtitle + optional left/right micro metadata
  const showSideMeta = !isPortrait && W > S * 1.12;
  if (bottomCenter.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomCenter.text,
      W / 2,
      botMidY,
      'center',
      `500 ${Math.max(7, barH * 0.27)}px ${UI_FONT}`,
      W * (showSideMeta ? 0.46 : 0.84),
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
  }
  if (showSideMeta && bottomLeft.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomLeft.text,
      padX,
      botMidY,
      'left',
      `500 ${Math.max(6, barH * 0.21)}px ${MONO_FONT}`,
      W * 0.22,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
  if (showSideMeta && bottomRight.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomRight.text,
      W - padX,
      botMidY,
      'right',
      `500 ${Math.max(6, barH * 0.21)}px ${MONO_FONT}`,
      W * 0.22,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
};

/** Frosted Slide Mount: translucent frosted-acrylic 35mm slide frame with registration notches and stamped film info. */
export const drawFrostedSlideFrame: FrameRenderer = (ctx, { W, H, S, hairline }, layer) => {
  const glassPct = resolveGlassOpacity(FROSTED_SLIDE_GLASS, layer);
  const borderMul = resolveFrameParam(layer, 'borderWidth', 100, 65, 135) / 100;
  const baseAlpha = 0.08 + (glassPct / 100) * 0.9;
  const sheenAlpha = Math.max(0.05, 0.24 * (1 - (glassPct / 100) * 0.56));

  const side = S * 0.082 * borderMul;
  const top = S * 0.102 * borderMul;
  const bot = S * 0.102 * borderMul;
  const outerR = S * 0.036;
  const innerR = S * 0.022;
  const winX = side;
  const winY = top;
  const winW = Math.max(1, W - side * 2);
  const winH = Math.max(1, H - top - bot);

  fillGlassMatRing(ctx, W, H, winX, winY, winW, winH, outerR, innerR, layer.fill, layer.stroke, baseAlpha, sheenAlpha);

  const isBrightMat = baseAlpha >= 0.42 && hexLuminance(layer.fill) > 0.52 && hexLuminance(layer.stroke) > 0.72;
  const inkTone = isBrightMat ? '#1e232d' : layer.stroke;

  ctx.save();
  // Molded slide aperture recess shadow + inner specular highlight
  ctx.beginPath();
  ctx.roundRect(winX, winY, winW, winH, innerR);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.lineWidth = hairline * 2.2;
  ctx.stroke();

  const innerGrad = ctx.createLinearGradient(winX, winY, winX + winW, winY + winH);
  innerGrad.addColorStop(0, hexToRgba(layer.stroke, 0.44));
  innerGrad.addColorStop(1, hexToRgba(layer.stroke, 0.84));
  ctx.strokeStyle = innerGrad;
  ctx.lineWidth = hairline * 1.05;
  ctx.stroke();

  // Outer slide mount specular edge
  const inset = hairline * 0.7;
  ctx.beginPath();
  ctx.roundRect(inset, inset, W - inset * 2, H - inset * 2, Math.max(1, outerR - inset));
  ctx.strokeStyle = hexToRgba(layer.stroke, 0.66);
  ctx.lineWidth = hairline * 1.1;
  ctx.stroke();

  // Embossed mount registration pill grooves on left & right rails
  ctx.strokeStyle = hexToRgba(inkTone, 0.22);
  ctx.lineWidth = hairline * 0.85;
  const notchH = S * 0.09;
  const notchW = side * 0.26;
  for (const nx of [side * 0.37, W - side * 0.63]) {
    ctx.beginPath();
    ctx.roundRect(nx, (H - notchH) / 2, notchW, notchH, notchW / 2);
    ctx.stroke();
  }
  ctx.restore();

  const counter = resolveFrameField(layer, 'counter', 'SLIDE 014', true);
  const iso = resolveFrameField(layer, 'iso', 'ISO 200', true);
  const bottomLeft = resolveFrameField(layer, 'bottomLeft', 'COLOR REVERSAL', true);
  const bottomRight = resolveFrameField(layer, 'bottomRight', '2026·11·20', true);

  const labelFs = Math.max(6.5, S * 0.021);
  const availW = winW;
  if (counter.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      counter.text,
      winX,
      top * 0.5,
      'left',
      `700 ${labelFs}px ${MONO_FONT}`,
      availW * 0.54,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'primary',
    );
  }
  if (iso.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      iso.text,
      winX + winW,
      top * 0.5,
      'right',
      `600 ${labelFs * 0.92}px ${MONO_FONT}`,
      availW * 0.4,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
  if (bottomLeft.enabled) {
    drawAdaptiveBorderCaption(
      ctx,
      bottomLeft.text,
      winX,
      H - bot * 0.5,
      'left',
      `600 ${labelFs * 0.92}px ${UI_FONT}`,
      availW * 0.54,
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
      winX + winW,
      H - bot * 0.5,
      'right',
      `500 ${labelFs * 0.92}px ${MONO_FONT}`,
      availW * 0.42,
      layer.fill,
      layer.stroke,
      baseAlpha,
      hairline,
      'secondary',
    );
  }
};

/** Floating Glass Dock: full-bleed photo with delicate specular glass edge and floating translucent bottom info capsule. */
export const drawGlassSplitDockFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const glassA = hudAlpha(resolveGlassOpacity(GLASS_SPLIT_DOCK_GLASS, layer), 0.88);
  const showOuterRim = resolveFrameToggle(layer, 'outerRim', true);
  const showApertureIcon = resolveFrameToggle(layer, 'apertureIcon', true);
  const ink = layer.stroke;
  const tint = layer.fill;

  const bottomLeft = resolveFrameField(layer, 'bottomLeft', 'VRCPA STUDIO', true);
  const bottomCenter = resolveFrameField(layer, 'bottomCenter', '35mm · F1.8 · 1/250s · ISO 200', true);
  const bottomRight = resolveFrameField(layer, 'bottomRight', '2026·11·20', true);

  // Delicate specular outer glass rim around full-bleed photo
  if (showOuterRim) {
    const edge = S * 0.018;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(edge, edge, W - edge * 2, H - edge * 2, S * 0.032);
    const rimGrad = ctx.createLinearGradient(0, 0, W, H);
    rimGrad.addColorStop(0, hexToRgba(ink, 0.58));
    rimGrad.addColorStop(0.5, hexToRgba(ink, 0.16));
    rimGrad.addColorStop(1, hexToRgba(ink, 0.44));
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = hairline * 1.05;
    ctx.stroke();
    ctx.restore();
  }

  // Floating frosted-glass bottom info capsule
  const dockMarginX = S * 0.044;
  const dockMarginY = S * 0.04;
  const dockH = S * (isPortrait ? 0.118 : 0.106);
  const dockW = Math.min(W - dockMarginX * 2, S * (isPortrait ? 0.92 : 1.18));
  const dockX = (W - dockW) / 2;
  const dockY = H - dockMarginY - dockH;

  const isLightTint = hexLuminance(tint) > 0.52 && glassA > 0.4;
  const textInk = isLightTint && hexLuminance(ink) > 0.72 ? '#1a202c' : ink;

  drawGlassPanel(ctx, dockX, dockY, dockW, dockH, dockH * 0.46, {
    tint,
    alpha: Math.max(0.14, glassA),
    rimColor: ink,
    rimAlpha: 0.52,
    sheen: 0.18,
    borderWidth: hairline * 1.0,
  });

  // Left circular frosted optical aperture medallion
  const iconR = dockH * 0.31;
  const iconCx = dockX + dockH * 0.52;
  const iconCy = dockY + dockH / 2;
  if (showApertureIcon) {
    drawGlassPanel(ctx, iconCx - iconR, iconCy - iconR, iconR * 2, iconR * 2, iconR, {
      tint: isLightTint ? '#ffffff' : '#111826',
      alpha: Math.max(0.24, glassA * 0.85),
      rimColor: ink,
      rimAlpha: 0.55,
      sheen: 0.22,
      borderWidth: hairline * 0.85,
    });
    ctx.save();
    ctx.strokeStyle = hexToRgba(textInk, 0.88);
    ctx.lineWidth = Math.max(0.85, hairline * 0.9);
    ctx.beginPath();
    ctx.arc(iconCx, iconCy, iconR * 0.56, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(iconCx, iconCy, iconR * 0.24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Right-aligned floating glass date / tag pill inside dock
  let rightEdge = dockX + dockW - dockH * 0.34;
  if (bottomRight.enabled) {
    const pillH = dockH * 0.52;
    const pFont = `600 ${Math.max(6, pillH * 0.42)}px ${MONO_FONT}`;
    const maxPw = dockW * 0.34;
    const clipped = ellipsisText(ctx, bottomRight.text, pFont, maxPw - pillH * 0.75);
    ctx.save();
    ctx.font = pFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const pW = Math.max(pillH * 1.6, tw + pillH * 0.82);
    const pX = rightEdge - pW;
    const pY = dockY + (dockH - pillH) / 2;
    drawGlassPill(ctx, pX, pY, pW, pillH, {
      tint: isLightTint ? '#ffffff' : '#090d16',
      alpha: Math.max(0.2, glassA * 0.72),
      rimColor: ink,
      rimAlpha: 0.42,
      sheen: 0.14,
      borderWidth: hairline * 0.8,
    });
    drawGlassText(ctx, clipped, pX + pW / 2, pY + pillH / 2 + S * 0.001, {
      font: pFont,
      color: textInk,
      alpha: 0.9,
      align: 'center',
      shadowBlur: isLightTint ? 0 : 2,
    });
    rightEdge = pX - dockH * 0.24;
  }

  // Primary title + secondary EXIF line in middle section
  const textLeft = showApertureIcon ? iconCx + iconR + dockH * 0.28 : dockX + dockH * 0.42;
  const maxTextW = Math.max(24, rightEdge - textLeft);
  const titleFs = Math.max(7.2, dockH * 0.28);
  const subFs = Math.max(6, dockH * 0.2);

  if (bottomLeft.enabled && bottomCenter.enabled) {
    drawGlassText(ctx, bottomLeft.text, textLeft, dockY + dockH * 0.36, {
      font: `700 ${titleFs}px ${UI_FONT}`,
      color: textInk,
      alpha: 0.96,
      shadowBlur: isLightTint ? 0 : 2,
      maxWidth: maxTextW,
    });
    drawGlassText(ctx, bottomCenter.text, textLeft, dockY + dockH * 0.69, {
      font: `500 ${subFs}px ${MONO_FONT}`,
      color: textInk,
      alpha: 0.74,
      shadowBlur: isLightTint ? 0 : 2,
      maxWidth: maxTextW,
    });
  } else if (bottomLeft.enabled) {
    drawGlassText(ctx, bottomLeft.text, textLeft, iconCy, {
      font: `700 ${titleFs}px ${UI_FONT}`,
      color: textInk,
      alpha: 0.96,
      shadowBlur: isLightTint ? 0 : 2,
      maxWidth: maxTextW,
    });
  } else if (bottomCenter.enabled) {
    drawGlassText(ctx, bottomCenter.text, textLeft, iconCy, {
      font: `500 ${subFs * 1.15}px ${MONO_FONT}`,
      color: textInk,
      alpha: 0.9,
      shadowBlur: isLightTint ? 0 : 2,
      maxWidth: maxTextW,
    });
  }
};
