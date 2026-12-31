import { useModels } from './ai/optionalModels';
import { LiveCamView, useLiveCamFeatureGuard } from './components/livecam/LiveCamView';
import { MoreFeaturesView } from './components/more/MoreFeaturesView';
import { OverlayHandles } from './components/OverlayHandles';
import { LightSourceHandle } from './components/LightSourceHandle';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { Button, toast } from '@heroui/react';
import type {
  AiMaskKind,
  ColorLabel,
  DevelopParams,
  LutRef,
  MaskComponent,
  MaskLayer,
  MaskSettingsClip,
  ModuleMode,
  PhotoItem,
  PresetItem,
} from './types/editor';
import {
  BUILTIN_PRESETS,
  DEFAULT_LIGHT_POS,
  cloneParams,
  createDefaultParams,
} from './constants/defaults';
import { deleteLut, ensureLutAssets, getLut, importLutFiles, listLuts, parsePresetParams, reloadLuts,
  type LutImportSummary } from './lut/lutStore';
import { decodeUserImageFile } from './engine/imageLoader';
import type { WebGLPhotoEngine } from './engine/WebGLEngine';
import { vrcpa, type LiveCamHelperStatus } from './platform/bridge';
import { commitHistory, newHistoryStamp } from './develop/history';
import { cropToAspect, mergeLiveGrade } from './livecam/capture';
import { setLastShotSize } from './livecam/lastShot';
import { isPhotoDirty } from './workspace/workspace';
import { clearLastWorkspacePhoto } from './workspace/lastPhoto';
import { WelcomeScreen } from './components/WelcomeScreen';
import { VrcWorkspaceDialog } from './components/VrcWorkspaceDialog';
import { PORTRAIT_KINDS } from './ai/developMasks';
import { LeftSidebar, DEFAULT_LEFT_SECTIONS } from './components/LeftSidebar';
import { RightDevelopDock, DEFAULT_RIGHT_SECTIONS } from './components/RightDevelopDock';
import { Filmstrip } from './components/Filmstrip';
import { LibraryView } from './components/LibraryView';
import { LibraryLoadStatus } from './components/LibraryLoadStatus';
import { ExportModal } from './components/ExportModal';
import { ExportStatusBar } from './components/ExportStatusBar';
import { AiVisibilityModal } from './components/AiVisibilityModal';
import { LutExportDialog } from './components/LutExportDialog';
import { SettingsModal } from './components/SettingsModal';
import { AmbientBackdrop } from './components/ui';
import type { BrushSettings } from './components/MaskingPanel';
import { t, timeString, useT } from './i18n';
import { applyExternalSettings, getSettings, LIVE_GUIDE_ASPECTS, MCP_TERMS_VERSION, updateSettings, useSettings, type LiveGuideAspect } from './settings/settings';
import { getMemoryProfile } from './settings/memoryProfile';
import { VrcInfoCard } from './components/VrcInfoCard';
import { CanvasToolbar } from './components/CanvasToolbar';
import { PhotoContextMenu } from './components/PhotoContextMenu';
import { openBorderEditor } from './borders/bridge';
import { createAgent, type AgentContext } from './mcp/agent';
import { parseVrcMeta, readPngTextChunks } from './vrchat/metadata';
import { guideAnchor } from './guide/anchors';
import { activateMoreFeature, notifyGuideHostState, registerGuideHost, type GuideHost } from './guide/bridge';
import { GuideRunner } from './guide/GuideRunner';
import { startGuide, stopGuide } from './guide/store';
import type { SettingsTabKey } from './guide/types';
import { ManualDialog } from './components/guide/ManualDialog';
import { WorkspaceOnboardingModal } from './components/guide/WorkspaceOnboardingModal';
import { TopBar } from './app/TopBar';
import { useAutoSave } from './app/hooks/useAutoSave';
import { useAutoUpdateCheck } from './app/hooks/useAutoUpdateCheck';
import { useCanvasInteraction } from './app/hooks/useCanvasInteraction';
import { useStableCallback } from './app/hooks/useStableCallback';
import { publishStudioDiagnostics, useDevelopEngine } from './app/hooks/useDevelopEngine';
import { useExportActions } from './app/hooks/useExportActions';
import { useKeyboardShortcuts } from './app/hooks/useKeyboardShortcuts';
import { useViewport } from './app/hooks/useViewport';
import { useWorkspaceHydration, useWorkspaceSession } from './app/hooks/useWorkspaceSession';
import { useWorkspaceOnboarding } from './app/hooks/useWorkspaceOnboarding';
import { useLiveCamCapture } from './app/hooks/useLiveCamCapture';
import { useStudioController } from './app/hooks/useStudioController';
import type { DragMode } from './develop/dragMode';
import { createPhotoStore, useCatalogVersion, useDirtyCount, usePhotos, type PhotoStore } from './state/photoStore';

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

const CUSTOM_PRESETS_STORAGE_KEY = 'vrcpa.customPresets.v1';

function loadSavedCustomPresets(): PresetItem[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is PresetItem =>
      !!item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string' && item.category === 'custom' && typeof item.params === 'object');
  } catch {
    return [];
  }
}

function persistCustomPresets(items: PresetItem[]) {
  try {
    const custom = items.filter((p) => p.category === 'custom');
    window.localStorage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(custom));
  } catch {
    /* ignore storage quota errors */
  }
}

function lutPreset(ref: LutRef): PresetItem {
  return { id: ref.id, name: ref.name, category: 'lut', categoryLabel: 'LUT', description: '', params: { lut: ref } };
}

export const App: React.FC = () => {
  const optionalModels = useModels();
  useT(); // 语言切换时重新渲染
  const settings = useSettings();
  const photoStoreRef = useRef<PhotoStore | null>(null);
  if (!photoStoreRef.current) photoStoreRef.current = createPhotoStore();
  const photoStore = photoStoreRef.current;
  const photos = usePhotos(photoStore);
  const catalogVersion = useCatalogVersion(photoStore);
  const dirtyCount = useDirtyCount(photoStore);
  const [currentPhotoId, setCurrentPhotoId] = useState<string>('');
  const [moduleMode, setModuleMode] = useState<ModuleMode>('library');
  const [leftSections, setLeftSections] = useState(DEFAULT_LEFT_SECTIONS);
  const [presetCategory, setPresetCategory] = useState('all');
  const [rightSections, setRightSections] = useState(DEFAULT_RIGHT_SECTIONS);
  const [regularPresets, setPresets] = useState<PresetItem[]>(() => [...loadSavedCustomPresets(), ...BUILTIN_PRESETS]);
  const [lutPresets, setLutPresets] = useState<PresetItem[]>([]);
  const presets = useMemo(() => [...lutPresets, ...regularPresets], [lutPresets, regularPresets]);
  const refreshLutPresets = useCallback(async () => {
    try { setLutPresets((await listLuts()).map(lutPreset)); }
    catch (error) { console.warn('Could not load LUT presets', error); }
  }, []);
  useEffect(() => { void refreshLutPresets(); }, [refreshLutPresets]);

  const [bypassPreview, setBypassPreview] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  // Split position is shared by WebGL rendering and pointer interaction.
  const [splitPos, setSplitPos] = useState(0.5);
  const [showClipping, setShowClipping] = useState(false);
  const [showRegularMaskOverlay, setShowRegularMaskOverlay] = useState(true);
  const [showLightMaskOverlay, setShowLightMaskOverlay] = useState(false);

  const [activeTool, setActiveTool] = useState<'develop' | 'crop' | 'mask' | 'layers'>('develop');
  const [wbPickerActive, setWbPickerActive] = useState(false);
  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [activeComponentId, setActiveComponentId] = useState<string | null>(null);
  const [brush, setBrush] = useState<BrushSettings>({ radius: 0.05, feather: 60, flow: 70, erase: false, straight: false });
  const [samplingColor, setSamplingColor] = useState(false);
  const [minRatingFilter, setMinRatingFilter] = useState(0);
  const [flagFilter, setFlagFilter] = useState<'all' | 'picked' | 'rejected'>('all');
  const [tagFilter, setTagFilter] = useState<string | 'all'>('all');
  const [colorFilter, setColorFilter] = useState<ColorLabel | 'all'>('all');
  const [copiedParams, setCopiedParams] = useState<DevelopParams | null>(null);
  const [maskClip, setMaskClip] = useState<MaskSettingsClip | null>(null);

  const [activeOverlayId, setActiveOverlayId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [lutExportOpen, setLutExportOpen] = useState(false);
  const openExport = () => {
    if (hasPhoto && currentPhoto.sidecarState === 'summary') {
      void ensureHydrated(currentPhoto.id).catch(() => {});
    }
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
  const [aiActivity, setAiActivity] = useState<{ tool: string; at: number } | null>(null);
  const [aiNow, setAiNow] = useState(0);
  /** 右键标记菜单：照片 id 与弹出位置 */
  const [ctxMenu, setCtxMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [aiVisibilityId, setAiVisibilityId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const presetInputRef = useRef<HTMLInputElement>(null);
  // The loader sets the work size and the viewport uses it to calculate render geometry.
  const [workSize, setWorkSize] = useState({ w: 0, h: 0 });

  const currentPhoto = photoStore.find(currentPhotoId) || photos[0] || EMPTY_PHOTO;
  const hasPhoto = currentPhoto !== EMPTY_PHOTO;
  const showAiVisibility = !!vrcpa && settings.mcp.enabled && settings.mcp.consentVersion >= MCP_TERMS_VERSION;
  const params = currentPhoto.params;
  const missingLut = params.lut && !getLut(params.lut.id) ? params.lut : null;
  const cropMode = activeTool === 'crop';

  const lastToast = useRef<string | null>(null);
  const showToast = useCallback((msg: string, opts?: Parameters<typeof toast>[1]) => {
    // 同类提示只保留最新一条（例如连续按星级键）
    if (lastToast.current) toast.close(lastToast.current);
    lastToast.current = toast(msg, { timeout: 2800, ...opts });
  }, []);

  const hasInlineLiveCam = !!vrcpa?.livecam;
  const liveCamSupported = hasInlineLiveCam || !!vrcpa?.livecamExtension?.supported;
  const liveCamEnabled = settings.livecam.enabled && liveCamSupported;
  const { hasUpdate } = useAutoUpdateCheck({ enabled: settings.autoCheckUpdate, showToast });
  const { liveCamOn: inlineLiveCamOn, vcamRunning } = useLiveCamFeatureGuard({
    enabled: settings.livecam.enabled && hasInlineLiveCam,
    moduleMode,
    setModuleMode,
    showToast,
  });
  const [helperLiveCamStatus, setHelperLiveCamStatus] = useState<LiveCamHelperStatus | null>(null);
  useEffect(() => {
    const ext = vrcpa?.livecamExtension;
    if (!ext?.supported) return;
    void ext.helperStatus().then(setHelperLiveCamStatus).catch(() => {});
    return ext.onHelperStatus(setHelperLiveCamStatus);
  }, []);
  const liveCamOn = inlineLiveCamOn || (helperLiveCamStatus?.cameraOn ?? false) || (helperLiveCamStatus?.running ?? false);

  const openLiveCamExtension = useCallback(async () => {
    const ext = vrcpa?.livecamExtension;
    if (!ext) return;
    try {
      await ext.openHelper();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'not_installed' || msg.includes('not_installed')) {
        showToast(t('livecam.ext.notInstalledToast'), { timeout: 4500 });
        setSettingsTab('extra');
        setSettingsOpen(true);
      } else {
        showToast(t('toast.actionFailed', { err: msg }), { timeout: 4000 });
      }
    }
  }, [showToast]);

  const handleSelectModuleMode = useCallback<React.Dispatch<React.SetStateAction<ModuleMode>>>(
    (next) => {
      if (!hasInlineLiveCam && vrcpa?.livecamExtension?.supported) {
        const resolved = typeof next === 'function' ? next(moduleMode) : next;
        if (resolved === 'livecam') {
          void openLiveCamExtension();
          return;
        }
      }
      setModuleMode(next);
    },
    [hasInlineLiveCam, moduleMode, openLiveCamExtension],
  );

  const { metadataEdits, hydrationError, ensureHydrated } = useWorkspaceHydration({ photoStore, currentPhoto, hasPhoto, showToast });

  const autoLocateRef = useRef<((p: DevelopParams) => { x: number; y: number } | null) | null>(null);
  const {
    savePhotos, resolveUnsaved, handleUpdateParams, handleCommitHistory, handleJumpHistory,
    handleUndo, handleRedo, handleResetAll, handleApplyPreset, createSnapshot, applySnapshot, deleteSnapshot,
    updatePhotoMeta, togglePhotoTag, updateAiPrivacy, createPhotoTag, deleteTag, deletePhoto, buildAgentContext,
  } = useStudioController({
    photoStore, currentPhoto, currentPhotoId, ensureHydrated, metadataEdits, showToast,
    locateLight: next => autoLocateRef.current?.(next) ?? null,
    getEngine: () => engineRef.current,
    selectPhoto: id => {
      setCurrentPhotoId(id);
      setActiveMaskId(null);
      setActiveComponentId(null);
    },
    onPhotoRemoved: id => {
      markScanPhotoRemoved(id);
      setSbState(previous => {
        if (!(id in previous)) return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
    },
  });

  const resetSelection = () => {
    setActiveMaskId(null);
    setActiveComponentId(null);
    setActiveOverlayId(null);
    setWbPickerActive(false);
    setSamplingColor(false);
    setActiveTool('develop');
  };

  const { onboardingOpen, handleWorkspaceOpened, completeOnboarding, dismissOnboarding, replayOnboarding, cancelPendingTour } = useWorkspaceOnboarding({
    isDesktop: !!vrcpa, liveCamSupported, setModuleMode: handleSelectModuleMode, setSettingsOpen, setManualOpen, cancelGuideStart,
  });
  const cancelWorkspaceGuideStart = useCallback(() => { cancelGuideStart(); cancelPendingTour(); }, [cancelGuideStart, cancelPendingTour]);

  const {
    workspace, wsReady, wsBusy, wsError, recentWs, setRecentWs, workspaceLoad, metaProgress, vrcAsk, vrcImportState,
    loadWorkspace, refreshWorkspace, stopWorkspaceScan, markScanPhotoRemoved, retryMeta, addEntries, addEntriesToGallery, answerVrcFolder,
  } = useWorkspaceSession({
    photoStore, metadataEdits, currentPhotoId, setCurrentPhotoId, setModuleMode, setManualOpen,
    showToast, resolveUnsaved, cancelGuideStart: cancelWorkspaceGuideStart, resetSelection, settings, onWorkspaceOpened: handleWorkspaceOpened,
  });
  const studioVisible = !vrcpa || (!!workspace && wsReady);

  const activeMask = params.masks.find((m) => m.id === activeMaskId) ?? null;
  const activeComp: MaskComponent | null = activeMask?.components.find((c) => c.id === activeComponentId) || null;
  const maskToolOn = activeTool === 'mask';
  const brushOn = maskToolOn && activeComp?.type === 'brush';
  const {
    stageRef, viewportRef, zoom, setZoom, pan, setPan, isPanning, setIsPanning, panStartRef,
    viewportSize, outDims, cropDims, cssW, cssH, dpr, zoom100, maxZoom,
  } = useViewport({ moduleMode, photoId: currentPhoto.id, params, cropMode, workSize, brushOn, setBrush });

  useEffect(() => {
    setMinRatingFilter(0);
    setFlagFilter('all');
    setTagFilter('all');
    setColorFilter('all');
    setCtxMenu(null);
    setExportOpen(false);
    setLutExportOpen(false);
    setAiVisibilityId(null);
    setWbPickerActive(false);
    setSamplingColor(false);
    setActiveOverlayId(null);
  }, [workspace]);

  useEffect(() => {
    setWbPickerActive(false);
    setSamplingColor(false);
  }, [activeTool, currentPhoto.id, moduleMode]);

  useEffect(() => {
    if (activeComp?.type !== 'colorRange') setSamplingColor(false);
  }, [activeComp?.type]);

  useEffect(() => {
    if (settingsOpen || exportOpen || manualOpen || lutExportOpen || !!aiVisibilityId) {
      cancelWorkspaceGuideStart();
    }
  }, [settingsOpen, exportOpen, manualOpen, lutExportOpen, aiVisibilityId, cancelWorkspaceGuideStart]);

  useEffect(() => {
    if (moduleMode === 'develop') return;
    if (moduleMode === 'more' || moduleMode === 'livecam') setPresetCategory('all');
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

  const isLightMask = activeMask?.effect === 'holyLight';
  const showMaskOverlay = isLightMask ? showLightMaskOverlay : showRegularMaskOverlay;
  const toggleMaskOverlay = useCallback(() => {
    const setOverlay = isLightMask ? setShowLightMaskOverlay : setShowRegularMaskOverlay;
    setOverlay((visible) => !visible);
  }, [isLightMask]);

  /* ------------------------------ 参数 / 历史 ------------------------------ */

  const agentCtxRef = useRef<AgentContext>(null!);
  const engineRef = useRef<WebGLPhotoEngine | null>(null);
  const loadedPhotoIdRef = useRef<string | null>(null);
  const xSplit = params.crop.aspectRatio === 'x' ? params.crop.xSplit ?? null : null;
  const {
    handleExportCurrentImage, handleRunExport, handleExportCompareImage, handleCopyCompareImage,
    handleExportTimelapse, handleExportPresetJson, handleExportLut,
    exportTask, cancelExportTask, retryExportTask, dismissExportTask,
  } = useExportActions({ engineRef, loadedPhotoIdRef, currentPhoto, params, xSplit, workspace, ensureHydrated, showToast });
  const {
    keepEngineMounted, glCanvasRef, loadedPhotoId, histogramData,
    aiStatus, autoToneBusy, handleAutoTone, handleAiPortraitOneClick, requestAi, recomputeAi, sbOn, sbState, setSbState, runShadowban,
  } = useDevelopEngine({
    engineRef, loadedPhotoIdRef,
    suspendEngine: getMemoryProfile(settings.lowMemoryMode).suspendDevelopDuringExport && exportTask?.status === 'running',
    moduleMode, workspace, currentPhoto, hasPhoto, params, photoStore, showToast, optionalModels, setWorkSize, stageRef,
    zoom, pan, cssW, cssH, viewportSize, lutPresets, bypassPreview, splitCompare, splitPos, showClipping,
    showMaskOverlay, activeTool, activeMaskId, cropMode, settings, agentCtxRef, handleUpdateParams, handleCommitHistory,
  });

  autoLocateRef.current = (nextParams: DevelopParams) => {
    const engine = engineRef.current;
    if (!engine || loadedPhotoIdRef.current !== currentPhoto.id) return null;
    return engine.findLightSource(nextParams);
  };

  const handleLocateLight = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || loadedPhotoIdRef.current !== currentPhoto.id) return;
    const found = engine.findLightSource(params);
    if (!found) {
      showToast(t('light.locateNone'));
      return;
    }
    handleUpdateParams({ lightX: found.x, lightY: found.y });
    handleCommitHistory(t('history.lightSource'));
  }, [currentPhoto.id, engineRef, loadedPhotoIdRef, params, handleUpdateParams, handleCommitHistory, showToast]);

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

  const handleSaveCustomPreset = (name: string, fromParams?: DevelopParams) => {
    if (!fromParams && (!hasPhoto || currentPhoto.sidecarState === 'summary')) return;
    const p = cloneParams(fromParams ?? params);
    const custom: PresetItem = {
      id: `custom-${Date.now()}`,
      name,
      category: 'custom',
      categoryLabel: t('preset.user'),
      badge: 'USER',
      description: t('preset.userDesc'),
      params: { ...p, masks: [], overlays: [], crop: createDefaultParams().crop },
    };
    setPresets((prev) => {
      const next = [custom, ...prev];
      persistCustomPresets(next);
      return next;
    });
    showToast(t('toast.presetSaved', { name }));
  };

  const handleDeleteCustomPreset = (id: string) => {
    const target = regularPresets.find((p) => p.id === id && p.category === 'custom');
    if (!target) return;
    setPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      persistCustomPresets(next);
      return next;
    });
    showToast(t('toast.presetDeleted', { name: target.name }));
  };


  const handleCopySettings = useStableCallback(() => {
    if (!hasPhoto || currentPhoto.sidecarState === 'summary') return;
    setCopiedParams(cloneParams(params));
    showToast(t('toast.copied'));
  });

  const handlePasteSettings = useStableCallback(() => {
    if (!copiedParams || !hasPhoto || currentPhoto.sidecarState === 'summary') return;
    const next = { ...cloneParams(copiedParams), crop: cloneParams(params.crop) };
    handleUpdateParams(next);
    handleCommitHistory(t('hist.paste'), next);
    showToast(t('toast.pasted'));
  });

  const openAiVisibility = useCallback(
    async (id: string) => {
      await ensureHydrated(id).catch(() => null);
      setAiVisibilityId(id);
    },
    [ensureHydrated]
  );

  agentCtxRef.current = buildAgentContext({
    workspace, hasPhoto, moduleMode, presets, tags: settings.tags,
    aiStatus: aiStatus[currentPhoto.id] ?? {}, engine: engineRef.current, loadedPhotoId,
    setModuleMode, autoTone: handleAutoTone,
  });

  useEffect(() => {
    if (!vrcpa?.onMcpCall) return;
    const agent = createAgent(
      () => {
        const context = agentCtxRef.current;
        if (context.loadedPhotoId === context.currentPhoto.id) ensureLutAssets(context.params, context.engine);
        return context;
      },
      (tool) => setAiActivity({ tool, at: Date.now() })
    );
    return vrcpa.onMcpCall(agent);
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

  useEffect(() => {
    publishStudioDiagnostics({
      params, engineRef, aiStatus, photos, photoStore, workspace, presets, handleUpdateParams, handleCommitHistory, handleApplyPreset,
      handleAutoTone, handleExportCurrentImage, handleApplyXSplit, setCurrentPhotoId, setModuleMode,
      setActiveTool, setActiveMaskId, setActiveComponentId, ensureHydrated, savePhotos, updatePhotoMeta, loadWorkspace,
    });
  });

  // Stable handlers for memoized panels: a slider tick re-renders App but must not re-render these.
  const left = {
    applyPreset: useStableCallback(handleApplyPreset),
    changePresetIntensity: useStableCallback((presetIntensity: number) => handleUpdateParams({ presetIntensity })),
    commitPresetIntensity: useStableCallback((label: string) => handleCommitHistory(label)),
    saveCustomPreset: useStableCallback(handleSaveCustomPreset),
    deleteCustomPreset: useStableCallback(handleDeleteCustomPreset),
    createSnapshot,
    applySnapshot,
    deleteSnapshot,
    jumpHistory: useStableCallback(handleJumpHistory),
    resetAll: useStableCallback(handleResetAll),
    importLutFiles: useStableCallback(onImportLutFiles),
    deleteLutPreset: useStableCallback(onDeleteLutPreset),
  };

  const openPhotoInDevelop = (id: string) => {
    if (!photoStore.find(id)) return;
    resetSelection();
    setCurrentPhotoId(id);
    setModuleMode('develop');
  };
  const stableOpenPhotoInDevelop = useStableCallback(openPhotoInDevelop);
  const onLiveShutter = useLiveCamCapture({ workspace, photoStore, addEntriesToGallery, ensureHydrated, openPhotoInDevelop: stableOpenPhotoInDevelop, showToast });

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

  const hostState = { hasPhoto, isDesktop: !!vrcpa, hasVrcPhoto: !!currentPhoto.vrc, moduleMode, mcpEnabled: showAiVisibility };
  useEffect(() => notifyGuideHostState(), [hostState.hasPhoto, hostState.isDesktop, hostState.hasVrcPhoto, hostState.moduleMode, hostState.mcpEnabled]);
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
        case 'enterLiveCam':
          if (liveCamSupported) {
            updateSettings({ livecam: { ...settings.livecam, enabled: true } });
            handleSelectModuleMode('livecam');
          }
          break;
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
        case 'showLutPresets':
          if (ensureGuideDevelop()) {
            setLeftSections((sections) => ({ ...sections, presets: true }));
            setPresetCategory('lut');
          }
          break;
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
          setAiVisibilityId(null);
          dismissOnboarding();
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

  const handleImportClick = async () => {
    if (vrcpa) {
      if (!workspace) return;
      try {
        addEntries(await vrcpa.importDialog());
      } catch (err) {
        showToast(t('toast.importFailed', { err: (err as Error).message }));
      }
    } else fileInputRef.current?.click();
  };

  const handleSaveCurrent = () => {
    if (!hasPhoto) return;
    if (!vrcpa) {
      showToast(t('toast.webNoSave'));
      return;
    }
    savePhotos([currentPhoto.id]);
  };
  const handleSaveAll = () => {
    if (!vrcpa) {
      showToast(t('toast.webNoSave'));
      return;
    }
    const ids = photoStore.get().filter(isPhotoDirty).map(p => p.id);
    if (!ids.length) showToast(t('toast.nothingToSave'));
    else savePhotos(ids);
  };

  // Web 预览版无持久化：有未保存修改时关闭/刷新页面前提示
  useEffect(() => {
    if (vrcpa) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasWebEdits = photoStore.get().some((p) => p.historyIndex > 0 || p.pendingEdit || p.metaDirty);
      if (!hasWebEdits) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [photoStore]);

  // 删除正在筛选的标签时自动重置胶片带标签筛选
  useEffect(() => {
    if (tagFilter !== 'all' && !settings.tags.some((x) => x.id === tagFilter)) {
      setTagFilter('all');
    }
  }, [tagFilter, settings.tags]);

  const { lastAutoSave } = useAutoSave({ photoStore, currentPhotoId, workspace, settings, savePhotos });

  const cursorUvRef = useRef<{ u: number; v: number } | null>(null);
  const { altDown, setAltDown, spaceDown, setSpaceDown, spaceDownRef } = useKeyboardShortcuts({
    actions: { save: handleSaveCurrent, saveAll: handleSaveAll, importPhotos: handleImportClick },
    currentPhoto, hasPhoto, studioVisible, moduleMode, activeTool, guideHost, outDims, viewportSize, cssW, cssH, dpr,
    zoom, pan, cursorUvRef, maxZoom, zoom100,
    setZoom, setPan, setBrush, setActiveTool, setModuleMode, setSettingsOpen, setBypassPreview, setSplitCompare,
    setShowClipping, setWbPickerActive, setSamplingColor, openExport, toggleMaskOverlay,
    handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast,
  });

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
        photoStore.set((prev) => [...prev, newPhoto]);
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

  const {
    cursorUv, setCursorUv, cursorRgb, setCursorRgb, setDragMode, setDraggingSplit, cropK, overlay, brushRingPx,
    handleApplyAspect, handleApplyXSplit, startHandleDrag, handleCanvasPointerDown, handleCanvasPointerMove, handleCanvasPointerUp,
  } = useCanvasInteraction({
    stageRef, engineRef, spaceDownRef, panStartRef, workSize, outDims, viewportSize, cssW, cssH, pan, zoom,
    isPanning, setPan, setIsPanning, setSplitPos, params, activeMask, activeComp, isLightMask,
    cropMode, maskToolOn, brushOn, brush, wbPickerActive, setWbPickerActive, samplingColor,
    handleUpdateParams, handleCommitHistory, showToast,
  });
  cursorUvRef.current = cursorUv;

  useEffect(() => {
    setDragMode(null);
    setIsPanning(false);
  }, [activeTool, currentPhoto.id, setDragMode, setIsPanning]);

  const browseDir = (current: string) => (vrcpa ? vrcpa.chooseDirectory(current || workspace || undefined) : Promise.resolve(null));

  const handleImportPresetFile = (file: File | undefined) => {
    if (!file) return;
    if (!hasPhoto || currentPhoto.sidecarState === 'summary') {
      showToast(t('lib.noPhoto'));
      if (presetInputRef.current) presetInputRef.current.value = '';
      return;
    }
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

  const photoAiStatus = aiStatus[currentPhoto.id] ?? {};
  const currentDirty = hasPhoto && isPhotoDirty(currentPhoto);
  const filmstrip = {
    selectPhoto: useStableCallback((id: string) => {
      setCurrentPhotoId(id);
      setActiveMaskId(null);
      setActiveComponentId(null);
    }),
    contextMenu: useStableCallback((e: React.MouseEvent, id: string) => {
      e.preventDefault();
      setCurrentPhotoId(id);
      setActiveMaskId(null);
      setActiveComponentId(null);
      setCtxMenu({ id, x: e.clientX, y: e.clientY });
    }),
    copySettings: useStableCallback(handleCopySettings),
    pasteSettings: useStableCallback(handlePasteSettings),
    importPhotos: useStableCallback(handleImportClick),
  };

  useEffect(() => {
    const offset = !studioVisible
      ? '24px'
      : moduleMode === 'more'
        ? '24px'
        : moduleMode === 'livecam'
          ? '216px'
          : '158px';
    document.documentElement.style.setProperty('--toast-bottom-offset', offset);
    return () => {
      document.documentElement.style.removeProperty('--toast-bottom-offset');
    };
  }, [studioVisible, moduleMode]);

  const importDroppedPaths = useStableCallback(async (paths: string[]) => {
    if (!vrcpa || !workspace || !paths.length) return;
    try {
      addEntries(await vrcpa.importPaths(paths));
    } catch (err) {
      showToast(t('toast.importFailed', { err: (err as Error).message }));
    }
  });

  // Sync settings/LUT changes, captured shots, and UI requests from standalone Windows LiveCam Helper (Tauri)
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    if (vrcpa?.onSettingsUpdated) {
      unsubs.push(vrcpa.onSettingsUpdated((next) => applyExternalSettings(next)));
    }
    if (vrcpa?.onLutsChanged) {
      unsubs.push(
        vrcpa.onLutsChanged(() => {
          void reloadLuts().then((refs) => setLutPresets(refs.map(lutPreset))).catch(() => {});
        }),
      );
    }
    const ext = vrcpa?.livecamExtension;
    if (ext) {
      unsubs.push(
        ext.onHelperEvent((ev) => {
          if (ev.type === 'openSettings') {
            setSettingsTab((ev.tab as SettingsTabKey | undefined) ?? 'extra');
            setSettingsOpen(true);
          } else if (ev.type === 'openManual') {
            openManual(ev.topicId ?? 'settings-livecam');
          }
        }),
      );
      unsubs.push(
        ext.onCaptured((ev) => {
          const root = workspace;
          const rel = ev.rel;
          const entry = ev.entry;
          if (!root || !rel || !entry) return;
          if (ev.size) setLastShotSize(ev.size);
          const id = `${root}|${rel}`;
          if (!photoStore.find(id)) addEntriesToGallery(root, [entry]);
          void ensureHydrated(id)
            .then(() => {
              if (!photoStore.find(id)) return;
              const stamp = newHistoryStamp(timeString());
              const rawGuide = ev.guide ?? getSettings().livecam.guide;
              const aspect = LIVE_GUIDE_ASPECTS.includes(rawGuide?.aspect as LiveGuideAspect)
                ? (rawGuide!.aspect as LiveGuideAspect)
                : 'original';
              photoStore.update(id, (photo) => {
                let nextParams = ev.liveParams
                  ? mergeLiveGrade(photo.params, { ...createDefaultParams(), ...ev.liveParams })
                  : photo.params;
                const w = ev.size?.width ?? photo.width;
                const h = ev.size?.height ?? photo.height;
                if (rawGuide?.cropOnEdit && aspect !== 'original') {
                  nextParams = cropToAspect(nextParams, w, h, aspect);
                }
                return commitHistory({ ...photo, params: nextParams, pendingEdit: true }, t('livecam.history.grade'), undefined, stamp);
              });
              const name = entry.rel.split('/').at(-1) ?? entry.rel;
              if (ev.autoEdit) {
                stableOpenPhotoInDevelop(id);
                showToast(t('livecam.toast.opened', { name }));
              } else {
                showToast(t('livecam.toast.graded', { name }));
              }
            })
            .catch(() => {});
        }),
      );
    }
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [workspace, photoStore, addEntriesToGallery, ensureHydrated, stableOpenPhotoInDevelop, showToast]);

  // DG-4: notify once on startup when legacy Electron `enc:` API keys require one-time re-entry
  const legacyKeyNotifiedRef = useRef(false);
  useEffect(() => {
    if (legacyKeyNotifiedRef.current || !vrcpa?.aiKeyStatus) return;
    legacyKeyNotifiedRef.current = true;
    void vrcpa
      .aiKeyStatus()
      .then((status) => {
        if (status.legacyKeysNeedReentry && status.legacyKeysNeedReentry.length > 0) {
          showToast(t('sb.legacyReentryToast'), { timeout: 6000 });
        }
      })
      .catch(() => {});
  }, [showToast]);

  useEffect(() => {
    if (!vrcpa?.onFileDrop) return;
    return vrcpa.onFileDrop((paths) => {
      if (moduleMode === 'more' || moduleMode === 'livecam') return;
      if (document.querySelector('.modal__backdrop:not([data-exiting="true"]) :is([role="dialog"], [role="alertdialog"])')) return;
      void importDroppedPaths(paths);
    });
  }, [importDroppedPaths, moduleMode]);

  const handleDrop = async (files: FileList) => {
    if (!vrcpa) {
      handleFilesSelected(files);
      return;
    }
    if (!workspace) return;
    const paths = Array.from(files)
      .map((f) => vrcpa!.pathForFile(f))
      .filter((p): p is string => !!p);
    await importDroppedPaths(paths);
  };

  const stableOpenExport = useStableCallback(openExport);
  const stableOpenManual = useStableCallback(openManual);
  const stableImportClick = useStableCallback(handleImportClick);
  const stableSaveCurrent = useStableCallback(handleSaveCurrent);
  const stableSaveAll = useStableCallback(handleSaveAll);
  const stableCopyVrcText = useStableCallback((text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(t('vrc.copied', { text })))
      .catch(() => showToast(t('toast.actionFailed', { err: 'clipboard' })));
  });
  const stableToggleVrcInfo = useStableCallback(() => updateSettings({ vrcInfoCollapsed: !settings.vrcInfoCollapsed }));

  const settingsModal = (
    <SettingsModal
      open={settingsOpen}
      onClose={() => setSettingsOpen(false)}
      isDesktop={!!vrcpa}
      workspace={workspace}
      vrcImportState={vrcImportState?.workspace === workspace ? vrcImportState : null}
      onBrowseDir={browseDir}
      onDeleteTag={deleteTag}
      initialTab={settingsTab}
      hasUpdate={hasUpdate}
      onResetDone={() => showToast(t('settings.resetDone'))}
      onReplayOnboarding={replayOnboarding}
    />
  );

  if (!studioVisible) {
    return (
      <>
        <WelcomeScreen
          recent={recentWs}
          busy={wsBusy}
          error={wsError}
          onChoose={() => loadWorkspace(() => vrcpa!.chooseWorkspace())}
          onOpen={(dir) => loadWorkspace(() => vrcpa!.openWorkspace(dir))}
          onForget={async (dir) => {
            clearLastWorkspacePhoto(dir);
            setRecentWs(await vrcpa!.forgetWorkspace(dir));
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          hasUpdate={hasUpdate}
        />
        {settingsModal}
        <VrcWorkspaceDialog ask={vrcAsk} onConfirm={() => answerVrcFolder(true)} onCancel={() => answerVrcFolder(false)} />
      </>
    );
  }

  return (
    <div
      className={`vrcpa-shell is-${moduleMode}`}
      onDragOver={(e) => {
        if (moduleMode === 'more' || moduleMode === 'livecam') return;
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        if (document.querySelector('.modal__backdrop:not([data-exiting="true"]) :is([role="dialog"], [role="alertdialog"])')) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        if (moduleMode === 'more' || moduleMode === 'livecam') return;
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        if (document.querySelector('.modal__backdrop:not([data-exiting="true"]) :is([role="dialog"], [role="alertdialog"])')) return;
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

      <TopBar
        workspace={workspace}
        wsBusy={wsBusy}
        loadWorkspace={loadWorkspace}
        manualTrigger={manualTrigger}
        openManual={stableOpenManual}
        moduleMode={moduleMode}
        setModuleMode={handleSelectModuleMode}
        liveCamEnabled={liveCamEnabled}
        liveCamOn={liveCamOn}
        lastAutoSave={lastAutoSave}
        settings={settings}
        handleImportClick={stableImportClick}
        dirtyCount={dirtyCount}
        currentDirty={currentDirty}
        handleSaveCurrent={stableSaveCurrent}
        handleSaveAll={stableSaveAll}
        hasPhoto={hasPhoto}
        presetInputRef={presetInputRef}
        openExport={stableOpenExport}
        aiBusy={aiBusy}
        aiActivity={aiActivity}
        hasUpdate={hasUpdate}
        setSettingsTab={setSettingsTab}
        setSettingsOpen={setSettingsOpen}
      />

      <MoreFeaturesView photos={photos} active={moduleMode === 'more'} onEditPhoto={stableOpenPhotoInDevelop} getPhotos={photoStore.get} />

      {hasInlineLiveCam && liveCamEnabled && (moduleMode === 'livecam' || vcamRunning) && (
        <div className="livecam-bg-host" hidden={moduleMode !== 'livecam'}>
        <LiveCamView
          pageActive={moduleMode === 'livecam'}
          onShutter={onLiveShutter}
          presets={presets}
          missingLut={null}
          onSaveCustomPreset={handleSaveCustomPreset}
          onImportLutFiles={onImportLutFiles}
          onDeleteLutPreset={onDeleteLutPreset}
          showToast={showToast}
          openManual={openManual}
          openSettings={(tab) => {
            setSettingsTab(tab);
            setSettingsOpen(true);
          }}
        />
        </div>
      )}

      <div className="studio-workspace-host" hidden={moduleMode === 'more' || moduleMode === 'livecam'}>
      <div className="studio-main-workspace">
        {moduleMode !== 'library' && (
        <LeftSidebar
          hasPhoto={hasPhoto && currentPhoto.sidecarState !== 'summary'}
          openSections={leftSections}
          onChangeOpenSections={setLeftSections}
          activeCategory={presetCategory}
          setActiveCategory={setPresetCategory}
          presets={presets}
          activePresetId={params.activePresetId}
          presetIntensity={params.presetIntensity}
          onApplyPreset={left.applyPreset}
          onChangePresetIntensity={left.changePresetIntensity}
          onCommitPresetIntensity={left.commitPresetIntensity}
          onSaveCustomPreset={left.saveCustomPreset}
          onDeleteCustomPreset={left.deleteCustomPreset}
          snapshots={currentPhoto.snapshots}
          onCreateSnapshot={left.createSnapshot}
          onApplySnapshot={left.applySnapshot}
          onDeleteSnapshot={left.deleteSnapshot}
          history={currentPhoto.history}
          historyIndex={currentPhoto.historyIndex}
          onJumpHistory={left.jumpHistory}
          onResetAll={left.resetAll}
          onImportLutFiles={left.importLutFiles}
          onDeleteLutPreset={left.deleteLutPreset}
          missingLut={missingLut}
        />
        )}

        <main className="center-stage" {...guideAnchor('stage')}>
          {moduleMode === 'develop' && hasPhoto && currentPhoto.sidecarState !== 'summary' && (
            <CanvasToolbar
              currentPhoto={currentPhoto}
              handleUndo={handleUndo}
              handleRedo={handleRedo}
              splitCompare={splitCompare}
              setSplitCompare={setSplitCompare}
              bypassPreview={bypassPreview}
              setBypassPreview={setBypassPreview}
              zoom={zoom}
              setZoom={setZoom}
              setPan={setPan}
              cssW={cssW}
              dpr={dpr}
              outDims={outDims}
              maxZoom={maxZoom}
              collapsed={settings.canvasToolbarCollapsed}
              onToggle={() => updateSettings({ canvasToolbarCollapsed: !settings.canvasToolbarCollapsed })}
            />
          )}
          {moduleMode === 'develop' && hasPhoto && !cropMode && (currentPhoto.vrc || sbOn || showAiVisibility) && (
            <VrcInfoCard
              meta={currentPhoto.vrc ?? undefined}
              onOpenAiVisibility={showAiVisibility ? () => openAiVisibility(currentPhoto.id) : undefined}
              shadowban={
                sbOn
                  ? {
                      state: sbState[currentPhoto.id] ?? { status: 'idle' },
                      onRecheck: () => runShadowban(currentPhoto.id),
                      onOpenSettings: () => {
                        setSettingsTab('mcp');
                        setSettingsOpen(true);
                      },
                    }
                  : undefined
              }
              collapsed={settings.vrcInfoCollapsed}
              onToggle={stableToggleVrcInfo}
              onCopy={stableCopyVrcText}
            />
          )}
          {moduleMode === 'library' && (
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
              onOpenPhoto={openPhotoInDevelop}
              onContextMenuPhoto={(id, x, y) => setCtxMenu({ id, x, y })}
              onRefresh={refreshWorkspace}
              onRevealWorkspace={() => vrcpa?.reveal()}
              onImport={handleImportClick}
            />
          )}
          {moduleMode === 'develop' && !hasPhoto && (
            <div className="library-empty">
              <ImagePlus size={36} />
              <p>{t('lib.noPhoto')}</p>
              <Button size="sm" variant="primary" onPress={handleImportClick}>
                <ImagePlus size={14} /> {t('top.import')}
              </Button>
            </div>
          )}
          {moduleMode === 'develop' && hasPhoto && currentPhoto.sidecarState === 'summary' && (
            <LibraryLoadStatus state={{ status: hydrationError?.id === currentPhoto.id ? 'error' : 'done', loaded: 0, skipped: 0, limited: false,
              error: hydrationError?.id === currentPhoto.id ? t('toast.openFailed', { name: currentPhoto.name, err: hydrationError.message }) : undefined }}
              meta={{ done: 0, total: 1, errors: 0 }} centered
              onRetry={() => { void ensureHydrated(currentPhoto.id).catch(() => {}); }} />
          )}
          {keepEngineMounted && (
            <div
              ref={viewportRef}
              hidden={moduleMode !== 'develop'}
              className={`canvas-viewport ${
                isPanning ? 'cursor-grabbing' : spaceDown ? 'cursor-grab' : cropMode ? 'cursor-rotate' : wbPickerActive || samplingColor ? 'cursor-eyedropper' : brushOn ? 'cursor-brush' : zoom > 1 ? 'cursor-grab' : ''
              }`}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              onLostPointerCapture={handleCanvasPointerUp}
              onDragStart={(e) => e.preventDefault()}
              onPointerLeave={() => {
                setCursorUv(null);
                setCursorRgb(null);
              }}
            >
              <canvas ref={glCanvasRef} className="webgl-main-canvas" />
              <div
                ref={stageRef}
                className="canvas-stage-inner"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  width: cssW,
                  height: cssH,
                  ['--handle-scale' as string]: String(1 / Math.max(0.25, zoom)),
                } as React.CSSProperties}
              >

                {activeTool === 'develop' &&
                  !bypassPreview &&
                  !splitCompare &&
                  !cropMode &&
                  ((params.flareAmount ?? 0) > 0 || (params.leakAmount ?? 0) > 0 || (params.raysAmount ?? 0) > 0) && (
                    <LightSourceHandle
                      key={currentPhoto.id}
                      x={params.lightX ?? DEFAULT_LIGHT_POS.x}
                      y={params.lightY ?? DEFAULT_LIGHT_POS.y}
                      width={cssW}
                      height={cssH}
                      zoom={zoom}
                      panning={spaceDown}
                      onChange={(pos) => handleUpdateParams(pos)}
                      onCommit={() => handleCommitHistory(t('history.lightSource'))}
                    />
                  )}

                {activeTool === 'layers' && !bypassPreview && !splitCompare && (
                  <OverlayHandles layers={params.overlays ?? []} selectedId={activeOverlayId} onSelect={setActiveOverlayId}
                    width={cssW} height={cssH} zoom={zoom} panning={spaceDown} onChange={overlays => handleUpdateParams({ overlays })}
                    onCommit={() => handleCommitHistory(t('layers.transform'))} />
                )}

                {splitCompare && !bypassPreview && !cropMode && (
                  <div
                    className={`split-wipe-line ${Math.abs(splitPos - 0.5) < 0.002 ? 'is-centered' : ''}`}
                    style={{ left: `${splitPos * 100}%` }}
                    title={t('export.compare.centerTip')}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || spaceDownRef.current) return;
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDraggingSplit(true);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                      setDraggingSplit(false);
                    }}
                    onPointerCancel={(e) => {
                      e.stopPropagation();
                      setDraggingSplit(false);
                    }}
                    onLostPointerCapture={() => {
                      setDraggingSplit(false);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setSplitPos(0.5);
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
                    draggable={false}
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
                      <div key={h} className={`crop-handle crop-${h}`} draggable={false} onPointerDown={startHandleDrag(`crop-${h}` as DragMode)} />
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

        {moduleMode !== 'library' && (
        <RightDevelopDock
          disabled={!hasPhoto || currentPhoto.sidecarState === 'summary'}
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
          autoToneBusy={autoToneBusy}
          onAiPortraitOneClick={handleAiPortraitOneClick}
          onApplyAspect={handleApplyAspect}
          onApplyXSplit={handleApplyXSplit}
          outSize={cropDims}
          subjectAiStatus={photoAiStatus.subject ?? 'idle'}
          onRetrySubjectAi={() => recomputeAi('subject')}
          onLocateLight={handleLocateLight}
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
            onRecomputeAi: recomputeAi,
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
          portraitAiStatus={
            PORTRAIT_KINDS.some((k) => photoAiStatus[k] === 'loading')
              ? 'loading'
              : PORTRAIT_KINDS.some((k) => photoAiStatus[k] === 'error')
                ? 'error'
                : photoAiStatus.faceSkin === 'ready'
                  ? 'ready'
                  : photoAiStatus.faceSkin === 'empty'
                    ? 'empty'
                    : 'idle'
          }
          onRetryPortraitAi={() => recomputeAi('faceSkin')}
        />
        )}
      </div>

      <Filmstrip
        hasPhoto={hasPhoto && currentPhoto.sidecarState !== 'summary'}
        photoStore={photoStore}
        catalogVersion={catalogVersion}
        currentPhotoId={currentPhoto.id}
        onSelectPhoto={filmstrip.selectPhoto}
        onUpdatePhotoMeta={updatePhotoMeta}
        onContextMenu={filmstrip.contextMenu}
        tags={settings.tags}
        tagFilter={tagFilter}
        onChangeTagFilter={setTagFilter}
        minRatingFilter={minRatingFilter}
        onChangeRatingFilter={setMinRatingFilter}
        flagFilter={flagFilter}
        onChangeFlagFilter={setFlagFilter}
        colorFilter={colorFilter}
        onChangeColorFilter={setColorFilter}
        onCopySettings={filmstrip.copySettings}
        onPasteSettings={filmstrip.pasteSettings}
        hasCopiedSettings={Boolean(copiedParams)}
        onImportClick={filmstrip.importPhotos}
      />

      </div>
      <ExportModal
        open={exportOpen}
        exportBusy={exportTask?.status === 'running'}
        onClose={() => setExportOpen(false)}
        currentPhoto={currentPhoto}
        allPhotos={photos}
        isDesktop={!!vrcpa}
        workspace={workspace}
        engineRef={engineRef}
        loadedPhotoIdRef={loadedPhotoIdRef}
        initialSplitPos={splitCompare ? splitPos : 0.5}
        onBrowseDir={browseDir}
        onExport={handleRunExport}
        onExportCompare={handleExportCompareImage}
        onCopyCompare={handleCopyCompareImage}
        onExportTimelapse={handleExportTimelapse}
        splitCount={xSplit?.count ?? 1}
        onExportPresetJson={handleExportPresetJson}
        onExportLut={hasPhoto ? () => { setExportOpen(false); setLutExportOpen(true); } : undefined}
      />
      <ExportStatusBar
        task={exportTask}
        onCancel={cancelExportTask}
        onRetry={retryExportTask}
        onDismiss={dismissExportTask}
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
        onReplayOnboarding={replayOnboarding}
      />
      <WorkspaceOnboardingModal open={onboardingOpen} workspace={workspace}
        vrcImportState={vrcImportState?.workspace === workspace ? vrcImportState : null}
        liveCamSupported={liveCamSupported} liveCamEnabled={settings.livecam.enabled}
        onClose={dismissOnboarding} onComplete={completeOnboarding} />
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
          setSettingsTab('general');
          setSettingsOpen(true);
          setCtxMenu(null);
        }}
        onOpenAiVisibility={vrcpa ? openAiVisibility : undefined}
        onMakeBorder={(id) => { setModuleMode('more'); openBorderEditor(id); }}
        onDelete={vrcpa ? deletePhoto : undefined}
      />
      {(() => {
        const aiVisibilityPhoto = aiVisibilityId ? photos.find((p) => p.id === aiVisibilityId) ?? null : null;
        return (
          <AiVisibilityModal
            photo={aiVisibilityPhoto}
            onClose={() => setAiVisibilityId(null)}
            onSave={async (next) => {
              if (!aiVisibilityPhoto) return false;
              const ok = await updateAiPrivacy(aiVisibilityPhoto.id, next);
              if (!ok) showToast(t('toast.readFailed', { name: aiVisibilityPhoto.name }));
              return ok;
            }}
          />
        );
      })()}
    </div>
  );
};
