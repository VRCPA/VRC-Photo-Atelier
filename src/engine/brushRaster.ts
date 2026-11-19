import type { MaskComponent } from '../types/editor';

export interface BrushRasterEntry {
  base: HTMLCanvasElement;
  work: HTMLCanvasElement;
  baseStrokes: MaskComponent['strokes'];
}

export function brushRaster(
  comp: MaskComponent,
  W: number,
  H: number,
  brushCache: Map<string, BrushRasterEntry>,
  dabCache: Map<string, HTMLCanvasElement>,
  document: Document,
): HTMLCanvasElement {
  let entry = brushCache.get(comp.id);
  if (!entry || entry.base.width !== W || entry.base.height !== H) {
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const x = c.getContext('2d')!;
      x.fillStyle = '#000';
      x.fillRect(0, 0, W, H);
      return c;
    };
    entry = { base: mk(), work: mk(), baseStrokes: [] };
    brushCache.set(comp.id, entry);
  }
  const strokes = comp.strokes;
  const n = strokes.length;
  const prefixOk =
    entry.baseStrokes.length <= Math.max(0, n - 1) && entry.baseStrokes.every((s, i) => s === strokes[i]);
  const bctx = entry.base.getContext('2d')!;
  if (!prefixOk) {
    bctx.globalCompositeOperation = 'source-over';
    bctx.globalAlpha = 1;
    bctx.fillStyle = '#000';
    bctx.fillRect(0, 0, W, H);
    entry.baseStrokes = [];
  }
  while (entry.baseStrokes.length < n - 1) {
    const s = strokes[entry.baseStrokes.length];
    drawStroke(bctx, s, W, H, dabCache, document);
    entry.baseStrokes.push(s);
  }
  const wctx = entry.work.getContext('2d')!;
  wctx.globalCompositeOperation = 'copy';
  wctx.globalAlpha = 1;
  wctx.drawImage(entry.base, 0, 0);
  wctx.globalCompositeOperation = 'source-over';
  if (n > 0) drawStroke(wctx, strokes[n - 1], W, H, dabCache, document);
  return entry.work;
}

function dab(feather: number, erase: boolean, dabCache: Map<string, HTMLCanvasElement>, document: Document): HTMLCanvasElement {
  const key = `${feather.toFixed(2)}|${erase}`;
  let c = dabCache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d')!;
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    const col = erase ? '0,0,0' : '255,255,255';
    const inner = Math.max(0, Math.min(0.98, 1 - feather));
    g.addColorStop(0, `rgba(${col},1)`);
    g.addColorStop(inner, `rgba(${col},1)`);
    g.addColorStop(1, `rgba(${col},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    dabCache.set(key, c);
  }
  return c;
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: MaskComponent['strokes'][number],
  W: number,
  H: number,
  dabCache: Map<string, HTMLCanvasElement>,
  document: Document,
) {
  if (!s.points.length) return;
  const rPx = Math.max(1.5, s.radius * Math.max(W, H));
  const sprite = dab(s.feather, !!s.erase, dabCache, document);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = Math.max(0.02, Math.min(1, s.flow ?? 1));
  const spacing = Math.max(1, rPx * 0.18);
  let px = s.points[0].x * W;
  let py = s.points[0].y * H;
  ctx.drawImage(sprite, px - rPx, py - rPx, rPx * 2, rPx * 2);
  let carry = 0;
  for (let i = 1; i < s.points.length; i++) {
    const nx = s.points[i].x * W;
    const ny = s.points[i].y * H;
    const dx = nx - px;
    const dy = ny - py;
    const dist = Math.hypot(dx, dy);
    let t = spacing - carry;
    while (t <= dist) {
      ctx.drawImage(sprite, px + (dx * t) / dist - rPx, py + (dy * t) / dist - rPx, rPx * 2, rPx * 2);
      t += spacing;
    }
    carry = dist - (t - spacing);
    px = nx;
    py = ny;
  }
  ctx.restore();
}
