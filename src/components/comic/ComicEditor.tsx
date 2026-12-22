import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Label, Modal, Tabs, TextField, toast } from '@heroui/react';
import { Loader2, Redo2, Undo2 } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { ComicProject, ComicTemplate, PanelImageSize, PanelSide, Vec2 } from '../../comic/types';
import { withComicImageSizes } from '../../comic/render';
import { COMIC_STARTER_TEMPLATE } from '../../comic/templates';
import { addPanelToProject } from '../../comic/panelAdd';
import { canRedo as historyCanRedo, canUndo as historyCanUndo, current, jumpTo, redo as redoHistory, undo as undoHistory } from '../../comic/history';
import { recordComicRevision, startComicTimeline, type ComicTimeline } from '../../comic/timeline';
import { clearComicHistory, flushComicSaves, listComicProjects, loadComicSession, resolveProjectPhotos, saveComicProject, scheduleComicSave } from '../../comic/storage';
import { COMIC_EXT } from '../../constants/brand';
import { createComicArchive, readComicArchive } from '../../comic/archive';
import { writeComicArchive } from '../../comic/export';
import { clampImageOffset, computePanels, findSplitHandles, type SplitPath } from '../../comic/geometry';
import { splitKey } from '../../comic/layoutEdit';
import { createTextPreset, type TextPreset } from '../../comic/text/presets';
import { moveTextItem } from '../../comic/text/transform';
import { useT, type DictKey } from '../../i18n';
import { IconButton } from '../ui';
import { ComicCanvas, type ComicCanvasHandle, type ComicSelection } from './ComicCanvas';
import { ComicExportDialog } from './ComicExportDialog';
import { ComicInspector } from './ComicInspector';
import { ComicToolbar } from './ComicToolbar';
import { ComicHistoryPanel } from './ComicHistoryPanel';
import { ComicProjectExportDialog, ComicProjectMenu, ComicProjectsDialog } from './ComicProjectMenu';
import { PanelPicker } from './PanelPicker';
import { TemplateGallery } from './TemplateGallery';
import { duplicateText, projectFromTemplate, projectHasImages, withPanelImage } from './editorModel';
import { registerComicController, type ComicController } from '../../mcp/comicBridge';
import { guideAnchor } from '../../guide/anchors';

function selectionExists(project: ComicProject, selection: ComicSelection): boolean {
  if (!selection) return true;
  return selection.kind === 'panel' ? !!project.panels[selection.id] : project.texts.some(item => item.id === selection.id);
}

/** Assembles the comic feature: templates, canvas, inspector, history and export. */
export function ComicEditor({ photos, active = true, onEditPhoto, getPhotos }: {
  photos: PhotoItem[]; active?: boolean; onEditPhoto?: (id: string) => void;
  /** Latest library snapshot; lets MCP/export read fresh photos while this hidden editor skips re-renders. */
  getPhotos?: () => PhotoItem[];
}) {
  const t = useT();
  const renderedPhotos = useRef(photos); renderedPhotos.current = photos;
  const getPhotosRef = useRef(getPhotos); getPhotosRef.current = getPhotos;
  const photosRef = useRef({ get current() { return getPhotosRef.current?.() ?? renderedPhotos.current; } }).current;
  const projectRef = useRef<ComicProject | null>(null);
  const imageSizes = useRef<ReadonlyMap<string, PanelImageSize>>(new Map());
  const historyRef = useRef<ComicTimeline | null>(null);
  const draftRef = useRef(false);
  const returnRef = useRef(false);
  const suspendedRef = useRef(false);
  const saveSeq = useRef(0);
  const canvasRef = useRef<ComicCanvasHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const projectFileRef = useRef<HTMLInputElement>(null);
  const projectBusyRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [project, setProject] = useState<ComicProject | null>(null);
  const [selection, setSelection] = useState<ComicSelection>(null);
  const [layoutEditing, setLayoutEditing] = useState(false);
  const [splitPath, setSplitPath] = useState<SplitPath | null>(null);
  const selectionRef = useRef(selection); selectionRef.current = selection;
  const [suspended, setSuspended] = useState(false);
  const [returnToGallery, setReturnToGallery] = useState(false);
  const [saved, setSaved] = useState(true);
  const [saveError, setSaveError] = useState(false);
  const [scale, setScale] = useState(1);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<ComicTemplate | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [dock, setDock] = useState<'inspector' | 'history'>('inspector');
  const [localProjects, setLocalProjects] = useState<ComicProject[] | null>(null);
  const [projectExportOpen, setProjectExportOpen] = useState(false);
  const [projectBusy, setProjectBusy] = useState<DictKey | null>(null);
  const history = historyRef.current;
  const canUndo = !!history && !suspended && (historyCanUndo(history) || returnToGallery);
  const canRedo = !!history && (historyCanRedo(history) || suspended);

  const persist = (next: ComicProject, immediate: boolean) => {
    const seq = ++saveSeq.current;
    setSaved(false); setSaveError(false);
    const task = immediate ? saveComicProject(next, historyRef.current ?? undefined) : scheduleComicSave(next);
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
    const history = historyRef.current;
    const committed = history?.snapshots[history.index].project;
    resolved.updatedAt = Math.max(Date.now(), (committed?.updatedAt ?? 0) + 1);
    if (commit) {
      historyRef.current = history ? recordComicRevision(history, resolved) : startComicTimeline(resolved);
      if (historyRef.current === history && committed) resolved.updatedAt = committed.updatedAt;
    }
    draftRef.current = !commit;
    projectRef.current = resolved;
    setProject(resolved);
    persist(resolved, commit);
  };
  const commitCurrent = () => { if (draftRef.current && projectRef.current) show(projectRef.current, true); };
  const finishEditing = () => { canvasRef.current?.finishEditing(); commitCurrent(); };
  const saveCurrent = async () => {
    if (projectRef.current && !suspendedRef.current) await saveComicProject(projectRef.current, historyRef.current ?? undefined);
  };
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
  const restore = (nextHistory: ComicTimeline) => {
    const previousTemplate = projectRef.current?.templateId;
    historyRef.current = nextHistory;
    const restored = resolvePhotos(current(nextHistory).project);
    projectRef.current = restored;
    draftRef.current = false;
    suspendedRef.current = false;
    setSuspended(false);
    setProject(restored);
    setSelection(value => selectionExists(restored, value) ? value : null);
    if (restored.templateId !== previousTemplate) canvasRef.current?.fit();
    persist(restored, true);
  };
  const jump = (index: number) => {
    finishEditing();
    const history = historyRef.current;
    if (!history) return;
    const next = jumpTo(history, index);
    if (next !== history) restore(next);
  };
  const undo = () => {
    finishEditing();
    const stack = historyRef.current;
    if (!stack || suspendedRef.current) return;
    if (historyCanUndo(stack)) { restore(undoHistory(stack)); return; }
    if (returnRef.current) { suspendedRef.current = true; setSuspended(true); }
  };
  const redo = () => {
    finishEditing();
    const stack = historyRef.current;
    if (!stack) return;
    if (suspendedRef.current) { restore(stack); return; }
    if (historyCanRedo(stack)) restore(redoHistory(stack));
  };
  const activateProject = (next: ComicProject, timeline: ComicTimeline, returnToTemplates = false) => {
    imageSizes.current = new Map();
    const restored = resolvePhotos(next);
    projectRef.current = restored;
    historyRef.current = timeline;
    draftRef.current = false;
    suspendedRef.current = false; setSuspended(false);
    returnRef.current = returnToTemplates; setReturnToGallery(returnToTemplates);
    selectionRef.current = null; setSelection(null); setSplitPath(null); setDock('inspector');
    setProject(restored);
    setSaved(true); setSaveError(false);
  };
  const acceptTemplate = (template: ComicTemplate, keep: boolean, name?: string) => {
    finishEditing();
    const previous = suspendedRef.current ? null : projectRef.current;
    const fresh = projectFromTemplate(template, previous, keep);
    fresh.name = name ?? previous?.name ?? fresh.name;
    if (previous && historyRef.current) {
      fresh.id = previous.id;
      if (name === undefined) fresh.texts = previous.texts;
      show(fresh, true);
      canvasRef.current?.fit();
    } else {
      activateProject(fresh, startComicTimeline(fresh), true);
      persist(fresh, true);
    }
    setSelection(null); setTemplateOpen(false); setPendingTemplate(null);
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
  const runProjectTask = async (status: DictKey, error: DictKey, task: () => Promise<void>) => {
    if (projectBusyRef.current) return;
    projectBusyRef.current = true;
    finishEditing();
    setProjectBusy(status);
    try {
      await flushComicSaves();
      await task();
    } catch { toast(t(error), { timeout: 4200 }); }
    finally { projectBusyRef.current = false; setProjectBusy(null); }
  };
  const openProjectMenu = () => {
    void listComicProjects().then(setLocalProjects).catch(() => toast(t('comic.loadError')));
  };
  const openProject = (id: string) => {
    setLocalProjects(null);
    if (projectRef.current?.id === id && !suspendedRef.current) return;
    void runProjectTask('comic.loadingProject', 'comic.loadError', async () => {
      const session = await loadComicSession(id);
      if (!session) throw new Error('Comic project unavailable');
      await saveCurrent();
      await saveComicProject(session.project, session.timeline);
      activateProject(session.project, session.timeline);
    });
  };
  const importProject = (file: File) => runProjectTask('comic.importingProject', 'comic.importProjectError', async () => {
    const session = await readComicArchive(file);
    await saveCurrent();
    await saveComicProject(session.project, session.timeline, session.images);
    activateProject(session.project, session.timeline);
    toast(t('comic.projectImported'));
  });
  const exportProject = (includeImages: boolean) => {
    setProjectExportOpen(false);
    void runProjectTask('comic.exporting', 'comic.exportProjectError', async () => {
      const project = projectRef.current, timeline = historyRef.current;
      if (!project || !timeline) return;
      const archive = await createComicArchive(timeline, photosRef.current, includeImages);
      const result = await writeComicArchive(archive, project.name);
      if (result.status !== 'canceled') toast(t('comic.projectExported'));
    });
  };
  const newProject = () => {
    setNewOpen(false);
    void runProjectTask('comic.loadingProject', 'comic.saveError', async () => {
      await saveCurrent();
      const next = projectFromTemplate(COMIC_STARTER_TEMPLATE, null, false);
      next.name = newName.trim();
      const timeline = startComicTimeline(next);
      await saveComicProject(next, timeline);
      activateProject(next, timeline);
    });
  };
  const controller = useRef<ComicController>(null!);
  controller.current = {
    snapshot: () => ({ ready, active, project: suspendedRef.current ? null : projectRef.current, selection: selectionRef.current, photos: photosRef.current,
      canUndo: !!historyRef.current && !suspendedRef.current && (historyCanUndo(historyRef.current) || returnRef.current),
      canRedo: !!historyRef.current && (historyCanRedo(historyRef.current) || suspendedRef.current), saved, saveError }),
    finishEditing,
    apply: (next, selected) => {
      show(next, true);
      if (selected !== undefined) { selectionRef.current = selected; setSelection(selected); if (selected) { setLayoutEditing(false); setSplitPath(null); } }
    },
    create: async (template, keep, name) => {
      finishEditing();
      const previous = suspendedRef.current ? null : projectRef.current;
      if (previous) await saveCurrent().catch(() => {});
      const fresh = projectFromTemplate(template, keep ? previous : null, keep);
      if (name !== undefined) fresh.name = name.trim();
      const timeline = startComicTimeline(fresh);
      activateProject(fresh, timeline, true);
      persist(fresh, true);
    },
    select: selected => { selectionRef.current = selected; setSelection(selected); if (selected) { setLayoutEditing(false); setSplitPath(null); } },
    undo: () => { const before = historyRef.current, was = suspendedRef.current; undo(); return before !== historyRef.current || was !== suspendedRef.current; },
    redo: () => { const before = historyRef.current, was = suspendedRef.current; redo(); return before !== historyRef.current || was !== suspendedRef.current; },
    save: async () => {
      finishEditing();
      await saveCurrent();
      await flushComicSaves();
    },
    clearHistory: async id => {
      if (!ready || projectBusyRef.current) throw new Error('Comic editor busy');
      projectBusyRef.current = true;
      try {
        finishEditing();
        if (projectRef.current?.id === id) await saveCurrent();
        const timeline = await clearComicHistory(id);
        if (projectRef.current?.id === id) {
          historyRef.current = timeline;
          returnRef.current = false;
          setReturnToGallery(false);
          setProject({ ...projectRef.current });
        }
      } finally { projectBusyRef.current = false; }
    },
  };
  useEffect(() => registerComicController(() => controller.current), []);
  useEffect(() => {
    let cancel = false;
    loadComicSession().then(session => {
      if (cancel) return;
      if (session) activateProject(session.project, session.timeline);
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
    finishEditing();
    void flushComicSaves().catch(() => {});
  }, [active]);
  useEffect(() => { if (project && selection && !selectionExists(project, selection)) setSelection(null); }, [project, selection]);
  useEffect(() => {
    if (project && splitPath !== null && !findSplitHandles(project.page, project.layout).some(handle => splitKey(handle.path) === splitKey(splitPath))) setSplitPath(null);
  }, [project, splitPath]);
  useEffect(() => {
    const starter = project?.templateId === COMIC_STARTER_TEMPLATE.id;
    setLayoutEditing(starter); setSplitPath(null);
    if (starter && project?.layout.kind === 'leaf') setSelection({ kind: 'panel', id: project.layout.panelId });
  }, [project?.id, project?.templateId]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    // Modal/menu portals own their keys; they must not edit the selection underneath.
    if (!active || projectBusyRef.current || !event.currentTarget.contains(event.target as Node)) return;
    const el = event.target as HTMLElement;
    if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.closest('[role="tablist"], [role="listbox"]')) return;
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
  const projectMenu = <ComicProjectMenu canExport={!showGallery} onOpen={openProjectMenu} onImport={() => projectFileRef.current?.click()} onExport={() => setProjectExportOpen(true)} />;
  return <section className="comic-editor" aria-label={t('more.nav.comic')} onKeyDown={onKeyDown}>
    <input ref={projectFileRef} type="file" hidden accept={COMIC_EXT} onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void importProject(file);
    }} />
    {!ready ? <p className="comic-status comic-editor-status" role="status"><Loader2 size={16} className="spin" />{t('comic.loadingProject')}</p> : showGallery ? <>
      {loadError && <p className="comic-error" role="alert">{t('comic.loadError')}</p>}
      <div className="comic-toolbar" role="toolbar" aria-label={t('more.nav.comic')}>
        {(canUndo || canRedo) && <>
          <IconButton icon={<Undo2 size={16} />} label={t('comic.undo')} tip={t('comic.undoTip')} isDisabled={!canUndo} onPress={undo} />
          <IconButton icon={<Redo2 size={16} />} label={t('comic.redo')} tip={t('comic.redoTip')} isDisabled={!canRedo} onPress={redo} />
        </>}
        {projectMenu}
      </div>
      <TemplateGallery guideId="comic-template-start" selectedId={suspended ? undefined : project?.templateId} onSelect={chooseTemplate} />
    </> : <>
      <ComicToolbar canUndo={canUndo} canRedo={canRedo} scale={scale} saved={saved} saveError={saveError} onUndo={undo} onRedo={redo} onTemplate={() => setTemplateOpen(true)} onInsert={insertPreset}
        layoutEditing={layoutEditing} onLayoutEditingChange={changeLayoutMode}
        onFit={() => canvasRef.current?.fit()} onZoomOut={() => zoomBy(1 / 1.25)} onZoomIn={() => zoomBy(1.25)} onActual={() => canvasRef.current?.actualSize()}
        onNew={() => { setNewName(''); setNewOpen(true); }} onExport={() => { finishEditing(); setExportOpen(true); }} projectMenu={projectMenu} />
      <div className="comic-stage" ref={stageRef} {...guideAnchor('comic-stage')}>
        <ComicCanvas ref={canvasRef} project={project} photos={photos} active={active && !suspended && !projectBusy} selection={selection} onSelectionChange={setSelection} onViewChange={view => setScale(view.scale)}
          layoutEditing={layoutEditing} selectedSplitPath={splitPath} onSplitSelect={setSplitPath}
          onAddPanel={addPanel} onEditPhoto={onEditPhoto} onImageSizesChange={receiveImageSizes}
          onChange={next => show(next, false)} onCommit={next => show(next, true)} />
        <Tabs className="comic-dock" {...guideAnchor('comic-dock')} selectedKey={dock} onSelectionChange={key => {
          if (key === 'inspector' || key === 'history') { finishEditing(); setDock(key); }
        }}>
          <Tabs.ListContainer><Tabs.List aria-label={t('more.nav.comic')}>
            <Tabs.Tab id="inspector">{t('comic.inspector')}<Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="history" {...guideAnchor('comic-history-tab')}>{t('left.history')}<Tabs.Indicator /></Tabs.Tab>
          </Tabs.List></Tabs.ListContainer>
          <Tabs.Panel id="inspector" shouldForceMount className="comic-dock-panel">
            <ComicInspector project={project} selection={selection} layoutEditing={layoutEditing} splitPath={splitPath} onAddPanel={addPanel} onChange={next => show(next, false)} onCommit={commitCurrent} onPickImage={setPickFor} onSelect={setSelection} />
          </Tabs.Panel>
          <Tabs.Panel id="history" className="comic-dock-panel">
            {history && <ComicHistoryPanel timeline={history} onJump={jump} />}
          </Tabs.Panel>
        </Tabs>
      </div>
      <ComicExportDialog open={exportOpen} project={project} photos={photos} onClose={() => setExportOpen(false)} />
    </>}
    <Modal.Backdrop variant="blur" isOpen={templateOpen} onOpenChange={value => { if (!value) setTemplateOpen(false); }}>
      <Modal.Container size="lg" scroll="inside"><Modal.Dialog className="vrcpa-modal">
        <Modal.CloseTrigger /><Modal.Header><Modal.Heading>{t('comic.template')}</Modal.Heading></Modal.Header>
        <Modal.Body><TemplateGallery selectedId={project?.templateId} onSelect={chooseTemplate} /></Modal.Body>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <Modal.Backdrop variant="blur" isOpen={!!pendingTemplate} onOpenChange={value => { if (!value) setPendingTemplate(null); }}>
      <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal">
        <Modal.CloseTrigger />
        <Modal.Header><Modal.Heading>{t('comic.switchTitle')}</Modal.Heading></Modal.Header>
        <Modal.Body><p>{t('comic.switchBody')}</p></Modal.Body>
        <Modal.Footer className="comic-dialog-actions">
          <Button variant="ghost" onPress={() => setPendingTemplate(null)}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={() => pendingTemplate && acceptTemplate(pendingTemplate, true)}>{t('comic.keepImages')}</Button>
        </Modal.Footer>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <Modal.Backdrop variant="blur" isOpen={newOpen} onOpenChange={value => { if (!value) setNewOpen(false); }}>
      <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal">
        <Modal.CloseTrigger />
        <Modal.Header><Modal.Heading>{t('comic.newTitle')}</Modal.Heading></Modal.Header>
        <Modal.Body><p>{t('comic.newBody')}</p><TextField className="vrcpa-field" value={newName} onChange={setNewName}>
          <Label>{t('comic.projectName')}</Label><Input placeholder={t('comic.untitledProject')} maxLength={80}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); newProject(); } }} />
        </TextField></Modal.Body>
        <Modal.Footer className="comic-dialog-actions">
          <Button variant="ghost" onPress={() => setNewOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={newProject}>{t('comic.new')}</Button>
        </Modal.Footer>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <ComicProjectsDialog projects={localProjects} currentId={project?.id} onSelect={openProject} onClose={() => setLocalProjects(null)} />
    <ComicProjectExportDialog open={projectExportOpen} onClose={() => setProjectExportOpen(false)} onExport={exportProject} />
    <Modal.Backdrop variant="blur" isOpen={projectBusy !== null} isDismissable={false} isKeyboardDismissDisabled>
      <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal">
        <Modal.Header><Modal.Heading className="comic-status"><Loader2 size={16} className="spin" />{projectBusy && t(projectBusy)}</Modal.Heading></Modal.Header>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
    <PanelPicker open={active && !!pickFor} photos={photos} onClose={() => setPickFor(null)} onSelect={image => { if (pickFor && projectRef.current?.panels[pickFor]) show(withPanelImage(projectRef.current, pickFor, image), true); }} />
  </section>;
}
