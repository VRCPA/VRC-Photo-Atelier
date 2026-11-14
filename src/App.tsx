import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture,
  Columns,
  Download,
  Eye,
  Folder,
  FolderOpen,
  Grid,
  ImagePlus,
  RefreshCw,
  Redo2,
  Save,
  Settings2,
  Sliders,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button, Tabs, toast } from '@heroui/react';
import {
  AiMaskKind,
  BrushStroke,
  ColorLabel,
  CropSettings,
  DevelopParams,
  MaskComponent,
  MaskLayer,
  PhotoItem,
  PresetItem,
  SnapshotItem,
} from './types/editor';
import {
  BUILTIN_PRESETS,
  presetName,
  cloneParams,
  createDefaultParams,
  sanitizeParams,
} from './constants/defaults';
import { WebGLPhotoEngine } from './engine/WebGLEngine';
import { decodeUserImageFile, loadPhotoSource } from './engine/imageLoader';
import { buildSidecar, currentHistoryId, isPhotoDirty, photoFromEntry, rps, SIDECAR_EXT } from './workspace/workspace';
import { WelcomeScreen } from './components/WelcomeScreen';
import { computeGeometry, outputSize, outputToSource, sourceToOutput } from './engine/geometry';
import { computeAutoTone, neutralWhiteBalance } from './engine/autoTone';
import { getAiMask, getPeople } from './ai/segmentation';
import { LeftSidebar } from './components/LeftSidebar';
import { RightDevelopDock } from './components/RightDevelopDock';
import { Filmstrip } from './components/Filmstrip';
import { ExportModal } from './components/ExportModal';
import { SettingsModal } from './components/SettingsModal';
import { AmbientBackdrop, IconButton, Tip } from './components/ui';
import type { AiStatus, BrushSettings } from './components/MaskingPanel';
import { t, timeString, useT } from './i18n';
import { ExportSettings, getSettings, updateSettings, useSettings } from './settings/settings';
import { buildExportName, exportScale, FORMAT_MIME } from './export/exportUtils';

type DragMode =
  | null
  | 'linear-p1'
  | 'linear-p2'
  | 'linear-move'
  | 'radial-center'
  | 'radial-rx'
  | 'radial-ry'
  | 'brush'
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

const PORTRAIT_KINDS: AiMaskKind[] = ['faceSkin', 'bodySkin', 'sclera', 'iris', 'teeth'];

const ASPECTS: Record<string, number> = {
  '1:1': 1,
  '4:5': 4 / 5,
  '3:2': 3 / 2,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

function maskNeedsAi(masks: MaskLayer[]): AiMaskKind[] {
  const out = new Set<AiMaskKind>();
  masks.forEach((m) => {
    if (!m.enabled) return;
    m.components.forEach((c) => c.type === 'ai' && c.aiKind && out.add(c.aiKind));
  });
  return [...out];
}

function portraitActive(p: DevelopParams) {
  return p.skinSmooth > 0 || p.skinUnify > 0 || p.skinWhiten > 0 || p.skinRuddy !== 0 || p.faceSlim > 0 || p.eyeBrighten > 0 || p.teethWhiten > 0;
}

/** 没有照片时使用的占位（保证各 hook 稳定运行） */
const EMPTY_PHOTO: PhotoItem = {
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

export const App: React.FC = () => {
  useT(); // 语言切换时重新渲染
  const settings = useSettings();
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [currentPhotoId, setCurrentPhotoId] = useState<string>('');
  const [moduleMode, setModuleMode] = useState<'develop' | 'library'>('library');
  // 工作目录（桌面版）
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [wsReady, setWsReady] = useState(!rps);
  const [wsBusy, setWsBusy] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [recentWs, setRecentWs] = useState<string[]>([]);
  const photosRef = useRef<PhotoItem[]>([]);
  photosRef.current = photos;
  const [presets, setPresets] = useState<PresetItem[]>(BUILTIN_PRESETS);

  const [bypassPreview, setBypassPreview] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [showClipping, setShowClipping] = useState(false);
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);

  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const [activeTool, setActiveTool] = useState<'develop' | 'crop' | 'mask'>('develop');
  const [wbPickerActive, setWbPickerActive] = useState(false);
  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [activeComponentId, setActiveComponentId] = useState<string | null>(null);
  const [brush, setBrush] = useState<BrushSettings>({ radius: 0.05, feather: 60, flow: 70, erase: false });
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
  const [colorFilter, setColorFilter] = useState<ColorLabel | 'all'>('all');
  const [copiedParams, setCopiedParams] = useState<DevelopParams | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const cropMode = activeTool === 'crop';

  const lastToast = useRef<string | null>(null);
  const showToast = useCallback((msg: string) => {
    // 同类提示只保留最新一条（例如连续按星级键）
    if (lastToast.current) toast.close(lastToast.current);
    lastToast.current = toast(msg, { timeout: 2800 });
  }, []);

  const ensureEngine = useCallback((): WebGLPhotoEngine | null => {
    const canvas = glCanvasRef.current;
    if (!canvas) return null;
    if (!engineRef.current || engineRef.current.getCanvas() !== canvas) {
      try {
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

  const fit = Math.min(viewportSize.w / outDims.w, viewportSize.h / outDims.h);
  const cssW = Math.max(1, Math.round(outDims.w * fit));
  const cssH = Math.max(1, Math.round(outDims.h * fit));
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  /** 1:1（100%）时的缩放倍数 */
  const zoom100 = Math.max(1, outDims.w / (cssW * dpr));
  const maxZoom = Math.max(8, zoom100 * 4);

  /* ------------------------------ 载入图像 ------------------------------ */

  useEffect(() => {
    if (!hasPhoto || moduleMode !== 'develop') return;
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
        console.error('Failed to load image:', err);
        showToast(t('toast.openFailed', { name: currentPhoto.name, err: (err as Error)?.message || t('toast.openFailedHint') }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPhoto.id, currentPhoto.url, moduleMode, ensureEngine]);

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
      const job = async () => {
        const raw = await getAiMask(photoId, src, kind);
        let faces = null;
        if (isPeople) faces = (await getPeople(photoId, src)).faces;
        return { raw, faces };
      };
      job()
        .then(({ raw, faces }) => {
          if (loadedPhotoIdRef.current !== photoId || engineRef.current !== engine) return;
          let nonEmpty = false;
          if (raw) {
            let cnt = 0;
            for (let i = 0; i < raw.data.length; i += 7) if (raw.data[i] > 128) cnt++;
            nonEmpty = cnt > 3;
          }
          if (raw && nonEmpty) engine.setAiMask(kind, raw);
          if (faces) engine.setFaces(faces);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], [kind]: nonEmpty ? 'ready' : 'empty' } }));
          setAiTick((t) => t + 1);
        })
        .catch((err) => {
          console.error('AI mask failed', kind, err);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], [kind]: 'error' } }));
          showToast(t('toast.aiFailed', { err: (err as Error).message }));
        });
    },
    [showToast]
  );

  const neededAi = useMemo(() => {
    const k = new Set(maskNeedsAi(params.masks));
    if (portraitActive(params)) PORTRAIT_KINDS.forEach((x) => k.add(x));
    return [...k].sort().join(',');
  }, [params]);

  useEffect(() => {
    const engine = engineRef.current;
    const photoId = loadedPhotoIdRef.current;
    if (!engine || !photoId || photoId !== currentPhoto.id || !neededAi) return;
    const st = aiStatus[photoId] ?? {};
    neededAi.split(',').forEach((kind) => {
      const k = kind as AiMaskKind;
      if (engine.hasAiMask(k)) return;
      const s = st[k];
      if (s === 'loading' || s === 'empty' || s === 'error') return;
      requestAi(k);
    });
    // 注：切换照片后引擎 AI 纹理被清空，上面的循环会从缓存重新灌入（瞬间完成）
  }, [neededAi, loadedPhotoId, currentPhoto.id, aiStatus, requestAi]);

  /* ------------------------------ 渲染 ------------------------------ */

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
      engine.render(params, { ...renderOpts, view: computeView() });
    } catch (e) {
      console.error(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, renderOpts, loadedPhotoId, aiTick, moduleMode, zoom, pan, cssW, cssH, viewportSize]);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, renderOpts, loadedPhotoId, aiTick, moduleMode]);

  /* ------------------------------ 参数 / 历史 ------------------------------ */

  const handleUpdateParams = useCallback(
    (patch: Partial<DevelopParams>) => {
      setPhotos((prev) =>
        prev.map((p) => (p.id === currentPhoto.id ? { ...p, params: { ...p.params, ...patch }, pendingEdit: true } : p))
      );
    },
    [currentPhoto.id]
  );

  const handleCommitHistory = useCallback(
    (label: string, explicitParams?: DevelopParams) => {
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
    [currentPhoto.id]
  );

  const handleJumpHistory = useCallback(
    (targetIdx: number) => {
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== currentPhoto.id) return p;
          const clamped = Math.max(0, Math.min(p.history.length - 1, targetIdx));
          return { ...p, historyIndex: clamped, params: cloneParams(p.history[clamped].params), pendingEdit: false };
        })
      );
    },
    [currentPhoto.id]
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

  const handleApplyPreset = (preset: PresetItem) => {
    const merged = sanitizeParams({
      ...createDefaultParams(),
      ...cloneParams(preset.params),
      crop: cloneParams(params.crop),
      masks: params.masks,
      activePresetId: preset.id,
      presetIntensity: params.presetIntensity,
    });
    merged.masks = params.masks;
    handleUpdateParams(merged);
    handleCommitHistory(t('hist.preset', { name: presetName(preset) }), merged);
    showToast(t('toast.presetApplied', { name: presetName(preset) }));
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
      params: { ...p, masks: [], crop: createDefaultParams().crop },
    };
    setPresets((prev) => [custom, ...prev]);
    showToast(t('toast.presetSaved', { name }));
  };

  const handleAutoTone = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const auto = computeAutoTone(engine.getSourceCanvas());
    const next: DevelopParams = { ...params, ...auto };
    handleUpdateParams(next);
    handleCommitHistory(t('hist.autoTone'), next);
    showToast(
      t('toast.autoTone', {
        exp: `${auto.exposure! > 0 ? '+' : ''}${auto.exposure}`,
        hi: String(auto.highlights),
        sh: `${auto.shadows! > 0 ? '+' : ''}${auto.shadows}`,
      })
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

  const handleSyncToAllFiltered = () => {
    const sourceParams = cloneParams(params);
    let count = 0;
    setPhotos((prev) =>
      prev.map((p) => {
        if (p.rating < minRatingFilter) return p;
        if (flagFilter !== 'all' && p.flag !== flagFilter) return p;
        if (colorFilter !== 'all' && p.colorLabel !== colorFilter) return p;
        if (p.id === currentPhoto.id) return p;
        count++;
        const synced = { ...cloneParams(sourceParams), crop: cloneParams(p.params.crop) };
        const nextHist = [
          ...p.history.slice(0, p.historyIndex + 1),
          {
            id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            label: t('hist.sync', { name: currentPhoto.name.slice(0, 24) }),
            timestamp: timeString(),
            params: synced,
          },
        ];
        return { ...p, params: synced, history: nextHist, historyIndex: nextHist.length - 1 };
      })
    );
    showToast(t('toast.synced', { count }));
  };

  const updatePhotoMeta = useCallback(
    (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel'>>) => {
      setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch, metaDirty: true } : p)));
    },
    []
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
      photos: photos.map((p) => p.id),
      photoList: photos.map((p) => ({ id: p.id, rel: p.relPath, dirty: isPhotoDirty(p), rating: p.rating, steps: p.history.length })),
      workspace,
      setMode: setModuleMode,
      setTool: setActiveTool,
      exportImage: handleExportCurrentImage,
      renderFull: () => engineRef.current?.renderFull(params),
      select: (m: string | null, c: string | null) => {
        setActiveMaskId(m);
        setActiveComponentId(c);
      },
    };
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
    const next = { ...c, aspectRatio: ratio, x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    handleUpdateParams({ crop: next });
    handleCommitHistory(t('hist.aspect', { ratio: ratio === 'original' ? t('crop.original') : ratio }), { ...params, crop: next });
  };

  /* ------------------------------ 工作目录 / 保存 ------------------------------ */

  const resetSelection = () => {
    setActiveMaskId(null);
    setActiveComponentId(null);
    setActiveTool('develop');
  };

  /** 保存照片修改到工作目录（<文件名>.rps）。返回成功数量 */
  const savePhotos = useCallback(
    async (ids: string[], quiet = false): Promise<number> => {
      if (!rps) {
        if (!quiet) showToast(t('toast.webNoSave'));
        return 0;
      }
      const targets = photosRef.current.filter((p) => ids.includes(p.id) && p.relPath);
      let ok = 0;
      const saved: Record<string, string | null> = {};
      for (const p of targets) {
        try {
          await rps.saveSidecar(p.relPath!, JSON.stringify(buildSidecar(p)));
          saved[p.id] = currentHistoryId(p);
          ok++;
        } catch (err) {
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
                  savedHistoryId: saved[p.id],
                  metaDirty: false,
                  // 保存时已经写入了未提交的参数；若期间又有新的修改则保持未保存状态
                  pendingEdit: currentHistoryId(p) === saved[p.id] ? false : p.pendingEdit,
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
    [showToast]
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

  const loadWorkspace = useCallback(
    async (open: () => Promise<string | null>) => {
      if (!rps) return;
      if (!(await resolveUnsaved())) return;
      setWsBusy(true);
      setWsError(null);
      try {
        const dir = await open();
        if (!dir) return;
        const entries = await rps.scan();
        const list = entries.map((e) => photoFromEntry(e, dir));
        resetSelection();
        setPhotos(list);
        setCurrentPhotoId(list[0]?.id ?? '');
        setWorkspace(dir);
        setModuleMode('library');
        setWsReady(true);
        const restored = list.filter((p) => p.history.length > 1 || p.rating || p.flag !== 'none').length;
        showToast(t('toast.wsOpened', { count: list.length }) + (restored ? t('toast.wsRestored', { count: restored }) : ''));
      } catch (err) {
        console.error(err);
        setWsError((err as Error).message);
      } finally {
        setWsBusy(false);
        const st = await rps.getState().catch(() => null);
        if (st) setRecentWs(st.recent);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolveUnsaved, showToast]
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
    if (!rps || !workspace) return;
    const entries = await rps.scan();
    setPhotos((prev) => {
      const known = new Map(prev.map((p) => [p.relPath, p]));
      const next = entries.map((e) => known.get(e.rel) ?? photoFromEntry(e, workspace));
      return next;
    });
    showToast(t('toast.refreshed', { count: entries.length }));
  };

  /** 导入：复制到工作目录后加入图库 */
  const addEntries = (entries: Awaited<ReturnType<NonNullable<typeof rps>['scan']>>) => {
    if (!workspace || !entries.length) return;
    let lastId = '';
    setPhotos((prev) => {
      const have = new Set(prev.map((p) => p.relPath));
      const fresh = entries.filter((e) => !have.has(e.rel)).map((e) => photoFromEntry(e, workspace));
      lastId = fresh[fresh.length - 1]?.id || prev.find((p) => p.relPath === entries[entries.length - 1].rel)?.id || '';
      return [...prev, ...fresh];
    });
    setTimeout(() => lastId && setCurrentPhotoId(lastId), 0);
    showToast(t('toast.imported', { count: entries.length }));
  };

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
  const keyActionsRef = useRef({ save: handleSaveCurrent, saveAll: handleSaveAll, importPhotos: handleImportClick });
  keyActionsRef.current = { save: handleSaveCurrent, saveAll: handleSaveAll, importPhotos: handleImportClick };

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
      if (isTextField(e.target)) return;
      const ctrl = e.ctrlKey || e.metaKey;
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
        setExportOpen(true);
        return;
      }
      if (ctrl && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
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
      else if (k === 'o') setShowMaskOverlay((v) => !v);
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
  }, [currentPhoto.id, handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast, activeTool, outDims.w, cssW, dpr, maxZoom]);

  /* ------------------------------ 滚轮 ------------------------------ */

  const wheelStateRef = useRef({ zoom, pan, maxZoom, brushOn: false });
  useEffect(() => {
    // 全局阻止 Ctrl+滚轮 触发浏览器/Chromium 页面缩放
    const blockZoom = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('wheel', blockZoom, { passive: false });
    return () => window.removeEventListener('wheel', blockZoom);
  }, []);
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
        const initP = createDefaultParams();
        const newPhoto: PhotoItem = {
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

  const activeMask: MaskLayer | null = params.masks.find((m) => m.id === activeMaskId) || null;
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

  const updateComponent = (patch: Partial<MaskComponent> | ((c: MaskComponent) => Partial<MaskComponent>)) => {
    if (!activeMask || !activeComp) return;
    handleUpdateParams({
      masks: params.masks.map((m) =>
        m.id === activeMask.id
          ? {
              ...m,
              components: m.components.map((c) =>
                c.id === activeComp.id ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c
              ),
            }
          : m
      ),
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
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
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragMode('brush');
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
    if (dragMode === 'brush') {
      updateComponent((c) => {
        if (!c.strokes.length) return {};
        const strokes = c.strokes.slice();
        const last = strokes[strokes.length - 1];
        const lp = last.points[last.points.length - 1];
        if (lp && Math.hypot(lp.x - s.x, lp.y - s.y) < last.radius * 0.08) return {};
        strokes[strokes.length - 1] = { ...last, points: [...last.points, { x: s.x, y: s.y }] };
        return { strokes };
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
      const lockAspect = c0.aspectRatio !== 'free';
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

  const handleCanvasPointerUp = () => {
    if (draggingSplit) setDraggingSplit(false);
    if (dragMode) {
      const mode = dragMode;
      setDragMode(null);
      dragStartRef.current = null;
      handleCommitHistory(
        mode === 'brush'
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
  const handleExportCurrentImage = async (opts: ExportSettings = getSettings().export) => {
    const live = engineRef.current;
    if (!live) return;
    showToast(t('toast.exporting'));
    await new Promise((r) => setTimeout(r, 30));
    try {
      const data = live.renderFull(params);
      if (!data) throw new Error(t('err.render'));
      const full = document.createElement('canvas');
      full.width = data.width;
      full.height = data.height;
      full.getContext('2d')!.putImageData(data, 0, 0);
      const k = exportScale(opts, full.width, full.height);
      let out = full;
      if (Math.abs(k - 1) > 0.0005) {
        out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(full.width * k));
        out.height = Math.max(1, Math.round(full.height * k));
        const sctx = out.getContext('2d')!;
        sctx.imageSmoothingEnabled = true;
        sctx.imageSmoothingQuality = 'high';
        sctx.drawImage(full, 0, 0, out.width, out.height);
      }
      const ctx = out.getContext('2d')!;

      if (opts.watermarkEnabled && opts.watermarkText.trim()) {
        const fontSize = Math.max(10, Math.round((Math.min(out.width, out.height) * opts.watermarkSize) / 100));
        ctx.save();
        ctx.font = `500 ${fontSize}px "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", system-ui, sans-serif`;
        ctx.globalAlpha = opts.watermarkOpacity / 100;
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = Math.max(2, fontSize * 0.25);
        const pad = Math.round(fontSize * 1.2);
        const pos = opts.watermarkPos;
        ctx.textAlign = pos === 'bottom-right' ? 'right' : pos === 'bottom-center' ? 'center' : 'left';
        ctx.textBaseline = 'alphabetic';
        const x = pos === 'bottom-right' ? out.width - pad : pos === 'bottom-center' ? out.width / 2 : pad;
        ctx.fillText(opts.watermarkText, x, out.height - pad);
        ctx.restore();
      }

      const mime = FORMAT_MIME[opts.format];
      const blob: Blob | null = await new Promise((r) => out.toBlob(r, mime, opts.format === 'png' ? undefined : opts.quality / 100));
      if (!blob) throw new Error(t('err.encode'));
      const fileName = buildExportName(opts, currentPhoto.name);

      if (rps) {
        const res = await rps.writeExport({
          name: fileName,
          data: await blob.arrayBuffer(),
          location: opts.location,
          customDir: opts.customDir,
          useSubfolder: opts.useSubfolder,
          subfolder: opts.subfolder,
          conflict: opts.conflict,
          reveal: opts.afterExport === 'reveal',
        });
        if (res.status === 'canceled') {
          showToast(t('toast.exportCanceled'));
          return;
        }
        if (res.status === 'skipped') {
          showToast(t('toast.exportSkipped', { name: res.name }));
          return;
        }
        showToast(t('toast.exported', { w: out.width, h: out.height, name: res.name }));
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast(t('toast.exported', { w: out.width, h: out.height, name: fileName }));
      }
      // “自定义文本 + 序号”命名：下次从下一个编号开始
      if (opts.naming === 'custom') updateSettings({ export: { startNumber: opts.startNumber + 1 } });
    } catch (err) {
      console.error(err);
      showToast(t('toast.exportFailed', { err: (err as Error).message }));
    }
  };

  const handleRunExport = (opts: ExportSettings, remember: boolean) => {
    if (remember) updateSettings({ export: opts });
    handleExportCurrentImage(opts);
  };

  const browseDir = (current: string) => (rps ? rps.chooseDirectory(current || workspace || undefined) : Promise.resolve(null));

  const handleExportPresetJson = () => {
    const blob = new Blob([JSON.stringify(params, null, 2)], { type: 'application/json' });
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
        const merged = sanitizeParams(JSON.parse(ev.target?.result as string));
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
      onBrowseDir={browseDir}
      onResetDone={() => showToast(t('settings.resetDone'))}
    />
  );

  if (rps && (!workspace || !wsReady)) {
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
      </>
    );
  }

  return (
    <div
      className={`rps-shell is-${moduleMode}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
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
        accept=".json"
        style={{ display: 'none' }}
        onChange={(e) => handleImportPresetFile(e.target.files?.[0])}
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
                <Button size="sm" variant="ghost" className="ws-switch-btn" onPress={() => loadWorkspace(() => rps!.chooseWorkspace())}>
                  <Folder size={12} />
                  <span className="ws-name">{workspace.split(/[\\/]/).filter(Boolean).pop()}</span>
                </Button>
              </Tip>
            ) : (
              <span className="brand-sub">{t('top.webVersion')}</span>
            )}
          </div>
        </div>

        <Tabs
          selectedKey={moduleMode}
          onSelectionChange={(k) => setModuleMode(String(k) as 'library' | 'develop')}
          className="module-tabs"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label={`${t('top.library')} / ${t('top.develop')}`}>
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
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>

        <div className="topbar-center toolbar-pill">
          <IconButton icon={<Undo2 size={15} />} label={t('top.undo')} isDisabled={currentPhoto.historyIndex <= 0} onPress={handleUndo} />
          <IconButton
            icon={<Redo2 size={15} />}
            label={t('top.redo')}
            isDisabled={currentPhoto.historyIndex >= currentPhoto.history.length - 1}
            onPress={handleRedo}
          />
          <span className="toolbar-sep" />
          <Tip tip={t('top.compareTip')}>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={splitCompare}
              className={`rps-toggle-btn ${splitCompare ? 'is-active' : ''}`}
              onPress={() => setSplitCompare((v) => !v)}
            >
              <Columns size={15} />
              {t('top.compare')}
            </Button>
          </Tip>
          <button
            type="button"
            className={`button button--sm button--ghost rps-toggle-btn ${bypassPreview ? 'is-active' : ''}`}
            onPointerDown={() => setBypassPreview(true)}
            onPointerUp={() => setBypassPreview(false)}
            onPointerLeave={() => setBypassPreview(false)}
            title={t('top.originalTip')}
          >
            <Eye size={15} />
            {t('top.original')}
          </button>
          <span className="toolbar-sep" />
          <div className="zoom-controls">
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
        </div>

        <div className="topbar-actions">
          {lastAutoSave && rps && settings.autoSaveEnabled && (
            <span className="autosave-note" aria-live="polite">
              {t('top.autoSaved', { time: lastAutoSave })}
            </span>
          )}
          <Tip tip={t('top.importTip')}>
            <Button size="sm" variant="secondary" onPress={handleImportClick}>
              <FolderOpen size={14} />
              {t('top.import')}
            </Button>
          </Tip>
          <Tip tip={`${t('top.saveTip')}${dirtyCount ? `\n${t('top.unsavedCount', { count: dirtyCount })}` : ''}`}>
            <Button
              size="sm"
              variant="secondary"
              className={`save-btn ${currentDirty ? 'is-unsaved' : ''}`}
              onPress={handleSaveCurrent}
              isDisabled={!hasPhoto}
            >
              <Save size={14} />
              {currentDirty ? t('top.save') : t('top.saved')}
            </Button>
          </Tip>
          <IconButton
            icon={<Upload size={15} />}
            label={t('top.importPresetTip')}
            variant="secondary"
            onPress={() => presetInputRef.current?.click()}
          />
          <Tip tip={t('top.exportTip')}>
            <Button size="sm" variant="primary" onPress={() => setExportOpen(true)} isDisabled={!hasPhoto}>
              <Download size={14} />
              {t('top.export')}
            </Button>
          </Tip>
          <IconButton icon={<Settings2 size={16} />} label={t('top.settings')} onPress={() => setSettingsOpen(true)} />
        </div>
      </header>

      <div className="studio-main-workspace">
        <LeftSidebar
          presets={presets}
          activePresetId={params.activePresetId}
          presetIntensity={params.presetIntensity}
          onApplyPreset={handleApplyPreset}
          onChangePresetIntensity={(presetIntensity) => handleUpdateParams({ presetIntensity })}
          onSaveCustomPreset={handleSaveCustomPreset}
          snapshots={currentPhoto.snapshots}
          onCreateSnapshot={() => {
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
          onDeleteSnapshot={(id) =>
            setPhotos((prev) => prev.map((p) => (p.id === currentPhoto.id ? { ...p, snapshots: p.snapshots.filter((s) => s.id !== id), metaDirty: true } : p)))
          }
          history={currentPhoto.history}
          historyIndex={currentPhoto.historyIndex}
          onJumpHistory={handleJumpHistory}
          onResetAll={handleResetAll}
        />

        <main className="center-stage">
          {moduleMode === 'library' ? (
            <div className="library-grid-view">
              <div className="library-header">
                <div className="library-heading">
                  <h2>
                    {t('lib.title')}
                    <span className="library-count">{t('lib.count', { count: photos.length })}</span>
                    {dirtyCount > 0 && <span className="library-unsaved">{t('lib.unsaved', { count: dirtyCount })}</span>}
                  </h2>
                  <div className="library-sub">
                    {workspace && (
                      <span className="library-ws-path mono" title={workspace}>
                        {workspace}
                      </span>
                    )}
                    {photos.length > 0 && <span className="library-hint">{t('lib.dblHint')}</span>}
                  </div>
                </div>
                <div className="library-actions">
                  {rps && workspace && (
                    <>
                      <Tip tip={t('lib.refreshTip')}>
                        <Button size="sm" variant="secondary" onPress={refreshWorkspace}>
                          <RefreshCw size={14} /> {t('lib.refresh')}
                        </Button>
                      </Tip>
                      <Button size="sm" variant="secondary" onPress={() => rps!.reveal()}>
                        <FolderOpen size={14} /> {t('lib.openFolder')}
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="primary" onPress={handleImportClick}>
                    <ImagePlus size={14} /> {t('top.import')}
                  </Button>
                </div>
              </div>
              {photos.length === 0 ? (
                <div className="library-empty">
                  <ImagePlus size={36} />
                  <p>{rps ? t('lib.emptyDesktop') : t('lib.emptyWeb')}</p>
                </div>
              ) : (
                <div className="library-cards-grid">
                  {photos.map((p) => (
                    <div
                      key={p.id}
                      className={`library-grid-card ${p.id === currentPhoto.id ? 'is-selected' : ''}`}
                      onClick={() => setCurrentPhotoId(p.id)}
                      onDoubleClick={() => {
                        setCurrentPhotoId(p.id);
                        setModuleMode('develop');
                      }}
                    >
                      <div className="library-card-img-wrap">
                        <img src={p.thumbUrl ?? p.url} alt={p.name} loading="lazy" decoding="async" />
                        <span className="library-card-format">{p.meta.format}</span>
                        {isPhotoDirty(p) && (
                          <span className="library-card-unsaved" title={t('lib.unsavedBadge')}>
                            ●
                          </span>
                        )}
                        {!isPhotoDirty(p) && p.history.length > 1 && (
                          <span className="library-card-edited" title={t('lib.editedTip')}>
                            {t('common.edited')}
                          </span>
                        )}
                      </div>
                      <div className="library-card-meta">
                        <div className="library-card-title" title={p.relPath ?? p.name}>{p.relPath ?? p.name}</div>
                        <div className={`library-card-sub ${p.rating ? 'has-rating' : ''}`}>{'★'.repeat(p.rating) || t('lib.unrated')}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : !hasPhoto ? (
            <div className="library-empty">
              <ImagePlus size={36} />
              <p>{t('lib.noPhoto')}</p>
              <Button size="sm" variant="primary" onPress={handleImportClick}>
                <ImagePlus size={14} /> {t('top.import')}
              </Button>
            </div>
          ) : (
            <div
              ref={viewportRef}
              className={`canvas-viewport ${
                isPanning ? 'cursor-grabbing' : spaceDown ? 'cursor-grab' : cropMode ? 'cursor-rotate' : wbPickerActive || samplingColor ? 'cursor-eyedropper' : brushOn ? 'cursor-brush' : zoom > 1 ? 'cursor-grab' : ''
              }`}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerLeave={() => {
                setCursorUv(null);
                setCursorRgb(null);
              }}
            >
              <canvas ref={glCanvasRef} className="webgl-main-canvas" />
              <div ref={stageRef} className="canvas-stage-inner" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, width: cssW, height: cssH }}>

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
                    <div className="third-line v1" />
                    <div className="third-line v2" />
                    <div className="third-line h1" />
                    <div className="third-line h2" />
                    {(['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'] as const).map((h) => (
                      <div key={h} className={`crop-handle crop-${h}`} onPointerDown={startHandleDrag(`crop-${h}` as DragMode)} />
                    ))}
                  </div>
                )}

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
            onToggleMaskOverlay: () => setShowMaskOverlay((v) => !v),
            brush,
            onChangeBrush: setBrush,
            aiStatus: photoAiStatus,
            onRequestAi: (k: AiMaskKind) => {
              if (!engineRef.current?.hasAiMask(k) && photoAiStatus[k] !== 'loading') requestAi(k);
            },
            samplingColor,
            onToggleSamplingColor: setSamplingColor,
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
        minRatingFilter={minRatingFilter}
        onChangeRatingFilter={setMinRatingFilter}
        flagFilter={flagFilter}
        onChangeFlagFilter={setFlagFilter}
        colorFilter={colorFilter}
        onChangeColorFilter={setColorFilter}
        onCopySettings={handleCopySettings}
        onPasteSettings={handlePasteSettings}
        hasCopiedSettings={Boolean(copiedParams)}
        onSyncToAllFiltered={handleSyncToAllFiltered}
        onImportClick={handleImportClick}
      />

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        currentPhoto={currentPhoto}
        allPhotos={photos}
        isDesktop={!!rps}
        workspace={workspace}
        onBrowseDir={browseDir}
        onExport={handleRunExport}
        onExportPresetJson={handleExportPresetJson}
      />
      {settingsModal}
    </div>
  );
};
