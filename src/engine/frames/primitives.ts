/**
 * Reusable pure Canvas 2D primitives for procedural VRCPA frames.
 * Designed for crisp scaling from small picker thumbnails up to 8K exports,
 * with translucent optical-glass styling and guaranteed center clearance.
 */
import type { OverlayLayer } from '../../types/editor';

export interface FrameMetrics {
  readonly W: number;
  readonly H: number;
  readonly S: number;
  readonly line: number;
  /** Normalized stroke multiplier (1.0 at default frame strokeWidth = 2). */
  readonly weight: number;
  /** Crisp optical HUD hairline width responsive to strokeWidth. */
  readonly hairline: number;
  /** Legacy decorative stroke width preserving existing frame proportions. */
  readonly decoLine: number;
  readonly isPortrait: boolean;
}

export type FrameRenderer = (
  ctx: CanvasRenderingContext2D,
  m: FrameMetrics,
  layer: OverlayLayer,
) => void;

export const UI_FONT = '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, sans-serif';
export const MONO_FONT = '"SF Mono", "Cascadia Mono", "Consolas", ui-monospace, monospace';

export function computeFrameMetrics(W: number, H: number, line: number): FrameMetrics {
  const S = Math.max(1, Math.min(W, H));
  const weight = Math.max(0.25, Math.min(3, line / Math.max(1, S * 0.02)));
  return {
    W,
    H,
    S,
    line,
    weight,
    hairline: Math.max(0.75, S * 0.0028 * weight),
    decoLine: Math.max(0.6, line * 0.18),
    isPortrait: H > W * 1.05,
  };
}

export function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return [255, 255, 255];
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function hexLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export interface GlassPanelOptions {
  /** Base translucent tint color (hex). Defaults to smoked dark glass or light frost. */
  tint?: string;
  /** Base fill opacity (0..1). */
  alpha?: number;
  /** Specular rim color (hex). */
  rimColor?: string;
  /** Specular rim max opacity (0..1). */
  rimAlpha?: number;
  /** Specular diagonal sheen intensity (0..1). */
  sheen?: number;
  /** Border thickness in pixels. */
  borderWidth?: number;
}

/**
 * Draws a layered translucent optical-glass surface:
 * sheer tinted fill + subtle diagonal specular sheen + directional specular rim.
 */
export function drawGlassPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  opts: GlassPanelOptions = {},
): void {
  if (w <= 0 || h <= 0) return;
  const {
    tint = '#0f131a',
    alpha = 0.28,
    rimColor = '#ffffff',
    rimAlpha = 0.44,
    sheen = 0.14,
    borderWidth = 1,
  } = opts;
  const radius = Math.min(r, w / 2, h / 2);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);

  // Sheer tinted body
  ctx.fillStyle = hexToRgba(tint, alpha);
  ctx.fill();

  // Diagonal glass reflection sheen
  if (sheen > 0) {
    const sheenGrad = ctx.createLinearGradient(x, y, x + w * 0.85, y + h);
    sheenGrad.addColorStop(0, hexToRgba(rimColor, sheen));
    sheenGrad.addColorStop(0.45, hexToRgba(rimColor, sheen * 0.22));
    sheenGrad.addColorStop(1, hexToRgba(rimColor, sheen * 0.45));
    ctx.fillStyle = sheenGrad;
    ctx.fill();
  }

  // Directional specular rim highlight (bright top-left, soft bottom-right)
  if (borderWidth > 0 && rimAlpha > 0) {
    const rimGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    rimGrad.addColorStop(0, hexToRgba(rimColor, rimAlpha));
    rimGrad.addColorStop(0.5, hexToRgba(rimColor, rimAlpha * 0.32));
    rimGrad.addColorStop(1, hexToRgba(rimColor, rimAlpha * 0.62));
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = borderWidth;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawGlassPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: GlassPanelOptions = {},
): void {
  drawGlassPanel(ctx, x, y, w, h, Math.min(w, h) / 2, opts);
}

/** Translucent glass pill badge containing a short uppercase label. */
export function drawGlassBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  label: string,
  ink: string,
  lineWidth: number,
  opts: { tint?: string; alpha?: number; textColor?: string; active?: boolean; maxWidth?: number } = {},
): number {
  const fs = Math.max(6.5, h * 0.52);
  const font = `600 ${fs}px ${UI_FONT}`;
  const padX = h * 0.42;
  const displayLabel =
    opts.maxWidth !== undefined
      ? ellipsisText(ctx, label, font, Math.max(12, opts.maxWidth - padX * 2))
      : label;
  ctx.save();
  ctx.font = font;
  const tw = ctx.measureText(displayLabel).width;
  ctx.restore();
  const w = Math.max(h * 1.15, tw + padX * 2);
  drawGlassPill(ctx, x, y, w, h, {
    tint: opts.tint ?? '#0e1218',
    alpha: opts.alpha ?? (opts.active ? 0.34 : 0.24),
    rimColor: opts.active ? (opts.textColor ?? ink) : ink,
    rimAlpha: opts.active ? 0.65 : 0.36,
    sheen: opts.active ? 0.2 : 0.12,
    borderWidth: lineWidth * 0.85,
  });
  drawGlassText(ctx, displayLabel, x + w / 2, y + h / 2 + fs * 0.03, {
    font,
    color: opts.textColor ?? ink,
    alpha: opts.active ? 0.98 : 0.9,
    align: 'center',
    shadowBlur: 2,
  });
  return w;
}

/** Compact dual-channel translucent audio VU meter. */
export function drawAudioBars(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: string,
  accent: string,
): void {
  const segs = 7;
  const gap = Math.max(1.2, w * 0.045);
  const segW = (w - gap * (segs - 1)) / segs;
  const barH = (h - gap * 0.8) / 2;
  const levels = [5, 4];
  ctx.save();
  for (let row = 0; row < 2; row++) {
    const ry = y + row * (barH + gap * 0.8);
    for (let i = 0; i < segs; i++) {
      const rx = x + i * (segW + gap);
      const active = i < levels[row];
      ctx.fillStyle =
        i >= segs - 1 && active
          ? hexToRgba(accent, 0.9)
          : hexToRgba(ink, active ? 0.82 : 0.2);
      ctx.beginPath();
      ctx.roundRect(rx, ry, segW, barH, Math.min(segW, barH) * 0.35);
      ctx.fill();
    }
  }
  ctx.restore();
}

export interface GlassTextOptions {
  font: string;
  color: string;
  alpha?: number;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  shadowBlur?: number;
}

/** Truncates text with an ellipsis so long custom/metadata strings stay inside HUD bounds. */
export function ellipsisText(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  maxWidth: number,
): string {
  if (!text || maxWidth <= 0) return '';
  ctx.save();
  ctx.font = font;
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.restore();
    return text;
  }
  const ellipsis = '…';
  const ellW = ctx.measureText(ellipsis).width;
  let end = text.length;
  while (end > 1 && ctx.measureText(text.slice(0, end)).width + ellW > maxWidth) {
    end--;
  }
  ctx.restore();
  return text.slice(0, end).trimEnd() + ellipsis;
}

/** Crisp HUD label with subtle contrast shadow so light ink reads over bright skies. */
export function drawGlassText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: GlassTextOptions & { maxWidth?: number },
): void {
  const {
    font,
    color,
    alpha = 0.94,
    align = 'left',
    baseline = 'middle',
    shadowBlur = 4,
    maxWidth,
  } = opts;
  const label = maxWidth !== undefined ? ellipsisText(ctx, text, font, maxWidth) : text;
  if (!label) return;
  const darkShadow = hexLuminance(color) > 0.35;
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillStyle = hexToRgba(color, alpha);
  if (shadowBlur > 0) {
    ctx.shadowColor = darkShadow ? 'rgba(0, 0, 0, 0.48)' : 'rgba(255, 255, 255, 0.42)';
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetY = darkShadow ? 0.8 : 0;
  }
  ctx.fillText(label, x, y);
  ctx.restore();
}

/** Four symmetrical optical corner brackets around the viewfinder perimeter. */
export function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  inset: number,
  arm: number,
  lineWidth: number,
  color: string,
  alpha = 0.86,
  radius = 0,
): void {
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawMirrorCorners(ctx, W, H, () => {
    ctx.beginPath();
    ctx.moveTo(inset, inset + arm);
    if (radius > 0) {
      ctx.lineTo(inset, inset + radius);
      ctx.quadraticCurveTo(inset, inset, inset + radius, inset);
    } else {
      ctx.lineTo(inset, inset);
    }
    ctx.lineTo(inset + arm, inset);
    ctx.stroke();
  });
  ctx.restore();
}

/** Hollow 4-corner AF focus box around (cx, cy); never paints the center pixel. */
export function drawOpenFocusReticle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  arm: number,
  lineWidth: number,
  color: string,
  alpha = 0.72,
): void {
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const x = cx + sx * halfW;
    const y = cy + sy * halfH;
    ctx.beginPath();
    ctx.moveTo(x - sx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y - sy * arm);
    ctx.stroke();
  }
  ctx.restore();
}

/** Ultra-sheer rule-of-thirds composition lines (at 1/3 and 2/3, center remains clear). */
export function drawThirdsGrid(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  lineWidth: number,
  alpha = 0.14,
): void {
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = Math.max(0.6, lineWidth);
  for (const f of [1 / 3, 2 / 3]) {
    ctx.beginPath();
    ctx.moveTo(x + w * f, y);
    ctx.lineTo(x + w * f, y + h);
    ctx.moveTo(x, y + h * f);
    ctx.lineTo(x + w, y + h * f);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawBatteryIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  level: number,
  color: string,
  lineWidth: number,
  alpha = 0.85,
): void {
  const capW = Math.max(1.5, w * 0.11);
  const bodyW = w - capW - lineWidth;
  const r = Math.max(1.2, h * 0.22);
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.fillStyle = hexToRgba(color, alpha * 0.88);
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.roundRect(x, y, bodyW, h, r);
  ctx.stroke();

  // Battery terminal nub
  const nubH = h * 0.44;
  ctx.beginPath();
  ctx.roundRect(x + bodyW + lineWidth * 0.6, y + (h - nubH) / 2, capW, nubH, capW * 0.4);
  ctx.fill();

  // Charge fill bar
  const pad = Math.max(1.2, lineWidth * 1.35);
  const innerW = Math.max(0, (bodyW - pad * 2) * Math.max(0, Math.min(1, level)));
  const innerH = Math.max(1, h - pad * 2);
  if (innerW > 0.5) {
    ctx.beginPath();
    ctx.roundRect(x + pad, y + pad, innerW, innerH, Math.max(0.8, r * 0.45));
    ctx.fill();
  }
  ctx.restore();
}

export function drawRecPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  label: string,
  accent: string,
  ink: string,
  lineWidth: number,
): number {
  const fontSize = Math.max(7, h * 0.54);
  const font = `600 ${fontSize}px ${MONO_FONT}`;
  ctx.save();
  ctx.font = font;
  const textW = ctx.measureText(label).width;
  ctx.restore();

  const dotR = h * 0.2;
  const padX = h * 0.44;
  const gap = h * 0.3;
  const w = padX * 2 + dotR * 2 + gap + textW;

  drawGlassPill(ctx, x, y, w, h, {
    tint: '#101319',
    alpha: 0.34,
    rimColor: ink,
    rimAlpha: 0.38,
    sheen: 0.14,
    borderWidth: lineWidth * 0.85,
  });

  // Soft glowing recording indicator dot
  const dotX = x + padX + dotR;
  const dotY = y + h / 2;
  ctx.save();
  ctx.fillStyle = hexToRgba(accent, 0.32);
  ctx.beginPath();
  ctx.arc(dotX, dotY, dotR * 1.65, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hexToRgba(accent, 0.96);
  ctx.beginPath();
  ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  drawGlassText(ctx, label, dotX + dotR + gap, dotY + fontSize * 0.03, {
    font,
    color: ink,
    alpha: 0.95,
    shadowBlur: 2,
  });
  return w;
}

export function drawExposureScale(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  tickH: number,
  ink: string,
  accent: string,
  lineWidth: number,
  evOffset = 0.33,
): void {
  const steps = 12; // -2 .. +2 in 1/3 EV increments
  const left = cx - width / 2;
  const fontSize = Math.max(6.5, tickH * 0.95);
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = left + width * t;
    const major = i % 3 === 0;
    const h = major ? tickH : tickH * 0.48;
    ctx.strokeStyle = hexToRgba(ink, major ? 0.86 : 0.44);
    ctx.lineWidth = major ? lineWidth * 1.05 : lineWidth * 0.75;
    ctx.beginPath();
    ctx.moveTo(x, cy - h * 0.5);
    ctx.lineTo(x, cy + h * 0.5);
    ctx.stroke();

    if (major) {
      const val = i / 3 - 2;
      const text = val === 0 ? '0' : val > 0 ? `+${val}` : String(val);
      drawGlassText(ctx, text, x, cy - tickH * 1.12, {
        font: `500 ${fontSize}px ${MONO_FONT}`,
        color: ink,
        alpha: val === 0 ? 0.95 : 0.72,
        align: 'center',
        shadowBlur: 2,
      });
    }
  }

  // Active EV pointer triangle
  const ptrT = Math.max(0, Math.min(1, (evOffset + 2) / 4));
  const px = left + width * ptrT;
  const tri = tickH * 0.52;
  ctx.fillStyle = hexToRgba(accent, 0.95);
  ctx.beginPath();
  ctx.moveTo(px, cy + tickH * 0.58);
  ctx.lineTo(px - tri * 0.72, cy + tickH * 0.58 + tri);
  ctx.lineTo(px + tri * 0.72, cy + tickH * 0.58 + tri);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawMirrorCorners(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  fn: () => void,
): void {
  const apply = (x: number, y: number, sx: number, sy: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    fn();
    ctx.restore();
  };
  apply(0, 0, 1, 1);
  apply(W, 0, -1, 1);
  apply(0, H, 1, -1);
  apply(W, H, -1, -1);
}

export function drawPolyline(ctx: CanvasRenderingContext2D, points: ReadonlyArray<readonly [number, number]>): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

export function drawFourPointStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * 0.16, y - r * 0.16, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.16, y + r * 0.16, x, y + r);
  ctx.quadraticCurveTo(x - r * 0.16, y + r * 0.16, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.16, y - r * 0.16, x, y - r);
  ctx.fill();
  ctx.stroke();
}

export function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function drawRoundBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill = false,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) ctx.fill();
  ctx.stroke();
}
