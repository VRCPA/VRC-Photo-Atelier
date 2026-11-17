import { clampImageOffset, computePanels, findSplitHandles, panelBounds, polygonArea, setSplitParams, type SplitHandle, type SplitPath } from './geometry';
import type { ComicProject, Vec2 } from './types';

export type SplitDragPart = 'line' | 'start' | 'end';
export type SplitPatch = { ratio?: number; tilt?: number };
export const splitKey = (path: readonly number[]) => path.join('/');

/** Use the parent bounds, not the clipped segment length, for nested/slanted dividers. */
export function splitDragPatch(handle: SplitHandle, part: SplitDragPart, delta: Vec2): SplitPatch {
  const b = handle.bounds;
  if (part === 'line') return { ratio: handle.ratio + (handle.dir === 'h' ? delta.y / b.height : delta.x / b.width), tilt: handle.tilt };
  const a = { ...handle.start }, z = { ...handle.end }, moved = part === 'start' ? a : z;
  if (handle.dir === 'h') {
    moved.y += delta.y;
    const slope = (z.y - a.y) / (z.x - a.x);
    return { ratio: (a.y + slope * (b.x + b.width / 2 - a.x) - b.y) / b.height, tilt: slope * b.width / b.height };
  }
  moved.x += delta.x;
  const slope = (z.x - a.x) / (z.y - a.y);
  return { ratio: (a.x + slope * (b.y + b.height / 2 - a.y) - b.x) / b.width, tilt: slope * b.height / b.width };
}

/** Constrain every affected descendant, including layouts already smaller than the preferred minimum. */
export function updateProjectSplit(project: ComicProject, path: SplitPath, patch: SplitPatch): ComicProject {
  const handle = findSplitHandles(project.page, project.layout).find(entry => splitKey(entry.path) === splitKey(path));
  if (!handle || Object.values(patch).some(value => !Number.isFinite(value))) return project;
  const target = { ratio: Math.max(.05, Math.min(.95, patch.ratio ?? handle.ratio)), tilt: Math.max(-.5, Math.min(.5, patch.tilt ?? handle.tilt)) };
  const before = computePanels(project.page, project.layout);
  const limits = new Map(handle.panelIds.map(id => {
    const poly = before.get(id)!, b = panelBounds(poly);
    return [id, { width: Math.min(48, b.width), height: Math.min(48, b.height), area: Math.min(48 * 48, polygonArea(poly)) }];
  }));
  const candidate = (amount: number) => {
    const ratio = handle.ratio + (target.ratio - handle.ratio) * amount, tilt = handle.tilt + (target.tilt - handle.tilt) * amount;
    const layout = setSplitParams(project.layout, path, { ratio, tilt });
    try {
      const polys = computePanels(project.page, layout);
      const effective = findSplitHandles(project.page, layout).find(entry => splitKey(entry.path) === splitKey(path))!;
      if (Math.abs(effective.tilt - tilt) > 1e-6) return null;
      for (const [id, limit] of limits) {
        const poly = polys.get(id)!, b = panelBounds(poly);
        if (b.width + 1e-5 < limit.width || b.height + 1e-5 < limit.height || polygonArea(poly) + 1e-5 < limit.area) return null;
      }
      return { layout, polys };
    } catch { return null; }
  };
  let next = candidate(1);
  if (!next) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (candidate(mid)) lo = mid; else hi = mid; }
    if (lo < 1e-5) return project;
    next = candidate(lo);
  }
  if (!next) return project;
  const updated = findSplitHandles(project.page, next.layout).find(entry => splitKey(entry.path) === splitKey(path))!;
  if (Math.abs(updated.ratio - handle.ratio) + Math.abs(updated.tilt - handle.tilt) < 1e-7) return project;
  const panels = { ...project.panels };
  for (const id of handle.panelIds) {
    const panel = panels[id];
    if (panel?.image) panels[id] = { ...panel, image: { ...panel.image, offset: clampImageOffset(panel.image, next.polys.get(id)!) } };
  }
  return { ...project, layout: next.layout, panels, updatedAt: Math.max(Date.now(), project.updatedAt + 1) };
}
