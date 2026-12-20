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

/** Converts a 0..100 glass opacity slider percentage into a translucent Canvas alpha. */
export function hudAlpha(pct: number, max = 0.86): number {
  return (Math.max(0, Math.min(100, pct)) / 100) * max;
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
  levelPct = 70,
): void {
  const segs = 7;
  const gap = Math.max(1.2, w * 0.045);
  const segW = (w - gap * (segs - 1)) / segs;
  const barH = (h - gap * 0.8) / 2;
  const norm = Math.max(0, Math.min(100, levelPct)) / 100;
  const chL = Math.round(norm * segs);
  const chR = Math.max(0, Math.round(norm * segs) - (norm > 0.15 && norm < 0.98 ? 1 : 0));
  const levels = [chL, chR];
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

/** Four symmetrical rounded corner brackets for arbitrary rectangular viewport regions. */
export function drawRoundedBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  radius: number,
  lineWidth: number,
  color: string,
  alpha = 0.84,
): void {
  if (w <= 0 || h <= 0) return;
  const r = Math.min(radius, arm * 0.8, w / 4, h / 4);
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [cx, cy, sx, sy] of [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + sy * arm);
    if (r > 0.5) {
      ctx.lineTo(cx, cy + sy * r);
      ctx.quadraticCurveTo(cx, cy, cx + sx * r, cy);
    } else {
      ctx.lineTo(cx, cy);
    }
    ctx.lineTo(cx + sx * arm, cy);
    ctx.stroke();
  }
  ctx.restore();
}

/** Compact stepped wireless / GPS / telemetry signal bars. */
export function drawSignalBars(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bars: number,
  activeBars: number,
  ink: string,
  accent?: string,
): void {
  const count = Math.max(2, bars);
  const gap = Math.max(1, w * 0.12);
  const bw = (w - gap * (count - 1)) / count;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const frac = (i + 1) / count;
    const bh = Math.max(2, h * (0.28 + 0.72 * frac));
    const bx = x + i * (bw + gap);
    const by = y + h - bh;
    const isOn = i < activeBars;
    ctx.fillStyle = isOn
      ? hexToRgba(accent && i === activeBars - 1 ? accent : ink, 0.9)
      : hexToRgba(ink, 0.22);
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, Math.min(bw, bh) * 0.35);
    ctx.fill();
  }
  ctx.restore();
}

/** Minimalist notched microSD / storage card icon for action and POV cameras. */
export function drawSdCardIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  lineWidth: number,
  alpha = 0.85,
): void {
  const cut = Math.min(w, h) * 0.34;
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
  ctx.stroke();

  // Contact pins inside card top
  ctx.strokeStyle = hexToRgba(color, alpha * 0.65);
  ctx.lineWidth = Math.max(0.7, lineWidth * 0.75);
  const pinY0 = y + h * 0.22;
  const pinY1 = y + h * 0.44;
  for (let i = 0; i < 3; i++) {
    const px = x + w * (0.42 + i * 0.18);
    ctx.beginPath();
    ctx.moveTo(px, pinY0);
    ctx.lineTo(px, pinY1);
    ctx.stroke();
  }
  ctx.restore();
}

/** Frosted-glass compass / yaw heading tape with top center accent caret. */
export function drawCompassTape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  labels: readonly string[],
  ink: string,
  accent: string,
  lineWidth: number,
  glassA: number,
): void {
  drawGlassPill(ctx, x, y, w, h, {
    tint: '#0b1018',
    alpha: glassA,
    rimColor: ink,
    rimAlpha: 0.36,
    sheen: 0.14,
    borderWidth: lineWidth * 0.85,
  });

  const padX = h * 0.55;
  const innerW = Math.max(8, w - padX * 2);
  const tickY = y + h * 0.78;
  const ticks = 12;

  ctx.save();
  for (let i = 0; i <= ticks; i++) {
    const tx = x + padX + (innerW * i) / ticks;
    const major = i % 3 === 0;
    const th = major ? h * 0.16 : h * 0.09;
    ctx.strokeStyle = hexToRgba(ink, major ? 0.78 : 0.36);
    ctx.lineWidth = major ? lineWidth * 0.9 : lineWidth * 0.65;
    ctx.beginPath();
    ctx.moveTo(tx, tickY - th);
    ctx.lineTo(tx, tickY);
    ctx.stroke();
  }

  // Center active heading triangle pointer
  const cx = x + w / 2;
  const tri = h * 0.17;
  ctx.fillStyle = hexToRgba(accent, 0.96);
  ctx.beginPath();
  ctx.moveTo(cx, y + h * 0.96);
  ctx.lineTo(cx - tri * 0.85, y + h * 0.96 - tri);
  ctx.lineTo(cx + tri * 0.85, y + h * 0.96 - tri);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const fs = Math.max(6, h * 0.32);
  const count = labels.length;
  labels.forEach((lbl, idx) => {
    const lx = count === 1 ? x + w / 2 : x + padX + (innerW * idx) / (count - 1);
    const isCenter = idx === Math.floor(count / 2);
    drawGlassText(ctx, lbl, lx, y + h * 0.33, {
      font: `${isCenter ? 700 : 500} ${fs}px ${MONO_FONT}`,
      color: isCenter ? accent : ink,
      alpha: isCenter ? 0.96 : 0.7,
      align: 'center',
      shadowBlur: 2,
    });
  });
}

/**
 * Scrolling frosted-glass compass / yaw heading tape driven by headingDeg.
 * - 'cardinal': 0..360° wrapping compass (N, NE, E, SE, S, SW, W, NW)
 * - 'yaw': -180..+180° azimuth tape (-180°, -90°, 0°, +90°, +180°)
 */
export function drawDynamicCompassTape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  headingDeg: number,
  mode: 'cardinal' | 'yaw',
  ink: string,
  accent: string,
  lineWidth: number,
  glassA: number,
): void {
  drawGlassPill(ctx, x, y, w, h, {
    tint: '#0b1018',
    alpha: glassA,
    rimColor: ink,
    rimAlpha: 0.36,
    sheen: 0.14,
    borderWidth: lineWidth * 0.85,
  });

  const cx = x + w / 2;
  const padX = h * 0.42;
  const innerW = Math.max(12, w - padX * 2);
  const tickY = y + h * 0.78;
  const halfSpanDeg = mode === 'cardinal' ? 56 : 112;
  const stepDeg = mode === 'cardinal' ? 15 : 30;
  const majorDeg = mode === 'cardinal' ? 45 : 90;
  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + padX * 0.35, y, w - padX * 0.7, h, h / 2);
  ctx.clip();

  const firstTick = Math.floor((headingDeg - halfSpanDeg) / stepDeg) * stepDeg;
  const lastTick = Math.ceil((headingDeg + halfSpanDeg) / stepDeg) * stepDeg;
  const fs = Math.max(6, h * 0.32);

  for (let deg = firstTick; deg <= lastTick; deg += stepDeg) {
    const delta = deg - headingDeg;
    const tx = cx + (delta / halfSpanDeg) * (innerW / 2);
    const edgeFade = Math.max(0, Math.min(1, 1 - Math.abs(delta) / (halfSpanDeg * 1.04)));
    const major = ((deg % majorDeg) + majorDeg) % majorDeg === 0;
    const isNearCenter = Math.abs(delta) < stepDeg * 0.6;
    const th = major ? h * 0.16 : h * 0.09;

    ctx.strokeStyle = hexToRgba(isNearCenter && major ? accent : ink, (major ? 0.82 : 0.38) * edgeFade);
    ctx.lineWidth = major ? lineWidth * 0.9 : lineWidth * 0.65;
    ctx.beginPath();
    ctx.moveTo(tx, tickY - th);
    ctx.lineTo(tx, tickY);
    ctx.stroke();

    if (major) {
      let label: string;
      if (mode === 'cardinal') {
        const idx = (((Math.round(deg / 45) % 8) + 8) % 8);
        label = cardinals[idx];
      } else {
        let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
        if (wrapped === -180 && deg > 0) wrapped = 180;
        label = wrapped === 0 ? '0°' : wrapped > 0 ? `+${wrapped}°` : `${wrapped}°`;
      }
      drawGlassText(ctx, label, tx, y + h * 0.33, {
        font: `${isNearCenter ? 700 : 500} ${fs}px ${MONO_FONT}`,
        color: isNearCenter ? accent : ink,
        alpha: (isNearCenter ? 0.96 : 0.72) * edgeFade,
        align: 'center',
        shadowBlur: 2,
      });
    }
  }
  ctx.restore();

  // Stationary center heading caret triangle
  ctx.save();
  const tri = h * 0.17;
  ctx.fillStyle = hexToRgba(accent, 0.96);
  ctx.beginPath();
  ctx.moveTo(cx, y + h * 0.96);
  ctx.lineTo(cx - tri * 0.85, y + h * 0.96 - tri);
  ctx.lineTo(cx + tri * 0.85, y + h * 0.96 - tri);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Translucent frosted-glass circular telemetry dial (speedometer / altimeter / RPM)
 * with swept luminous progress arc and smart numeric/unit splitting.
 */
export function drawCircularGauge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rawText: string,
  ink: string,
  accent: string,
  lineWidth: number,
  glassA: number,
  overrideProgress?: number,
): void {
  drawGlassPanel(ctx, cx - radius, cy - radius, radius * 2, radius * 2, radius, {
    tint: '#0a0f17',
    alpha: Math.min(0.86, glassA * 1.12),
    rimColor: ink,
    rimAlpha: 0.42,
    sheen: 0.16,
    borderWidth: lineWidth * 0.9,
  });

  const startA = Math.PI * 0.76;
  const sweep = Math.PI * 1.48;
  const arcR = radius * 0.78;
  const numMatch = rawText.trim().match(/^(-?\d+(?:\.\d+)?)\s*(.*)$/);
  const numVal = numMatch ? Math.abs(parseFloat(numMatch[1])) : NaN;
  const autoProgress = Number.isFinite(numVal)
    ? Math.max(0.08, Math.min(0.96, numVal / (numVal > 120 ? 240 : 80)))
    : 0.64;
  const progress =
    overrideProgress !== undefined
      ? Math.max(0.04, Math.min(1, overrideProgress))
      : autoProgress;

  ctx.save();
  // Background track arc
  ctx.strokeStyle = hexToRgba(ink, 0.2);
  ctx.lineWidth = Math.max(1.8, radius * 0.11);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, arcR, startA, startA + sweep);
  ctx.stroke();

  // Radial scale ticks
  const tickCount = 12;
  for (let i = 0; i <= tickCount; i++) {
    const a = startA + (sweep * i) / tickCount;
    const major = i % 3 === 0;
    const r0 = arcR - radius * (major ? 0.18 : 0.12);
    const r1 = arcR - radius * 0.06;
    ctx.strokeStyle = hexToRgba(ink, major ? 0.65 : 0.3);
    ctx.lineWidth = Math.max(0.7, lineWidth * (major ? 0.85 : 0.6));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Luminous accent progress arc + soft halo
  const endA = startA + sweep * progress;
  ctx.strokeStyle = hexToRgba(accent, 0.28);
  ctx.lineWidth = Math.max(3, radius * 0.19);
  ctx.beginPath();
  ctx.arc(cx, cy, arcR, startA, endA);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(accent, 0.96);
  ctx.lineWidth = Math.max(1.8, radius * 0.11);
  ctx.beginPath();
  ctx.arc(cx, cy, arcR, startA, endA);
  ctx.stroke();

  // Bright tip dot
  ctx.fillStyle = hexToRgba('#ffffff', 0.95);
  ctx.beginPath();
  ctx.arc(cx + Math.cos(endA) * arcR, cy + Math.sin(endA) * arcR, Math.max(1.2, radius * 0.055), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (numMatch) {
    const valStr = numMatch[1];
    const unitStr = numMatch[2].trim();
    const valFs = Math.max(8, radius * (valStr.length > 3 ? 0.42 : 0.52));
    drawGlassText(ctx, valStr, cx, cy - (unitStr ? radius * 0.08 : 0), {
      font: `700 ${valFs}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.96,
      align: 'center',
      shadowBlur: 3,
      maxWidth: radius * 1.25,
    });
    if (unitStr) {
      drawGlassText(ctx, unitStr, cx, cy + radius * 0.36, {
        font: `600 ${Math.max(5.5, radius * 0.21)}px ${UI_FONT}`,
        color: accent,
        alpha: 0.92,
        align: 'center',
        shadowBlur: 2,
        maxWidth: radius * 1.15,
      });
    }
  } else {
    drawGlassText(ctx, rawText, cx, cy + radius * 0.04, {
      font: `600 ${Math.max(6.5, radius * 0.28)}px ${UI_FONT}`,
      color: ink,
      alpha: 0.94,
      align: 'center',
      shadowBlur: 2,
      maxWidth: radius * 1.28,
    });
  }
}

/** Translucent frosted-glass concentric G-Force / pitch-roll mini radar. */
export function drawGForceMeter(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  labelText: string,
  ink: string,
  accent: string,
  lineWidth: number,
  glassA: number,
  angleDeg = -37,
): void {
  drawGlassPanel(ctx, cx - radius, cy - radius, radius * 2, radius * 2, radius, {
    tint: '#0a0f17',
    alpha: Math.min(0.86, glassA * 1.12),
    rimColor: ink,
    rimAlpha: 0.4,
    sheen: 0.16,
    borderWidth: lineWidth * 0.85,
  });

  const hasLabel = labelText.trim().length > 0;
  const radarCy = hasLabel ? cy - radius * 0.14 : cy;
  const radarR = hasLabel ? radius * 0.54 : radius * 0.76;

  ctx.save();
  // Concentric reference rings + crosshairs kept clear of the bottom numeric readout
  ctx.strokeStyle = hexToRgba(ink, 0.28);
  ctx.lineWidth = Math.max(0.7, lineWidth * 0.7);
  for (const frac of [0.5, 0.95]) {
    ctx.beginPath();
    ctx.arc(cx, radarCy, radarR * frac, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - radarR, radarCy);
  ctx.lineTo(cx + radarR, radarCy);
  ctx.moveTo(cx, radarCy - radarR);
  ctx.lineTo(cx, radarCy + radarR);
  ctx.stroke();

  // Dynamic vector offset parsed from numeric G reading (e.g. "1.4 G") and user angle
  const m = labelText.trim().match(/(-?\d+(?:\.\d+)?)/);
  const gVal = m ? Math.min(2.5, Math.abs(parseFloat(m[1]))) : 1.2;
  const mag = (gVal / 2.5) * radarR * 0.82;
  const rad = (angleDeg * Math.PI) / 180;
  const dx = mag * Math.cos(rad);
  const dy = mag * Math.sin(rad);

  ctx.strokeStyle = hexToRgba(accent, 0.65);
  ctx.lineWidth = Math.max(1, lineWidth * 0.95);
  ctx.beginPath();
  ctx.moveTo(cx, radarCy);
  ctx.lineTo(cx + dx, radarCy + dy);
  ctx.stroke();

  ctx.fillStyle = hexToRgba(accent, 0.34);
  ctx.beginPath();
  ctx.arc(cx + dx, radarCy + dy, radius * 0.17, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = hexToRgba(accent, 0.98);
  ctx.beginPath();
  ctx.arc(cx + dx, radarCy + dy, radius * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (hasLabel) {
    drawGlassText(ctx, labelText, cx, cy + radius * 0.64, {
      font: `600 ${Math.max(5.5, radius * 0.23)}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.94,
      align: 'center',
      shadowBlur: 2,
      maxWidth: radius * 1.26,
    });
  }
}

/**
 * Split optical artificial horizon / electronic spirit level.
 * Always leaves a wide hollow gap around (cx, cy) so center pixels stay 100% transparent.
 */
export function drawHorizonLevel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfSpan: number,
  centerGap: number,
  tiltRad: number,
  ink: string,
  accent: string,
  lineWidth: number,
  alpha = 0.65,
): void {
  const gap = Math.max(centerGap, 4);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltRad);
  ctx.strokeStyle = hexToRgba(ink, alpha);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  const drop = Math.max(2.5, (halfSpan - gap) * 0.16);

  // Left & right horizon wings with subtle downward turn at inner gap
  ctx.beginPath();
  ctx.moveTo(-halfSpan, 0);
  ctx.lineTo(-gap, 0);
  ctx.lineTo(-gap, drop);
  ctx.moveTo(halfSpan, 0);
  ctx.lineTo(gap, 0);
  ctx.lineTo(gap, drop);
  ctx.stroke();

  // Tiny accent end-pips
  ctx.fillStyle = hexToRgba(accent, Math.min(0.95, alpha + 0.22));
  ctx.beginPath();
  ctx.arc(-halfSpan, 0, Math.max(1, lineWidth * 0.9), 0, Math.PI * 2);
  ctx.arc(halfSpan, 0, Math.max(1, lineWidth * 0.9), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Hollow circular optical focus ring (split-prism ground glass or segmented 360° tracker).
 * Strictly leaves the interior & center pixel transparent.
 */
export function drawCircularFocusRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: string,
  accent: string,
  lineWidth: number,
  variant: 'prism' | 'track',
): void {
  ctx.save();
  if (variant === 'prism') {
    // Classic optical microprism collar + subtle split-image ring (center open)
    ctx.strokeStyle = hexToRgba(ink, 0.54);
    ctx.lineWidth = lineWidth * 0.95;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(accent, 0.42);
    ctx.lineWidth = lineWidth * 0.75;
    ctx.setLineDash([radius * 0.16, radius * 0.12]);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Split horizontal hairlines outside the inner split ring (never crossing center!)
    ctx.strokeStyle = hexToRgba(ink, 0.48);
    ctx.lineWidth = lineWidth * 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - radius * 1.24, cy);
    ctx.lineTo(cx - radius * 0.74, cy);
    ctx.moveTo(cx + radius * 0.74, cy);
    ctx.lineTo(cx + radius * 1.24, cy);
    ctx.stroke();
  } else {
    // 4-arc active tracking ring with cardinal accent ticks
    ctx.strokeStyle = hexToRgba(ink, 0.76);
    ctx.lineWidth = lineWidth * 1.1;
    ctx.lineCap = 'round';
    const gap = 0.26;
    for (let i = 0; i < 4; i++) {
      const a0 = i * (Math.PI / 2) + gap;
      const a1 = (i + 1) * (Math.PI / 2) - gap;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, a0, a1);
      ctx.stroke();
    }
    ctx.strokeStyle = hexToRgba(accent, 0.9);
    ctx.lineWidth = lineWidth * 1.05;
    const tick = radius * 0.22;
    ctx.beginPath();
    ctx.moveTo(cx, cy - radius - tick * 0.4); ctx.lineTo(cx, cy - radius + tick * 0.6);
    ctx.moveTo(cx, cy + radius - tick * 0.6); ctx.lineTo(cx, cy + radius + tick * 0.4);
    ctx.moveTo(cx - radius - tick * 0.4, cy); ctx.lineTo(cx - radius + tick * 0.6, cy);
    ctx.moveTo(cx + radius - tick * 0.6, cy); ctx.lineTo(cx + radius + tick * 0.4, cy);
    ctx.stroke();
  }
  ctx.restore();
}
