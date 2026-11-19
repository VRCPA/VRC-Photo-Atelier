import { useModels, maskAvailable, modelInstalled } from './ai/optionalModels';
import { MoreFeaturesView } from './components/more/MoreFeaturesView';
import { loadOverlayAssets } from './engine/overlays';
import { OverlayHandles } from './components/OverlayHandles';
import React, { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture,
  BookOpen,
  Columns,
  Download,
  Eye,
  Folder,
  FolderOpen,
  Grid,
  LayoutGrid,
  ImagePlus,
  Redo2,
  Save,
  Send,
  Settings2,
  Sliders,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
  Bot,
} from 'lucide-react';
import { Button, Tabs, toast } from '@heroui/react';
import {
  AiMaskKind,
  TagDef,
  BrushStroke,
  ColorLabel,
  CropSettings,
  DevelopParams,
  LutRef,
  MaskComponent,
  MaskLayer,
  MaskSettingsClip,
  ModuleMode,
  PhotoItem,
  PresetItem,
  SnapshotItem,
  XSplitSettings,
} from './types/editor';
import {
  BUILTIN_PRESETS,
  X_PANEL_RATIOS,
  presetName,
  cloneParams,
  createDefaultParams,
  sanitizeParams,
} from './constants/defaults';
import { WebGLPhotoEngine } from './engine/WebGLEngine';
import { buildLutExport, type LutExportOptions } from './lut/exportLut';
import { deleteLut, ensureLutAssets, getLut, importLutFiles, listLuts, parsePresetParams, saveLutExportFile, serializePresetParams,
  type LutImportSummary } from './lut/lutStore';
import { decodeUserImageFile, loadPhotoSource } from './engine/imageLoader';
import { createPhotoHydrator, currentHistoryId, hydratePhoto, isPhotoDirty, photoFromCached, photoFromDiscovery, rps, savePhotoSidecar, SIDECAR_EXT } from './workspace/workspace';
import { applyMetaPatches, indexPhotosByRel } from './workspace/metaPatches';
import type { MetaPatches, MetaProgress, VrcImportState, WorkspacePick, WorkspaceLoadState, WorkspaceScanProgress } from './workspace/bridge';
import type { PhotoMetaPatch, WorkspaceEntry } from './types/editor';
import { WelcomeScreen } from './components/WelcomeScreen';
import { VrcWorkspaceDialog } from './components/VrcWorkspaceDialog';
import { computeGeometry, outputSize, outputToSource, sourceToOutput } from './engine/geometry';
import { computeAutoTone, computeVrcAuto, neutralWhiteBalance } from './engine/autoTone';
import { getAiMask, isAiCached } from './ai/segmentation';
import { developMaskKinds, loadDevelopMask, PORTRAIT_KINDS } from './ai/developMasks';
import { LeftSidebar, DEFAULT_LEFT_SECTIONS } from './components/LeftSidebar';
import { RightDevelopDock, DEFAULT_RIGHT_SECTIONS } from './components/RightDevelopDock';
import { Filmstrip } from './components/Filmstrip';
import { LibraryView } from './components/LibraryView';
import { LibraryLoadStatus } from './components/LibraryLoadStatus';
import { ExportModal } from './components/ExportModal';
import { LutExportDialog } from './components/LutExportDialog';
import { SettingsModal } from './components/SettingsModal';
import { AmbientBackdrop, IconButton, Tip } from './components/ui';
import type { AiStatus, BrushSettings } from './components/MaskingPanel';
import { LOCALE_TAG, getLocale, t, timeString, useT } from './i18n';
import { ExportSettings, MCP_TERMS_VERSION, TAG_COLORS, createTag, getSettings, updateSettings, useSettings } from './settings/settings';
import { buildExportName, exportScale, fillWatermark, FORMAT_MIME, splitName } from './export/exportUtils';
import { VrcInfoCard } from './components/VrcInfoCard';
import { PhotoContextMenu } from './components/PhotoContextMenu';
import { AgentContext, createAgent, toJpeg } from './mcp/agent';
import type { ShadowbanResult } from './workspace/bridge';
import { parseVrcMeta, readPngTextChunks } from './vrchat/metadata';
import { guideAnchor } from './guide/anchors';
import { activateMoreFeature, registerGuideHost, type GuideHost } from './guide/bridge';
import { GuideRunner } from './guide/GuideRunner';
import { isGuideActive, startGuide, stopGuide } from './guide/store';
import type { SettingsTabKey } from './guide/types';
import { ManualDialog } from './components/guide/ManualDialog';
import { ManualHint } from './components/guide/ManualHint';

type DragMode =
  | null
  | 'linear-p1'
  | 'linear-p2'
  | 'linear-move'
  | 'radial-center'
  | 'radial-rx'
  | 'radial-ry'
  | 'brush'
  | 'brush-line'
  | 'crop-move'
  | 'crop-nw'
  | 'crop-ne'
  | 'crop-sw'
  | 'crop-se'
  | 'crop-n'
  | 'crop-s'
  | 'crop-e'
  | 'crop-w'
  | 'crop-rotate';

const ASPECTS: Record<string, number> = {
  '1:1': 1,
  '4:5': 4 / 5,
  '3:2': 3 / 2,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

/** X 分割预览：分割线与序号（不参与导出） */
const XSeams: React.FC<{ count: number; subtle?: boolean }> = ({ count, subtle }) => (
  <div className={`x-seams ${subtle ? 'is-subtle' : ''}`} aria-hidden>
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="x-seam-panel" style={{ left: `${(i / count) * 100}%`, width: `${100 / count}%` }}>
        <span className="x-seam-num">{i + 1}</span>
      </div>
    ))}
  </div>
);

/** 没有照片时使用的占位（保证各 hook 稳定运行） */
const EMPTY_PHOTO: PhotoItem = {
  metaStatus: 'ready',
  sidecarState: 'none',
  id: '__none__',
  name: '',
  url: '',
  width: 0,
  height: 0,
  meta: { camera: '-', lens: '-', iso: 0, shutter: '-', aperture: '-', focalLength: '-', format: '' },
  rating: 0,
  flag: 'none',
  colorLabel: 'none',
  params: createDefaultParams(),
  history: [{ id: 'none', label: '', timestamp: '', params: createDefaultParams() }],
  historyIndex: 0,
  snapshots: [],
};

function lutPreset(ref: LutRef): PresetItem {
  return { id: ref.id, name: ref.name, category: 'lut', categoryLabel: 'LUT', description: '', params: { lut: ref } };
}

export const App: React.FC = () => {
  const optionalModels = useModels();
  useT(); // 语言切换时重新渲染
  const settings = useSettings();
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [currentPhotoId, setCurrentPhotoId] = useState<string>('');
  const [moduleMode, setModuleMode] = useState<ModuleMode>('library');
  const [leftSections, setLeftSections] = useState(DEFAULT_LEFT_SECTIONS);
  const [rightSections, setRightSections] = useState(DEFAULT_RIGHT_SECTIONS);
  // 工作目录（桌面版）
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [vrcImportState, setVrcImportState] = useState<VrcImportState | null>(null);
  const [wsReady, setWsReady] = useState(!rps);
  const [wsBusy, setWsBusy] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [recentWs, setRecentWs] = useState<string[]>([]);
  const [workspaceLoad, setWorkspaceLoad] = useState<WorkspaceLoadState | null>(null);
  const [metaProgress, setMetaProgress] = useState<MetaProgress | null>(null);
  const metaSession = useRef<{ id: string; patches: Map<string, PhotoMetaPatch>; restored: Set<string>;
    discoveryDone: boolean; expectedTotal: number; announced: boolean; progress: MetaProgress } | null>(null);
  const openingWorkspace = useRef(false);
  const activeScan = useRef<{ id: string; unsubscribe: () => void; releaseDelivery: () => void; removedIds: Set<string> } | null>(null);
  // VRChat 照片目录确认（HeroUI 对话框）：确认之前不会打开该目录
  const [vrcAsk, setVrcAsk] = useState<{ dir: string; vrcDir: string } | null>(null);
  const vrcAnswer = useRef<((ok: boolean) => void) | null>(null);
  const photosRef = useRef<PhotoItem[]>([]);
  photosRef.current = photos;
  const workspaceRef = useRef(workspace); workspaceRef.current = workspace;
  const metadataEdits = useRef(new Map<string, Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>>());
  const [regularPresets, setPresets] = useState<PresetItem[]>(BUILTIN_PRESETS);
  const [lutPresets, setLutPresets] = useState<PresetItem[]>([]);
  const presets = useMemo(() => [...lutPresets, ...regularPresets], [lutPresets, regularPresets]);
  const refreshLutPresets = useCallback(async () => {
    try { setLutPresets((await listLuts()).map(lutPreset)); }
    catch (error) { console.warn('Could not load LUT presets', error); }
  }, []);
  useEffect(() => { void refreshLutPresets(); }, [refreshLutPresets]);

  const [bypassPreview, setBypassPreview] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [showClipping, setShowClipping] = useState(false);
  const [showRegularMaskOverlay, setShowRegularMaskOverlay] = useState(true);
  const [showLightMaskOverlay, setShowLightMaskOverlay] = useState(false);

  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const [activeTool, setActiveTool] = useState<'develop' | 'crop' | 'mask' | 'layers'>('develop');
  const [wbPickerActive, setWbPickerActive] = useState(false);
  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [activeComponentId, setActiveComponentId] = useState<string | null>(null);
  const [brush, setBrush] = useState<BrushSettings>({ radius: 0.05, feather: 60, flow: 70, erase: false, straight: false });
  const [altDown, setAltDown] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const spaceDownRef = useRef(false);
  const [samplingColor, setSamplingColor] = useState(false);
  const [cursorUv, setCursorUv] = useState<{ u: number; v: number } | null>(null);
  const [cursorRgb, setCursorRgb] = useState<{ r: number; g: number; b: number } | null>(null);
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const dragStartRef = useRef<{ u: number; v: number; crop?: CropSettings; comp?: MaskComponent; angle?: number } | null>(null);

  const [minRatingFilter, setMinRatingFilter] = useState(0);
  const [flagFilter, setFlagFilter] = useState<'all' | 'picked' | 'rejected'>('all');
  const [tagFilter, setTagFilter] = useState<string | 'all'>('all');
  const [colorFilter, setColorFilter] = useState<ColorLabel | 'all'>('all');
  const [copiedParams, setCopiedParams] = useState<DevelopParams | null>(null);
  const [maskClip, setMaskClip] = useState<MaskSettingsClip | null>(null);

  const [activeOverlayId, setActiveOverlayId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [lutExportOpen, setLutExportOpen] = useState(false);
  const [exportForX, setExportForX] = useState(false);
  const openExport = (forX: boolean) => {
    setExportForX(forX);
    setExportOpen(true);
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 打开设置时直接跳到的分页（如从 AI 接入指示器打开） */
  const [settingsTab, setSettingsTab] = useState<SettingsTabKey | undefined>(undefined);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualTopicId, setManualTopicId] = useState<string>();
  const manualTrigger = useRef<HTMLButtonElement>(null);
  const guideStartTimer = useRef<number | undefined>(undefined);
  const cancelGuideStart = useCallback(() => {
    window.clearTimeout(guideStartTimer.current);
    guideStartTimer.current = undefined;
  }, []);
  const studioVisible = !rps || (!!workspace && wsReady);
  /** 最近一次 AI（MCP）工具调用：用于顶栏的“AI 操作中”指示 */
  const [aiActivity, setAiActivity] = useState<{ tool: string; at: number } | null>(null);
  const [aiNow, setAiNow] = useState(0);
  /** 右键标记菜单：照片 id 与弹出位置 */
  const [ctxMenu, setCtxMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [lastAutoSave, setLastAutoSave] = useState<string | null>(null);

  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<WebGLPhotoEngine | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const loadedPhotoIdRef = useRef<string | null>(null);
  const [loadedPhotoId, setLoadedPhotoId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const presetInputRef = useRef<HTMLInputElement>(null);

  const [aiStatus, setAiStatus] = useState<Record<string, Partial<Record<AiMaskKind, AiStatus>>>>({});
  const [aiTick, setAiTick] = useState(0);
  const [viewportSize, setViewportSize] = useState({ w: 1000, h: 700 });
  const [workSize, setWorkSize] = useState({ w: 0, h: 0 });

  const [histogramData, setHistogramData] = useState(() => ({
    r: new Uint32Array(256),
    g: new Uint32Array(256),
    b: new Uint32Array(256),
    lum: new Uint32Array(256),
    highlightClipped: false,
    shadowClipped: false,
  }));

  const currentPhoto = photos.find((p) => p.id === currentPhotoId) || photos[0] || EMPTY_PHOTO;
  const hasPhoto = currentPhoto !== EMPTY_PHOTO;
  const params = currentPhoto.params;
  const missingLut = params.lut && !getLut(params.lut.id) ? params.lut : null;
  const cropMode = activeTool === 'crop';

  const lastToast = useRef<string | null>(null);
  const showToast = useCallback((msg: string, opts?: Parameters<typeof toast>[1]) => {
    // 同类提示只保留最新一条（例如连续按星级键）
    if (lastToast.current) toast.close(lastToast.current);
    lastToast.current = toast(msg, { timeout: 2800, ...opts });
  }, []);

  const hydrator = useRef<ReturnType<typeof createPhotoHydrator> | null>(null);
  const [hydrationError, setHydrationError] = useState<{ id: string; message: string } | null>(null);
  if (!hydrator.current) hydrator.current = createPhotoHydrator({
    getPhoto: id => photosRef.current.find(photo => photo.id === id),
    readSidecar: rel => {
      if (!rps?.readSidecar) return Promise.reject(new Error('Sidecar reader is unavailable'));
      return rps.readSidecar(rel);
    },
    commit: (id, sidecar) => {
      const photo = photosRef.current.find(p => p.id === id);
      if (!photo) throw new Error('Photo is no longer in this workspace');
      const hydrated = hydratePhoto(photo, sidecar, metadataEdits.current.get(id));
      photosRef.current = photosRef.current.map(p => p.id === id ? hydrated : p);
      setPhotos(previous => previous.map(p => p.id !== id || p.sidecarState === 'full' ? p : p === photo ? hydrated : hydratePhoto(p, sidecar, metadataEdits.current.get(id))));
      return hydrated;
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
      if (cancelled) return;
      idle = window.requestIdleCallback(() => {
        const index = photosRef.current.findIndex(photo => photo.id === currentPhoto.id);
        for (const neighbor of [photosRef.current[index - 1], photosRef.current[index + 1]]) {
          if (neighbor) void hydrator.current!.ensureHydrated(neighbor.id, true).catch(() => {});
        }
      });
    }).catch(() => {});
    return () => { cancelled = true; if (idle !== undefined) window.cancelIdleCallback(idle); };
  }, [currentPhoto.id, hasPhoto, ensureHydrated]);

  const finishMetadata = useCallback(() => {
    const session = metaSession.current;
    if (!session || session.announced || !session.discoveryDone || session.progress.total < session.expectedTotal ||
        session.patches.size < session.expectedTotal || session.progress.done < session.progress.total) return;
    session.announced = true;
    if (session.restored.size) showToast(t('toast.wsRestored', { count: session.restored.size }));
  }, [showToast]);
  useEffect(() => rps?.onMetaPatches?.((batch: MetaPatches) => {
    const session = metaSession.current;
    if (!session || session.id !== batch.scanId) return;
    session.progress = batch.progress;
    for (const patch of batch.patches) {
      session.patches.set(patch.rel, patch);
      if (patch.status === 'ready' && patch.sidecar && (patch.sidecar.hasEdits || patch.sidecar.rating || patch.sidecar.flag !== 'none')) session.restored.add(patch.rel);
    }
    startTransition(() => {
      setPhotos(previous => metaSession.current !== session ? previous : applyMetaPatches(previous, batch.patches, indexPhotosByRel(previous)));
      setMetaProgress(previous => metaSession.current === session ? batch.progress : previous);
    });
    finishMetadata();
  }), [finishMetadata]);
  const retryMeta = useCallback((rels: string[]) => rps?.retryMeta?.(rels), []);

  const ensureEngine = useCallback((): WebGLPhotoEngine | null => {
    const canvas = glCanvasRef.current;
    if (!canvas) return null;
    if (!engineRef.current || engineRef.current.getCanvas() !== canvas) {
      try {
        engineRef.current?.dispose();
        engineRef.current = new WebGLPhotoEngine(canvas);
        loadedPhotoIdRef.current = null;
      } catch (err) {
        console.error('WebGL init error:', err);
        showToast(String((err as Error).message));
        return null;
      }
    }
    return engineRef.current;
  }, [showToast]);

  // The develop canvas is unmounted in other modules. Release its GPU resources
  // and invalidate asynchronous image/AI jobs before creating the next engine.
  useLayoutEffect(() => {
    if (moduleMode !== 'develop' || !hasPhoto) return;
    return () => {
      const previousPhotoId = loadedPhotoIdRef.current;
      engineRef.current?.dispose();
      engineRef.current = null;
      loadedPhotoIdRef.current = null;
      loadedImageRef.current = null;
      setLoadedPhotoId(null);
      // Canceled jobs must not leave a permanent "loading" status on re-entry.
      setAiStatus(previous => {
        if (!previousPhotoId || !(previousPhotoId in previous)) return previous;
        const next = { ...previous };
        delete next[previousPhotoId];
        return next;
      });
    };
  }, [moduleMode, hasPhoto]);

  useEffect(() => {
    if (moduleMode === 'develop') return;
    setBypassPreview(false);
    setAltDown(false);
    setSpaceDown(false);
    spaceDownRef.current = false;
    setIsPanning(false);
    setDragMode(null);
    setDraggingSplit(false);
    setCtxMenu(null);
    setExportOpen(false);
  }, [moduleMode]);

  /* ------------------------------ 画布尺寸 ------------------------------ */

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setViewportSize({ w: Math.max(100, r.width - 40), h: Math.max(100, r.height - 40) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [moduleMode]);

  const outDims = useMemo(() => {
    if (!workSize.w) return { w: 1200, h: 800 };
    return outputSize(workSize.w, workSize.h, params.crop, cropMode);
  }, [workSize, params.crop, cropMode]);

  const cropDims = useMemo(() => {
    if (!workSize.w) return outDims;
    return outputSize(workSize.w, workSize.h, params.crop, false);
  }, [workSize, params.crop, outDims]);

  const fit = Math.min(viewportSize.w / outDims.w, viewportSize.h / outDims.h);
  const cssW = Math.max(1, Math.round(outDims.w * fit));
  const cssH = Math.max(1, Math.round(outDims.h * fit));
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  /** 1:1（100%）时的缩放倍数 */
  const zoom100 = Math.max(1, outDims.w / (cssW * dpr));
  const maxZoom = Math.max(8, zoom100 * 4);

  /* ------------------------------ 载入图像 ------------------------------ */

  useEffect(() => {
    if (!hasPhoto || moduleMode !== 'develop' || currentPhoto.sidecarState === 'summary') return;
    let cancelled = false;
    loadPhotoSource(currentPhoto.url, currentPhoto.name)
      .then((img) => {
        if (cancelled) return;
        const engine = ensureEngine();
        if (!engine) return;
        if (loadedPhotoIdRef.current !== currentPhoto.id || loadedImageRef.current !== img) {
          engine.setImage(img);
          loadedImageRef.current = img;
          loadedPhotoIdRef.current = currentPhoto.id;
        }
        ensureLutAssets(photosRef.current.find(photo => photo.id === currentPhoto.id)?.params ?? currentPhoto.params, engine);
        const ws = engine.getWorkSize();
        setWorkSize(ws);
        setLoadedPhotoId(currentPhoto.id);
        setAiTick((t) => t + 1);
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === currentPhoto.id
              ? { ...p, width: img.naturalWidth || img.width || p.width, height: img.naturalHeight || img.height || p.height }
              : p
          )
        );
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load image:', err);
        showToast(t('toast.openFailed', { name: currentPhoto.name, err: (err as Error)?.message || t('toast.openFailedHint') }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPhoto.id, currentPhoto.url, currentPhoto.sidecarState, moduleMode, ensureEngine]);

  /* ------------------------------ AI 调度 ------------------------------ */

  const requestAi = useCallback(
    (kind: AiMaskKind) => {
      const engine = engineRef.current;
      const photoId = loadedPhotoIdRef.current;
      if (!engine || !photoId) return;
      setAiStatus((prev) => {
        const cur = prev[photoId]?.[kind];
        if (cur === 'loading') return prev;
        return { ...prev, [photoId]: { ...prev[photoId], [kind]: 'loading' } };
      });
      const src = engine.getSourceCanvas();
      const isPeople = !['subject', 'background', 'sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground'].includes(kind);
      if (isPeople) showToast(t('toast.aiPeople'));
      else if (kind === 'subject' || kind === 'background') showToast(t('toast.aiSubject'));
      else showToast(t('toast.aiScene'));
      loadDevelopMask(photoId, src, kind)
        .then(({ raw, faces }) => {
          if (loadedPhotoIdRef.current !== photoId || engineRef.current !== engine || !maskAvailable(kind)) return;
          if (raw) engine.setAiMask(kind, raw);
          if (faces) engine.setFaces(faces);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], [kind]: raw ? 'ready' : 'empty' } }));
          setAiTick((t) => t + 1);
        })
        .catch((err) => {
          if (loadedPhotoIdRef.current !== photoId || engineRef.current !== engine) return;
          console.error('AI mask failed', kind, err);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], [kind]: 'error' } }));
          showToast(t('toast.aiFailed', { err: (err as Error).message }));
        });
    },
    [showToast]
  );

  const installedModelKey = optionalModels.filter(m => m.installed).map(m => m.id).join(',');
  useEffect(() => {
    // Recompute existing photo masks when an optional enhancement becomes available.
    setAiStatus({});
    const engine = engineRef.current;
    for (const kind of ['subject', 'background', 'sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground', 'person', 'hair', 'clothes', 'eyebrows', 'lips', ...PORTRAIT_KINDS]) engine?.setAiMask(kind as AiMaskKind, null);
    setAiTick(t => t + 1);
  }, [installedModelKey]);

  const neededAi = useMemo(() => developMaskKinds(params).sort().join(','), [params, optionalModels]);

  useEffect(() => {
    const engine = engineRef.current;
    const photoId = loadedPhotoIdRef.current;
    if (moduleMode !== 'develop' || !engine || !photoId || photoId !== currentPhoto.id || !neededAi) return;
    const st = aiStatus[photoId] ?? {};
    neededAi.split(',').forEach((kind) => {
      const k = kind as AiMaskKind;
      if (engine.hasAiMask(k)) return;
      const s = st[k];
      if (s === 'loading' || s === 'empty' || s === 'error') return;
      requestAi(k);
    });
    // 注：切换照片后引擎 AI 纹理被清空，上面的循环会从缓存重新灌入（瞬间完成）
  }, [neededAi, loadedPhotoId, currentPhoto.id, aiStatus, requestAi, moduleMode]);

  /* ------------------------------ 渲染 ------------------------------ */

  const activeMask = params.masks.find((m) => m.id === activeMaskId) ?? null;
  const isLightMask = activeMask?.effect === 'holyLight';
  const showMaskOverlay = isLightMask ? showLightMaskOverlay : showRegularMaskOverlay;
  const toggleMaskOverlay = useCallback(() => {
    const setOverlay = isLightMask ? setShowLightMaskOverlay : setShowRegularMaskOverlay;
    setOverlay((visible) => !visible);
  }, [isLightMask]);

  const renderOpts = useMemo(
    () => ({
      bypass: bypassPreview,
      splitPos: splitCompare && !cropMode ? splitPos : -1,
      showClipping,
      showMaskOverlay: activeTool === 'mask' && showMaskOverlay,
      activeMaskId,
      ignoreCrop: cropMode,
    }),
    [bypassPreview, splitCompare, splitPos, showClipping, showMaskOverlay, activeTool, activeMaskId, cropMode]
  );

  const histRaf = useRef(0);
  const histTimer = useRef(0);
  const computeView = useCallback(() => {
    const canvas = glCanvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return undefined;
    const c = canvas.getBoundingClientRect();
    const s0 = stage.getBoundingClientRect();
    if (s0.width < 1 || s0.height < 1) return undefined;
    const d = window.devicePixelRatio || 1;
    return {
      x: (c.left - s0.left) / s0.width,
      y: (c.top - s0.top) / s0.height,
      w: c.width / s0.width,
      h: c.height / s0.height,
      canvasW: Math.round(c.width * d),
      canvasH: Math.round(c.height * d),
    };
  }, []);

  // 视口渲染：参数、缩放、平移、窗口尺寸任一变化都重新渲染可见区域
  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (!engine || loadedPhotoId !== currentPhoto.id || moduleMode !== 'develop') return;
    try {
      ensureLutAssets(params, engine);
      engine.render(params, { ...renderOpts, view: computeView() });
    } catch (e) {
      console.error(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, renderOpts, loadedPhotoId, aiTick, moduleMode, zoom, pan, cssW, cssH, viewportSize, lutPresets]);

  // 直方图：节流（拖动滑块时不必每帧计算）
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || loadedPhotoId !== currentPhoto.id || moduleMode !== 'develop') return;
    window.clearTimeout(histTimer.current);
    cancelAnimationFrame(histRaf.current);
    histTimer.current = window.setTimeout(() => {
      histRaf.current = requestAnimationFrame(() => {
        if (engineRef.current) setHistogramData(engineRef.current.computeHistogram());
      });
    }, 60);
    return () => {
      window.clearTimeout(histTimer.current);
      cancelAnimationFrame(histRaf.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, renderOpts, loadedPhotoId, aiTick, moduleMode]);

  /* ------------------------------ 参数 / 历史 ------------------------------ */

  const handleUpdateParams = useCallback(
    (patch: Partial<DevelopParams> | ((params: DevelopParams) => Partial<DevelopParams> | null)) => {
      if (currentPhoto.sidecarState === 'summary') return;
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== currentPhoto.id) return p;
          const next = typeof patch === 'function' ? patch(p.params) : patch;
          return next ? { ...p, params: { ...p.params, ...next }, pendingEdit: true } : p;
        })
      );
    },
    [currentPhoto.id, currentPhoto.sidecarState]
  );

  const handleCommitHistory = useCallback(
    (label: string, explicitParams?: DevelopParams) => {
      if (currentPhoto.sidecarState === 'summary') return;
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== currentPhoto.id) return p;
          const valid = explicitParams && typeof explicitParams === 'object' && 'toneCurve' in explicitParams ? explicitParams : undefined;
          const live = valid ?? p.params;
          const snapshotParams = cloneParams(live);
          const truncated = p.history.slice(0, p.historyIndex + 1);
          const nowStr = timeString();
          const nextHistory = [
            ...truncated,
            { id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, label, timestamp: nowStr, params: snapshotParams },
          ].slice(-200);
          // 当前参数保持原对象引用（避免引擎重新合成所有蒙版）
          return { ...p, params: live, history: nextHistory, historyIndex: nextHistory.length - 1, pendingEdit: false };
        })
      );
    },
    [currentPhoto.id, currentPhoto.sidecarState]
  );

  const handleJumpHistory = useCallback(
    (targetIdx: number) => {
      if (currentPhoto.sidecarState === 'summary') return;
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== currentPhoto.id) return p;
          const clamped = Math.max(0, Math.min(p.history.length - 1, targetIdx));
          return { ...p, historyIndex: clamped, params: cloneParams(p.history[clamped].params), pendingEdit: false };
        })
      );
    },
    [currentPhoto.id, currentPhoto.sidecarState]
  );

  const handleUndo = useCallback(() => {
    if (currentPhoto.historyIndex > 0) {
      handleJumpHistory(currentPhoto.historyIndex - 1);
      showToast(t('toast.undo', { label: currentPhoto.history[currentPhoto.historyIndex].label }));
    }
  }, [currentPhoto, handleJumpHistory, showToast]);

  const handleRedo = useCallback(() => {
    if (currentPhoto.historyIndex < currentPhoto.history.length - 1) {
      handleJumpHistory(currentPhoto.historyIndex + 1);
      showToast(t('toast.redo', { label: currentPhoto.history[currentPhoto.historyIndex + 1].label }));
    }
  }, [currentPhoto, handleJumpHistory, showToast]);

  const handleResetAll = useCallback(() => {
    const fresh = createDefaultParams();
    handleUpdateParams(fresh);
    handleCommitHistory(t('hist.resetAll'), fresh);
    showToast(t('toast.resetAll'));
  }, [handleUpdateParams, handleCommitHistory, showToast]);

  const handleApplyPreset = (preset: PresetItem, notify = true) => {
    const merged = sanitizeParams({
      ...createDefaultParams(),
      ...cloneParams(preset.params),
      crop: cloneParams(params.crop),
      masks: params.masks,
      overlays: params.overlays,
      activePresetId: preset.id,
      presetIntensity: params.presetIntensity,
    });
    merged.masks = params.masks;
    try { ensureLutAssets(merged, engineRef.current); }
    catch (error) { console.warn('Could not upload preset LUT', error); }
    handleUpdateParams(merged);
    handleCommitHistory(t('hist.preset', { name: presetName(preset) }), merged);
    if (notify) showToast(t('toast.presetApplied', { name: presetName(preset) }));
  };

  const onImportLutFiles = async (files: File[], opts: { apply: boolean }): Promise<LutImportSummary> => {
    const photoId = hasPhoto ? currentPhoto.id : null;
    const result = await importLutFiles(files);
    await refreshLutPresets();
    const { imported, duplicates, failed } = result;
    const count = imported.length + duplicates.length;
    const latest = agentCtxRef.current;
    if (opts.apply && count === 1 && photoId === latest.currentPhoto.id && latest.currentPhoto.sidecarState !== 'summary') {
      applyPresetRef.current(lutPreset(imported[0] ?? duplicates[0]), false);
    }
    if (files.length === 1 && failed.length === 1) {
      const { code, line, expected, got } = failed[0];
      showToast(t(`lut.err.${code}`, { line: line ?? '', expected: expected ?? '', got: got ?? '' }));
    } else if (files.length === 1 && imported.length === 1) {
      showToast(t('toast.lutImported', { name: imported[0].name }));
    } else if (files.length === 1 && duplicates.length === 1) {
      showToast(t('toast.lutDuplicate', { name: duplicates[0].name }));
    } else if (files.length) {
      showToast(t('toast.lutImportSummary', { ok: count, fail: failed.length }));
    }
    return result;
  };
  const applyPresetRef = useRef(handleApplyPreset);
  applyPresetRef.current = handleApplyPreset;

  const onDeleteLutPreset = (id: string) => {
    const ref = lutPresets.find(preset => preset.id === id);
    if (!ref) return;
    void deleteLut(id).then(async () => {
      await refreshLutPresets();
      showToast(t('toast.lutDeleted', { name: ref.name }));
    }).catch(error => showToast(t('toast.deleteFailed', { err: (error as Error).message })));
  };

  const handleSaveCustomPreset = (name: string) => {
    const p = cloneParams(params);
    const custom: PresetItem = {
      id: `custom-${Date.now()}`,
      name,
      category: 'custom',
      categoryLabel: t('preset.user'),
      badge: 'USER',
      description: t('preset.userDesc'),
      params: { ...p, masks: [], overlays: [], crop: createDefaultParams().crop },
    };
    setPresets((prev) => [custom, ...prev]);
    showToast(t('toast.presetSaved', { name }));
  };

  const handleAutoTone = async () => {
    const engine = engineRef.current;
    const photoId = loadedPhotoIdRef.current;
    if (!engine || !photoId) return;
    const sign = (v: number | undefined) => `${(v ?? 0) > 0 ? '+' : ''}${v ?? 0}`;

    if (getSettings().autoStyle === 'standard') {
      const auto = computeAutoTone(engine.getSourceCanvas());
      handleUpdateParams(auto);
      handleCommitHistory(t('hist.autoTone'));
      showToast(t('toast.autoTone', { exp: sign(auto.exposure), hi: String(auto.highlights), sh: sign(auto.shadows) }));
      return;
    }

    // VRChat：先取 AI 主体（Avatar）蒙版用于测光；失败时退回整幅测光
    const src = engine.getSourceCanvas();
    let subject = null;
    try {
      if (!modelInstalled('subject')) throw new Error('Optional subject model unavailable; using whole-image metering');
      if (!isAiCached(photoId, 'subject')) showToast(t('toast.aiSubject'));
      subject = await getAiMask(photoId, src, 'subject');
      if (subject && engineRef.current === engine && !engine.hasAiMask('subject')) {
        engine.setAiMask('subject', subject);
        setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], subject: 'ready' } }));
      }
    } catch (err) {
      console.warn('auto: subject mask unavailable', err);
    }
    if (loadedPhotoIdRef.current !== photoId) return;
    const { params: auto, night } = computeVrcAuto(src, subject);
    handleUpdateParams(auto);
    handleCommitHistory(t('hist.autoVrc'));
    showToast(
      t(night ? 'toast.autoVrcNight' : 'toast.autoVrc', { exp: sign(auto.exposure), hi: String(auto.highlights), sh: sign(auto.shadows) })
    );
  };

  const handleAiPortraitOneClick = () => {
    const next: DevelopParams = {
      ...params,
      highlights: Math.min(params.highlights, -18),
      shadows: Math.max(params.shadows, 18),
      skinSmooth: 55,
      skinUnify: 40,
      skinWhiten: 30,
      skinRuddy: 8,
      faceSlim: 18,
      eyeBrighten: 40,
      teethWhiten: 40,
      hsl: { ...params.hsl, orange: { hue: 3, sat: -10, lum: 14 }, red: { hue: 2, sat: -4, lum: 6 } },
    };
    handleUpdateParams(next);
    handleCommitHistory(t('hist.aiPortrait'), next);
    showToast(t('toast.aiPortrait'));
  };

  const handleCopySettings = useCallback(() => {
    setCopiedParams(cloneParams(params));
    showToast(t('toast.copied'));
  }, [params, showToast]);

  const handlePasteSettings = useCallback(() => {
    if (!copiedParams) return;
    const next = { ...cloneParams(copiedParams), crop: cloneParams(params.crop) };
    handleUpdateParams(next);
    handleCommitHistory(t('hist.paste'), next);
    showToast(t('toast.pasted'));
  }, [copiedParams, params.crop, handleUpdateParams, handleCommitHistory, showToast]);

  const updatePhotoMeta = useCallback(
    (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>) => {
      metadataEdits.current.set(id, { ...metadataEdits.current.get(id), ...patch });
      setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch, metaDirty: true } : p)));
    },
    []
  );

  /** 给照片加上 / 去掉一个自定义标签 */
  const togglePhotoTag = useCallback(
    async (id: string, tagId: string) => {
      if (!await ensureHydrated(id).catch(() => null)) return;
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p;
          const list = p.tags ?? [];
          return { ...p, tags: list.includes(tagId) ? list.filter((x) => x !== tagId) : [...list, tagId], metaDirty: true };
        })
      );
    },
    [ensureHydrated]
  );

  /** 新建标签（同名复用已有的），返回标签 id */
  const createPhotoTag = useCallback((name: string) => {
    const s = getSettings();
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) return null;
    const existing = s.tags.find((x) => x.name === trimmed);
    if (existing) return existing.id;
    const tag = createTag(trimmed, TAG_COLORS[s.tags.length % TAG_COLORS.length]);
    updateSettings({ tags: [...s.tags, tag] });
    return tag.id;
  }, []);

  // 打开工作目录时，若设置里没有某个标签（换电脑 / 重置过设置），用保存文件里的定义恢复
  useEffect(() => {
    const known = new Set(settings.tags.map((x) => x.id));
    const found: TagDef[] = [];
    photos.forEach((p) => {
      (p.tags ?? []).forEach((id) => {
        if (known.has(id) || found.some((x) => x.id === id)) return;
        const def = (p.tagDefs ?? []).find((x) => x.id === id);
        if (def) found.push(def);
      });
    });
    if (found.length) {
      const s = getSettings();
      updateSettings({ tags: [...s.tags, ...found.filter((f) => !s.tags.some((x) => x.id === f.id))] });
    }
  }, [photos, settings.tags]);

  /** 删除标签：同时清掉照片上的标记与对应的定义 */
  const deleteTag = useCallback(async (id: string) => {
    for (const photo of photosRef.current) {
      if (photo.sidecarState === 'summary') await ensureHydrated(photo.id).catch(() => {});
    }
    const s = getSettings();
    updateSettings({ tags: s.tags.filter((x) => x.id !== id) });
    setPhotos((prev) =>
      prev.map((p) =>
        p.tags?.includes(id)
          ? { ...p, tags: p.tags.filter((x) => x !== id), tagDefs: (p.tagDefs ?? []).filter((x) => x.id !== id), metaDirty: true }
          : p
      )
    );
  }, [ensureHydrated]);

  /* ------------------------------ AI 接入（MCP） ------------------------------ */

  const agentCtx: AgentContext = {
    workspace,
    photos,
    currentPhoto,
    hasPhoto,
    params,
    moduleMode,
    presets,
    tags: settings.tags,
    aiStatus: aiStatus[currentPhoto.id] ?? {},
    engine: engineRef.current,
    loadedPhotoId,
    selectPhoto: (id) => {
      setCurrentPhotoId(id);
      setActiveMaskId(null);
      setActiveComponentId(null);
    },
    setModuleMode,
    commit: (label, next) => handleCommitHistory(label, next),
    undo: handleUndo,
    redo: handleRedo,
    applyPreset: handleApplyPreset,
    autoTone: handleAutoTone,
    save: (ids) => savePhotos(ids, true),
    ensureHydrated,
    updateMeta: updatePhotoMeta,
    createTag: createPhotoTag,
  };
  const agentCtxRef = useRef(agentCtx);
  agentCtxRef.current = agentCtx;

  useEffect(() => {
    if (!rps?.onMcpCall) return;
    const agent = createAgent(
      () => {
        const context = agentCtxRef.current;
        if (context.loadedPhotoId === context.currentPhoto.id) ensureLutAssets(context.params, context.engine);
        return context;
      },
      (tool) => setAiActivity({ tool, at: Date.now() })
    );
    return rps.onMcpCall(agent);
  }, []);

  // 指示器：最后一次调用后 8 秒内显示“AI 操作中”
  useEffect(() => {
    if (!aiActivity) return;
    setAiNow(Date.now());
    const id = window.setInterval(() => setAiNow(Date.now()), 1000);
    const stop = window.setTimeout(() => window.clearInterval(id), 9000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, [aiActivity]);
  const aiBusy = !!aiActivity && aiNow - aiActivity.at < 8000;

  /* ------------------------------ Shadowban 检测 ------------------------------ */

  const sbOn = !!rps?.shadowbanCheck && settings.shadowban.enabled && settings.mcp.consentVersion >= MCP_TERMS_VERSION;
  /** 每张照片的检测结果（本次运行内缓存；打开照片时自动检测一次，之后只在点击“重新检测”时更新） */
  const [sbState, setSbState] = useState<
    Record<string, { status: 'loading' } | { status: 'done'; result: ShadowbanResult } | { status: 'error'; error: string; message?: string }>
  >({});
  const sbRunning = useRef(new Set<string>());

  const runShadowban = useCallback(async (photoId: string) => {
    const engine = engineRef.current;
    if (!rps?.shadowbanCheck || !engine || loadedPhotoIdRef.current !== photoId || sbRunning.current.has(photoId)) return;
    sbRunning.current.add(photoId);
    setSbState((s) => ({ ...s, [photoId]: { status: 'loading' } }));
    try {
      // 检测调整后的效果（也就是要发到 X 上的样子）
      const currentParams = agentCtxRef.current.params;
      ensureLutAssets(currentParams, engine);
      const image = toJpeg(engine.renderPreview(currentParams, 1024), 0.85);
      const r = await rps.shadowbanCheck(image, getLocale());
      setSbState((s) => ({ ...s, [photoId]: r.ok ? { status: 'done', result: r.result } : { status: 'error', error: r.error, message: r.message } }));
    } catch (e) {
      setSbState((s) => ({ ...s, [photoId]: { status: 'error', error: 'unknown', message: String((e as Error)?.message ?? e) } }));
    } finally {
      sbRunning.current.delete(photoId);
    }
  }, []);

  // 打开照片时自动检测一次（等预览稳定一下再截图，切换太快就不检测）
  useEffect(() => {
    if (!sbOn || moduleMode !== 'develop' || !hasPhoto || loadedPhotoId !== currentPhoto.id || sbState[currentPhoto.id]) return;
    const id = currentPhoto.id;
    const timer = window.setTimeout(() => runShadowban(id), 900);
    return () => window.clearTimeout(timer);
  }, [sbOn, moduleMode, hasPhoto, loadedPhotoId, currentPhoto.id, sbState, runShadowban]);

  /** 删除照片：图片与它的 .rps 保存文件一起移到回收站；成功后从列表里移除 */
  const deletePhoto = useCallback(
    async (id: string) => {
      const photo = photos.find((p) => p.id === id);
      if (!photo) return false;
      if (!rps?.deletePhoto || !photo.relPath) {
        showToast(t('toast.deleteUnavailable'));
        return false;
      }
      const r = await rps.deletePhoto(photo.relPath);
      if (!r.ok) {
        showToast(t('toast.deleteFailed', { err: r.error ?? '' }));
        return false;
      }
      activeScan.current?.removedIds.add(id);
      const idx = photos.findIndex((p) => p.id === id);
      const next = photos[idx + 1] ?? photos[idx - 1] ?? null;
      setPhotos((prev) => prev.filter((p) => p.id !== id));
      if (currentPhotoId === id) {
        setCurrentPhotoId(next ? next.id : '');
        setActiveMaskId(null);
        setActiveComponentId(null);
      }
      setSbState((s) => {
        if (!(id in s)) return s;
        const n = { ...s };
        delete n[id];
        return n;
      });
      showToast(t('toast.deleted', { name: photo.name }));
      return true;
    },
    [photos, currentPhotoId, showToast]
  );

  // 开发调试钩子（仅 dev 模式）

  useEffect(() => {
    (window as any).__rps = {
      update: handleUpdateParams,
      commit: handleCommitHistory,
      params,
      engine: engineRef.current,
      aiStatus,
      selectPhoto: setCurrentPhotoId,
      ensureHydrated,
      savePhotos: (ids: string[]) => savePhotos(ids, true),
      updatePhotoMeta,
      openWorkspace: (dir: string) => loadWorkspace(() => rps!.openWorkspace(dir)),
      photos: photos.map((p) => p.id),
      photoList: photos.map((p) => ({ id: p.id, rel: p.relPath, name: p.name, dirty: isPhotoDirty(p), rating: p.rating, flag: p.flag, tags: p.tags ?? [],
        steps: p.history.length, snapshots: p.snapshots.length, metaStatus: p.metaStatus, sidecarState: p.sidecarState, vrc: p.vrc })),
      workspace,
      setMode: setModuleMode,
      setTool: setActiveTool,
      exportImage: handleExportCurrentImage,
      applyXSplit: handleApplyXSplit,
      exportX: handleExportForX,
      autoTone: handleAutoTone,
      applyPreset: (id: string) => {
        const preset = presets.find((x) => x.id === id);
        if (preset) handleApplyPreset(preset);
        return !!preset;
      },
      presetIds: presets.map((x) => x.id),
      settings: () => getSettings(),
      updateSettings: (patch: Parameters<typeof updateSettings>[0]) => updateSettings(patch),
      setParams: (raw: unknown) => {
        const next = sanitizeParams(raw);
        handleUpdateParams(next);
        handleCommitHistory('test', next);
      },
      renderFull: () => engineRef.current?.renderFull(params),
      select: (m: string | null, c: string | null) => {
        setActiveMaskId(m);
        setActiveComponentId(c);
      },
    };
    (window as any).__rpsBench = { version: 1, state: { total: photos.length,
      done: photos.filter(photo => photo.metaStatus !== 'pending').length,
      errors: photos.filter(photo => photo.metaStatus === 'error').length } };
  });

  /* ------------------------------ 裁剪 ------------------------------ */

  const orientedAspect = useMemo(() => {
    if (!workSize.w) return 1.5;
    const g = computeGeometry(workSize.w, workSize.h, params.crop);
    return g.orientedW / g.orientedH;
  }, [workSize, params.crop]);

  const handleApplyAspect = (ratio: CropSettings['aspectRatio']) => {
    const c = params.crop;
    if (ratio === 'free') {
      handleUpdateParams({ crop: { ...c, aspectRatio: 'free' } });
      return;
    }
    let target = ratio === 'original' ? orientedAspect : ASPECTS[ratio];
    if (ratio !== 'original' && orientedAspect < 1 && target > 1) target = 1 / target;
    // 在定向 UV 中：w/h (uv) = target / orientedAspect
    const r = target / orientedAspect;
    let w = 1;
    let h = 1;
    if (r > 1) h = 1 / r;
    else w = r;
    const keepSplit = c.aspectRatio === 'x' && c.xSplit?.ratio === 'auto';
    const next = { ...c, aspectRatio: keepSplit ? ('x' as const) : ratio, x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    handleUpdateParams({ crop: next });
    handleCommitHistory(t('hist.aspect', { ratio: ratio === 'original' ? t('crop.original') : ratio }), { ...params, crop: next });
  };

  /** X 分割：按 张数 × 单张比例 锁定裁剪框，尽量保持原裁剪中心 */
  const handleApplyXSplit = (xs: XSplitSettings | null) => {
    const c = params.crop;
    if (!xs) {
      const next = { ...c, aspectRatio: 'free' as const };
      handleUpdateParams({ crop: next });
      handleCommitHistory(t('hist.xSplitOff'), { ...params, crop: next });
      return;
    }
    if (xs.ratio === 'auto') {
      // 保持高度，只按宽度等分。从固定比例切换过来时恢复完整画面（固定比例会把裁剪框压扁）
      const fromFixed = c.aspectRatio === 'x' && c.xSplit && c.xSplit.ratio !== 'auto';
      const rect = fromFixed ? { x: 0, y: 0, w: 1, h: 1 } : { x: c.x, y: c.y, w: c.w, h: c.h };
      const next = { ...c, ...rect, aspectRatio: 'x' as const, xSplit: xs };
      handleUpdateParams({ crop: next });
      handleCommitHistory(t('hist.xSplit', { n: xs.count }), { ...params, crop: next });
      return;
    }
    const target = xs.count * X_PANEL_RATIOS[xs.ratio];
    const r = target / orientedAspect;
    let w = 1;
    let h = 1;
    if (r > 1) h = 1 / r;
    else w = r;
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    const x = Math.max(0, Math.min(1 - w, cx - w / 2));
    const y = Math.max(0, Math.min(1 - h, cy - h / 2));
    const next = { ...c, aspectRatio: 'x' as const, xSplit: xs, x, y, w, h };
    handleUpdateParams({ crop: next });
    handleCommitHistory(t('hist.xSplit', { n: xs.count }), { ...params, crop: next });
  };
  const xSplit = params.crop.aspectRatio === 'x' ? params.crop.xSplit ?? null : null;

  /* ------------------------------ 工作目录 / 保存 ------------------------------ */

  const resetSelection = () => {
    setActiveMaskId(null);
    setActiveComponentId(null);
    setActiveTool('develop');
  };

  const openPhotoInDevelop = (id: string) => {
    if (!photosRef.current.some(photo => photo.id === id)) return;
    resetSelection();
    setCurrentPhotoId(id);
    setModuleMode('develop');
  };

  const openManual = (topicId?: string) => {
    if (!studioVisible) return;
    cancelGuideStart();
    setManualTopicId(topicId);
    manualTrigger.current?.focus({ preventScroll: true });
    setManualOpen(true);
  };

  const openGuideSettings = (tab: SettingsTabKey) => {
    cancelGuideStart();
    setManualOpen(false);
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const hostState = { hasPhoto, isDesktop: !!rps, hasVrcPhoto: !!currentPhoto.vrc };
  let openedDevelopPhoto = false;
  const ensureGuideDevelop = () => {
    if (!hasPhoto) return false;
    if (loadedPhotoIdRef.current === currentPhoto.id || openedDevelopPhoto) setModuleMode('develop');
    else {
      openedDevelopPhoto = true;
      openPhotoInDevelop(currentPhoto.id);
    }
    return true;
  };
  const guideHost = useRef<GuideHost>(null!);
  guideHost.current = {
    getState: () => hostState,
    openManual,
    openSettings: openGuideSettings,
    run(action) {
      switch (action.type) {
        case 'module':
          if (action.mode === 'develop') ensureGuideDevelop();
          else setModuleMode(action.mode);
          break;
        case 'tool':
          // The develop dock uses the same setter, including when leaving crop.
          if (ensureGuideDevelop()) setActiveTool(action.tool);
          break;
        case 'section': {
          const setSections = action.side === 'left' ? setLeftSections : setRightSections;
          setSections((sections) => ({ ...sections, [action.key]: true }));
          break;
        }
        case 'more':
          setModuleMode('more');
          activateMoreFeature(action.feature);
          break;
        case 'closeOverlays':
          setCtxMenu(null);
          setExportOpen(false);
          setLutExportOpen(false);
          setSettingsOpen(false);
          setManualOpen(false);
          break;
      }
    },
  };
  useEffect(() => {
    if (!studioVisible) return;
    const unregister = registerGuideHost({
      getState: () => guideHost.current.getState(),
      run: (action) => guideHost.current.run(action),
      openManual: (topicId) => guideHost.current.openManual(topicId),
      openSettings: (tab) => guideHost.current.openSettings(tab),
    });
    return () => {
      unregister();
      cancelGuideStart();
      stopGuide();
    };
  }, [studioVisible, cancelGuideStart]);

  /** 保存照片修改到工作目录（<文件名>.rps）。返回成功数量 */
  const savePhotos = useCallback(
    async (ids: string[], quiet = false): Promise<number> => {
      if (!rps) {
        if (!quiet) showToast(t('toast.webNoSave'));
        return 0;
      }
      const targets = photosRef.current.filter((p) => ids.includes(p.id) && p.relPath);
      let ok = 0;
      const saved: Record<string, { historyId: string | null; photo: PhotoItem }> = {};
      for (const p of targets) {
        try {
          const hydrated = await ensureHydrated(p.id);
          if (!await savePhotoSidecar(hydrated, rps)) continue;
          saved[p.id] = { historyId: currentHistoryId(hydrated), photo: hydrated };
          const latest = photosRef.current.find(photo => photo.id === p.id);
          if (latest && latest.rating === hydrated.rating && latest.flag === hydrated.flag && latest.colorLabel === hydrated.colorLabel &&
              JSON.stringify(latest.tags) === JSON.stringify(hydrated.tags)) metadataEdits.current.delete(p.id);
          ok++;
        } catch (err) {
          if (p.sidecarState === 'summary') continue; // Hydration already reports this failure once.
          console.error('save failed', p.relPath, err);
          showToast(t('toast.saveFailed', { name: p.name, err: (err as Error).message }));
        }
      }
      if (ok) {
        setPhotos((prev) =>
          prev.map((p) =>
            p.id in saved
              ? {
                  ...p,
                  sidecarState: 'full',
                  savedHistoryId: saved[p.id].historyId,
                  metaDirty: p.rating !== saved[p.id].photo.rating || p.flag !== saved[p.id].photo.flag || p.colorLabel !== saved[p.id].photo.colorLabel ||
                    JSON.stringify(p.tags) !== JSON.stringify(saved[p.id].photo.tags) ||
                    (p.snapshots !== saved[p.id].photo.snapshots && JSON.stringify(p.snapshots) !== JSON.stringify(saved[p.id].photo.snapshots)),
                  // 保存时已经写入了未提交的参数；若期间又有新的修改则保持未保存状态
                  pendingEdit: currentHistoryId(p) === saved[p.id].historyId && p.params === saved[p.id].photo.params ? false : p.pendingEdit,
                }
              : p
          )
        );
        if (!quiet) {
          showToast(ok === 1 ? t('toast.savedOne', { name: `${targets[0].name}${SIDECAR_EXT}` }) : t('toast.savedMany', { count: ok }));
        }
      }
      return ok;
    },
    [showToast, ensureHydrated]
  );

  const dirtyIds = () => photosRef.current.filter(isPhotoDirty).map((p) => p.id);

  /** 有未保存修改时询问：保存 / 不保存 / 取消。返回 false 表示用户取消 */
  const resolveUnsaved = useCallback(async (): Promise<boolean> => {
    const ids = dirtyIds();
    if (!ids.length || !rps) return true;
    const choice = await rps.askUnsaved(ids.length);
    if (choice === 'cancel') return false;
    if (choice === 'save') {
      const n = await savePhotos(ids, true);
      if (n < ids.length) return false;
    }
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savePhotos]);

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
    if (metadata && metadata.id !== scan?.id) void rps?.cancelScan?.(metadata.id).catch(console.error);
    if (!scan) return;
    activeScan.current = null;
    scan.unsubscribe();
    scan.releaseDelivery();
    void rps?.cancelScan?.(scan.id).catch(console.error);
  }, []);

  const stopWorkspaceScan = useCallback(() => {
    cancelWorkspaceScan();
    setWorkspaceLoad((state) => state ? { ...state, status: 'stopped' } : null);
  }, [cancelWorkspaceScan]);

  const runWorkspaceScan = useCallback(async (dir: string, refresh = false) => {
    if (!rps) return;
    cancelWorkspaceScan();
    const scan = { id: crypto.randomUUID(), unsubscribe: () => {}, releaseDelivery: () => {}, removedIds: new Set<string>() };
    activeScan.current = scan;
    metaSession.current = { id: scan.id, patches: new Map(), restored: new Set(), discoveryDone: false, expectedTotal: Infinity,
      announced: false, progress: { done: 0, total: 0, errors: 0 } };
    setMetaProgress(rps.onMetaPatches ? { done: 0, total: 0, errors: 0 } : null);
    const initialIds = new Set(refresh ? photosRef.current.map((p) => p.id) : []);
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
      const existing = photosRef.current, byRel = indexPhotosByRel(existing);
      const incoming = accepted.filter(entry => {
        const index = byRel.get(entry.rel), photo = index === undefined ? undefined : existing[index];
        return !photo || photo.fileSize !== entry.size || photo.mtime !== entry.mtime
          || photo.sidecarState !== 'full' && (photo.sidecarState !== 'none') !== entry.hasSidecar;
      }).map(entry => photoFromDiscovery(entry, dir));
      for (const entry of accepted) seen.add(`${dir}|${entry.rel}`);
      loaded += accepted.length;
      if (incoming.length) {
        // Preserve edits, imports and selection made while the scan is in progress.
        setPhotos((previous) => {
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
        setCurrentPhotoId((previous) => previous || incoming[0].id);
      }
      if (performance.now() - lastScanFeedback >= 100 || progress.discoveryDone) {
        lastScanFeedback = performance.now();
        setWorkspaceLoad({ status: 'loading', loaded, skipped: progress.skipped, limited: progress.limited });
      }
      if (delivered.size >= expectedLoaded) scan.releaseDelivery();
    };
    try {
      let result;
      if (rps.scanStream && rps.onScanProgress) {
        const stopProgress = rps.onScanProgress(receive);
        const stopCache = rps.onCachedEntries?.(batch => {
          if (activeScan.current !== scan || batch.requestId !== scan.id) return;
          const cached: (WorkspaceEntry & { meta: PhotoMetaPatch })[] = batch.entries
            ?? (JSON.parse(batch.patchesJson ?? '[]') as PhotoMetaPatch[]).map(meta => ({
              rel: meta.rel, name: meta.rel.slice(meta.rel.lastIndexOf('/') + 1), size: meta.size, mtime: meta.mtime,
              hasSidecar: meta.sidecar !== null, meta,
            }));
          if (!cached.length) return;
          // Let the existing deferred grid paint predictions before discovery
          // feedback schedules more urgent renders. Real scanning keeps running.
          if (!photosRef.current.length) {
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
          setPhotos(previous => {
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
          setCurrentPhotoId(previous => previous || cards[0]?.id || '');
        });
        scan.unsubscribe = () => { stopProgress(); stopCache?.(); };
        result = await rps.scanStream(scan.id);
      } else {
        // Older desktop bridges can still open a workspace inside the main shell.
        const entries = await rps.scan();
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
        setPhotos((previous) => {
          const next = previous.filter(p => !checked.has(p.id) || seen.has(p.id));
          return next.length === previous.length ? previous : next;
        });
        setCurrentPhotoId((previous) => checked.has(previous) && !seen.has(previous) ? seen.values().next().value ?? '' : previous);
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
      if (activeScan.current === scan) activeScan.current = null;
    }
  }, [cancelWorkspaceScan, showToast, finishMetadata]);

  useEffect(() => () => cancelWorkspaceScan(), [cancelWorkspaceScan]);

  // Keep the finished-scan message until metadata is settled. Errors stay until a retry clears them.
  const metadataSettled = !photos.some((photo) => photo.metaStatus === 'pending' || photo.metaStatus === 'error')
    && !(metaProgress && metaProgress.total > 0 && (metaProgress.done < metaProgress.total || metaProgress.errors > 0));
  useEffect(() => {
    if (workspaceLoad?.status !== 'done' || workspaceLoad.skipped || workspaceLoad.limited || !metadataSettled) return;
    const timer = window.setTimeout(() => setWorkspaceLoad((current) => current === workspaceLoad ? null : current), 1200);
    return () => window.clearTimeout(timer);
  }, [workspaceLoad, metadataSettled]);

  const loadWorkspace = useCallback(
    async (open: () => Promise<WorkspacePick | null>) => {
      if (!rps || openingWorkspace.current) return;
      openingWorkspace.current = true;
      try {
        if (!(await resolveUnsaved())) return;
        setWsBusy(true);
        setWsError(null);
        const pick = await open();
        if (!pick) return;
        // VRChat 的照片目录：先确认（HeroUI 对话框），确认之前不改动任何文件
        if (pick.vrcDir && !pick.acknowledged && !(await askVrcFolder(pick))) return;
        const dir = await rps.commitWorkspace(pick.dir, !!pick.vrcDir);
        cancelGuideStart();
        stopGuide();
        setManualOpen(false);
        workspaceRef.current = dir;
        cancelWorkspaceScan();
        resetSelection();
        setPhotos([]);
        metadataEdits.current.clear();
        setCurrentPhotoId('');
        setWorkspace(dir);
        setModuleMode('library');
        setWsReady(true);
        void runWorkspaceScan(dir);
      } catch (err) {
        console.error(err);
        setWsError((err as Error).message);
      } finally {
        openingWorkspace.current = false;
        setWsBusy(false);
        const st = await rps.getState().catch(() => null);
        if (st) setRecentWs(st.recent);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolveUnsaved, showToast, askVrcFolder, runWorkspaceScan, cancelWorkspaceScan, cancelGuideStart]
  );

  // 启动：按设置自动打开上次的工作目录
  useEffect(() => {
    if (!rps) return;
    rps.getState().then((st) => {
      setRecentWs(st.recent);
      if (st.lastWorkspace && getSettings().openLastWorkspace) loadWorkspace(() => rps!.openWorkspace(st.lastWorkspace!));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshWorkspace = async () => {
    if (!rps || !workspace || activeScan.current) return;
    await runWorkspaceScan(workspace, true);
  };

  /** 合并磁盘上的新照片，保留已加载照片的编辑和元数据。 */
  const addEntriesToGallery = useCallback((root: string, entries: WorkspaceEntry[]) => {
    if (workspaceRef.current !== root || !entries.length) return;
    setPhotos((prev) => {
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

  const addEntries = (entries: WorkspaceEntry[]) => {
    if (!workspace || workspaceRef.current !== workspace || !entries.length) return;
    const existing = new Set(photosRef.current.map(photo => photo.relPath));
    let last = entries[entries.length - 1];
    for (let i = entries.length - 1; i >= 0; i--) {
      if (!existing.has(entries[i].rel)) {
        last = entries[i];
        break;
      }
    }
    addEntriesToGallery(workspace, entries);
    setCurrentPhotoId(`${workspace}|${last.rel}`);
    showToast(t('toast.imported', { count: entries.length }));
  };

  useEffect(() => {
    const importer = rps?.vrcImport;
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
      const firstId = `${workspace}|${batch.entries[0].rel}`;
      setCurrentPhotoId(previous => previous || firstId);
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
  }, [workspace, addEntriesToGallery]);

  const handleImportClick = async () => {
    if (rps) {
      if (!workspace) return;
      try {
        addEntries(await rps.importDialog());
      } catch (err) {
        showToast(t('toast.importFailed', { err: (err as Error).message }));
      }
    } else fileInputRef.current?.click();
  };

  // 关闭窗口：未保存提醒
  useEffect(() => {
    if (!rps) return;
    return rps.onRequestClose(async () => {
      if (await resolveUnsaved()) await rps!.confirmClose();
      else await rps!.cancelClose();
    });
  }, [resolveUnsaved]);

  const handleSaveCurrent = () => {
    if (!hasPhoto) return;
    if (!rps) {
      showToast(t('toast.webNoSave'));
      return;
    }
    savePhotos([currentPhoto.id]);
  };
  const handleSaveAll = () => {
    const ids = dirtyIds();
    if (!ids.length) showToast(t('toast.nothingToSave'));
    else savePhotos(ids);
  };
  const keyActionsRef = useRef({ save: handleSaveCurrent, saveAll: handleSaveAll, importPhotos: handleImportClick, exportX: () => {} });
  keyActionsRef.current = { save: handleSaveCurrent, saveAll: handleSaveAll, importPhotos: handleImportClick, exportX: () => {} };

  /* ------------------------------ 自动保存 ------------------------------ */

  // 按设置的间隔，静默保存所有未保存的照片（拖动滑块中途不打断：只保存已提交的修改也没关系，下次会再保存）
  useEffect(() => {
    if (!rps || !workspace || !settings.autoSaveEnabled) return;
    const id = window.setInterval(async () => {
      const ids = photosRef.current.filter(isPhotoDirty).map((p) => p.id);
      if (!ids.length) return;
      const n = await savePhotos(ids, true);
      if (n) setLastAutoSave(timeString());
    }, Math.max(5, settings.autoSaveInterval) * 1000);
    return () => window.clearInterval(id);
  }, [workspace, settings.autoSaveEnabled, settings.autoSaveInterval, savePhotos]);

  // 切换照片时保存刚离开的照片
  const prevPhotoIdRef = useRef<string>('');
  useEffect(() => {
    const prev = prevPhotoIdRef.current;
    prevPhotoIdRef.current = currentPhotoId;
    if (!rps || !prev || prev === currentPhotoId || !getSettings().saveOnSwitch) return;
    const p = photosRef.current.find((x) => x.id === prev);
    if (p && isPhotoDirty(p)) savePhotos([prev], true).then((n) => n && setLastAutoSave(timeString()));
  }, [currentPhotoId, savePhotos]);

  /* ------------------------------ 快捷键 ------------------------------ */

  useEffect(() => {
    const isTextField = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
      if (el.tagName !== 'INPUT') return false;
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      // 滑块 / 复选框 / 按钮获得焦点时快捷键照常生效（之前拖完滑块必须点一下界面才能撤销）
      return !['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(type);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'F1' && studioVisible) {
        e.preventDefault();
        if (!isGuideActive() && !document.querySelector('.modal__backdrop [role="dialog"]')) {
          guideHost.current.openManual();
        }
        return;
      }
      if (isTextField(e.target)) return;
      if (document.querySelector('.modal__backdrop [role="dialog"]')) return;
      if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof Element && e.target.closest('.guide-card button')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (!ctrl && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'g' || e.key.toLowerCase() === 'd')) {
        e.preventDefault();
        setModuleMode(e.key.toLowerCase() === 'g' ? 'library' : 'develop');
        return;
      }
      // Feature editors own undo/redo, text, zoom, image import, and drag gestures.
      if (moduleMode === 'more') return;
      if (ctrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.repeat) return;
        if (e.shiftKey) keyActionsRef.current.saveAll();
        else keyActionsRef.current.save();
        return;
      }
      if (e.key === ' ') {
        // 按住空格 = 抓手平移，同时阻止空格“点击”聚焦的按钮
        e.preventDefault();
        if (!spaceDownRef.current) {
          spaceDownRef.current = true;
          setSpaceDown(true);
        }
        return;
      }
      if (ctrl && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        setZoom((z) => Math.min(maxZoom, z * 1.25));
        return;
      }
      if (ctrl && e.key === '-') {
        e.preventDefault();
        setZoom((z) => {
          const n = Math.max(0.5, z / 1.25);
          if (n <= 1) setPan({ x: 0, y: 0 });
          return n;
        });
        return;
      }
      if (ctrl && e.key === '0') {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        keyActionsRef.current.importPhotos();
        return;
      }
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        openExport(false);
        return;
      }
      if (ctrl && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        if (!e.repeat) keyActionsRef.current.exportX();
        return;
      }
      if (e.key === 'Alt') {
        setAltDown(true);
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopySettings();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePasteSettings();
        return;
      }
      if (e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (e.key === '\\') setBypassPreview(true);
      else if (k === 'y') setSplitCompare((v) => !v);
      else if (k === 'j') setShowClipping((v) => !v);
      else if (k === 'o') toggleMaskOverlay();
      else if (k === 'r') setActiveTool((t) => (t === 'crop' ? 'develop' : 'crop'));
      else if (k === 'm') setActiveTool((t) => (t === 'mask' ? 'develop' : 'mask'));
      else if (k === 'w') setWbPickerActive((v) => !v);
      else if (k === 'g') setModuleMode('library');
      else if (k === 'd') setModuleMode('develop');
      else if (k === 'z') {
        setZoom((z) => (z > 1.01 ? 1 : zoom100));
        setPan({ x: 0, y: 0 });
      } else if (e.key === '[') setBrush((b) => ({ ...b, radius: Math.max(0.003, b.radius / 1.15) }));
      else if (e.key === ']') setBrush((b) => ({ ...b, radius: Math.min(0.3, b.radius * 1.15) }));
      else if (e.key === 'Escape') {
        setWbPickerActive(false);
        setSamplingColor(false);
        if (activeTool === 'crop') setActiveTool('develop');
      } else if (e.key === 'Enter' && activeTool === 'crop') setActiveTool('develop');
      else if (['0', '1', '2', '3', '4', '5'].includes(e.key)) {
        const stars = parseInt(e.key, 10);
        updatePhotoMeta(currentPhoto.id, { rating: stars });
        showToast(stars === 0 ? t('toast.ratingCleared') : t('toast.rated', { n: stars }));
      } else if (k === 'p') updatePhotoMeta(currentPhoto.id, { flag: 'picked' });
      else if (k === 'x') updatePhotoMeta(currentPhoto.id, { flag: 'rejected' });
      else if (k === 'u') updatePhotoMeta(currentPhoto.id, { flag: 'none' });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') setBypassPreview(false);
      if (e.key === 'Alt') setAltDown(false);
      if (e.key === ' ') {
        spaceDownRef.current = false;
        setSpaceDown(false);
      }
    };
    const onBlur = () => {
      setAltDown(false);
      spaceDownRef.current = false;
      setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [currentPhoto.id, handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast, activeTool, outDims.w, cssW, dpr, maxZoom, moduleMode, studioVisible, toggleMaskOverlay]);

  /* ------------------------------ 滚轮 ------------------------------ */

  const wheelStateRef = useRef({ zoom, pan, maxZoom, brushOn: false });
  useEffect(() => {
    // 全局阻止 Ctrl+滚轮 触发浏览器/Chromium 页面缩放
    const blockZoom = (e: WheelEvent) => {
      if (moduleMode !== 'more' && e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('wheel', blockZoom, { passive: false });
    return () => window.removeEventListener('wheel', blockZoom);
  }, [moduleMode]);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const st = wheelStateRef.current;
      const dir = e.deltaY < 0 ? 1 : -1;
      if (st.brushOn && (e.ctrlKey || e.metaKey)) {
        // Ctrl + 滚轮：画笔大小
        setBrush((b) => ({ ...b, radius: Math.max(0.003, Math.min(0.3, b.radius * (dir > 0 ? 1.12 : 1 / 1.12))) }));
        return;
      }
      if (st.brushOn && e.shiftKey) {
        // Shift + 滚轮：画笔羽化
        setBrush((b) => ({ ...b, feather: Math.max(0, Math.min(100, b.feather + dir * 5)) }));
        return;
      }
      // 以光标为中心缩放
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left - rect.width / 2;
      const py = e.clientY - rect.top - rect.height / 2;
      const z0 = st.zoom;
      const z1 = Math.max(0.5, Math.min(st.maxZoom, z0 * (dir > 0 ? 1.15 : 1 / 1.15)));
      const qx = (px - st.pan.x) / z0;
      const qy = (py - st.pan.y) / z0;
      const nextPan = z1 <= 1 ? { x: 0, y: 0 } : { x: px - qx * z1, y: py - qy * z1 };
      wheelStateRef.current = { ...st, zoom: z1, pan: nextPan };
      setZoom(z1);
      setPan(nextPan);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [moduleMode]);

  /* ------------------------------ 导入 ------------------------------ */

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const decoded = await decodeUserImageFile(file);
        let pngText: Record<string, string> | null = null;
        if (/\.png$/i.test(file.name)) {
          try {
            pngText = readPngTextChunks(await file.slice(0, 65536).arrayBuffer());
          } catch {
            pngText = null;
          }
        }
        const initP = createDefaultParams();
        const newPhoto: PhotoItem = {
          metaStatus: 'ready',
          sidecarState: 'none',
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          url: decoded.url,
          width: decoded.width,
          height: decoded.height,
          meta: {
            camera: 'Local Import',
            lens: '-',
            iso: 0,
            shutter: '-',
            aperture: '-',
            focalLength: '-',
            format: decoded.format,
          },
          rating: 0,
          flag: 'none',
          colorLabel: 'none',
          params: initP,
          history: [
            { id: `init-${Date.now()}`, label: t('hist.import'), timestamp: timeString(), params: cloneParams(initP) },
          ],
          historyIndex: 0,
          snapshots: [],
          vrc: parseVrcMeta(pngText, file.name),
        };
        setPhotos((prev) => [...prev, newPhoto]);
        setCurrentPhotoId(newPhoto.id);
        setModuleMode('develop');
        showToast(t('toast.importedLocal', { name: file.name, w: decoded.width, h: decoded.height }));
      } catch (err) {
        console.error('Failed to decode file:', file.name, err);
        showToast(t('toast.readFailed', { name: file.name }));
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  /* ------------------------------ 画布交互 ------------------------------ */

  const activeComp: MaskComponent | null = activeMask?.components.find((c) => c.id === activeComponentId) || null;
  const maskToolOn = activeTool === 'mask';
  const brushOn = maskToolOn && activeComp?.type === 'brush';
  wheelStateRef.current = { zoom, pan, maxZoom, brushOn };

  const cropK = workSize.w ? computeGeometry(workSize.w, workSize.h, params.crop).straightenScale : 1;
  const toSrc = (u: number, v: number) => outputToSource({ x: u, y: v }, workSize.w || 1, workSize.h || 1, params.crop, cropMode);
  const toOut = (x: number, y: number) => sourceToOutput({ x, y }, workSize.w || 1, workSize.h || 1, params.crop, cropMode);

  const getCanvasUv = (e: React.PointerEvent<HTMLElement>) => {
    const canvas = stageRef.current;
    if (!canvas) return { u: 0.5, v: 0.5 };
    const rect = canvas.getBoundingClientRect();
    return {
      u: (e.clientX - rect.left) / rect.width,
      v: (e.clientY - rect.top) / rect.height,
    };
  };
  const clamp01 = (p: { x: number; y: number }) => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) });

  const updateComponent = (patch: Partial<MaskComponent> | ((c: MaskComponent) => Partial<MaskComponent> | null)) => {
    if (!activeMask || !activeComp) return;
    handleUpdateParams((live) => {
      const mask = live.masks.find((m) => m.id === activeMask.id);
      const comp = mask?.components.find((c) => c.id === activeComp.id);
      if (!mask || !comp) return null;
      const next = typeof patch === 'function' ? patch(comp) : patch;
      if (!next) return null;
      return {
        masks: live.masks.map((m) => m === mask
          ? { ...m, components: m.components.map((c) => c === comp ? { ...c, ...next } : c) }
          : m),
      };
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (e.button === 1 || (e.button === 0 && spaceDownRef.current)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      return;
    }
    const { u, v } = getCanvasUv(e);
    const s = toSrc(u, v);
    const engine = engineRef.current;

    if (wbPickerActive && engine) {
      const sc = clamp01(s);
      const px = engine.sampleSource(sc.x, sc.y, 3);
      const wb = neutralWhiteBalance(px);
      if (wb) {
        const next = { ...params, temp: wb.temp, tint: wb.tint };
        handleUpdateParams(next);
        handleCommitHistory(t('hist.wb', { temp: wb.temp, tint: wb.tint }), next);
        showToast(t('toast.wb', { temp: wb.temp, tint: wb.tint }));
      } else showToast(t('toast.wbBad'));
      setWbPickerActive(false);
      return;
    }

    if (maskToolOn && activeComp?.type === 'colorRange' && samplingColor && engine) {
      const sc = clamp01(s);
      const px = engine.sampleSource(sc.x, sc.y, 2);
      updateComponent((c) => ({
        samples: e.shiftKey ? [...(c.samples ?? []), px].slice(-5) : [px],
      }));
      handleCommitHistory(t('hist.colorSample'));
      return;
    }

    if (cropMode && e.button === 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStartRef.current = {
        u,
        v,
        crop: { ...params.crop },
        angle: Math.atan2((v - 0.5) * cssH, (u - 0.5) * cssW),
      };
      setDragMode('crop-rotate');
      return;
    }

    if (brushOn) {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragMode(isLightMask && (brush.straight || e.shiftKey) ? 'brush-line' : 'brush');
      const stroke: BrushStroke = {
        points: [{ x: s.x, y: s.y }],
        radius: brush.radius,
        feather: brush.feather / 100,
        flow: brush.flow / 100,
        erase: brush.erase || e.altKey,
      };
      updateComponent((c) => ({ strokes: [...c.strokes, stroke] }));
      return;
    }

    if (zoom > 1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    }
  };

  const startHandleDrag = (mode: DragMode) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!e.isPrimary) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const canvas = stageRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      dragStartRef.current = {
        u: (e.clientX - rect.left) / rect.width,
        v: (e.clientY - rect.top) / rect.height,
        crop: { ...params.crop },
        comp: activeComp ? { ...activeComp } : undefined,
      };
    }
    setDragMode(mode);
  };

  const handleDragMove = (u: number, v: number) => {
    if (!dragMode) return false;
    const s = toSrc(u, v);
    if (dragMode === 'brush' || dragMode === 'brush-line') {
      updateComponent((c) => {
        const last = c.strokes[c.strokes.length - 1];
        if (!last?.points.length) return null;
        const lp = last.points[last.points.length - 1];
        const distance = Math.hypot(lp.x - s.x, lp.y - s.y);
        if (dragMode === 'brush-line' ? distance === 0 : distance < last.radius * 0.08) return null;
        const points = dragMode === 'brush-line' ? [last.points[0], s] : [...last.points, s];
        return { strokes: [...c.strokes.slice(0, -1), { ...last, points }] };
      });
      return true;
    }
    if (dragMode === 'linear-p1') updateComponent({ x1: s.x, y1: s.y });
    else if (dragMode === 'linear-p2') updateComponent({ x2: s.x, y2: s.y });
    else if (dragMode === 'linear-move' && dragStartRef.current?.comp) {
      const st = dragStartRef.current;
      const s0 = toSrc(st.u, st.v);
      const c0 = st.comp!;
      const dx = s.x - s0.x;
      const dy = s.y - s0.y;
      updateComponent({ x1: c0.x1 + dx, y1: c0.y1 + dy, x2: c0.x2 + dx, y2: c0.y2 + dy });
    } else if (dragMode === 'radial-center') updateComponent({ cx: s.x, cy: s.y });
    else if (dragMode === 'radial-rx' && activeComp) updateComponent({ rx: Math.max(0.01, Math.abs(s.x - activeComp.cx)) });
    else if (dragMode === 'radial-ry' && activeComp) updateComponent({ ry: Math.max(0.01, Math.abs(s.y - activeComp.cy)) });
    else if (dragMode === 'crop-rotate' && dragStartRef.current?.crop) {
      const st = dragStartRef.current;
      const a1 = Math.atan2((v - 0.5) * cssH, (u - 0.5) * cssW);
      let d = ((a1 - (st.angle ?? 0)) * 180) / Math.PI;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      const next = Math.max(-45, Math.min(45, Math.round((st.crop!.straighten - d) * 10) / 10));
      handleUpdateParams({ crop: { ...params.crop, straighten: next } });
    } else if (dragMode.startsWith('crop') && dragStartRef.current?.crop) {
      // 裁剪参数在“拉直放大后的定向 UV”空间；裁剪视图未放大，故屏幕位移 × k
      const c0 = dragStartRef.current.crop;
      const du = (u - dragStartRef.current.u) * cropK;
      const dv = (v - dragStartRef.current.v) * cropK;
      let { x, y, w, h } = c0;
      const lockAspect = c0.aspectRatio !== 'free' && !(c0.aspectRatio === 'x' && c0.xSplit?.ratio === 'auto');
      const ar = (c0.w / c0.h) || 1;
      const minS = 0.05;
      if (dragMode === 'crop-move') {
        x = Math.max(0, Math.min(1 - w, x + du));
        y = Math.max(0, Math.min(1 - h, y + dv));
      } else {
        let l = x,
          t = y,
          r = x + w,
          b = y + h;
        if (dragMode.includes('w')) l = Math.max(0, Math.min(r - minS, l + du));
        if (dragMode.includes('e')) r = Math.min(1, Math.max(l + minS, r + du));
        if (dragMode === 'crop-n' || dragMode === 'crop-nw' || dragMode === 'crop-ne') t = Math.max(0, Math.min(b - minS, t + dv));
        if (dragMode === 'crop-s' || dragMode === 'crop-sw' || dragMode === 'crop-se') b = Math.min(1, Math.max(t + minS, b + dv));
        if (lockAspect) {
          if (dragMode === 'crop-n' || dragMode === 'crop-s') {
            const nw = (b - t) * ar;
            const cxm = (l + r) / 2;
            l = cxm - nw / 2;
            r = cxm + nw / 2;
          } else {
            const nh = (r - l) / ar;
            if (dragMode.includes('n')) t = b - nh;
            else if (dragMode.includes('s') || dragMode === 'crop-e' || dragMode === 'crop-w') {
              if (dragMode === 'crop-e' || dragMode === 'crop-w') {
                const cym = (t + b) / 2;
                t = cym - nh / 2;
                b = cym + nh / 2;
              } else b = t + nh;
            }
          }
          if (l < 0 || t < 0 || r > 1 || b > 1) return true;
        }
        x = l;
        y = t;
        w = r - l;
        h = b - t;
      }
      handleUpdateParams({ crop: { ...params.crop, x, y, w, h } });
    }
    return true;
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    const { u, v } = getCanvasUv(e);
    setCursorUv({ u, v });
    if (engineRef.current && !dragMode) {
      const rgb = engineRef.current.samplePixel(u, v);
      setCursorRgb(rgb);
    }
    if (draggingSplit) {
      setSplitPos(Math.max(0.02, Math.min(0.98, u)));
      return;
    }
    if (handleDragMove(u, v)) return;
    if (isPanning) setPan({ x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y });
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if (draggingSplit) setDraggingSplit(false);
    if (dragMode) {
      const mode = dragMode;
      if (mode === 'brush-line' && e.type === 'pointerup') {
        const { u, v } = getCanvasUv(e);
        handleDragMove(u, v);
      }
      setDragMode(null);
      dragStartRef.current = null;
      handleCommitHistory(
        mode === 'brush' || mode === 'brush-line'
          ? t('hist.brush')
          : mode === 'crop-rotate'
            ? t('hist.straighten', { deg: params.crop.straighten })
            : mode.startsWith('crop')
              ? t('hist.crop')
              : t('hist.maskShape')
      );
    }
    if (isPanning) setIsPanning(false);
  };

  /* ------------------------------ 导出（原始分辨率） ------------------------------ */

  /** 按导出设置渲染并写出当前照片（原始分辨率渲染 → 缩放 → 水印 → 编码） */
  /** 编码；设置了大小上限时逐步降低品质，仍超出则缩小尺寸 */
  const encodeCanvas = async (src: HTMLCanvasElement, opts: ExportSettings): Promise<{ blob: Blob; w: number; h: number }> => {
    const mime = FORMAT_MIME[opts.format];
    const limit = opts.maxFileMB > 0 ? opts.maxFileMB * 1024 * 1024 * 0.97 : Infinity;
    const enc = (c: HTMLCanvasElement, q?: number) => new Promise<Blob | null>((r) => c.toBlob(r, mime, q));
    let c = src;
    for (let attempt = 0; attempt < 4; attempt++) {
      let q = opts.format === 'png' ? undefined : opts.quality / 100;
      let blob = await enc(c, q);
      while (blob && q !== undefined && blob.size > limit && q > 0.6) {
        q = Math.max(0.6, q - 0.05);
        blob = await enc(c, q);
      }
      if (!blob) throw new Error(t('err.encode'));
      if (blob.size <= limit || attempt === 3) return { blob, w: c.width, h: c.height };
      // 品质已降到下限仍超出：缩小 15% 再试
      const next = document.createElement('canvas');
      next.width = Math.max(1, Math.round(c.width * 0.85));
      next.height = Math.max(1, Math.round(c.height * 0.85));
      const nctx = next.getContext('2d')!;
      nctx.imageSmoothingQuality = 'high';
      nctx.drawImage(c, 0, 0, next.width, next.height);
      c = next;
    }
    throw new Error(t('err.encode'));
  };

  const scaled = (src: HTMLCanvasElement, sx: number, sw: number, opts: ExportSettings) => {
    const k = exportScale(opts, sw, src.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * k));
    c.height = Math.max(1, Math.round(src.height * k));
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, sx, 0, sw, src.height, 0, 0, c.width, c.height);
    return c;
  };

  /**
   * 按导出设置渲染并写出当前照片：原始分辨率渲染 → 水印 → （X 分割）→ 缩放 → 编码。
   * 返回写出的文件数量。
   */
  const handleExportCurrentImage = async (
    opts: ExportSettings = getSettings().export,
    extra: { forX?: boolean } = {}
  ): Promise<number> => {
    const live = engineRef.current;
    if (!live) return 0;
    showToast(t('toast.exporting'));
    await new Promise((r) => setTimeout(r, 30));
    try {
      await loadOverlayAssets(params.overlays);
      if (loadedPhotoIdRef.current !== currentPhoto.id || engineRef.current !== live) throw new Error(t('err.render'));
      ensureLutAssets(params, live);
      const data = live.renderFull(params);
      if (!data) throw new Error(t('err.render'));
      const full = document.createElement('canvas');
      full.width = data.width;
      full.height = data.height;
      const ctx = full.getContext('2d')!;
      ctx.putImageData(data, 0, 0);

      const vrc = currentPhoto.vrc;
      const wmText = fillWatermark(opts.watermarkText, {
        world: vrc?.world,
        author: vrc?.author,
        date: (vrc?.takenAt ? new Date(vrc.takenAt) : new Date()).toLocaleDateString(LOCALE_TAG[getLocale()]),
      });
      if (opts.watermarkEnabled && wmText) {
        const fontSize = Math.max(10, Math.round((Math.min(full.width, full.height) * opts.watermarkSize) / 100));
        ctx.save();
        ctx.font = `500 ${fontSize}px "Inter Variable", "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", system-ui, sans-serif`;
        ctx.globalAlpha = opts.watermarkOpacity / 100;
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = Math.max(2, fontSize * 0.25);
        const pad = Math.round(fontSize * 1.2);
        const pos = opts.watermarkPos;
        ctx.textAlign = pos === 'bottom-right' ? 'right' : pos === 'bottom-center' ? 'center' : 'left';
        ctx.textBaseline = 'alphabetic';
        const x = pos === 'bottom-right' ? full.width - pad : pos === 'bottom-center' ? full.width / 2 : pad;
        ctx.fillText(wmText, x, full.height - pad);
        ctx.restore();
      }

      // X 分割：按顺序横向等分
      const count = xSplit ? xSplit.count : 1;
      const baseName = buildExportName(opts, currentPhoto.name);
      const written: string[] = [];
      let firstBuf: ArrayBuffer | null = null;
      let lastSize = { w: 0, h: 0 };
      for (let i = 0; i < count; i++) {
        const x0 = Math.round((i * full.width) / count);
        const x1 = Math.round(((i + 1) * full.width) / count);
        const panel = scaled(full, x0, x1 - x0, opts);
        const { blob, w, h } = await encodeCanvas(panel, opts);
        lastSize = { w, h };
        const name = splitName(baseName, i, count);
        if (opts.maxFileMB > 0 && blob.size > opts.maxFileMB * 1024 * 1024) {
          showToast(t('toast.sizeOver', { name, mb: opts.maxFileMB }));
        }
        const buf = await blob.arrayBuffer();
        if (i === 0) firstBuf = buf;
        if (rps) {
          const res = await rps.writeExport({
            name,
            data: buf,
            location: opts.location,
            customDir: opts.customDir,
            useSubfolder: opts.useSubfolder,
            subfolder: opts.subfolder,
            conflict: opts.conflict,
            // 分割导出只在最后一张后打开文件夹
            reveal: opts.afterExport === 'reveal' && i === count - 1,
          });
          if (res.status === 'canceled') {
            showToast(t('toast.exportCanceled'));
            return written.length;
          }
          if (res.status === 'skipped') {
            showToast(t('toast.exportSkipped', { name: res.name }));
            continue;
          }
          written.push(res.name);
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = name;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          written.push(name);
          if (count > 1) await new Promise((r) => setTimeout(r, 250));
        }
      }
      // “自定义文本 + 序号”命名：下次从下一个编号开始
      if (opts.naming === 'custom') updateSettings({ export: { startNumber: opts.startNumber + 1 } });
      if (!written.length) return 0;

      const openX = {
        children: t('toast.openX'),
        onPress: () => (rps ? rps.openXCompose() : window.open('https://x.com/compose/post', '_blank', 'noopener')),
      };
      if (extra.forX) {
        // 单张：放进剪贴板，打开 X 后直接粘贴
        const copied = count === 1 && rps && firstBuf ? await rps.copyImage(firstBuf).catch(() => false) : false;
        showToast(copied ? t('toast.copiedX') : t('toast.exportedX', { n: written.length }), { timeout: 9000, actionProps: openX });
      } else if (written.length > 1) {
        showToast(t('toast.exportedX', { n: written.length }), { timeout: 6000, actionProps: openX });
      } else {
        showToast(t('toast.exported', { w: lastSize.w, h: lastSize.h, name: written[0] }));
      }
      return written.length;
    } catch (err) {
      console.error(err);
      showToast(t('toast.exportFailed', { err: (err as Error).message }));
      return 0;
    }
  };

  const handleRunExport = (opts: ExportSettings, remember: boolean, forX: boolean) => {
    if (remember) updateSettings({ export: opts });
    handleExportCurrentImage(opts, { forX });
  };

  /** 导出到 X：打开导出窗口并预填 X 设置，由用户确认后导出 */
  const handleExportForX = () => {
    if (!hasPhoto) return;
    if (moduleMode !== 'develop') setModuleMode('develop');
    openExport(true);
  };
  keyActionsRef.current.exportX = handleExportForX;

  const browseDir = (current: string) => (rps ? rps.chooseDirectory(current || workspace || undefined) : Promise.resolve(null));

  const handleExportPresetJson = () => {
    const blob = new Blob([serializePresetParams(params)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fname = `${currentPhoto.name.replace(/\.[^.]+$/, '')}.rpspreset.json`;
    a.download = fname;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(t('toast.presetJson', { name: fname }));
  };

  const handleImportPresetFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const merged = parsePresetParams(ev.target?.result as string);
        handleUpdateParams(merged);
        handleCommitHistory(t('hist.importPreset', { name: file.name }), merged);
        showToast(t('toast.presetLoaded', { name: file.name }));
      } catch {
        showToast(t('toast.presetParse'));
      }
    };
    reader.readAsText(file);
    if (presetInputRef.current) presetInputRef.current.value = '';
  };

  const handleImportPresetOrLut = (file: File | undefined) => {
    if (presetInputRef.current) presetInputRef.current.value = '';
    if (file && /\.cube$/i.test(file.name)) return void onImportLutFiles([file], { apply: true });
    handleImportPresetFile(file);
  };

  const handleExportLut = async (opts: LutExportOptions): Promise<'written' | 'canceled' | 'failed'> => {
    try {
      const engine = engineRef.current;
      if (!engine) throw new Error(t('err.render'));
      ensureLutAssets(params, engine);
      const { fileName, bytes, mime } = await buildLutExport(engine, params, opts);
      const status = await saveLutExportFile(fileName, bytes, mime);
      if (status === 'written') showToast(t('toast.lutExported', { name: fileName }));
      return status;
    } catch (error) {
      console.error('LUT export failed', error);
      showToast(t('toast.lutExportFailed'));
      return 'failed';
    }
  };

  /* ------------------------------ 叠加层几何 ------------------------------ */

  const overlay = useMemo(() => {
    if (!maskToolOn || !activeComp || !workSize.w) return null;
    const P = (x: number, y: number) => {
      const o = toOut(x, y);
      return { x: o.x * cssW, y: o.y * cssH, u: o.x, v: o.y };
    };
    if (activeComp.type === 'linear') {
      const a = P(activeComp.x1, activeComp.y1);
      const b = P(activeComp.x2, activeComp.y2);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * Math.max(cssW, cssH) * 1.5;
      const ny = (dx / len) * Math.max(cssW, cssH) * 1.5;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 };
      return { kind: 'linear' as const, a, b, nx, ny, mid };
    }
    if (activeComp.type === 'radial') {
      const pts: string[] = [];
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        const p = P(activeComp.cx + Math.cos(t) * activeComp.rx, activeComp.cy + Math.sin(t) * activeComp.ry);
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      const inner: string[] = [];
      const f = 1 - activeComp.feather / 100;
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        const p = P(activeComp.cx + Math.cos(t) * activeComp.rx * f, activeComp.cy + Math.sin(t) * activeComp.ry * f);
        inner.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      return {
        kind: 'radial' as const,
        outline: pts.join(' '),
        inner: inner.join(' '),
        c: P(activeComp.cx, activeComp.cy),
        rx: P(activeComp.cx + activeComp.rx, activeComp.cy),
        ry: P(activeComp.cx, activeComp.cy - activeComp.ry),
      };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maskToolOn, activeComp, workSize, params.crop, cropMode, cssW, cssH]);

  const brushRingPx = useMemo(() => {
    if (!workSize.w) return 20;
    const g = computeGeometry(workSize.w, workSize.h, params.crop);
    const longEdge = Math.max(workSize.w, workSize.h);
    const outPxW = outDims.w;
    return ((brush.radius * longEdge * g.straightenScale) / outPxW) * cssW * 2;
  }, [brush.radius, workSize, params.crop, outDims.w, cssW]);

  const photoAiStatus = aiStatus[currentPhoto.id] ?? {};
  const dirtyCount = photos.filter(isPhotoDirty).length;
  const currentDirty = hasPhoto && isPhotoDirty(currentPhoto);

  const handleDrop = async (files: FileList) => {
    if (!rps) {
      handleFilesSelected(files);
      return;
    }
    if (!workspace) return;
    const paths = Array.from(files)
      .map((f) => rps!.pathForFile(f))
      .filter((p): p is string => !!p);
    if (!paths.length) return;
    try {
      addEntries(await rps.importPaths(paths));
    } catch (err) {
      showToast(t('toast.importFailed', { err: (err as Error).message }));
    }
  };

  const settingsModal = (
    <SettingsModal
      open={settingsOpen}
      onClose={() => setSettingsOpen(false)}
      isDesktop={!!rps}
      workspace={workspace}
      vrcImportState={vrcImportState?.workspace === workspace ? vrcImportState : null}
      onBrowseDir={browseDir}
      onDeleteTag={deleteTag}
      initialTab={settingsTab}
      onResetDone={() => showToast(t('settings.resetDone'))}
    />
  );

  if (!studioVisible) {
    return (
      <>
        <WelcomeScreen
          recent={recentWs}
          busy={wsBusy}
          error={wsError}
          onChoose={() => loadWorkspace(() => rps!.chooseWorkspace())}
          onOpen={(dir) => loadWorkspace(() => rps!.openWorkspace(dir))}
          onForget={async (dir) => setRecentWs(await rps!.forgetWorkspace(dir))}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        {settingsModal}
        <VrcWorkspaceDialog ask={vrcAsk} onConfirm={() => answerVrcFolder(true)} onCancel={() => answerVrcFolder(false)} />
      </>
    );
  }

  return (
    <div
      className={`rps-shell is-${moduleMode}`}
      onDragOver={(e) => { if (moduleMode !== 'more') e.preventDefault(); }}
      onDrop={(e) => {
        if (moduleMode === 'more') return;
        e.preventDefault();
        handleDrop(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.arw,.cr2,.cr3,.nef,.dng,.orf,.rw2,.pef,.raf,.srw"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => handleFilesSelected(e.target.files)}
      />
      <input
        ref={presetInputRef}
        type="file"
        accept=".json,.cube"
        style={{ display: 'none' }}
        onChange={(e) => handleImportPresetOrLut(e.target.files?.[0])}
      />

      <AmbientBackdrop src={settings.ambientBackground && hasPhoto ? currentPhoto.thumbUrl ?? currentPhoto.url : null} />

      <header className="topbar">
        <div className="topbar-brand">
          <div className="brand-logo">
            <Aperture size={17} />
          </div>
          <div className="brand-titles">
            <span className="brand-main">Rom Photo Studio</span>
            {workspace ? (
              <Tip tip={t('top.workspaceTip', { path: workspace })}>
                <Button {...guideAnchor('top-workspace')} size="sm" variant="ghost" className="ws-switch-btn" isDisabled={wsBusy} onPress={() => loadWorkspace(() => rps!.chooseWorkspace())}>
                  <Folder size={12} />
                  <span className="ws-name">{workspace.split(/[\\/]/).filter(Boolean).pop()}</span>
                </Button>
              </Tip>
            ) : (
              <span className="brand-sub">{t('top.webVersion')}</span>
            )}
          </div>
        </div>

        <Tip tip={t('guide.manualTip')}>
          <Button {...guideAnchor('top-manual')} size="sm" variant="ghost" className="guide-manual-button"
            ref={manualTrigger} aria-label={t('guide.manual')} onPress={() => openManual()}>
            <BookOpen size={14} />
            <span className="tb-label">{t('guide.manual')}</span>
          </Button>
        </Tip>
        <ManualHint onOpenManual={openManual} />

        <Tabs
          {...guideAnchor('top-modules')}
          selectedKey={moduleMode}
          onSelectionChange={(k) => { if (k === 'library' || k === 'develop' || k === 'more') setModuleMode(k); }}
          className="module-tabs"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label={`${t('top.library')} / ${t('top.develop')} / ${t('top.more')}`}>
              <Tabs.Tab id="library">
                <Grid size={14} />
                {t('top.library')}
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="develop">
                <Sliders size={14} />
                {t('top.develop')}
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="more">
                <LayoutGrid size={14} />
                {t('top.more')}
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>

        {moduleMode !== 'more' && <div className="topbar-center toolbar-pill">
          <span style={{ display: 'contents' }} {...guideAnchor('top-history')}>
            <IconButton icon={<Undo2 size={15} />} label={t('top.undo')} isDisabled={currentPhoto.historyIndex <= 0} onPress={handleUndo} />
            <IconButton
              icon={<Redo2 size={15} />}
              label={t('top.redo')}
              isDisabled={currentPhoto.historyIndex >= currentPhoto.history.length - 1}
              onPress={handleRedo}
            />
          </span>
          <span className="toolbar-sep" />
          <Tip tip={t('top.compareTip')}>
            <Button
              {...guideAnchor('top-compare')}
              size="sm"
              variant="ghost"
              aria-pressed={splitCompare}
              className={`rps-toggle-btn ${splitCompare ? 'is-active' : ''}`}
              onPress={() => setSplitCompare((v) => !v)}
            >
              <Columns size={15} />
              <span className="tb-label">{t('top.compare')}</span>
            </Button>
          </Tip>
          <button
            {...guideAnchor('top-original')}
            type="button"
            className={`button button--sm button--ghost rps-toggle-btn ${bypassPreview ? 'is-active' : ''}`}
            onPointerDown={() => setBypassPreview(true)}
            onPointerUp={() => setBypassPreview(false)}
            onPointerLeave={() => setBypassPreview(false)}
            title={t('top.originalTip')}
          >
            <Eye size={15} />
            <span className="tb-label">{t('top.original')}</span>
          </button>
          <span className="toolbar-sep" />
          <div className="zoom-controls" {...guideAnchor('top-zoom')}>
            <IconButton
              icon={<ZoomOut size={15} />}
              label={t('top.zoomOut')}
              onPress={() => {
                const next = Math.max(0.5, Number((zoom / 1.25).toFixed(2)));
                setZoom(next);
                if (next <= 1) setPan({ x: 0, y: 0 });
              }}
            />
            <Tip tip={t('top.zoomFit')}>
              <Button
                size="sm"
                variant="ghost"
                className="zoom-readout"
                onPress={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                {Math.round((cssW * dpr * zoom * 100) / Math.max(1, outDims.w))}%
              </Button>
            </Tip>
            <IconButton
              icon={<ZoomIn size={15} />}
              label={t('top.zoomIn')}
              onPress={() => setZoom((z) => Math.min(maxZoom, Number((z * 1.25).toFixed(3))))}
            />
          </div>
        </div>}

        <div className="topbar-actions">
          {moduleMode !== 'more' && <>
          {lastAutoSave && rps && settings.autoSaveEnabled && (
            <span className="autosave-note" aria-live="polite">
              {t('top.autoSaved', { time: lastAutoSave })}
            </span>
          )}
          <Tip tip={t('top.importTip')}>
            <Button {...guideAnchor('top-import')} size="sm" variant="secondary" onPress={handleImportClick}>
              <FolderOpen size={14} />
              <span className="tb-label">{t('top.import')}</span>
            </Button>
          </Tip>
          <Tip tip={`${t('top.saveTip')}${dirtyCount ? `\n${t('top.unsavedCount', { count: dirtyCount })}` : ''}${lastAutoSave && rps && settings.autoSaveEnabled ? `\n${t('top.autoSaved', { time: lastAutoSave })}` : ''}`}>
            <Button
              {...guideAnchor('top-save')}
              size="sm"
              variant="secondary"
              className={`save-btn ${currentDirty ? 'is-unsaved' : ''}`}
              onPress={handleSaveCurrent}
              isDisabled={!hasPhoto}
            >
              <Save size={14} />
              <span className="tb-label">{currentDirty ? t('top.save') : t('top.saved')}</span>
            </Button>
          </Tip>
          <span style={{ display: 'contents' }} {...guideAnchor('top-import-preset')}>
            <IconButton
              icon={<Upload size={15} />}
              label={t('top.importPresetTip')}
              variant="secondary"
              onPress={() => presetInputRef.current?.click()}
            />
          </span>
          <Tip tip={t('top.exportXTip')}>
            <Button {...guideAnchor('top-export-x')} size="sm" variant="secondary" onPress={handleExportForX} isDisabled={!hasPhoto}>
              <Send size={14} />
              <span className="tb-label">{t('top.exportX')}</span>
            </Button>
          </Tip>
          <Tip tip={t('top.exportTip')}>
            <Button {...guideAnchor('top-export')} size="sm" variant="primary" onPress={() => openExport(false)} isDisabled={!hasPhoto}>
              <Download size={14} />
              <span className="tb-label">{t('top.export')}</span>
            </Button>
          </Tip>
          </>}
          {rps && settings.mcp.enabled && settings.mcp.consentVersion >= MCP_TERMS_VERSION && (
            <Tip tip={aiBusy ? t('mcp.busyTip', { tool: aiActivity!.tool }) : t('mcp.onTip')}>
              <Button
                {...guideAnchor('top-mcp')}
                size="sm"
                variant="ghost"
                className={`mcp-indicator ${aiBusy ? 'is-busy' : ''}`}
                onPress={() => {
                  setSettingsTab('mcp');
                  setSettingsOpen(true);
                }}
              >
                <Bot size={14} />
                <span className="tb-label">{aiBusy ? t('mcp.busy') : t('mcp.on')}</span>
              </Button>
            </Tip>
          )}
          <span style={{ display: 'contents' }} {...guideAnchor('top-settings')}>
            <IconButton
              icon={<Settings2 size={16} />}
              label={t('top.settings')}
              onPress={() => {
                setSettingsTab(undefined);
                setSettingsOpen(true);
              }}
            />
          </span>
        </div>
      </header>

      <MoreFeaturesView photos={photos} active={moduleMode === 'more'} onEditPhoto={openPhotoInDevelop} />

      {moduleMode !== 'more' && <>
      <div className="studio-main-workspace">
        <LeftSidebar
          openSections={leftSections}
          onChangeOpenSections={setLeftSections}
          presets={presets}
          activePresetId={params.activePresetId}
          presetIntensity={params.presetIntensity}
          onApplyPreset={handleApplyPreset}
          onChangePresetIntensity={(presetIntensity) => handleUpdateParams({ presetIntensity })}
          onSaveCustomPreset={handleSaveCustomPreset}
          snapshots={currentPhoto.snapshots}
          onCreateSnapshot={() => {
            if (currentPhoto.sidecarState === 'summary') return;
            const now = timeString();
            const name = t('left.snapshotName', { n: currentPhoto.snapshots.length + 1, time: now });
            const snap: SnapshotItem = {
              id: `snap-${Date.now()}`,
              name,
              timestamp: now,
              params: cloneParams(params),
            };
            setPhotos((prev) => prev.map((p) => (p.id === currentPhoto.id ? { ...p, snapshots: [snap, ...p.snapshots], metaDirty: true } : p)));
            showToast(t('toast.snapshot', { name }));
          }}
          onApplySnapshot={(snap) => {
            const cloned = cloneParams(snap.params);
            handleUpdateParams(cloned);
            handleCommitHistory(t('hist.snapshot', { name: snap.name }), cloned);
          }}
          onDeleteSnapshot={(id) => {
            if (currentPhoto.sidecarState !== 'summary') setPhotos((prev) => prev.map((p) => (p.id === currentPhoto.id ? { ...p, snapshots: p.snapshots.filter((s) => s.id !== id), metaDirty: true } : p)));
          }}
          history={currentPhoto.history}
          historyIndex={currentPhoto.historyIndex}
          onJumpHistory={handleJumpHistory}
          onResetAll={handleResetAll}
          onImportLutFiles={onImportLutFiles}
          onDeleteLutPreset={onDeleteLutPreset}
          missingLut={missingLut}
        />

        <main className="center-stage" {...guideAnchor('stage')}>
          {moduleMode === 'develop' && hasPhoto && !cropMode && (currentPhoto.vrc || sbOn) && (
            <VrcInfoCard
              meta={currentPhoto.vrc ?? undefined}
              shadowban={
                sbOn
                  ? {
                      state: sbState[currentPhoto.id] ?? { status: 'loading' },
                      onRecheck: () => runShadowban(currentPhoto.id),
                      onOpenSettings: () => {
                        setSettingsTab('mcp');
                        setSettingsOpen(true);
                      },
                    }
                  : undefined
              }
              collapsed={settings.vrcInfoCollapsed}
              onToggle={() => updateSettings({ vrcInfoCollapsed: !settings.vrcInfoCollapsed })}
              onCopy={(text) => {
                navigator.clipboard
                  .writeText(text)
                  .then(() => showToast(t('vrc.copied', { text })))
                  .catch(() => {});
              }}
            />
          )}
          {moduleMode === 'library' ? (
            <LibraryView
              loadState={workspaceLoad}
              metaProgress={metaProgress}
              onRetryMeta={retryMeta}
              onStopLoading={stopWorkspaceScan}
              photos={photos}
              currentPhotoId={currentPhoto?.id ?? null}
              tags={settings.tags}
              workspace={workspace}
              dirtyCount={dirtyCount}
              libraryMode={settings.libraryMode}
              onSelectPhoto={setCurrentPhotoId}
              onOpenPhoto={(id) => {
                setCurrentPhotoId(id);
                setModuleMode('develop');
              }}
              onContextMenuPhoto={(id, x, y) => setCtxMenu({ id, x, y })}
              onRefresh={refreshWorkspace}
              onRevealWorkspace={() => rps?.reveal()}
              onImport={handleImportClick}
            />
          ) : !hasPhoto ? (
            <div className="library-empty">
              <ImagePlus size={36} />
              <p>{t('lib.noPhoto')}</p>
              <Button size="sm" variant="primary" onPress={handleImportClick}>
                <ImagePlus size={14} /> {t('top.import')}
              </Button>
            </div>
          ) : currentPhoto.sidecarState === 'summary' ? (
            <LibraryLoadStatus state={{ status: hydrationError?.id === currentPhoto.id ? 'error' : 'done', loaded: 0, skipped: 0, limited: false,
              error: hydrationError?.id === currentPhoto.id ? t('toast.openFailed', { name: currentPhoto.name, err: hydrationError.message }) : undefined }}
              meta={{ done: 0, total: 1, errors: 0 }} centered
              onRetry={() => { void ensureHydrated(currentPhoto.id).catch(() => {}); }} />
          ) : (
            <div
              ref={viewportRef}
              className={`canvas-viewport ${
                isPanning ? 'cursor-grabbing' : spaceDown ? 'cursor-grab' : cropMode ? 'cursor-rotate' : wbPickerActive || samplingColor ? 'cursor-eyedropper' : brushOn ? 'cursor-brush' : zoom > 1 ? 'cursor-grab' : ''
              }`}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              onPointerLeave={() => {
                setCursorUv(null);
                setCursorRgb(null);
              }}
            >
              <canvas ref={glCanvasRef} className="webgl-main-canvas" />
              <div ref={stageRef} className="canvas-stage-inner" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, width: cssW, height: cssH }}>

                {activeTool === 'layers' && !bypassPreview && !splitCompare && (
                  <OverlayHandles layers={params.overlays ?? []} selectedId={activeOverlayId} onSelect={setActiveOverlayId}
                    width={cssW} height={cssH} zoom={zoom} panning={spaceDown} onChange={overlays => handleUpdateParams({ overlays })}
                    onCommit={() => handleCommitHistory(t('layers.transform'))} />
                )}

                {splitCompare && !bypassPreview && !cropMode && (
                  <div
                    className="split-wipe-line"
                    style={{ left: `${splitPos * 100}%` }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setDraggingSplit(true);
                    }}
                  >
                    <div className="split-wipe-handle">◀ ▶</div>
                    <span className="split-tag before-tag">{t('canvas.before')}</span>
                    <span className="split-tag after-tag">{t('canvas.after')}</span>
                  </div>
                )}

                {cropMode && (
                  <div
                    className="crop-box"
                    style={{
                      left: `${(0.5 + (params.crop.x - 0.5) / cropK) * 100}%`,
                      top: `${(0.5 + (params.crop.y - 0.5) / cropK) * 100}%`,
                      width: `${(params.crop.w / cropK) * 100}%`,
                      height: `${(params.crop.h / cropK) * 100}%`,
                    }}
                    onPointerDown={startHandleDrag('crop-move')}
                  >
                    {xSplit ? (
                      <XSeams count={xSplit.count} />
                    ) : (
                      <>
                        <div className="third-line v1" />
                        <div className="third-line v2" />
                        <div className="third-line h1" />
                        <div className="third-line h2" />
                      </>
                    )}
                    {(['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'] as const).map((h) => (
                      <div key={h} className={`crop-handle crop-${h}`} onPointerDown={startHandleDrag(`crop-${h}` as DragMode)} />
                    ))}
                  </div>
                )}

                {xSplit && !cropMode && !bypassPreview && <XSeams count={xSplit.count} subtle />}

                {overlay?.kind === 'linear' && (
                  <>
                    <svg className="mask-svg-overlay" viewBox={`0 0 ${cssW} ${cssH}`} preserveAspectRatio="none">
                      {[overlay.a, overlay.mid, overlay.b].map((p, i) => (
                        <line
                          key={i}
                          x1={p.x - overlay.nx}
                          y1={p.y - overlay.ny}
                          x2={p.x + overlay.nx}
                          y2={p.y + overlay.ny}
                          stroke="#fff"
                          strokeOpacity={i === 1 ? 0.9 : 0.6}
                          strokeWidth={i === 1 ? 1.5 : 1}
                          strokeDasharray={i === 1 ? undefined : '5 4'}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
                    <div className="mask-pin-handle center-pin" style={{ left: `${overlay.mid.u * 100}%`, top: `${overlay.mid.v * 100}%` }} onPointerDown={startHandleDrag('linear-move')} title={t('canvas.pinMove')} />
                    <div className="mask-pin-handle start-pin" style={{ left: `${overlay.a.u * 100}%`, top: `${overlay.a.v * 100}%` }} onPointerDown={startHandleDrag('linear-p1')} title={t('canvas.pin100')} />
                    <div className="mask-pin-handle end-pin" style={{ left: `${overlay.b.u * 100}%`, top: `${overlay.b.v * 100}%` }} onPointerDown={startHandleDrag('linear-p2')} title={t('canvas.pin0')} />
                  </>
                )}

                {overlay?.kind === 'radial' && (
                  <>
                    <svg className="mask-svg-overlay" viewBox={`0 0 ${cssW} ${cssH}`} preserveAspectRatio="none">
                      <polyline points={overlay.outline} fill="none" stroke="#fff" strokeWidth={1.4} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
                      <polyline points={overlay.inner} fill="none" stroke="#fff" strokeWidth={1} strokeOpacity={0.5} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
                    </svg>
                    <div className="mask-pin-handle center-pin" style={{ left: `${overlay.c.u * 100}%`, top: `${overlay.c.v * 100}%` }} onPointerDown={startHandleDrag('radial-center')} />
                    <div className="mask-pin-handle radius-pin" style={{ left: `${overlay.rx.u * 100}%`, top: `${overlay.rx.v * 100}%` }} onPointerDown={startHandleDrag('radial-rx')} />
                    <div className="mask-pin-handle radius-pin" style={{ left: `${overlay.ry.u * 100}%`, top: `${overlay.ry.v * 100}%` }} onPointerDown={startHandleDrag('radial-ry')} />
                  </>
                )}

                {brushOn && cursorUv && (
                  <div
                    className={`brush-cursor-ring ${brush.erase || altDown ? 'is-erase' : ''}`}
                    style={{
                      left: `${cursorUv.u * 100}%`,
                      top: `${cursorUv.v * 100}%`,
                      width: brushRingPx,
                      height: brushRingPx,
                    }}
                  >
                    <div className="brush-cursor-inner" style={{ transform: `scale(${1 - brush.feather / 100})` }} />
                  </div>
                )}
              </div>

              <div className="viewport-hud-pill">
                <span>{currentPhoto.name}</span>
                {currentDirty && (
                  <span className="hud-badge warning" title={t('hud.saveTip')}>
                    {t('hud.unsaved')}
                  </span>
                )}
                <span>·</span>
                <span>
                  {currentPhoto.width} × {currentPhoto.height}
                </span>
                {workSize.w > 0 && workSize.w < currentPhoto.width && (
                  <span className="hud-badge warning" title={t('hud.workTip')}>
                    {t('hud.work', { w: workSize.w, h: workSize.h })}
                  </span>
                )}
                <span>·</span>
                <span>{Math.round((cssW * dpr * zoom * 100) / Math.max(1, outDims.w))}%</span>
                {bypassPreview && <span className="hud-badge warning">{t('hud.original')}</span>}
                {wbPickerActive && <span className="hud-badge info">{t('hud.wb')}</span>}
                {samplingColor && <span className="hud-badge info">{t('hud.sample')}</span>}
                {cropMode && <span className="hud-badge info">{t('hud.crop')}</span>}
              </div>
            </div>
          )}
        </main>

        <RightDevelopDock
          openSections={rightSections}
          onChangeOpenSections={setRightSections}
          photo={currentPhoto}
          params={params}
          onUpdateParams={handleUpdateParams}
          onCommit={handleCommitHistory}
          histogramData={histogramData}
          showClipping={showClipping}
          onToggleClipping={() => setShowClipping((v) => !v)}
          cursorRgb={cursorRgb}
          activeTool={activeTool}
          onChangeActiveTool={setActiveTool}
          wbPickerActive={wbPickerActive}
          onToggleWbPicker={() => setWbPickerActive((v) => !v)}
          onAutoTone={handleAutoTone}
          onAiPortraitOneClick={handleAiPortraitOneClick}
          onApplyAspect={handleApplyAspect}
          onApplyXSplit={handleApplyXSplit}
          outSize={cropDims}
          subjectAiStatus={photoAiStatus.subject ?? 'idle'}
          activeOverlayId={activeOverlayId}
          onSelectOverlay={setActiveOverlayId}
          maskPanel={{
            masks: params.masks,
            activeMaskId,
            activeComponentId,
            onSelect: (m, c) => {
              setActiveMaskId(m);
              setActiveComponentId(c);
              setSamplingColor(false);
            },
            onChangeMasks: (masks: MaskLayer[]) => handleUpdateParams({ masks }),
            onCommit: handleCommitHistory,
            showMaskOverlay,
            onToggleMaskOverlay: toggleMaskOverlay,
            brush,
            onChangeBrush: setBrush,
            aiStatus: photoAiStatus,
            onRequestAi: (k: AiMaskKind) => {
              if (!engineRef.current?.hasAiMask(k) && photoAiStatus[k] !== 'loading') requestAi(k);
            },
            samplingColor,
            onToggleSamplingColor: setSamplingColor,
            maskClip,
            onCopyMaskSettings: (clip: MaskSettingsClip) => {
              setMaskClip(clip);
              showToast(t('mask.settingsCopied', { name: clip.sourceName }));
            },
          }}
          portraitAiStatus={PORTRAIT_KINDS.map((k) => photoAiStatus[k]).includes('loading') ? 'loading' : photoAiStatus.faceSkin === 'ready' ? 'ready' : photoAiStatus.faceSkin === 'empty' ? 'empty' : 'idle'}
        />
      </div>

      <Filmstrip
        photos={photos}
        currentPhotoId={currentPhoto.id}
        onSelectPhoto={(id) => {
          setCurrentPhotoId(id);
          setActiveMaskId(null);
          setActiveComponentId(null);
        }}
        onUpdatePhotoMeta={updatePhotoMeta}
        onContextMenu={(e, id) => {
          e.preventDefault();
          setCurrentPhotoId(id);
          setActiveMaskId(null);
          setActiveComponentId(null);
          setCtxMenu({ id, x: e.clientX, y: e.clientY });
        }}
        tags={settings.tags}
        tagFilter={tagFilter}
        onChangeTagFilter={setTagFilter}
        minRatingFilter={minRatingFilter}
        onChangeRatingFilter={setMinRatingFilter}
        flagFilter={flagFilter}
        onChangeFlagFilter={setFlagFilter}
        colorFilter={colorFilter}
        onChangeColorFilter={setColorFilter}
        onCopySettings={handleCopySettings}
        onPasteSettings={handlePasteSettings}
        hasCopiedSettings={Boolean(copiedParams)}
        onImportClick={handleImportClick}
      />

      </>}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        currentPhoto={currentPhoto}
        allPhotos={photos}
        isDesktop={!!rps}
        workspace={workspace}
        onBrowseDir={browseDir}
        onExport={handleRunExport}
        forX={exportForX}
        splitCount={xSplit?.count ?? 1}
        onExportPresetJson={handleExportPresetJson}
        onExportLut={hasPhoto ? () => setLutExportOpen(true) : undefined}
      />
      <LutExportDialog
        open={lutExportOpen}
        onClose={() => setLutExportOpen(false)}
        params={params}
        defaultTitle={currentPhoto.name.replace(/\.[^.]+$/, '')}
        onExport={handleExportLut}
      />
      {settingsModal}
      <ManualDialog
        open={manualOpen}
        initialTopicId={manualTopicId}
        hostState={hostState}
        onClose={() => setManualOpen(false)}
        onStartGuide={(topicId) => {
          cancelGuideStart();
          setManualOpen(false);
          guideStartTimer.current = window.setTimeout(() => {
            guideStartTimer.current = undefined;
            startGuide(topicId);
          }, 200);
        }}
        onOpenSettings={openGuideSettings}
      />
      <GuideRunner />
      <VrcWorkspaceDialog ask={vrcAsk} onConfirm={() => answerVrcFolder(true)} onCancel={() => answerVrcFolder(false)} />
      <PhotoContextMenu
        target={ctxMenu}
        photo={ctxMenu ? photos.find((p) => p.id === ctxMenu.id) ?? null : null}
        tags={settings.tags}
        onClose={() => setCtxMenu(null)}
        onUpdateMeta={updatePhotoMeta}
        onToggleTag={togglePhotoTag}
        onCreateTag={createPhotoTag}
        onOpenSettings={() => {
          setSettingsOpen(true);
          setCtxMenu(null);
        }}
        onDelete={deletePhoto}
      />
    </div>
  );
};
