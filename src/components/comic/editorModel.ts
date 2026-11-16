import { clampImageOffset, computePanels, removePanel, splitPanel } from '../../comic/geometry';
import { createComicProject } from '../../comic/templates';
import type { ComicPage, ComicPanel, ComicProject, ComicTemplate, ComicTextItem, PanelImage, SplitNode } from '../../comic/types';

export function leafIds(layout: SplitNode): string[] {
  return layout.kind === 'leaf' ? [layout.panelId] : [...leafIds(layout.children[0]), ...leafIds(layout.children[1])];
}

function panelSortKey(id: string): number[] {
  return [...id.matchAll(/\d+/g)].map(match => Number(match[0]));
}

/** Reading order for sequential photo transfer. Numeric id parts win over text. */
export function orderedPanelIds(project: ComicProject): string[] {
  return leafIds(project.layout).sort((a, b) => {
    const left = panelSortKey(a), right = panelSortKey(b);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const delta = (left[i] ?? -1) - (right[i] ?? -1);
      if (delta) return delta;
    }
    return a.localeCompare(b);
  });
}

export function reconcileLayout(project: ComicProject, layout: SplitNode): ComicProject {
  const panels: Record<string, ComicPanel> = {};
  for (const id of leafIds(layout)) panels[id] = project.panels[id] ?? { id, image: null, fill: '#eeeeee' };
  return { ...project, layout, panels, updatedAt: Date.now() };
}

export function projectHasImages(project: ComicProject): boolean {
  return Object.values(project.panels).some(panel => panel.image);
}

/** New document. When keeping images, fill panels in reading order and drop the extras. */
export function projectFromTemplate(template: ComicTemplate, previous: ComicProject | null, keepImages: boolean): ComicProject {
  const fresh = createComicProject(template);
  if (previous && keepImages) {
    const images = orderedPanelIds(previous).map(id => previous.panels[id]?.image).filter((image): image is PanelImage => !!image);
    orderedPanelIds(fresh).forEach((id, index) => {
      if (images[index]) fresh.panels[id] = { ...fresh.panels[id], image: structuredClone(images[index]) };
    });
  }
  fresh.updatedAt = Date.now();
  return fresh;
}

export function withPage(project: ComicProject, page: ComicPage): ComicProject {
  const polys = computePanels(page, project.layout);
  const panels = { ...project.panels };
  for (const [id, poly] of polys) {
    const panel = panels[id];
    if (panel?.image) panels[id] = { ...panel, image: { ...panel.image, offset: clampImageOffset(panel.image, poly) } };
  }
  return { ...project, page, panels, updatedAt: Date.now() };
}

export function withPanelImage(project: ComicProject, id: string, image: PanelImage | null): ComicProject {
  const panel = project.panels[id];
  if (!panel) return project;
  const poly = image ? computePanels(project.page, project.layout).get(id) : undefined;
  const next = image && poly ? { ...image, offset: clampImageOffset(image, poly) } : image;
  return { ...project, panels: { ...project.panels, [id]: { ...panel, image: next } }, updatedAt: Date.now() };
}

export function splitProject(project: ComicProject, id: string, dir: 'h' | 'v'): ComicProject {
  return reconcileLayout(project, splitPanel(project.layout, id, dir));
}

export function mergeProject(project: ComicProject, id: string): ComicProject {
  return reconcileLayout(project, removePanel(project.layout, id));
}

export function mapText(project: ComicProject, id: string, recipe: (item: ComicTextItem) => ComicTextItem): ComicProject {
  return { ...project, texts: project.texts.map(item => item.id === id ? recipe(item) : item), updatedAt: Date.now() };
}

export function moveTextLayer(project: ComicProject, id: string, mode: 'up' | 'down' | 'top' | 'bottom'): ComicProject {
  const texts = [...project.texts];
  const index = texts.findIndex(item => item.id === id);
  if (index < 0) return project;
  const [item] = texts.splice(index, 1);
  if (mode === 'top') texts.push(item);
  else if (mode === 'bottom') texts.unshift(item);
  else if (mode === 'up') texts.splice(Math.min(texts.length, index + 1), 0, item);
  else texts.splice(Math.max(0, index - 1), 0, item);
  return { ...project, texts, updatedAt: Date.now() };
}

export function duplicateText(project: ComicProject, id: string): { project: ComicProject; id: string } | null {
  const item = project.texts.find(text => text.id === id);
  if (!item) return null;
  const copy = structuredClone(item);
  copy.id = crypto.randomUUID();
  copy.center = { x: item.center.x + 28, y: item.center.y + 28 };
  if (copy.kind === 'bubble' && copy.tail) copy.tail = { ...copy.tail, tip: { x: copy.tail.tip.x + 28, y: copy.tail.tip.y + 28 } };
  return { project: { ...project, texts: [...project.texts, copy], updatedAt: Date.now() }, id: copy.id };
}
