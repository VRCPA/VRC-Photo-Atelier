import { startTransition, useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { toast } from '@heroui/react';
import { stopGuide } from '../../guide/store';
import { clearAiCache } from '../../ai/segmentation';
import { t } from '../../i18n';
import { getSettings, updateSettings, type AppSettings } from '../../settings/settings';
import { getMemoryProfile } from '../../settings/memoryProfile';
import { useHasUnsettledMeta, type PhotoStore } from '../../state/photoStore';
import type { ModuleMode, PhotoItem, PhotoMetaPatch, TagDef, WorkspaceEntry } from '../../types/editor';
import { vrcpa, type ImportPathsResult, type MetaPatches, type MetaProgress, type VrcImportState, type WorkspaceLoadState, type WorkspacePick, type WorkspaceScanProgress } from '../../platform/bridge';
import { applyMetaPatches, indexPhotosByRel } from '../../workspace/metaPatches';
import {
  clearLastWorkspacePhoto,
  getLastWorkspacePhoto,
  photoIdForRel,
  relFromPhotoId,
  resolveScanPhotoSelection,
  setLastWorkspacePhoto,
} from '../../workspace/lastPhoto';
import { createPhotoHydrator, hydratePhoto, isPhotoDirty, photoFromCached, photoFromDiscovery } from '../../workspace/workspace';

type MetadataEdits = Map<string, Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>>;
type ShowToast = (message: string, options?: Parameters<typeof toast>[1]) => void;

interface WorkspaceHydrationOptions {
  photoStore: PhotoStore;
  currentPhoto: PhotoItem;
  hasPhoto: boolean;
  showToast: ShowToast;
}

interface WorkspaceHydration {
  metadataEdits: RefObject<MetadataEdits>;
  hydrationError: { id: string; message: string } | null;
  ensureHydrated: (id: string) => Promise<PhotoItem>;
}

// Saving needs hydration before the workspace switch can ask about unsaved edits.
export function useWorkspaceHydration({ photoStore, currentPhoto, hasPhoto, showToast }: WorkspaceHydrationOptions): WorkspaceHydration {
  const metadataEdits = useRef<MetadataEdits>(new Map());
  const hydrator = useRef<ReturnType<typeof createPhotoHydrator> | null>(null);
  const [hydrationError, setHydrationError] = useState<{ id: string; message: string } | null>(null);
  if (!hydrator.current) hydrator.current = createPhotoHydrator({
    getPhoto: photoStore.find,
    readSidecar: rel => {
      if (!vrcpa?.readSidecar) return Promise.reject(new Error('Sidecar reader is unavailable'));
      return vrcpa.readSidecar(rel);
    },
    commit: (id, sidecar) => {
      photoStore.update(id, photo => photo.sidecarState === 'full' ? photo : hydratePhoto(photo, sidecar, metadataEdits.current.get(id)));
      const photo = photoStore.find(id);
      if (!photo) throw new Error('Photo is no longer in this workspace');
      return photo;
    },
    onError: (photo, error) => showToast(t('toast.openFailed', { name: photo.name, err: error.message })),
  });
  const ensureHydrated = useCallback(async (id: string) => {
    setHydrationError(previous => previous?.id === id ? null : previous);
    try { return await hydrator.current!.ensureHydrated(id); }
    catch (error) { setHydrationError({ id, message: (error as Error).message }); throw error; }
  }, []);
  useEffect(() => {
    if (!hasPhoto) return;
    let cancelled = false, idle: number | undefined;
    void ensureHydrated(currentPhoto.id).then(() => {
      if (cancelled || !getMemoryProfile(getSettings().lowMemoryMode).hydrateNeighbors) return;
      idle = window.requestIdleCallback(() => {
        // Recheck when idle actually arrives: settings may change while queued.
        if (cancelled || !getMemoryProfile(getSettings().lowMemoryMode).hydrateNeighbors) return;
        const latest = photoStore.get();
        const index = latest.findIndex(photo => photo.id === currentPhoto.id);
        for (const neighbor of [latest[index - 1], latest[index + 1]]) {
          if (neighbor) void hydrator.current!.ensureHydrated(neighbor.id, true).catch(() => {});
        }
      });
    }).catch(() => {});
    return () => { cancelled = true; if (idle !== undefined) window.cancelIdleCallback(idle); };
  }, [currentPhoto.id, hasPhoto, ensureHydrated]);


  return { metadataEdits, hydrationError, ensureHydrated };
}

interface WorkspaceSessionOptions {
  photoStore: PhotoStore;
  metadataEdits: RefObject<MetadataEdits>;
  currentPhotoId: string;
  setCurrentPhotoId: Dispatch<SetStateAction<string>>;
  setModuleMode: Dispatch<SetStateAction<ModuleMode>>;
  setManualOpen: Dispatch<SetStateAction<boolean>>;
  showToast: ShowToast;
  resolveUnsaved: () => Promise<boolean>;
  cancelGuideStart: () => void;
  resetSelection: () => void;
  settings: Pick<AppSettings, 'tags'>;
  onWorkspaceOpened?: (info: { dir: string; auto: boolean }) => void;
}

interface WorkspaceSession {
  workspace: string | null;
  wsReady: boolean;
  wsBusy: boolean;
  wsError: string | null;
  recentWs: string[];
  setRecentWs: Dispatch<SetStateAction<string[]>>;
  workspaceLoad: WorkspaceLoadState | null;
  metaProgress: MetaProgress | null;
  vrcAsk: { dir: string; vrcDir: string } | null;
  vrcImportState: VrcImportState | null;
  loadWorkspace: (open: () => Promise<WorkspacePick | null>, options?: { auto?: boolean }) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  stopWorkspaceScan: () => void;
  markScanPhotoRemoved: (id: string) => void;
  retryMeta: (rels: string[]) => void;
  addEntries: (result: ImportPathsResult | WorkspaceEntry[]) => void;
  addEntriesToGallery: (workspace: string, entries: WorkspaceEntry[]) => void;
  answerVrcFolder: (ok: boolean) => void;
}

export function useWorkspaceSession({
  photoStore, metadataEdits, currentPhotoId, setCurrentPhotoId, setModuleMode, setManualOpen,
  showToast, resolveUnsaved, cancelGuideStart, resetSelection, settings, onWorkspaceOpened,
}: WorkspaceSessionOptions): WorkspaceSession {
  const hasUnsettledMeta = useHasUnsettledMeta(photoStore);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [vrcImportState, setVrcImportState] = useState<VrcImportState | null>(null);
  const [wsReady, setWsReady] = useState(!vrcpa);
  const [wsBusy, setWsBusy] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [recentWs, setRecentWs] = useState<string[]>([]);
  const [workspaceLoad, setWorkspaceLoad] = useState<WorkspaceLoadState | null>(null);
  const [metaProgress, setMetaProgress] = useState<MetaProgress | null>(null);
  const metaSession = useRef<{ id: string; patches: Map<string, PhotoMetaPatch>; restored: Set<string>;
    discoveryDone: boolean; expectedTotal: number; announced: boolean; progress: MetaProgress } | null>(null);
  const openingWorkspace = useRef(false);
  const activeScan = useRef<{ id: string; unsubscribe: () => void; releaseDelivery: () => void; removedIds: Set<string> } | null>(null);
  const pendingRestore = useRef<{ dir: string; targetId: string } | null>(null);
  // VRChat 照片目录确认（HeroUI 对话框）：确认之前不会打开该目录
  const [vrcAsk, setVrcAsk] = useState<{ dir: string; vrcDir: string } | null>(null);
  const vrcAnswer = useRef<((ok: boolean) => void) | null>(null);
  const workspaceRef = useRef(workspace); workspaceRef.current = workspace;

  useEffect(() => {
    if (!workspace || !currentPhotoId) return;
    const rel = relFromPhotoId(workspace, currentPhotoId);
    if (!rel) return;
    if (pendingRestore.current?.dir === workspace) pendingRestore.current = null;
    setLastWorkspacePhoto(workspace, rel);
  }, [workspace, currentPhotoId]);

  const selectFromBatch = useCallback((dir: string, ids: readonly string[]) => {
    if (!ids.length) return;
    const pending = pendingRestore.current?.dir === dir ? pendingRestore.current.targetId : null;
    if (pending && ids.includes(pending)) pendingRestore.current = null;
    setCurrentPhotoId((previous) => resolveScanPhotoSelection(previous, ids, pending));
  }, [setCurrentPhotoId]);

  const finishMetadata = useCallback(() => {
    const session = metaSession.current;
    if (!session || session.announced || !session.discoveryDone || session.progress.total < session.expectedTotal ||
        session.patches.size < session.expectedTotal || session.progress.done < session.progress.total) return;
    session.announced = true;
    if (session.restored.size) showToast(t('toast.wsRestored', { count: session.restored.size }));
  }, [showToast]);
  useEffect(() => vrcpa?.onMetaPatches?.((batch: MetaPatches) => {
    const session = metaSession.current;
    if (!session || session.id !== batch.scanId) return;
    session.progress = batch.progress;
    for (const patch of batch.patches) {
      session.patches.set(patch.rel, patch);
      if (patch.status === 'ready' && patch.sidecar && (patch.sidecar.hasEdits || patch.sidecar.rating || patch.sidecar.flag !== 'none')) session.restored.add(patch.rel);
    }
    photoStore.set(previous => metaSession.current !== session ? previous : applyMetaPatches(previous, batch.patches, indexPhotosByRel(previous)), { transition: true });
    startTransition(() => {
      setMetaProgress(previous => metaSession.current === session ? batch.progress : previous);
    });
    finishMetadata();
  }), [finishMetadata]);
  const retryMeta = useCallback((rels: string[]) => vrcpa?.retryMeta?.(rels), []);

  /** 打开 VRChat 照片目录前先让用户确认（确认返回 true） */
  const askVrcFolder = useCallback((pick: WorkspacePick) => new Promise<boolean>((resolve) => {
    vrcAnswer.current?.(false);
    vrcAnswer.current = resolve;
    setVrcAsk({ dir: pick.dir, vrcDir: pick.vrcDir ?? pick.dir });
  }), []);

  const answerVrcFolder = useCallback((ok: boolean) => {
    setVrcAsk(null);
    const resolve = vrcAnswer.current;
    vrcAnswer.current = null;
    resolve?.(ok);
  }, []);

  const cancelWorkspaceScan = useCallback(() => {
    const scan = activeScan.current;
    const metadata = metaSession.current;
    metaSession.current = null;
    setMetaProgress(null);
    if (metadata && metadata.id !== scan?.id) void vrcpa?.cancelScan?.(metadata.id).catch(console.error);
    if (!scan) return;
    activeScan.current = null;
    scan.unsubscribe();
    scan.releaseDelivery();
    void vrcpa?.cancelScan?.(scan.id).catch(console.error);
  }, []);

  const stopWorkspaceScan = useCallback(() => {
    cancelWorkspaceScan();
    setWorkspaceLoad((state) => state ? { ...state, status: 'stopped' } : null);
  }, [cancelWorkspaceScan]);

  const runWorkspaceScan = useCallback(async (dir: string, refresh = false) => {
    if (!vrcpa) return;
    cancelWorkspaceScan();
    const scan = { id: crypto.randomUUID(), unsubscribe: () => {}, releaseDelivery: () => {}, removedIds: new Set<string>() };
    activeScan.current = scan;
    metaSession.current = { id: scan.id, patches: new Map(), restored: new Set(), discoveryDone: false, expectedTotal: Infinity,
      announced: false, progress: { done: 0, total: 0, errors: 0 } };
    setMetaProgress(vrcpa.onMetaPatches ? { done: 0, total: 0, errors: 0 } : null);
    const initialIds = new Set(refresh ? photoStore.get().map((p) => p.id) : []);
    const seen = new Set<string>();
    const predictedIds = new Set<string>();
    const delivered = new Set<string>();
    let expectedLoaded = Infinity;
    let loaded = 0;
    let lastScanFeedback = -Infinity;
    let predictionPainting = false;
    const waitingForPrediction: WorkspaceScanProgress[] = [];
    setWorkspaceLoad({ status: 'loading', loaded: 0, skipped: 0, limited: false });
    const receive = (progress: WorkspaceScanProgress) => {
      if (activeScan.current !== scan || progress.requestId !== scan.id) return;
      if (predictionPainting) { waitingForPrediction.push(progress); return; }
      const entries = progress.entries.filter((entry) => {
        if (delivered.has(entry.rel)) return false;
        delivered.add(entry.rel);
        return true;
      });
      const accepted = entries.filter(entry => !scan.removedIds.has(`${dir}|${entry.rel}`));
      const existing = photoStore.get(), byRel = indexPhotosByRel(existing);
      const incoming = accepted.filter(entry => {
        const index = byRel.get(entry.rel), photo = index === undefined ? undefined : existing[index];
        return !photo || photo.fileSize !== entry.size || photo.mtime !== entry.mtime
          || photo.sidecarState !== 'full' && (photo.sidecarState !== 'none') !== entry.hasSidecar;
      }).map(entry => photoFromDiscovery(entry, dir));
      for (const entry of accepted) seen.add(`${dir}|${entry.rel}`);
      loaded += accepted.length;
      if (incoming.length) {
        // Preserve edits, imports and selection made while the scan is in progress.
        photoStore.set((previous) => {
          const found = new Map(incoming.map(p => [p.id, p]));
          let next = previous.map(photo => {
            const actual = found.get(photo.id);
            if (!actual) return photo;
            found.delete(photo.id);
            if (isPhotoDirty(photo)) return photo;
            const changed = photo.fileSize !== actual.fileSize || photo.mtime !== actual.mtime
              || photo.sidecarState !== 'full' && (photo.sidecarState === 'none') !== (actual.sidecarState === 'none');
            return changed ? actual : photo;
          });
          if (found.size) next = [...next, ...found.values()];
          const pending = incoming.flatMap(p => {
            const patch = p.relPath ? metaSession.current?.patches.get(p.relPath) : undefined;
            return patch ? [patch] : [];
          });
          return applyMetaPatches(next, pending, indexPhotosByRel(next));
        });
        selectFromBatch(dir, incoming.map((p) => p.id));
      }
      if (performance.now() - lastScanFeedback >= 100 || progress.discoveryDone) {
        lastScanFeedback = performance.now();
        setWorkspaceLoad({ status: 'loading', loaded, skipped: progress.skipped, limited: progress.limited });
      }
      if (delivered.size >= expectedLoaded) scan.releaseDelivery();
    };
    try {
      let result;
      if (vrcpa.scanStream && vrcpa.onScanProgress) {
        const stopProgress = vrcpa.onScanProgress(receive);
        const stopCache = vrcpa.onCachedEntries?.(batch => {
          if (activeScan.current !== scan || batch.requestId !== scan.id) return;
          const cached: (WorkspaceEntry & { meta: PhotoMetaPatch })[] = batch.entries
            ?? (JSON.parse(batch.patchesJson ?? '[]') as PhotoMetaPatch[]).map(meta => ({
              rel: meta.rel, name: meta.rel.slice(meta.rel.lastIndexOf('/') + 1), size: meta.size, mtime: meta.mtime,
              hasSidecar: meta.sidecar !== null, meta,
            }));
          if (!cached.length) return;
          // Let the existing deferred grid paint predictions before discovery
          // feedback schedules more urgent renders. Real scanning keeps running.
          if (!photoStore.get().length) {
            predictionPainting = true;
            requestAnimationFrame(() => requestAnimationFrame(() => {
              predictionPainting = false;
              for (const progress of waitingForPrediction.splice(0)) receive(progress);
            }));
          }
          const incoming = cached.filter(entry => !scan.removedIds.has(`${dir}|${entry.rel}`));
          const cards = incoming.map(entry => photoFromCached(entry, dir));
          for (const photo of cards) predictedIds.add(photo.id);
          const patches = incoming.map(entry => entry.meta);
          photoStore.set(previous => {
            if (activeScan.current !== scan) return previous;
            if (!previous.length) return cards;
            const have = new Set(previous.map(photo => photo.id));
            const fresh = cards.filter(photo => !have.has(photo.id));
            const next = [...previous, ...fresh];
            const index = indexPhotosByRel(next);
            return applyMetaPatches(next, patches.filter(patch => {
              const photoIndex = index.get(patch.rel), photo = photoIndex === undefined ? undefined : next[photoIndex];
              return have.has(`${dir}|${patch.rel}`) && photo && photo.fileSize === patch.size && photo.mtime === patch.mtime
                && !metaSession.current?.patches.has(patch.rel);
            }), index);
          });
          selectFromBatch(dir, cards.map((p) => p.id));
        });
        scan.unsubscribe = () => { stopProgress(); stopCache?.(); };
        result = await vrcpa.scanStream(scan.id);
      } else {
        // Older desktop bridges can still open a workspace inside the main shell.
        const entries = await vrcpa.scan();
        result = { loaded: entries.length, discovered: entries.length, skipped: 0, limited: false, discoveryDone: true, cancelled: false };
        receive({ ...result, requestId: scan.id, entries });
      }
      if (activeScan.current !== scan) return;
      if (metaSession.current?.id === scan.id) {
        metaSession.current.discoveryDone = !result.cancelled;
        metaSession.current.expectedTotal = result.loaded;
        finishMetadata();
      }
      // invoke() replies and send() batches cross different IPC channels. The
      // reply can arrive first: keep listening until every photo is delivered.
      expectedLoaded = result.loaded;
      if (!result.cancelled && delivered.size < expectedLoaded) {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error(t('lib.loadIncomplete'))), 30000);
          scan.releaseDelivery = () => { window.clearTimeout(timer); resolve(); };
        });
      }
      if (activeScan.current !== scan) return;
      if (!result.cancelled && result.skipped === 0) {
        const checked = new Set([...(result.limited ? [] : initialIds), ...predictedIds]);
        for (const photo of photoStore.get()) {
          if (checked.has(photo.id) && !seen.has(photo.id)) clearAiCache(photo.id);
        }
        photoStore.set((previous) => {
          const next = previous.filter(p => !checked.has(p.id) || seen.has(p.id));
          return next.length === previous.length ? previous : next;
        });
        const fallbackId = seen.values().next().value ?? '';
        if (!fallbackId) clearLastWorkspacePhoto(dir);
        setCurrentPhotoId((previous) => checked.has(previous) && !seen.has(previous) ? fallbackId : previous);
      }
      if (pendingRestore.current?.dir === dir) {
        pendingRestore.current = null;
        if (!result.cancelled && !result.limited && result.skipped === 0) {
          clearLastWorkspacePhoto(dir);
          const fallbackId = photoStore.get()[0]?.id ?? '';
          if (fallbackId) setCurrentPhotoId((previous) => previous || fallbackId);
        }
      }
      setWorkspaceLoad(result.cancelled
        ? { status: 'stopped', loaded, skipped: result.skipped, limited: result.limited }
        : loaded || result.skipped || result.limited ? { status: 'done', loaded, skipped: result.skipped, limited: result.limited } : null);
      if (!result.cancelled) showToast(refresh ? t('toast.refreshed', { count: loaded })
        : t('toast.wsOpened', { count: loaded }));
    } catch (error) {
      if (activeScan.current === scan) {
        console.error(error);
        setWorkspaceLoad({ status: 'error', loaded, skipped: 0, limited: false, error: (error as Error).message });
      }
    } finally {
      scan.releaseDelivery();
      scan.unsubscribe();
      if (activeScan.current === scan) {
        activeScan.current = null;
        if (pendingRestore.current?.dir === dir) pendingRestore.current = null;
      }
    }
  }, [cancelWorkspaceScan, showToast, finishMetadata, selectFromBatch]);

  useEffect(() => () => cancelWorkspaceScan(), [cancelWorkspaceScan]);

  // Keep the finished-scan message until metadata is settled. Errors stay until a retry clears them.
  const metadataSettled = !hasUnsettledMeta
    && !(metaProgress && metaProgress.total > 0 && (metaProgress.done < metaProgress.total || metaProgress.errors > 0));
  useEffect(() => {
    if (workspaceLoad?.status !== 'done' || workspaceLoad.skipped || workspaceLoad.limited || !metadataSettled) return;
    const timer = window.setTimeout(() => setWorkspaceLoad((current) => current === workspaceLoad ? null : current), 1200);
    return () => window.clearTimeout(timer);
  }, [workspaceLoad, metadataSettled]);

  const loadWorkspace = useCallback(
    async (open: () => Promise<WorkspacePick | null>, options?: { auto?: boolean }) => {
      if (!vrcpa || openingWorkspace.current) return;
      openingWorkspace.current = true;
      try {
        if (!(await resolveUnsaved())) return;
        setWsBusy(true);
        setWsError(null);
        const pick = await open();
        if (!pick) return;
        // VRChat 的照片目录：先确认（HeroUI 对话框），确认之前不改动任何文件
        if (pick.vrcDir && !pick.acknowledged && !(await askVrcFolder(pick))) return;
        const dir = await vrcpa.commitWorkspace(pick.dir, !!pick.vrcDir);
        cancelGuideStart();
        stopGuide();
        setManualOpen(false);
        workspaceRef.current = dir;
        cancelWorkspaceScan();
        resetSelection();
        clearAiCache();
        photoStore.set([]);
        metadataEdits.current.clear();
        const savedRel = getLastWorkspacePhoto(dir);
        pendingRestore.current = savedRel ? { dir, targetId: photoIdForRel(dir, savedRel) } : null;
        setCurrentPhotoId('');
        setWorkspace(dir);
        setModuleMode('library');
        setWsReady(true);
        onWorkspaceOpened?.({ dir, auto: Boolean(options?.auto) });
        void runWorkspaceScan(dir);
      } catch (err) {
        console.error(err);
        const message = (err as Error).message;
        setWsError(message);
        if (workspaceRef.current) showToast(t('toast.actionFailed', { err: message }));
      } finally {
        openingWorkspace.current = false;
        setWsBusy(false);
        const st = await vrcpa.getState().catch(() => null);
        if (st) setRecentWs(st.recent);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolveUnsaved, showToast, askVrcFolder, runWorkspaceScan, cancelWorkspaceScan, cancelGuideStart, onWorkspaceOpened]
  );

  // 启动：按设置自动打开上次的工作目录
  useEffect(() => {
    if (!vrcpa) return;
    vrcpa.getState().then((st) => {
      setRecentWs(st.recent);
      if (st.lastWorkspace && getSettings().openLastWorkspace) loadWorkspace(() => vrcpa!.openWorkspace(st.lastWorkspace!), { auto: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshWorkspace = async () => {
    if (!vrcpa || !workspace || activeScan.current) return;
    await runWorkspaceScan(workspace, true);
  };

  /** 合并磁盘上的新照片，保留已加载照片的编辑和元数据。 */
  const addEntriesToGallery = useCallback((root: string, entries: WorkspaceEntry[]) => {
    if (workspaceRef.current !== root || !entries.length) return;
    photoStore.set((prev) => {
      const have = new Set(prev.map((p) => p.relPath));
      const fresh = [];
      for (const entry of entries) {
        if (have.has(entry.rel) || activeScan.current?.removedIds.has(`${root}|${entry.rel}`)) continue;
        have.add(entry.rel);
        fresh.push(photoFromDiscovery(entry, root));
      }
      if (!fresh.length) return prev;
      const early = fresh.flatMap(photo => {
        const patch = photo.relPath ? metaSession.current?.patches.get(photo.relPath) : undefined;
        return patch ? [patch] : [];
      });
      return [...prev, ...applyMetaPatches(fresh, early, indexPhotosByRel(fresh))];
    });
  }, []);

  const addEntries = (result: ImportPathsResult | WorkspaceEntry[]) => {
    if (!workspace || workspaceRef.current !== workspace) return;
    const { entries, added, duplicate, failed } = Array.isArray(result)
      ? { entries: result, added: result.length, duplicate: 0, failed: 0 } : result;
    if (entries.length) {
      const existing = new Set(photoStore.get().map(photo => photo.relPath));
      let last = entries[entries.length - 1];
      for (let i = entries.length - 1; i >= 0; i--) {
        if (!existing.has(entries[i].rel)) { last = entries[i]; break; }
      }
      addEntriesToGallery(workspace, entries);
      pendingRestore.current = null;
      setCurrentPhotoId(photoIdForRel(workspace, last.rel));
    }
    if (!added && duplicate && !failed) showToast(t('toast.importDuplicates', { count: duplicate }));
    else if (added && duplicate && !failed) showToast(t('toast.importWithDuplicates', { added, duplicate }));
    else if (duplicate || failed) showToast(t('toast.importSummary', { added, duplicate, failed }));
    else if (added) showToast(t('toast.imported', { count: added }));
  };

  useEffect(() => {
    const importer = vrcpa?.vrcImport;
    if (!importer || !workspace) return;
    let received = false;
    let disposed = false;
    const offStatus = importer.onStatus(status => {
      if (status.workspace === workspace && workspaceRef.current === workspace) {
        received = true;
        setVrcImportState(status);
      }
    });
    const offEntries = importer.onEntries(batch => {
      if (batch.workspace !== workspace || workspaceRef.current !== workspace || !batch.entries.length) return;
      addEntriesToGallery(workspace, batch.entries);
      selectFromBatch(workspace, batch.entries.map((entry) => photoIdForRel(workspace, entry.rel)));
    });
    void importer.activate(workspace).then(status => {
      if (!disposed && !received && status.workspace === workspace && workspaceRef.current === workspace) setVrcImportState(status);
    }).catch(error => {
      console.error('VRChat import activation failed', error);
      if (!disposed && workspaceRef.current === workspace) {
        setVrcImportState({
          workspace, source: null, enabled: false, frequency: 'manual', progress: null,
          last: { added: 0, skipped: 0, deferred: 0, failed: 1, error: 'io', at: Date.now() },
        });
      }
    });
    return () => { disposed = true; offStatus(); offEntries(); };
  }, [workspace, addEntriesToGallery, selectFromBatch]);

  useEffect(() => {
    const restoreTags = (photos: readonly PhotoItem[]) => {
      const settings = getSettings();
      if (settings.tags.length >= 40) return;
      const known = new Set(settings.tags.map((tag) => tag.id));
      const found: TagDef[] = [];
      for (const photo of photos) {
        for (const id of photo.tags ?? []) {
          if (settings.tags.length + found.length >= 40) break;
          if (known.has(id)) continue;
          const def = photo.tagDefs?.find((tag) => tag.id === id);
          const name = typeof def?.name === 'string' ? def.name.trim().slice(0, 24) : '';
          if (def && name) { found.push({ ...def, name }); known.add(id); }
        }
        if (settings.tags.length + found.length >= 40) break;
      }
      if (found.length) updateSettings({ tags: [...settings.tags, ...found] });
    };
    // Initial/settings changes inspect the catalog; slider ticks inspect only
    // changed photos. Late hydration may supply tagDefs without changing tags.
    const unsubscribe = photoStore.subscribe(({ changedPhotos }) => restoreTags(changedPhotos));
    restoreTags(photoStore.get());
    return unsubscribe;
  }, [photoStore, settings.tags]);

  // 关闭窗口：未保存提醒
  useEffect(() => {
    if (!vrcpa) return;
    return vrcpa.onRequestClose(async () => {
      if (await resolveUnsaved()) await vrcpa!.confirmClose();
      else await vrcpa!.cancelClose();
    });
  }, [resolveUnsaved]);

  const markScanPhotoRemoved = (id: string) => {
    activeScan.current?.removedIds.add(id);
    if (pendingRestore.current?.targetId === id) pendingRestore.current = null;
    if (workspaceRef.current && photoStore.get().length === 0) clearLastWorkspacePhoto(workspaceRef.current);
  };

  return {
    workspace, wsReady, wsBusy, wsError, recentWs, setRecentWs, workspaceLoad, metaProgress, vrcAsk, vrcImportState,
    loadWorkspace, refreshWorkspace, stopWorkspaceScan, markScanPhotoRemoved, retryMeta, addEntries, addEntriesToGallery, answerVrcFolder,
  };
}
