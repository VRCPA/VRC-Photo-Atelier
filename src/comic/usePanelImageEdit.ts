import { useRef, useState } from 'react';
import { clampImageOffset, computePanels, coverTransform, hitTestPanel, panelBounds } from './geometry';
import type { ComicProject, PanelImage, Vec2 } from './types';

export interface PanelEditOptions {
  project: ComicProject;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: (project: ComicProject) => void;
  onCommit: (project: ComicProject) => void;
}

/** Pointer gestures produce live immutable documents and one committed snapshot at completion. */
export function usePanelImageEdit(options: PanelEditOptions) {
  const latest = useRef(options); latest.current = options;
  const drag = useRef<{ id: string; start: Vec2; image: PanelImage; project: ComicProject; mode: 'move' | 'rotate' | 'swap'; changed: boolean } | null>(null);
  const wheel = useRef<{ timer: ReturnType<typeof setTimeout>; project: ComicProject } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const update = (project: ComicProject, id: string, image: PanelImage | null) => {
    const poly = computePanels(project.page, project.layout).get(id);
    const corrected = image && poly ? { ...image, offset: clampImageOffset(image, poly) } : image;
    const next = { ...project, panels: { ...project.panels, [id]: { ...project.panels[id], image: corrected } }, updatedAt: Date.now() };
    latest.current = { ...latest.current, project: next }; latest.current.onChange(next); return next;
  };
  const flushWheel = () => { if (wheel.current) { clearTimeout(wheel.current.timer); latest.current.onCommit(wheel.current.project); wheel.current = null; setEditingId(null); } };
  const putImage = (id: string, image: PanelImage | null) => { flushWheel(); const p = latest.current.project; if (p.panels[id]) latest.current.onCommit(update(p, id, image)); };
  return {
    editingId,
    putImage,
    begin(point: Vec2, shift = false, alt = false) {
      flushWheel();
      const { project, onSelect } = latest.current, id = hitTestPanel(computePanels(project.page, project.layout), point);
      onSelect(id);
      const image = id && project.panels[id]?.image;
      if (id && image) { drag.current = { id, start: point, image: structuredClone(image), project, mode: alt ? 'swap' : shift ? 'rotate' : 'move', changed: false }; setEditingId(id); }
      return id;
    },
    move(point: Vec2) {
      const d = drag.current; if (!d || d.mode === 'swap') return;
      const dx = point.x - d.start.x, dy = point.y - d.start.y;
      if (Math.abs(dx) + Math.abs(dy) < .01) return;
      d.changed = true;
      const image = d.mode === 'rotate' ? { ...d.image, rotation: d.image.rotation + dx * .006 }
        : { ...d.image, offset: { x: d.image.offset.x + dx, y: d.image.offset.y + dy } };
      update(d.project, d.id, image);
    },
    end(point?: Vec2, cancel = false) {
      const d = drag.current; drag.current = null; setEditingId(null); if (!d) return;
      if (cancel) { latest.current.onChange(d.project); latest.current = { ...latest.current, project: d.project }; return; }
      if (d.mode === 'swap' && point) {
        const p = latest.current.project, target = hitTestPanel(computePanels(p.page, p.layout), point);
        if (target && target !== d.id) {
          const targetImage = p.panels[target]?.image ?? null;
          const first = update(p, target, d.image); latest.current.onCommit(update(first, d.id, targetImage));
        }
      } else if (d.changed) latest.current.onCommit(latest.current.project);
    },
    zoomAt(point: Vec2, factor: number) {
      const { project, selectedId } = latest.current;
      if (!selectedId) return false;
      const image = project.panels[selectedId]?.image, poly = computePanels(project.page, project.layout).get(selectedId);
      if (!image || !poly) return false;
      const bounds = panelBounds(poly), before = coverTransform(image, bounds);
      const scale = Math.max(1, Math.min(8, image.scale * factor)), ratio = scale / image.scale;
      const desired = { x: point.x + (before.center.x - point.x) * ratio, y: point.y + (before.center.y - point.y) * ratio };
      const next = update(project, selectedId, { ...image, scale, offset: { x: desired.x - bounds.x - bounds.width / 2, y: desired.y - bounds.y - bounds.height / 2 } });
      if (wheel.current) clearTimeout(wheel.current.timer);
      setEditingId(selectedId);
      wheel.current = { project: next, timer: setTimeout(() => { flushWheel(); }, 180) };
      return true;
    },
    reset(id: string) {
      const image = latest.current.project.panels[id]?.image;
      if (image) putImage(id, { ...image, scale: 1, offset: { x: 0, y: 0 }, rotation: 0, flipX: false });
    },
    nudge(dx: number, dy: number) {
      const { project, selectedId } = latest.current, image = selectedId ? project.panels[selectedId]?.image : null;
      if (image && selectedId) putImage(selectedId, { ...image, offset: { x: image.offset.x + dx, y: image.offset.y + dy } });
    },
    flush: flushWheel,
  };
}
