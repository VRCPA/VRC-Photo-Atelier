import { createHistory, push, type ComicHistory } from './history';
import type { ComicProject } from './types';

export const comicRevisionActions = ['start', 'template', 'layout', 'page', 'image', 'crop', 'text', 'edit'] as const;
type ComicRevisionAction = typeof comicRevisionActions[number];
export interface ComicRevision { project: ComicProject; action: ComicRevisionAction }
export type ComicTimeline = ComicHistory<ComicRevision>;

export const startComicTimeline = (project: ComicProject): ComicTimeline => createHistory({ project, action: 'start' });

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function recordComicRevision(timeline: ComicTimeline, project: ComicProject): ComicTimeline {
  const prev = timeline.snapshots[timeline.index].project;
  let action: ComicRevisionAction = 'edit';
  if (prev.templateId !== project.templateId) action = 'template';
  else if (!equal(prev.layout, project.layout)) action = 'layout';
  else if (!equal(prev.page, project.page) || prev.name !== project.name) action = 'page';
  else if (!equal(prev.texts, project.texts)) action = 'text';
  else if (!equal(prev.panels, project.panels)) {
    const replaced = Object.entries(project.panels).some(([id, panel]) => {
      const before = prev.panels[id]?.image, after = panel.image;
      return before?.photoId !== after?.photoId || (!after?.photoId && before?.src !== after?.src);
    });
    action = replaced ? 'image' : 'crop';
  } else return timeline;
  return push(timeline, { project, action });
}
