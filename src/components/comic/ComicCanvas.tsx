import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { Button } from '@heroui/react';
import { ImagePlus, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { ComicProject, ComicTextItem, PanelImageSize, PanelSide, Vec2 } from '../../comic/types';
import { addPanelToProject, panelAdditionAvailability } from '../../comic/panelAdd';
import { computePanels, findSplitHandles, hitTestPanel, panelBounds, panelSideAnchor, type SplitHandle, type SplitPath } from '../../comic/geometry';
import { splitDragPatch, splitKey, updateProjectSplit, type SplitDragPart } from '../../comic/layoutEdit';
import { useComicCanvas, useComicPreviewImages } from '../../comic/useComicCanvas';
import { withComicImageSizes } from '../../comic/render';
import { comicPhotoLookup } from '../../comic/photoReferences';
import { beginComicImageAttachment } from '../../comic/storage';
import { usePanelImageEdit } from '../../comic/usePanelImageEdit';
import { bubbleTextBox, hitTestTextItem, textItemLocalBounds } from '../../comic/text/draw';
import { moveTextItem } from '../../comic/text/transform';
import { comicFontFamily } from '../../comic/text/layout';
import { useT } from '../../i18n';
import { IconButton } from '../ui';
import { PanelPicker, COMIC_PHOTO_DRAG, panelImageFromFile, panelImageFromPhoto } from './PanelPicker';
import { TextTransformLayer } from './TextTransformLayer';
import { ComicSplitLayer } from './ComicSplitLayer';
import { ComicPanelAddControls } from './ComicPanelAddControls';

export type ComicSelection = { kind: 'panel' | 'text'; id: string } | null;
export interface ComicCanvasHandle { fit: () => void; actualSize: () => void; zoomAt: (point: Vec2, factor: number) => void; screenToPage: (point: Vec2) => Vec2; pageToScreen: (point: Vec2) => Vec2; getView: () => { scale: number; zoom: number; pan: Vec2 }; finishEditing: () => void }
export interface ComicCanvasProps {
  project: ComicProject; photos: PhotoItem[]; active?: boolean;
  onChange: (project: ComicProject) => void; onCommit: (project: ComicProject) => void;
  selection?: ComicSelection; onSelectionChange?: (selection: ComicSelection) => void;
  onRendered?: () => void;
  onViewChange?: (view: { scale: number; zoom: number; pan: Vec2 }) => void;
  layoutEditing?: boolean; selectedSplitPath?: SplitPath | null; onSplitSelect?: (path: SplitPath | null) => void;
  onAddPanel?: (id: string, side: PanelSide) => void;
  onEditPhoto?: (id: string) => void;
  onImageSizesChange?: (sizes: ReadonlyMap<string, PanelImageSize>) => void;
  ref?: Ref<ComicCanvasHandle>;
}

// Portaled dialogs remain React descendants, but their events belong to the overlay.
const isCanvasEvent = (event: { currentTarget: HTMLElement; target: EventTarget }) => event.currentTarget.contains(event.target as Node);

/** Reusable image/text canvas and overlays. Toolbars and inspectors are provided by the parent editor. */
export function ComicCanvas({ project: savedProject, photos, active = true, onChange, onCommit, selection: controlledSelection, onSelectionChange, onRendered, onViewChange, layoutEditing = false, selectedSplitPath = null, onSplitSelect, onAddPanel, onEditPhoto, onImageSizesChange, ref }: ComicCanvasProps) {
  const t = useT(), [localSelection, setLocalSelection] = useState<ComicSelection>(null);
  const assets = useComicPreviewImages(savedProject, photos, active);
  const project = useMemo(() => withComicImageSizes(savedProject, assets.sizes), [savedProject, assets.sizes]);
  useLayoutEffect(() => { onImageSizesChange?.(assets.sizes); }, [assets.sizes, onImageSizesChange]);
  const selection = controlledSelection === undefined ? localSelection : controlledSelection;
  const select = (next: ComicSelection) => { setLocalSelection(next); onSelectionChange?.(next); };
  const [picker, setPicker] = useState<string | null>(null), [imageFailed, setImageFailed] = useState(false), [renderFailed, setRenderFailed] = useState(false);
  const [editingText, setEditingText] = useState<{ id: string; text: string } | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null), editingRef = useRef(editingText); editingRef.current = editingText;
  const live = useRef(project); live.current = project;
  const change = (next: ComicProject) => { live.current = next; onChange(next); };
  const commit = (next: ComicProject) => { live.current = next; onCommit(next); };
  const panelEdit = usePanelImageEdit({ project, selectedId: selection?.kind === 'panel' ? selection.id : null, onSelect: id => select(id ? { kind: 'panel', id } : null), onChange: change, onCommit: commit });
  const view = useComicCanvas({ project, images: assets.images, active, selectedPanelId: selection?.kind === 'panel' ? selection.id : null,
    editingPanelId: panelEdit.editingId, onError: error => { console.error('[comic] preview', error); setRenderFailed(true); }, onRendered: () => { setRenderFailed(false); onRendered?.(); } });
  useImperativeHandle(ref, () => ({ fit: view.fit, actualSize: view.actualSize, zoomAt: view.zoomAt, screenToPage: view.screenToPage, pageToScreen: view.pageToScreen,
    getView: () => ({ scale: view.scale, ...view.view }), finishEditing: () => { finishGesture(); panelEdit.flush(); finishText(); } }));
  const viewCallback = useRef(onViewChange); viewCallback.current = onViewChange;
  useEffect(() => { viewCallback.current?.({ scale: view.scale, ...view.view }); }, [view.scale, view.view]);
  const space = useRef(false);
  const controlHeld = useRef(false);
  const gesture = useRef<{ kind: 'pan'; start: Vec2; pan: Vec2 } | { kind: 'text'; start: Vec2; item: ComicTextItem; original: ComicProject; changed: boolean }
    | { kind: 'split'; start: Vec2; handle: SplitHandle; part: SplitDragPart; original: ComicProject; next: ComicProject } | null>(null);
  const lastClick = useRef<{ id: string | null; time: number; selected: boolean }>({ id: null, time: 0, selected: false });
  const point = (event: { clientX: number; clientY: number }) => view.screenToPage({ x: event.clientX, y: event.clientY });
  const patchText = (item: ComicTextItem, done = false) => {
    const next = { ...live.current, texts: live.current.texts.map(text => text.id === item.id ? item : text), updatedAt: Date.now() };
    change(next); if (done) commit(next);
  };
  const finishText = (cancel = false, refocus = false) => {
    const draft = editingRef.current; if (!draft) return;
    editingRef.current = null; setEditingText(null);
    const item = live.current.texts.find(text => text.id === draft.id);
    if (item && !cancel && item.text !== draft.text) patchText({ ...item, text: draft.text }, true);
    if (refocus) view.containerRef.current?.focus();
  };
  const finishGesture = (event?: { clientX: number; clientY: number }, cancel = false) => {
    const g = gesture.current; gesture.current = null;
    if (g?.kind === 'text') { if (cancel) change(g.original); else if (g.changed) commit(live.current); }
    else if (g?.kind === 'split') { if (cancel) change(g.original); else if (g.next !== g.original) commit(g.next); }
    else if (!g) panelEdit.end(event ? point(event) : undefined, cancel);
  };
  const latest = useRef({ project, photos, selection, panelEdit, view, active, layoutEditing }); latest.current = { project, photos, selection, panelEdit, view, active, layoutEditing };
  useEffect(() => { finishGesture(); panelEdit.flush(); finishText(); }, [layoutEditing]);
  useEffect(() => {
    if (!active) return;
    const down = (event: KeyboardEvent) => { if (event.key === 'Control' || event.key === 'Meta') controlHeld.current = true; };
    const up = (event: KeyboardEvent) => { if (event.key === 'Control' || event.key === 'Meta') controlHeld.current = false; };
    const blur = () => { controlHeld.current = false; space.current = false; };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur); blur(); };
  }, [active]);
  useEffect(() => {
    if (active) return;
    space.current = false; finishGesture(); panelEdit.flush(); panelEdit.end(); setPicker(null); finishText();
  }, [active]);
  useEffect(() => () => { latest.current.panelEdit.flush(); }, []);
  useEffect(() => { if (editingText) { editorRef.current?.focus(); editorRef.current?.select(); } }, [editingText?.id]);
  useEffect(() => {
    const el = view.containerRef.current; if (!el || !active) return;
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('textarea')) return;
      event.preventDefault();
      const current = latest.current, client = { x: event.clientX, y: event.clientY };
      // Chromium encodes trackpad pinch as ctrl-wheel without a physical Control key on macOS, Windows and Linux.
      if (event.ctrlKey && !controlHeld.current) {
        if (event.deltaY === 0) return;
        current.view.zoomAt(client, Math.exp(-event.deltaY * 0.01));
        return;
      }
      const factor = Math.exp(-event.deltaY * .002);
      if ((event.ctrlKey || event.metaKey) && controlHeld.current) current.view.zoomAt(client, factor);
      else if (current.layoutEditing || !current.panelEdit.zoomAt(current.view.screenToPage(client), factor)) current.view.setView(previous => ({ ...previous, pan: { x: previous.pan.x - event.deltaX, y: previous.pan.y - event.deltaY } }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    // WebKit (macOS WKWebView) trackpad pinch gesture support
    let gestureScale = 1;
    type WebKitGestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (raw: Event) => {
      const e = raw as WebKitGestureEvent;
      e.preventDefault();
      gestureScale = typeof e.scale === 'number' && e.scale > 0 ? e.scale : 1;
    };
    const onGestureChange = (raw: Event) => {
      const e = raw as WebKitGestureEvent;
      e.preventDefault();
      const nextScale = typeof e.scale === 'number' && e.scale > 0 ? e.scale : 1;
      const factor = nextScale / gestureScale;
      gestureScale = nextScale;
      if (!Number.isFinite(factor) || Math.abs(factor - 1) < 1e-4) return;
      const rect = el.getBoundingClientRect();
      const client = {
        x: Number.isFinite(e.clientX) ? e.clientX : rect.left + rect.width / 2,
        y: Number.isFinite(e.clientY) ? e.clientY : rect.top + rect.height / 2,
      };
      latest.current.view.zoomAt(client, factor);
    };
    const onGestureEnd = (raw: Event) => {
      raw.preventDefault();
      gestureScale = 1;
    };
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [active]);
  useEffect(() => {
    if (!active) return;
    // Picker drags cross a modal portal, so route only recognized image payloads
    // by canvas coordinates rather than by the DOM element beneath the modal.
    const allowed = (event: DragEvent) => event.dataTransfer?.types.includes(COMIC_PHOTO_DRAG) || event.dataTransfer?.types.includes('Files');
    const inside = (event: DragEvent) => { const b = view.containerRef.current?.getBoundingClientRect(); return b && event.clientX >= b.left && event.clientX <= b.right && event.clientY >= b.top && event.clientY <= b.bottom; };
    const over = (event: DragEvent) => { if (inside(event) && allowed(event)) event.preventDefault(); };
    const drop = async (event: DragEvent) => {
      if (!inside(event) || !allowed(event)) return;
      event.preventDefault(); event.stopPropagation();
      const current = latest.current, pagePoint = current.view.screenToPage({ x: event.clientX, y: event.clientY });
      const id = hitTestPanel(computePanels(current.project.page, current.project.layout), pagePoint); if (!id) return;
      const finishAttachment = beginComicImageAttachment();
      try {
        const photoId = event.dataTransfer?.getData(COMIC_PHOTO_DRAG), file = event.dataTransfer?.files[0];
        const photo = current.photos.find(photo => photo.id === photoId);
        const image = photo ? await panelImageFromPhoto(photo) : file ? await panelImageFromFile(file) : null;
        if (image && latest.current.active && latest.current.project.id === current.project.id && latest.current.project.panels[id]) {
          latest.current.panelEdit.putImage(id, image); select({ kind: 'panel', id }); setPicker(null); setImageFailed(false);
        }
      } catch { setImageFailed(true); }
      finally { finishAttachment(); }
    };
    window.addEventListener('dragover', over, true); window.addEventListener('drop', drop, true);
    return () => { window.removeEventListener('dragover', over, true); window.removeEventListener('drop', drop, true); };
  }, [active]);
  const selectedText = selection?.kind === 'text' ? project.texts.find(item => item.id === selection.id) : null;
  const selectedPanel = selection?.kind === 'panel' ? project.panels[selection.id] : null;
  const findPhoto = useMemo(() => comicPhotoLookup(photos), [photos]);
  const editablePhotoId = selectedPanel?.image && findPhoto(selectedPanel.image)?.id;
  const selectedPoly = selectedPanel ? computePanels(project.page, project.layout).get(selectedPanel.id) : null;
  const bounds = selectedPoly ? panelBounds(selectedPoly) : null;
  const actionAnchor = selectedPoly && bounds && panelSideAnchor(selectedPoly, 'bottom',
    selectedPanel?.image ? bounds.height * .15 + 18 / view.scale : bounds.height);
  const allowedAdditions = useMemo(() => selectedPanel ? panelAdditionAvailability(project, selectedPanel.id) : null, [project.page, project.layout, selectedPanel?.id, Object.keys(project.panels).length]);
  const addPanel = (side: PanelSide) => {
    if (!selectedPanel) return;
    finishGesture(); panelEdit.flush();
    if (onAddPanel) { onAddPanel(selectedPanel.id, side); return; }
    const result = addPanelToProject(live.current, selectedPanel.id, side);
    if (result) { change(result.project); commit(result.project); select({ kind: 'panel', id: result.panelId }); onSplitSelect?.(result.path); }
  };
  const editItem = editingText ? project.texts.find(item => item.id === editingText.id) : null;
  const editFrame = editItem ? editItem.kind === 'bubble' ? bubbleTextBox(editItem) : textItemLocalBounds(editItem) : null;
  const splitHandles = layoutEditing ? findSplitHandles(project.page, project.layout) : [];
  return <div ref={view.containerRef} tabIndex={active ? 0 : -1} className="comic-canvas" role="group" aria-label={t('comic.canvas')} data-active={active} data-layout-editing={layoutEditing}
    onBlur={event => { if (isCanvasEvent(event) && !event.currentTarget.contains(event.relatedTarget as Node | null)) { space.current = false; finishGesture(); panelEdit.flush(); } }}
    onKeyDown={event => {
      if (!active || !isCanvasEvent(event) || (event.target as HTMLElement).closest('textarea,input,[contenteditable="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) { finishGesture(undefined, true); panelEdit.flush(); return; }
      if (event.key === ' ') {
        if ((event.target as HTMLElement).closest('button')) return;
        event.preventDefault(); event.stopPropagation(); space.current = true; return;
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishGesture(undefined, true); select(null); onSplitSelect?.(null); return; }
      if (layoutEditing) return;
      if (!selection || event.ctrlKey || event.metaKey || event.altKey) return;
      const step = event.shiftKey ? 10 : 1;
      if (event.key.startsWith('Arrow')) {
        event.preventDefault(); event.stopPropagation();
        const delta = { x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0, y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0 };
        if (selectedText) patchText(moveTextItem(selectedText, delta), true); else panelEdit.nudge(delta.x, delta.y);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault(); event.stopPropagation();
        if (selectedText) { const next = { ...project, texts: project.texts.filter(item => item.id !== selectedText.id), updatedAt: Date.now() }; change(next); commit(next); select(null); }
        else if (selectedPanel) panelEdit.putImage(selectedPanel.id, null);
      }
    }}
    onKeyUp={event => { if (isCanvasEvent(event) && event.key === ' ') space.current = false; }}
    onPointerDownCapture={event => {
      if (!active || !layoutEditing || !isCanvasEvent(event) || event.button !== 0) return;
      const target = (event.target as Element).closest('[data-split-path]');
      if (!target) return;
      // HeroUI press responders own bubbling pointer events; start canvas drags in capture.
      event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
      if (space.current) { gesture.current = { kind: 'pan', start: { x: event.clientX, y: event.clientY }, pan: { ...view.view.pan } }; return; }
      const handle = splitHandles.find(entry => splitKey(entry.path) === target.getAttribute('data-split-path'));
      if (!handle) return;
      select(null);
      onSplitSelect?.(handle.path);
      gesture.current = { kind: 'split', handle, part: target.getAttribute('data-split-part') as SplitDragPart, start: point(event), original: project, next: project };
    }}
    onPointerDown={event => {
      if (!active || !isCanvasEvent(event) || event.button !== 0) return;
      if ((event.target as HTMLElement).closest('button,textarea,input,select,[contenteditable="true"]')) return;
      event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
      if (space.current) { gesture.current = { kind: 'pan', start: { x: event.clientX, y: event.clientY }, pan: { ...view.view.pan } }; return; }
      if (layoutEditing) {
        const id = hitTestPanel(computePanels(project.page, project.layout), point(event));
        select(id ? { kind: 'panel', id } : null);
        onSplitSelect?.(id ? splitHandles.filter(handle => handle.panelIds.includes(id)).at(-1)?.path ?? null : null);
        return;
      }
      const p = point(event), text = [...project.texts].reverse().find(item => hitTestTextItem(item, p));
      if (text) { select({ kind: 'text', id: text.id }); gesture.current = { kind: 'text', start: p, item: structuredClone(text), original: project, changed: false }; return; }
      const id = hitTestPanel(computePanels(project.page, project.layout), p);
      if (lastClick.current.id !== id || performance.now() - lastClick.current.time > 550) lastClick.current = { id, time: performance.now(), selected: selection?.kind === 'panel' && selection.id === id };
      panelEdit.begin(p, event.shiftKey, event.altKey);
    }}
    onPointerMove={event => {
      if (!isCanvasEvent(event)) return;
      const g = gesture.current;
      if (g?.kind === 'pan') view.setView(previous => ({ ...previous, pan: { x: g.pan.x + event.clientX - g.start.x, y: g.pan.y + event.clientY - g.start.y } }));
      else if (g?.kind === 'split') { const p = point(event); g.next = updateProjectSplit(g.original, g.handle.path, splitDragPatch(g.handle, g.part, { x: p.x - g.start.x, y: p.y - g.start.y })); change(g.next); }
      else if (g?.kind === 'text') { const p = point(event); if (Math.abs(p.x - g.start.x) + Math.abs(p.y - g.start.y) > .01) { g.changed = true; patchText(moveTextItem(g.item, { x: p.x - g.start.x, y: p.y - g.start.y }, event.altKey)); } }
      else if (!layoutEditing) panelEdit.move(point(event));
    }}
    onPointerUp={event => { if (isCanvasEvent(event)) finishGesture(event); }}
    onPointerCancel={event => { if (isCanvasEvent(event)) finishGesture(undefined, true); }}
    onLostPointerCapture={event => { if (isCanvasEvent(event)) finishGesture(); }}
    onDoubleClick={event => {
      if (!active || layoutEditing || !isCanvasEvent(event) || (event.target as HTMLElement).closest('button,textarea,input,select,[contenteditable="true"]')) return;
      const p = point(event), text = [...project.texts].reverse().find(item => hitTestTextItem(item, p));
      if (text) { select({ kind: 'text', id: text.id }); setEditingText({ id: text.id, text: text.text }); return; }
      const id = hitTestPanel(computePanels(project.page, project.layout), p); if (!id) return;
      if (project.panels[id].image && lastClick.current.selected && !event.shiftKey) panelEdit.reset(id);
      else setPicker(id);
    }}>
    <canvas ref={view.canvasRef} className="comic-page-canvas" aria-label={t('comic.canvas')} />
    {assets.loading && <div className="comic-status comic-canvas-status" role="status"><Loader2 size={16} className="spin" />{t('comic.loading')}</div>}
    {(renderFailed || imageFailed || !!assets.error) && <div className="comic-error comic-canvas-status" role="alert">{t(renderFailed ? 'comic.renderError' : 'comic.imageError')}</div>}
    {active && layoutEditing && <ComicSplitLayer handles={splitHandles} selectedPath={selectedSplitPath} polygons={computePanels(project.page, project.layout)} origin={view.origin} scale={view.scale}
      onSelect={path => { select(null); onSplitSelect?.(path); }} onNudge={(handle, part, delta) => { const next = updateProjectSplit(live.current, handle.path, splitDragPatch(handle, part, delta)); if (next !== live.current) { change(next); commit(next); } }} />}
    {active && layoutEditing && selectedPoly && allowedAdditions && bounds && bounds.width * view.scale >= 100 && bounds.height * view.scale >= 100 && <ComicPanelAddControls polygon={selectedPoly} allowed={allowedAdditions} scale={view.scale} origin={view.origin} onAdd={addPanel} />}
    {selectedPanel && actionAnchor && (!layoutEditing || !selectedPanel.image) && <div className="comic-panel-actions" style={{ left: view.origin.x + actionAnchor.x * view.scale, top: view.origin.y + actionAnchor.y * view.scale }}>
      {active && editablePhotoId && onEditPhoto && <Button size="sm" variant="secondary" className="comic-panel-edit-photo" onPress={() => {
        finishGesture(); panelEdit.flush(); finishText();
        onEditPhoto(editablePhotoId);
      }}><SlidersHorizontal size={16} aria-hidden />{t('comic.editPhoto')}</Button>}
      {layoutEditing ? <IconButton icon={<ImagePlus size={16} />} label={t('comic.addImage')} variant="secondary" onPress={() => setPicker(selectedPanel.id)} />
        : <Button size="sm" variant="secondary" onPress={() => setPicker(selectedPanel.id)}><ImagePlus size={16} />{t(selectedPanel.image ? 'comic.replaceImage' : 'comic.addImage')}</Button>}
      {selectedPanel.image && <IconButton icon={<RotateCcw size={16} />} label={t('comic.resetCrop')} onPress={() => panelEdit.reset(selectedPanel.id)} />}
    </div>}
    {active && !layoutEditing && selectedText && !editingText && <TextTransformLayer item={selectedText} scale={view.scale} origin={view.origin} screenToPage={view.screenToPage} onChange={item => patchText(item)} onCommit={item => patchText(item, true)} onEdit={() => setEditingText({ id: selectedText.id, text: selectedText.text })} />}
    {editItem && editFrame && <textarea ref={editorRef} className="comic-inline-text" data-bubble={editItem.kind === 'bubble' ? '' : undefined} aria-label={t('comic.editText')} value={editingText!.text}
      style={{ left: view.origin.x + editItem.center.x * view.scale, top: view.origin.y + editItem.center.y * view.scale,
        width: editItem.kind === 'bubble' ? editFrame.width * view.scale : Math.max(60, editFrame.width * view.scale),
        height: editItem.kind === 'bubble' ? editFrame.height * view.scale : Math.max(60, editFrame.height * view.scale),
        transform: `translate(-50%,-50%) rotate(${editItem.rotation}rad)${editItem.kind === 'sfx' ? ` scale(${editItem.scale.x},${editItem.scale.y}) skewX(${editItem.skewX}rad)` : ''}`,
        writingMode: editItem.style.vertical ? 'vertical-rl' : 'horizontal-tb',
        fontSize: editItem.kind === 'bubble' ? Math.max(1, editItem.style.size) * view.scale : Math.max(12, editItem.style.size * view.scale), fontFamily: comicFontFamily(editItem.style),
        fontWeight: editItem.style.font === 'heavy' ? 900 : editItem.style.bold ? 700 : 400, lineHeight: editItem.style.lineHeight, letterSpacing: editItem.style.letterSpacing * view.scale }}
      onChange={event => setEditingText({ id: editItem.id, text: event.target.value })} onBlur={() => finishText()}
      onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); finishText(true, true); } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); finishText(false, true); } }} />}
    <PanelPicker open={active && picker !== null} photos={photos} onClose={() => setPicker(null)} onSelect={image => { if (picker && latest.current.active && latest.current.project.id === project.id) panelEdit.putImage(picker, image); }} />
  </div>;
}
