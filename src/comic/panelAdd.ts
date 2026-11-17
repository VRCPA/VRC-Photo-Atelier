import { clampImageOffset, computePanels, panelBounds, polygonArea, splitPanel, type SplitPath } from './geometry';
import type { ComicProject, PanelSide, SplitNode } from './types';

export const PANEL_SIDES: readonly PanelSide[] = ['top', 'right', 'bottom', 'left'];
export const COMIC_PANEL_LIMIT = 64;

function leafPath(node: SplitNode, id: string, path: SplitPath = []): SplitPath | null {
  if (node.kind === 'leaf') return node.panelId === id ? path : null;
  return leafPath(node.children[0], id, [...path, 0]) ?? leafPath(node.children[1], id, [...path, 1]);
}

/** Split the selected region toward a side; all other regions retain their geometry. */
export function planPanelAddition(project: ComicProject, id: string, side: PanelSide) {
  if (!PANEL_SIDES.includes(side) || !project.panels[id] || Object.keys(project.panels).length >= COMIC_PANEL_LIMIT) return null;
  const path = leafPath(project.layout, id);
  if (!path || path.length >= 64) return null;
  const before = side === 'top' || side === 'left';
  const layout = splitPanel(project.layout, id, side === 'top' || side === 'bottom' ? 'h' : 'v', before ? 'before' : 'after');
  let node = layout;
  for (const index of path) { if (node.kind !== 'split') return null; node = node.children[index]; }
  if (node.kind !== 'split') return null;
  const added = node.children[before ? 0 : 1];
  if (added.kind !== 'leaf') return null;
  try {
    const polys = computePanels(project.page, layout);
    for (const panelId of [id, added.panelId]) {
      const poly = polys.get(panelId)!, b = panelBounds(poly);
      if (b.width < 48 || b.height < 48 || polygonArea(poly) < 48 * 48) return null;
    }
    return { layout, path, panelId: added.panelId, polys };
  } catch { return null; }
}

/** Preserve original content on its requested side and clamp its crop to the resized region. */
export function addPanelToProject(project: ComicProject, id: string, side: PanelSide) {
  const plan = planPanelAddition(project, id, side);
  if (!plan) return null;
  const original = project.panels[id];
  const panels = { ...project.panels,
    [id]: { ...original, image: original.image ? { ...original.image, offset: clampImageOffset(original.image, plan.polys.get(id)!) } : null },
    [plan.panelId]: { id: plan.panelId, image: null, fill: original.fill },
  };
  return { project: { ...project, layout: plan.layout, panels, updatedAt: Math.max(Date.now(), project.updatedAt + 1) }, panelId: plan.panelId, path: plan.path };
}

export function panelAdditionAvailability(project: ComicProject, id: string): Record<PanelSide, boolean> {
  return Object.fromEntries(PANEL_SIDES.map(side => [side, !!planPanelAddition(project, id, side)])) as Record<PanelSide, boolean>;
}
