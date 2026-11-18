import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@heroui/react';
import { Loader2, Redo2, Undo2 } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { ComicProject, ComicTemplate, PanelImageSize, PanelSide, Vec2 } from '../../comic/types';
import { withComicImageSizes } from '../../comic/render';
import { COMIC_STARTER_TEMPLATE } from '../../comic/templates';
import { addPanelToProject } from '../../comic/panelAdd';
import { canRedo as historyCanRedo, canUndo as historyCanUndo, createHistory, current, push, redo as redoHistory, undo as undoHistory, type ComicHistory } from '../../comic/history';
import { flushComicSaves, loadComicProject, resolveProjectPhotos, saveComicProject, scheduleComicSave } from '../../comic/storage';
import { clampImageOffset, computePanels, findSplitHandles, type SplitPath } from '../../comic/geometry';
import { splitKey } from '../../comic/layoutEdit';
import { createTextPreset, type TextPreset } from '../../comic/text/presets';
import { moveTextItem } from '../../comic/text/transform';
import { useT } from '../../i18n';
import { IconButton } from '../ui';
import { ComicCanvas, type ComicCanvasHandle, type ComicSelection } from './ComicCanvas';
import { ComicExportDialog } from './ComicExportDialog';
import { ComicInspector } from './ComicInspector';
import { ComicToolbar } from './ComicToolbar';
import { PanelPicker } from './PanelPicker';
import { TemplateGallery } from './TemplateGallery';
import { duplicateText, projectFromTemplate, projectHasImages, withPanelImage } from './editorModel';
import { registerComicController, type ComicController } from '../../mcp/comicBridge';

function selectionExists(project: ComicProject, selection: ComicSelection): boolean {
  if (!selection) return true;
  return selection.kind === 'panel' ? !!project.panels[selection.id] : project.texts.some(item => item.id === selection.id);
}

/** Assembles the comic feature: templates, canvas, inspector, history and export. */
export function ComicEditor({ photos, active = true, onEditPhoto }: { photos: PhotoItem[]; active?: boolean; onEditPhoto?: (id: string) => void }) {
  const t = useT();
  const photosRef = useRef(photos); photosRef.current = photos;
  const projectRef = useRef<ComicProject | null>(null);
  const imageSizes = useRef<ReadonlyMap<string, PanelImageSize>>(new Map());
  const historyRef = useRef<ComicHistory<ComicProject> | null>(null);
  const committedStamp = useRef(0);
  const returnRef = useRef(false);
  const suspendedRef = useRef(false);
  const saveSeq = useRef(0);
  const canvasRef = useRef<ComicCanvasHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [project, setProject] = useState<ComicProject | null>(null);
  const [selection, setSelection] = useState<ComicSelection>(null);
  const [layoutEditing, setLayoutEditing] = useState(false);
  const [splitPath, setSplitPath] = useState<SplitPath | null>(null);
  const selectionRef = useRef(selection); selectionRef.current = selection;
  const [suspended, setSuspended] = useState(false);
  const [returnToGallery, setReturnToGallery] = useState(false);
  const [rev, setRev] = useState(0);
  const [saved, setSaved] = useState(true);
  const [saveError, setSaveError] = useState(false);
  const [scale, setScale] = useState(1);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<ComicTemplate | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const history = historyRef.current;
  const canUndo = !!history && !suspended && (historyCanUndo(history) || returnToGallery);
  const canRedo = !!history && (historyCanRedo(history) || suspended);
  void rev;

  const persist = (next: ComicProject, immediate: boolean) => {
    const seq = ++saveSeq.current;
    setSaved(false); setSaveError(false);
    const task = immediate ? saveComicProject(next) : scheduleComicSave(next);
    void task.then(() => { if (saveSeq.current === seq) setSaved(true); }, () => { if (saveSeq.current === seq) setSaveError(true); });
  };
  const resolvePhotos = (next: ComicProject) => withComicImageSizes(resolveProjectPhotos(next, photosRef.current).project, imageSizes.current);
  const receiveImageSizes = useCallback((sizes: ReadonlyMap<string, PanelImageSize>) => {
    imageSizes.current = sizes;
    const currentProject = projectRef.current;
    if (!currentProject) return;
    const resized = withComicImageSizes(currentProject, sizes);
    if (resized === currentProject) return;
    projectRef.current = resized;
    setProject(resized);
  }, []);
  const show = (next: ComicProject, commit: boolean) => {
    const resolved = resolvePhotos(next);
    resolved.updatedAt = next.updatedAt;
    projectRef.current = resolved;
    setProject(resolved);
    if (commit && resolved.updatedAt !== committedStamp.current) {
      historyRef.current = historyRef.current ? push(historyRef.current, resolved) : createHistory(resolved);
      committedStamp.current = resolved.updatedAt;
      setRev(value => value + 1);
    }
    persist(resolved, commit);
  };
  const commitCurrent = () => { if (projectRef.current) show(projectRef.current, true); };
  const changeLayoutMode = (value: boolean) => {
    canvasRef.current?.finishEditing(); commitCurrent();
    const p = projectRef.current;
    setLayoutEditing(value); setSelection(value && p?.layout.kind === 'leaf' ? { kind: 'panel', id: p.layout.panelId } : null);
    setSplitPath(value && p ? findSplitHandles(p.page, p.layout)[0]?.path ?? null : null);
  };
  const addPanel = (id: string, side: PanelSide) => {
    canvasRef.current?.finishEditing();
    const p = projectRef.current;
    if (!p) return;
    const result = addPanelToProject(p, id, side);
    if (!result) return;
    show(result.project, true); setLayoutEditing(true); setSplitPath(result.path);
    const selected: ComicSelection = { kind: 'panel', id: result.panelId };
    selectionRef.current = selected; setSelection(selected);
  };
  const restore = (nextHistory: ComicHistory<ComicProject>) => {
    historyRef.current = nextHistory;
    const restored = resolvePhotos(current(nextHistory));
    projectRef.current = restored;
    committedStamp.current = restored.updatedAt;
    suspendedRef.current = false;
    setSuspended(false);
    setProject(restored);
    setSelection(value => selectionExists(restored, value) ? value : null);
    setRev(value => value + 1);
    persist(restored, true);
  };
  const undo = () => {
    canvasRef.current?.finishEditing();
    const stack = historyRef.current;
    if (!stack || suspendedRef.current) return;
    if (historyCanUndo(stack)) { restore(undoHistory(stack)); return; }
    if (returnRef.current) { suspendedRef.current = true; setSuspended(true); setRev(value => value + 1); }
  };
  const redo = () => {
    canvasRef.current?.finishEditing();
    const stack = historyRef.current;
    if (!stack) return;
    if (suspendedRef.current) {
      suspendedRef.current = false; setSuspended(false);
      const restored = resolvePhotos(current(stack));
      projectRef.current = restored; setProject(restored); setRev(value => value + 1); return;
    }
    if (historyCanRedo(stack)) restore(redoHistory(stack));
  };
  const acceptTemplate = (template: ComicTemplate, keep: boolean, name?: string) => {
    const editing = !!projectRef.current && !suspendedRef.current;
    const fresh = projectFromTemplate(template, keep ? projectRef.current : null, keep);
    if (name !== undefined) fresh.name = name;
    if (editing && historyRef.current) historyRef.current = push(historyRef.current, fresh);
    else { historyRef.current = createHistory(fresh); returnRef.current = true; setReturnToGallery(true); }
    suspendedRef.current = false; setSuspended(false);
    projectRef.current = fresh; committedStamp.current = fresh.updatedAt;
    setProject(fresh); setSelection(null); setTemplateOpen(false); setPendingTemplate(null); setRev(value => value + 1);
    persist(fresh, true);
  };
  const chooseTemplate = (template: ComicTemplate) => {
    const currentProject = projectRef.current;
    if (currentProject && !suspendedRef.current && projectHasImages(currentProject)) { setPendingTemplate(template); setTemplateOpen(false); return; }
    acceptTemplate(template, false);
  };
  const viewCenter = (): Vec2 => {
    const page = projectRef.current?.page;
    const box = stageRef.current?.querySelector('.comic-canvas')?.getBoundingClientRect();
    const point = box && canvasRef.current ? canvasRef.current.screenToPage({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : { x: (page?.width ?? 0) / 2, y: (page?.height ?? 0) / 2 };
    return { x: Math.max(0, Math.min(page?.width ?? point.x, point.x)), y: Math.max(0, Math.min(page?.height ?? point.y, point.y)) };
  };
  const insertPreset = (preset: TextPreset) => {
    const currentProject = projectRef.current; if (!currentProject) return;
    canvasRef.current?.finishEditing(); setLayoutEditing(false); setSplitPath(null);
    const item = createTextPreset(preset, viewCenter());
    show({ ...currentProject, texts: [...currentProject.texts, item], updatedAt: Date.now() }, true);
    setSelection({ kind: 'text', id: item.id });
  };
  const nudge = (dx: number, dy: number) => {
    const currentProject = projectRef.current, selected = selectionRef.current;
    if (!currentProject || !selected) return;
    if (selected.kind === 'text') {
      const item = currentProject.texts.find(entry => entry.id === selected.id); if (!item) return;
      show({ ...currentProject, texts: currentProject.texts.map(entry => entry.id === item.id ? moveTextItem(item, { x: dx, y: dy }) : entry), updatedAt: Date.now() }, true);
      return;
    }
    const image = currentProject.panels[selected.id]?.image, poly = computePanels(currentProject.page, currentProject.layout).get(selected.id);
    if (!image || !poly) return;
    const moved = { ...image, offset: { x: image.offset.x + dx, y: image.offset.y + dy } };
    show(withPanelImage(currentProject, selected.id, { ...moved, offset: clampImageOffset(moved, poly) }), true);
  };
  const removeSelection = () => {
    const currentProject = projectRef.current, selected = selectionRef.current;
    if (!currentProject || !selected) return;
    if (selected.kind === 'text') { show({ ...currentProject, texts: currentProject.texts.filter(item => item.id !== selected.id), updatedAt: Date.now() }, true); setSelection(null); return; }
    if (currentProject.panels[selected.id]?.image) show(withPanelImage(currentProject, selected.id, null), true);
  };
  const duplicate = () => {
    const currentProject = projectRef.current, selected = selectionRef.current;
    if (!currentProject || selected?.kind !== 'text') return;
    const next = duplicateText(currentProject, selected.id);
    if (!next) return;
    show(next.project, true); setSelection({ kind: 'text', id: next.id });
  };
  const zoomBy = (factor: number) => {
    const box = stageRef.current?.querySelector('.comic-canvas')?.getBoundingClientRect();
    if (box && canvasRef.current) canvasRef.current.zoomAt({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, factor);
  };
  const controller = useRef<ComicController>(null!);
  controller.current = {
    snapshot: () => ({ ready, active, project: suspendedRef.current ? null : projectRef.current, selection: selectionRef.current, photos: photosRef.current,
      canUndo: !!historyRef.current && !suspendedRef.current && (historyCanUndo(historyRef.current) || returnRef.current),
      canRedo: !!historyRef.current && (historyCanRedo(historyRef.current) || suspendedRef.current), saved, saveError }),
    finishEditing: () => { canvasRef.current?.finishEditing(); commitCurrent(); },
    apply: (next, selected) => {
      const stamp = Math.max(Date.now(), (projectRef.current?.updatedAt ?? 0) + 1, committedStamp.current + 1);
      show({ ...next, updatedAt: stamp }, true);
      if (selected !== undefined) { selectionRef.current = selected; setSelection(selected); if (selected) { setLayoutEditing(false); setSplitPath(null); } }
    },
    create: acceptTemplate,
    select: selected => { selectionRef.current = selected; setSelection(selected); if (selected) { setLayoutEditing(false); setSplitPath(null); } },
    undo: () => { const before = historyRef.current, was = suspendedRef.current; undo(); return before !== historyRef.current || was !== suspendedRef.current; },
    redo: () => { const before = historyRef.current, was = suspendedRef.current; redo(); return before !== historyRef.current || was !== suspendedRef.current; },
    save: async () => {
      canvasRef.current?.finishEditing(); commitCurrent();
      if (projectRef.current && !suspendedRef.current) await saveComicProject(projectRef.current);
      await flushComicSaves();
    },
  };
  useEffect(() => registerComicController(() => controller.current), []);
  useEffect(() => {
    let cancel = false;
    loadComicProject().then(savedProject => {
      if (cancel) return;
      if (savedProject) {
        const restored = resolveProjectPhotos(savedProject, photosRef.current).project;
        historyRef.current = createHistory(restored); projectRef.current = restored; committedStamp.current = restored.updatedAt; setProject(restored);
      }
      setReady(true);
    }).catch(() => { if (!cancel) { setLoadError(true); setReady(true); } });
    return () => { cancel = true; };
  }, []);
  useEffect(() => {
    const currentProject = projectRef.current; if (!currentProject) return;
    const resolved = resolveProjectPhotos(currentProject, photos).project;
    const changed = Object.keys(currentProject.panels).some(id => currentProject.panels[id]?.image?.src !== resolved.panels[id]?.image?.src);
    if (!changed) return;
    resolved.updatedAt = currentProject.updatedAt; projectRef.current = resolved; setProject(resolved);
  }, [photos]);
  useEffect(() => {
    if (active) return;
    canvasRef.current?.finishEditing();
    void flushComicSaves();
  }, [active]);
  useEffect(() => { if (project && selection && !selectionExists(project, selection)) setSelection(null); }, [project, selection]);
  useEffect(() => {
    if (project && splitPath !== null && !findSplitHandles(project.page, project.layout).some(handle => splitKey(handle.path) === splitKey(splitPath))) setSplitPath(null);
  }, [project, splitPath]);
  useEffect(() => {
    const starter = project?.templateId === COMIC_STARTER_TEMPLATE.id;
    setLayoutEditing(starter); setSplitPath(null);
    if (starter && project?.layout.kind === 'leaf') setSelection({ kind: 'panel', id: project.layout.panelId });
  }, [project?.id]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    // Modal/menu portals own their keys; they must not edit the selection underneath.
    if (!active || !event.currentTarget.contains(event.target as Node)) return;
    const el = event.target as HTMLElement;
    if (el.isContentEditable || el.tagName === 'TEXTAREA') return;
    if (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'color', 'file'].includes((el as HTMLInputElement).type)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
    if (ctrl && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return; }
    if (!projectRef.current || suspendedRef.current) return;
    if (ctrl && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicate(); return; }
    if (ctrl && event.key === '0') { event.preventDefault(); canvasRef.current?.fit(); return; }
    if (el.tagName === 'INPUT') return;
    if (event.key === 'Escape') { setSelection(null); return; }
    if (layoutEditing) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeSelection(); return; }
    if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      nudge(event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0, event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0);
    }
  };
  const showGallery = !project || suspended;
  return <section className="comic-editor" aria-label={t('more.nav.comic')} onKeyDown={onKeyDown}>
    {!ready ? <p className="comic-status comic-editor-status" role="status"><Loader2 size={16} className="spin" />{t('comic.loadingProject')}</p> : showGallery ? <>
      {loadError && <p className="comic-error" role="alert">{t('comic.loadError')}</p>}
      {(canUndo || canRedo) && <div className="comic-toolbar" role="toolbar" aria-label={t('more.nav.comic')}>
        <IconButton icon={<Undo2 size={16} />} label={t('comic.undo')} tip={t('comic.undoTip')} isDisabled={!canUndo} onPress={undo} />
        <IconButton icon={<Redo2 size={16} />} label={t('comic.redo')} tip={t('comic.redoTip')} isDisabled={!canRedo} onPress={redo} />
      </div>}
      <TemplateGallery selectedId={suspended ? undefined : project?.templateId} onSelect={chooseTemplate} />
    </> : <>
      <ComicToolbar canUndo={canUndo} canRedo={canRedo} scale={scale} saved={saved} saveError={saveError} onUndo={undo} onRedo={redo} onTemplate={() => setTemplateOpen(true)} onInsert={insertPreset}
        layoutEditing={layoutEditing} onLayoutEditingChange={changeLayoutMode}
        onFit={() => canvasRef.current?.fit()} onZoomOut={() => zoomBy(1 / 1.25)} onZoomIn={() => zoomBy(1.25)} onActual={() => canvasRef.current?.actualSize()} onNew={() => setNewOpen(true)} onExport={() => setExportOpen(true)} />
      <div className="comic-stage" ref={stageRef}>
        <ComicCanvas ref={canvasRef} project={project} photos={photos} active={active && !suspended} selection={selection} onSelectionChange={setSelection} onViewChange={view => setScale(view.scale)}
          layoutEditing={layoutEditing} selectedSplitPath={splitPath} onSplitSelect={setSplitPath}
          onAddPanel={addPanel} onEditPhoto={onEditPhoto} onImageSizesChange={receiveImageSizes}
          onChange={next => show(next, false)} onCommit={next => show(next, true)} />
        <ComicInspector project={project} selection={selection} layoutEditing={layoutEditing} splitPath={splitPath} onAddPanel={addPanel} onChange={next => show(next, false)} onCommit={commitCurrent} onPickImage={setPickFor} onSelect={setSelection} />
      </div>
      <ComicExportDialog open={exportOpen} project={project} photos={photos} onClose={() => setExportOpen(false)} />
    </>}
    <Modal.Backdrop variant="blur" isOpen={templateOpen} onOpenChange={value => { if (!value) setTemplateOpen(false); }}>
      <Modal.Container size="lg" scroll="inside"><Modal.Dialog className="rps-modal">
        <Modal.CloseTrigger /><Modal.Header><Modal.Heading>{t('comic.template')}</Modal.Heading></Modal.Header>
        <Modal.Body><TemplateGallery selectedId={project?.templateId} onSelect={chooseTemplate} /></Modal.Body>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <Modal.Backdrop variant="blur" isOpen={!!pendingTemplate} onOpenChange={value => { if (!value) setPendingTemplate(null); }}>
      <Modal.Container size="sm"><Modal.Dialog className="rps-modal">
        <Modal.Header><Modal.Heading>{t('comic.switchTitle')}</Modal.Heading></Modal.Header>
        <Modal.Body><p>{t('comic.switchBody')}</p></Modal.Body>
        <Modal.Footer className="comic-dialog-actions">
          <Button variant="ghost" onPress={() => setPendingTemplate(null)}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={() => pendingTemplate && acceptTemplate(pendingTemplate, true)}>{t('comic.keepImages')}</Button>
        </Modal.Footer>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <Modal.Backdrop variant="blur" isOpen={newOpen} onOpenChange={value => { if (!value) setNewOpen(false); }}>
      <Modal.Container size="sm"><Modal.Dialog className="rps-modal">
        <Modal.Header><Modal.Heading>{t('comic.newTitle')}</Modal.Heading></Modal.Header>
        <Modal.Body><p>{t('comic.newBody')}</p></Modal.Body>
        <Modal.Footer className="comic-dialog-actions">
          <Button variant="ghost" onPress={() => setNewOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={() => {
            canvasRef.current?.finishEditing();
            historyRef.current = null; projectRef.current = null; committedStamp.current = 0; returnRef.current = false; suspendedRef.current = false;
            setReturnToGallery(false); setNewOpen(false);
            acceptTemplate(COMIC_STARTER_TEMPLATE, false);
          }}>{t('comic.new')}</Button>
        </Modal.Footer>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <PanelPicker open={active && !!pickFor} photos={photos} onClose={() => setPickFor(null)} onSelect={image => { if (pickFor && projectRef.current?.panels[pickFor]) show(withPanelImage(projectRef.current, pickFor, image), true); }} />
  </section>;
}
