/** 形状、阴影、虚线、确定性随机与原创图标（24×24 视框）。 */

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (rr <= 0) { ctx.rect(x, y, w, h); return; }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function withShadow(
  ctx: CanvasRenderingContext2D,
  shadow: { blur: number; x?: number; y?: number; color: string },
  fn: () => void,
): void {
  ctx.save();
  // shadowBlur/offset 不受变换影响，要换算成设备像素
  const k = Math.hypot(ctx.getTransform().a, ctx.getTransform().b) || 1;
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur * k;
  ctx.shadowOffsetX = (shadow.x ?? 0) * k;
  ctx.shadowOffsetY = (shadow.y ?? 0) * k;
  fn();
  ctx.restore();
}

/** 细线宽度：max(1, 0.08u) */
export const hairline = (u: number) => Math.max(1, 0.08 * u);

/** FNV-1a 32 位 */
export function hashSeed(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32；同一 seed 永远得到同一序列（装饰禁止使用 Math.random） */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function starPath(points: number, outer: number, inner: number): string {
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    d += `${i ? 'L' : 'M'}${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)} `;
  }
  return `${d}Z`;
}

const dot = (cx: number, cy: number, r: number) => `M${cx - r} ${cy} A${r} ${r} 0 1 0 ${cx + r} ${cy} A${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;

/** 原创通用图标。filled = 默认填充绘制 */
const ICONS = {
  heart: { d: 'M12 20.5C6 16 2.5 12.6 2.5 8.6 2.5 5.7 4.7 3.5 7.4 3.5c1.8 0 3.5 1 4.6 2.5 1.1-1.5 2.8-2.5 4.6-2.5 2.7 0 4.9 2.2 4.9 5.1 0 4-3.5 7.4-9.5 11.9Z', filled: false },
  comment: { d: 'M7 3.5h10a3.5 3.5 0 0 1 3.5 3.5v6a3.5 3.5 0 0 1-3.5 3.5h-6l-4.5 4v-4A3.5 3.5 0 0 1 3.5 13V7A3.5 3.5 0 0 1 7 3.5Z', filled: false },
  repost: { d: 'M7 4 3.5 7.5 7 11M3.5 7.5H17a3.5 3.5 0 0 1 3.5 3.5v1M17 20l3.5-3.5L17 13m3.5 3.5H7A3.5 3.5 0 0 1 3.5 13v-1', filled: false },
  bookmark: { d: 'M6 3.5h12v17l-6-4.5-6 4.5Z', filled: false },
  send: { d: 'M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5Z', filled: false },
  more: { d: `${dot(5, 12, 1.6)} ${dot(12, 12, 1.6)} ${dot(19, 12, 1.6)}`, filled: true },
  location: { d: 'M12 21c-4-4.5-7-8-7-11.5a7 7 0 0 1 14 0c0 3.5-3 7-7 11.5Z M14.5 9.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z', filled: false },
  globe: { d: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M3 12h18 M12 3c-3 3-3 15 0 18 3-3 3-15 0-18Z', filled: false },
  clock: { d: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M12 7v5l3.5 2', filled: false },
  camera: { d: 'M3.5 8a2 2 0 0 1 2-2H8l1.5-2h5L16 6h2.5a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z M15.5 12.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z', filled: false },
  star: { d: starPath(5, 9.5, 4), filled: false },
  sparkle: { d: 'M12 2.5c.8 5.5 4 8.7 9.5 9.5-5.5.8-8.7 4-9.5 9.5-.8-5.5-4-8.7-9.5-9.5 5.5-.8 8.7-4 9.5-9.5Z', filled: true },
} as const;
export type IconName = keyof typeof ICONS;

const pathCache = new Map<IconName, Path2D>();

/** 在 (x, y) 左上角、size 大小处画图标；lineWidth 为 24 视框内的线宽（默认 1.8） */
export function drawIcon(
  ctx: CanvasRenderingContext2D, name: IconName, x: number, y: number, size: number, color: string,
  opts: { fill?: boolean; lineWidth?: number } = {},
): void {
  let p = pathCache.get(name);
  if (!p) { p = new Path2D(ICONS[name].d); pathCache.set(name, p); }
  const fill = opts.fill ?? ICONS[name].filled;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (fill) { ctx.fillStyle = color; ctx.fill(p); }
  else { ctx.strokeStyle = color; ctx.lineWidth = opts.lineWidth ?? 1.8; ctx.stroke(p); }
  ctx.restore();
}
