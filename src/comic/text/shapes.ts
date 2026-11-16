import type { ComicBubble, Vec2 } from '../types';

/** Stable noise: the same document always previews and exports the same contour. */
export function seededRandom(id: string): () => number {
  let state = 2166136261;
  for (const char of id) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
}

/** Convert a page point to bubble-local coordinates; tail tips remain in page space in storage. */
export function bubbleLocalPoint(bubble: ComicBubble, point: Vec2): Vec2 {
  const c = Math.cos(bubble.rotation), s = Math.sin(bubble.rotation), x = point.x - bubble.center.x, y = point.y - bubble.center.y;
  return { x: x * c + y * s, y: -x * s + y * c };
}

/** One closed, star-shaped local outline; a tail replaces a contour arc, so no seam is stroked. */
export function bubblePath(bubble: ComicBubble): Path2D {
  const path = new Path2D(), rx = Math.max(1, bubble.size.w / 2), ry = Math.max(1, bubble.size.h / 2);
  const random = seededRandom(bubble.id), spikes = Array.from({ length: 24 }, () => .9 + random() * .18);
  const radius = (angle: number) => {
    if (bubble.shape === 'box') return Math.min(1 / Math.max(1e-9, Math.abs(Math.cos(angle))), 1 / Math.max(1e-9, Math.abs(Math.sin(angle))));
    if (bubble.shape === 'shout') {
      const phase = ((angle / (Math.PI * 2) % 1 + 1) % 1) * 48, i = Math.floor(phase), f = phase - i;
      const r = (index: number) => index % 2 ? .81 : spikes[(index / 2) % 24];
      return r(i) * (1 - f) + r((i + 1) % 48) * f;
    }
    if (bubble.shape === 'thought') return .94 + .06 * Math.cos(angle * 12);
    if (bubble.shape === 'wavy') return .96 + .04 * Math.sin(angle * 18);
    return 1;
  };
  const point = (angle: number): Vec2 => { const r = radius(angle); return { x: rx * Math.cos(angle) * r, y: ry * Math.sin(angle) * r }; };
  const tip = bubble.tail ? bubbleLocalPoint(bubble, bubble.tail.tip) : null;
  const distance = tip ? Math.hypot(tip.x / rx, tip.y / ry) : 0;
  const angle = tip ? Math.atan2(tip.y / ry, tip.x / rx) : 0;
  const hasTail = !!tip && bubble.shape !== 'thought' && distance > radius(angle) + .01;
  const half = Math.min(.65, Math.max(.025, (bubble.tail?.baseWidth ?? 0) / Math.max(2, Math.min(rx, ry)) / 2));
  const start = hasTail ? angle + half : 0, end = hasTail ? angle + Math.PI * 2 - half : Math.PI * 2;
  const angles = Array.from({ length: 193 }, (_, i) => start + (end - start) * i / 192);
  // Include exact rectangle corners and spike tips so neither becomes rounded by sampling.
  const extra = bubble.shape === 'box' ? [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]
    : bubble.shape === 'shout' ? Array.from({ length: 48 }, (_, i) => i * Math.PI / 24) : [];
  for (const raw of extra) for (let turn = -1; turn <= 2; turn++) { const a = raw + turn * Math.PI * 2; if (a > start && a < end) angles.push(a); }
  angles.sort((a, b) => a - b);
  angles.forEach((a, i) => { const p = point(a); if (i) path.lineTo(p.x, p.y); else path.moveTo(p.x, p.y); });
  if (hasTail) path.lineTo(tip!.x, tip!.y);
  path.closePath();
  if (tip && bubble.shape === 'thought' && distance > 1.05) {
    const edge = point(angle);
    const length = Math.hypot(tip.x - edge.x, tip.y - edge.y), contour = angles.map(point);
    const distanceToContour = (p: Vec2) => Math.min(...contour.slice(0, -1).map((a, index) => {
      const b = contour[index + 1], dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    }));
    for (let i = 0; i < 3; i++) {
      const t = .32 + i * .29;
      const x = edge.x + (tip.x - edge.x) * t, y = edge.y + (tip.y - edge.y) * t;
      const r = Math.min(Math.min(rx, ry) * (.095 - .027 * i), length * .1, distanceToContour({ x, y }) * .6);
      path.moveTo(x + r, y); path.arc(x, y, r, 0, Math.PI * 2);
    }
  }
  return path;
}
