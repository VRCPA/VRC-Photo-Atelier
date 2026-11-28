import type { ComicBubble, ComicTextItem, Vec2 } from '../types';
import type { PanelBounds } from '../geometry';
import { bubbleLocalPoint, bubblePath, seededRandom } from './shapes';
import { comicFont, graphemes, layoutText, verticalTokens, type TextBox } from './layout';

const bubbleInnerRadius = (shape: ComicBubble['shape']) => shape === 'shout' ? .8 : shape === 'thought' ? .88 : shape === 'wavy' ? .92 : 1;
/** Ellipse and decorative outlines use the inscribed square; rectangular bubbles use the full body. */
export const bubbleContentFactor = (shape: ComicBubble['shape']) => shape === 'box' ? 1 : Math.SQRT1_2 * bubbleInnerRadius(shape);

/** Centered text rectangle shared by drawing and the inline editor. */
export function bubbleTextBox(item: ComicBubble): { width: number; height: number } {
  const factor = bubbleContentFactor(item.shape);
  return {
    width: Math.max(1, item.size.w * factor - item.padding * 2),
    height: Math.max(1, item.size.h * factor - item.padding * 2),
  };
}

let measurement: CanvasRenderingContext2D | null = null;
const measureContext = () => measurement ??= document.createElement('canvas').getContext('2d')!;

/** Local body rectangle. Bubble text uses `bubbleTextBox`, not this outer frame. */
export function textItemLocalBounds(item: ComicTextItem): TextBox {
  if (item.kind === 'bubble') return { x: -item.size.w / 2, y: -item.size.h / 2, width: item.size.w, height: item.size.h };
  const ctx = measureContext(); ctx.font = comicFont(item.style);
  const lines = item.text.split('\n'), size = item.style.size;
  const width = item.style.vertical ? lines.length * size * item.style.lineHeight
    : Math.max(size, ...lines.map(line => ctx.measureText(line).width + Math.max(0, graphemes(line).length - 1) * item.style.letterSpacing));
  const height = item.style.vertical ? Math.max(1, ...lines.map(line => verticalTokens(line).length)) * (size + item.style.letterSpacing)
    : Math.max(1, lines.length) * size * item.style.lineHeight;
  return { x: -width / 2, y: -height / 2, width, height };
}

/** Page-space bounding rectangle, including SFX scale, skew, rotation and stroke. */
export function textItemBounds(item: ComicTextItem): PanelBounds {
  const b = textItemLocalBounds(item), c = Math.cos(item.rotation), s = Math.sin(item.rotation);
  const stroke = item.kind === 'bubble' ? item.strokeWidth / 2 : Math.max(item.stroke.width, item.outerStroke?.width ?? 0) / 2 + (item.jitter ?? 0);
  const points = [[b.x - stroke, b.y - stroke], [b.x + b.width + stroke, b.y - stroke], [b.x + b.width + stroke, b.y + b.height + stroke], [b.x - stroke, b.y + b.height + stroke]].map(([x, y]) => {
    if (item.kind === 'sfx') { x = (x + Math.tan(item.skewX) * y) * item.scale.x; y *= item.scale.y; }
    return { x: item.center.x + x * c - y * s, y: item.center.y + x * s + y * c };
  });
  if (item.kind === 'bubble' && item.tail) points.push(item.tail.tip);
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** Inverse-transform point hit testing; bubble tails are part of the shape. */
export function hitTestTextItem(item: ComicTextItem, p: Vec2): boolean {
  if (item.kind === 'bubble') { const local = bubbleLocalPoint(item, p); return measureContext().isPointInPath(bubblePath(item), local.x, local.y); }
  const c = Math.cos(item.rotation), s = Math.sin(item.rotation), dx = p.x - item.center.x, dy = p.y - item.center.y;
  const y = (-dx * s + dy * c) / item.scale.y, x = (dx * c + dy * s) / item.scale.x - Math.tan(item.skewX) * y;
  const b = textItemLocalBounds(item), pad = Math.max(item.stroke.width, item.outerStroke?.width ?? 0) / 2 + (item.jitter ?? 0);
  return x >= b.x - pad && x <= b.x + b.width + pad && y >= b.y - pad && y <= b.y + b.height + pad;
}

export interface DrawTextOptions { clipText?: boolean }
/** Shared preview/export text drawer. Returns overflow without changing the user's font size. */
export function drawTextItem(ctx: CanvasRenderingContext2D, item: ComicTextItem, opts: DrawTextOptions = {}): { overflow: boolean } {
  ctx.save();
  try {
    ctx.translate(item.center.x, item.center.y); ctx.rotate(item.rotation);
    if (item.kind === 'sfx') { ctx.scale(item.scale.x, item.scale.y); ctx.transform(1, 0, Math.tan(item.skewX), 1, 0, 0); }
    if (item.kind === 'bubble') {
      const path = bubblePath(item); ctx.fillStyle = item.fill; ctx.strokeStyle = item.stroke;
      ctx.lineWidth = item.strokeWidth; ctx.lineJoin = item.shape === 'shout' ? 'miter' : 'round'; ctx.miterLimit = 3;
      ctx.fill(path); if (item.strokeWidth > 0) ctx.stroke(path);
      if (item.shape === 'flash') {
        const random = seededRandom(item.id); ctx.beginPath();
        for (let i = 0; i < 44; i++) {
          const a = i * Math.PI / 22, r = .65 + random() * .15;
          ctx.moveTo(Math.cos(a) * item.size.w * r / 2, Math.sin(a) * item.size.h * r / 2);
          ctx.lineTo(Math.cos(a) * item.size.w / 2, Math.sin(a) * item.size.h / 2);
        }
        ctx.lineWidth = Math.max(1, item.strokeWidth * .5); ctx.stroke();
      }
    }
    const outer = textItemLocalBounds(item);
    const fitted = item.kind === 'bubble' ? bubbleTextBox(item) : { width: Math.max(1, outer.width), height: Math.max(1, outer.height) };
    const box = item.kind === 'bubble'
      ? { x: -fitted.width / 2, y: -fitted.height / 2, width: fitted.width, height: fitted.height }
      : { x: -outer.width / 2, y: -outer.height / 2, width: fitted.width, height: fitted.height };
    const layout = layoutText(ctx, item.text, item.style, box);
    if (opts.clipText !== false && item.kind === 'bubble') { ctx.beginPath(); ctx.rect(box.x, box.y, box.width, box.height); ctx.clip(); ctx.clip(bubblePath(item)); }
    ctx.font = comicFont(item.style); ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const random = seededRandom(item.id), jitter = item.kind === 'sfx' ? Math.max(0, item.jitter ?? 0) : 0;
    const positions = layout.glyphs.map(glyph => ({ ...glyph, dx: (random() - .5) * jitter, dy: (random() - .5) * jitter, angle: (random() - .5) * jitter / Math.max(1, item.style.size) }));
    const pass = (stroke?: { color: string; width: number }, shadow = false) => {
      ctx.fillStyle = shadow && item.kind === 'sfx' ? item.shadow!.color : item.kind === 'sfx' ? item.fill : item.style.color;
      if (stroke) { ctx.strokeStyle = stroke.color; ctx.lineWidth = stroke.width; }
      for (const glyph of positions) {
        ctx.save(); ctx.translate(glyph.x + glyph.dx, glyph.y + glyph.dy); ctx.rotate(glyph.rotation + glyph.angle); ctx.scale(glyph.scaleX, 1);
        ctx.textAlign = glyph.centered ? 'center' : 'left';
        if (stroke && stroke.width > 0) ctx.strokeText(glyph.text, 0, 0); else ctx.fillText(glyph.text, 0, 0);
        ctx.restore();
      }
    };
    if (item.kind === 'sfx') {
      if (item.shadow) { ctx.save(); ctx.translate(item.shadow.dx, item.shadow.dy); pass(undefined, true); ctx.restore(); }
      if (item.outerStroke && item.outerStroke.width > 0) pass(item.outerStroke);
      if (item.stroke.width > 0) pass(item.stroke);
    }
    pass();
    return { overflow: layout.overflow };
  } finally { ctx.restore(); }
}
