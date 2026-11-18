import type { ComicPage, PanelImage, PanelSide, SplitNode, Vec2 } from './types';

export interface PanelBounds { x: number; y: number; width: number; height: number }
export type SplitPath = (0 | 1)[];
export interface SplitHandle { path: SplitPath; start: Vec2; end: Vec2; dir: 'h' | 'v'; ratio: number; tilt: number; bounds: PanelBounds; panelIds: string[] }
export interface ImageTransform { center: Vec2; scale: number; rotation: number; flipX: boolean; width: number; height: number }

const EPS = 1e-8;
const finite = (n: number, fallback: number) => Number.isFinite(n) ? n : fallback;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Signed area; page polygons have positive winding in screen coordinates. */
export function polygonArea(poly: readonly Vec2[]): number {
  if (poly.length < 3) return 0;
  const origin = poly[0];
  let twice = 0;
  for (let i = 1; i + 1 < poly.length; i++) twice += cross(origin, poly[i], poly[i + 1]);
  return twice / 2;
}

/** Axis-aligned bounds in page pixels. Empty polygons have zero bounds. */
export function panelBounds(poly: readonly Vec2[]): PanelBounds {
  if (!poly.length) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = poly.map(p => p.x), ys = poly.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Place a control along a cardinal ray from the center of a convex panel. */
export function panelSideAnchor(poly: readonly Vec2[], side: PanelSide, inset: number): Vec2 {
  const center = poly.reduce((sum, p) => ({ x: sum.x + p.x / poly.length, y: sum.y + p.y / poly.length }), { x: 0, y: 0 });
  const direction = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }[side];
  let distance = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const normal = { x: b.y - a.y, y: a.x - b.x };
    const denominator = dot(direction, normal);
    if (denominator <= EPS) continue;
    distance = Math.min(distance, dot({ x: a.x - center.x, y: a.y - center.y }, normal) / denominator);
  }
  const t = Number.isFinite(distance) ? Math.max(0, distance - inset) : 0;
  return { x: center.x + direction.x * t, y: center.y + direction.y * t };
}

/** Clip a convex polygon to dot(point, normal) <= distance. */
function clip(poly: readonly Vec2[], normal: Vec2, distance: number): Vec2[] {
  const result: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dot(a, normal) - distance, db = dot(b, normal) - distance;
    if (da <= 0) result.push({ ...a });
    if ((da <= 0) !== (db <= 0)) {
      const t = da / (da - db);
      result.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    }
  }
  return result.filter((p, i) => {
    const previous = result[(i + result.length - 1) % result.length];
    return Math.hypot(p.x - previous.x, p.y - previous.y) > EPS;
  });
}

function warn(message: string) {
  if (import.meta.env.DEV) console.warn(`[comic] ${message}`);
}

function contentPolygon(page: ComicPage): Vec2[] {
  if (![page.width, page.height].every(n => Number.isFinite(n) && n >= 1)) throw new Error('Invalid comic page dimensions');
  const margin = clamp(finite(page.margin, 0), 0, (Math.min(page.width, page.height) - 1) / 2);
  return [{ x: margin, y: margin }, { x: page.width - margin, y: margin },
    { x: page.width - margin, y: page.height - margin }, { x: margin, y: page.height - margin }];
}

function divide(poly: Vec2[], node: Extract<SplitNode, { kind: 'split' }>) {
  const b = panelBounds(poly);
  const ratio = clamp(finite(node.ratio, .5), .001, .999);
  let tilt = clamp(finite(node.tilt, 0), -.5, .5);
  // Tilt is the endpoint difference as a fraction of the split axis extent:
  // horizontal: delta-y / bounds.height; vertical: delta-x / bounds.width.
  for (let attempt = 0; attempt < 24; attempt++, tilt *= .5) {
    const normal = node.dir === 'h'
      ? { x: -tilt * b.height / Math.max(EPS, b.width), y: 1 }
      : { x: 1, y: -tilt * b.width / Math.max(EPS, b.height) };
    const midpoint = node.dir === 'h'
      ? { x: b.x + b.width / 2, y: b.y + ratio * b.height }
      : { x: b.x + ratio * b.width, y: b.y + b.height / 2 };
    const distance = dot(midpoint, normal);
    const first = clip(poly, normal, distance);
    const second = clip(poly, { x: -normal.x, y: -normal.y }, -distance);
    const minArea = Math.max(Number.EPSILON, polygonArea(poly) * 1e-10);
    if (first.length >= 3 && second.length >= 3 && polygonArea(first) > minArea && polygonArea(second) > minArea) {
      if (attempt) warn('Reduced split tilt to keep both panels non-degenerate.');
      const points: Vec2[] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], z = poly[(i + 1) % poly.length];
        const da = dot(a, normal) - distance, dz = dot(z, normal) - distance;
        if (Math.abs(da) < EPS) points.push(a);
        if (da * dz < 0) {
          const t = da / (da - dz);
          points.push({ x: a.x + t * (z.x - a.x), y: a.y + t * (z.y - a.y) });
        }
      }
      let start = points[0], end = points[0], longest = -1;
      for (const a of points) for (const z of points) {
        const length = Math.hypot(z.x - a.x, z.y - a.y);
        if (length > longest) { start = a; end = z; longest = length; }
      }
      return { first, second, start, end, ratio, tilt };
    }
  }
  throw new Error('Comic layout is too deeply subdivided to retain valid panels');
}

/** Convex inward offset, implemented as half-plane intersection.
 * Intersecting against the original polygon bounds every miter, including acute corners.
 * Excessive gutters are reduced locally so a visible, convex panel always remains.
 */
function inset(poly: Vec2[], requested: number): Vec2[] {
  const minArea = polygonArea(poly) * .001;
  const offset = (amount: number) => {
    let result = poly;
    for (let i = 0; i < poly.length && result.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < EPS) continue;
      const normal = { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
      result = clip(result, normal, dot(a, normal) - amount);
    }
    return result;
  };
  if (requested <= 0) return poly;
  let result = offset(requested);
  if (result.length >= 3 && polygonArea(result) >= minArea) return result;
  let lo = 0, hi = requested;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2, candidate = offset(mid);
    if (candidate.length >= 3 && polygonArea(candidate) >= minArea) lo = mid;
    else hi = mid;
  }
  result = offset(lo);
  warn('Reduced gutter for a narrow panel.');
  return result;
}

function visit(page: ComicPage, layout: SplitNode, leaf: (id: string, poly: Vec2[]) => void, split?: (h: SplitHandle) => void) {
  const ids = new Set<string>();
  const panelIds = (node: SplitNode): string[] => node.kind === 'leaf' ? [node.panelId] : node.children.flatMap(panelIds);
  const walk = (node: SplitNode, poly: Vec2[], path: SplitPath) => {
    if (path.length > 64) throw new Error('Comic layout exceeds maximum depth');
    if (node.kind === 'leaf') {
      if (!node.panelId || ids.has(node.panelId)) throw new Error('Comic panel IDs must be unique');
      ids.add(node.panelId); leaf(node.panelId, poly); return;
    }
    const parts = divide(poly, node);
    split?.({ path, start: parts.start, end: parts.end, dir: node.dir, ratio: parts.ratio, tilt: parts.tilt, bounds: panelBounds(poly), panelIds: panelIds(node) });
    walk(node.children[0], parts.first, [...path, 0]);
    walk(node.children[1], parts.second, [...path, 1]);
  };
  walk(layout, contentPolygon(page), []);
}

/** Compute convex panel polygons, with page margin and half-gutter insets. */
export function computePanels(page: ComicPage, layout: SplitNode): Map<string, Vec2[]> {
  const result = new Map<string, Vec2[]>();
  const b = panelBounds(contentPolygon(page));
  const distance = Math.min(Math.max(0, finite(page.gutter, 0)) / 2, Math.max(b.width, b.height));
  visit(page, layout, (id, poly) => result.set(id, inset(poly, distance)));
  return result;
}

/** Hit-test convex panels, including their boundaries. */
export function hitTestPanel(polys: ReadonlyMap<string, readonly Vec2[]>, p: Vec2): string | null {
  for (const [id, poly] of polys) {
    if (poly.length >= 3 && poly.every((a, i) => cross(a, poly[(i + 1) % poly.length], p) >= -EPS)) return id;
  }
  return null;
}

/** Rotation-aware cover, centered on the panel bounding rectangle. Scale=1 covers even rotated corners. */
export function coverTransform(image: PanelImage, bounds: PanelBounds): ImageTransform {
  const rotation = finite(image.rotation, 0), c = Math.abs(Math.cos(rotation)), s = Math.abs(Math.sin(rotation));
  const nw = Math.max(1, finite(image.naturalWidth, 1)), nh = Math.max(1, finite(image.naturalHeight, 1));
  const baseScale = Math.max((bounds.width * c + bounds.height * s) / nw, (bounds.width * s + bounds.height * c) / nh);
  const scale = baseScale * Math.max(1, finite(image.scale, 1));
  return { center: { x: bounds.x + bounds.width / 2 + finite(image.offset.x, 0), y: bounds.y + bounds.height / 2 + finite(image.offset.y, 0) },
    scale, rotation, flipX: image.flipX, width: nw * scale, height: nh * scale };
}

/** Clamp translation in the rotated image's local axes so every polygon vertex stays covered.
 * Returns an offset (page pixels), ready to assign to PanelImage.offset. Bounds alone also work.
 */
export function clampImageOffset(image: PanelImage, panel: readonly Vec2[] | PanelBounds): Vec2 {
  const poly = Array.isArray(panel) ? panel as readonly Vec2[] : null;
  const b = poly ? panelBounds(poly) : panel as PanelBounds;
  const points = poly ?? [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }];
  const tr = coverTransform(image, b), c = Math.cos(tr.rotation), s = Math.sin(tr.rotation);
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const local = points.map(p => ({ x: (p.x - cx) * c + (p.y - cy) * s, y: -(p.x - cx) * s + (p.y - cy) * c }));
  const bx = panelBounds(local);
  const ox = finite(image.offset.x, 0) * c + finite(image.offset.y, 0) * s;
  const oy = -finite(image.offset.x, 0) * s + finite(image.offset.y, 0) * c;
  const x = clamp(ox, bx.x + bx.width - tr.width / 2, bx.x + tr.width / 2);
  const y = clamp(oy, bx.y + bx.height - tr.height / 2, bx.y + tr.height / 2);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Split a leaf immutably; keeps its ID and creates a collision-free second ID. */
export function splitPanel(layout: SplitNode, panelId: string, dir: 'h' | 'v', placement: 'before' | 'after' = 'after'): SplitNode {
  const ids = new Set<string>();
  const collect = (n: SplitNode) => { if (n.kind === 'leaf') ids.add(n.panelId); else n.children.forEach(collect); };
  collect(layout);
  let nextId = `${panelId}-2`, index = 2;
  while (ids.has(nextId)) nextId = `${panelId}-${++index}`;
  const walk = (n: SplitNode): SplitNode => n.kind === 'leaf'
      ? n.panelId === panelId ? { kind: 'split', dir, ratio: .5, tilt: 0, children: placement === 'before' ? [{ kind: 'leaf', panelId: nextId }, n] : [n, { kind: 'leaf', panelId: nextId }] } : n
    : { ...n, children: [walk(n.children[0]), walk(n.children[1])] };
  return walk(layout);
}

/** Remove a leaf and promote its sibling subtree. The last remaining panel cannot be removed. */
export function removePanel(layout: SplitNode, panelId: string): SplitNode {
  if (layout.kind === 'leaf') return layout;
  const [a, b] = layout.children;
  if (a.kind === 'leaf' && a.panelId === panelId) return b;
  if (b.kind === 'leaf' && b.panelId === panelId) return a;
  return { ...layout, children: [removePanel(a, panelId), removePanel(b, panelId)] };
}

/** Update a split addressed by child indices; invalid paths leave the tree unchanged. */
export function setSplitParams(layout: SplitNode, path: readonly (0 | 1)[], patch: Partial<Pick<Extract<SplitNode, { kind: 'split' }>, 'ratio' | 'tilt'>>): SplitNode {
  if (layout.kind === 'leaf') return layout;
  if (!path.length) return { ...layout, ratio: clamp(finite(patch.ratio ?? layout.ratio, .5), .001, .999), tilt: clamp(finite(patch.tilt ?? layout.tilt, 0), -.5, .5) };
  const index = path[0];
  if (index !== 0 && index !== 1) return layout;
  const children: [SplitNode, SplitNode] = [...layout.children];
  children[index] = setSplitParams(children[index], path.slice(1), patch);
  return { ...layout, children };
}

/** Split segments before gutters, for endpoint handles and drag hit-testing. */
export function findSplitHandles(page: ComicPage, layout: SplitNode): SplitHandle[] {
  const result: SplitHandle[] = [];
  visit(page, layout, () => {}, handle => result.push(handle));
  return result;
}
