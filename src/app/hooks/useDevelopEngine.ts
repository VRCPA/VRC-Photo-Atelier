import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { toast } from '@heroui/react';
import { maskAvailable, modelInstalled, type useModels } from '../../ai/optionalModels';
import { developMaskKinds, loadDevelopMask } from '../../ai/developMasks';
import { aiCacheKey, aiGroupOf, clearAiCacheGroup, getAiMask, isAiCached, PEOPLE_KINDS, pinAiCache, SCENE_KINDS } from '../../ai/segmentation';
import type { AiStatus } from '../../components/MaskingPanel';
import { sanitizeParams } from '../../constants/defaults';
import { computeAutoTone, computeVrcAuto } from '../../engine/autoTone';
import { computeViewportView } from '../../engine/geometry';
import { loadPhotoSource } from '../../engine/imageLoader';
import { WebGLPhotoEngine } from '../../engine/WebGLEngine';
import { getLocale, t } from '../../i18n';
import { ensureLutAssets } from '../../lut/lutStore';
import { toJpeg } from '../../mcp/agent';
import { getSettings, MCP_TERMS_VERSION, updateSettings, type AppSettings, type ExportSettings } from '../../settings/settings';
import { getMemoryProfile } from '../../settings/memoryProfile';
import type { PhotoStore } from '../../state/photoStore';
import type { AiMaskKind, DevelopParams, ModuleMode, PhotoItem, PresetItem } from '../../types/editor';
import { vrcpa, type ShadowbanResult, type WorkspacePick } from '../../platform/bridge';
import { isPhotoDirty } from '../../workspace/workspace';

interface Size {
  w: number;
  h: number;
}

type AiStatuses = Record<string, Partial<Record<AiMaskKind, AiStatus>>>;
const AI_KINDS: AiMaskKind[] = ['subject', 'background', ...SCENE_KINDS, ...PEOPLE_KINDS];
type ShadowbanState = Record<string, { status: 'loading' } | { status: 'done'; result: ShadowbanResult } | { status: 'error'; error: string; message?: string }>;

type UpdateParams = (patch: Partial<DevelopParams> | ((params: DevelopParams) => Partial<DevelopParams> | null)) => void;
type CommitHistory = (label: string, explicitParams?: DevelopParams) => void;

interface DevelopEngineOptions {
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  suspendEngine?: boolean;
  moduleMode: ModuleMode;
  workspace: string | null;
  currentPhoto: PhotoItem;
  hasPhoto: boolean;
  params: DevelopParams;
  photoStore: PhotoStore;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
  optionalModels: ReturnType<typeof useModels>;
  handleUpdateParams: UpdateParams;
  handleCommitHistory: CommitHistory;
  setWorkSize: Dispatch<SetStateAction<Size>>;
  stageRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  pan: { x: number; y: number };
  cssW: number;
  cssH: number;
  viewportSize: Size;
  lutPresets: PresetItem[];
  bypassPreview: boolean;
  splitCompare: boolean;
  splitPos: number;
  showClipping: boolean;
  showMaskOverlay: boolean;
  activeTool: 'develop' | 'crop' | 'mask' | 'layers';
  activeMaskId: string | null;
  cropMode: boolean;
  settings: Pick<AppSettings, 'shadowban' | 'mcp' | 'sceneModel' | 'aiGpu' | 'lowMemoryMode'>;
  agentCtxRef: RefObject<{ params: DevelopParams }>;
}

interface DevelopEngine {
  keepEngineMounted: boolean;
  glCanvasRef: RefObject<HTMLCanvasElement | null>;
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  loadedPhotoId: string | null;
  histogramData: ReturnType<WebGLPhotoEngine['computeHistogram']>;
  aiStatus: AiStatuses;
  autoToneBusy: boolean;
  handleAutoTone: () => Promise<void>;
  handleAiPortraitOneClick: () => void;
  requestAi: (kind: AiMaskKind) => void;
  recomputeAi: (kind: AiMaskKind) => void;
  sbOn: boolean;
  sbState: ShadowbanState;
  setSbState: Dispatch<SetStateAction<ShadowbanState>>;
  runShadowban: (photoId: string) => Promise<void>;
}

export function useDevelopEngine({
  engineRef, loadedPhotoIdRef, suspendEngine = false,
  moduleMode, workspace, currentPhoto, hasPhoto, params, photoStore, showToast, optionalModels, setWorkSize, stageRef,
  zoom, pan, cssW, cssH, viewportSize, lutPresets, bypassPreview, splitCompare, splitPos, showClipping,
  showMaskOverlay, activeTool, activeMaskId, cropMode, settings, agentCtxRef, handleUpdateParams, handleCommitHistory,
}: DevelopEngineOptions): DevelopEngine {
  const profile = getMemoryProfile(settings.lowMemoryMode);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const loadedWorkDimRef = useRef<number | null>(null);
  const loadedPhotoUrlRef = useRef<string | null>(null);
  const loadedPhotoCacheKeyRef = useRef<string | null>(null);
  const aiRequestsRef = useRef(new Map<AiMaskKind, object>());
  const aiRevisionRef = useRef(0);
  const currentPhotoCacheKey = aiCacheKey(currentPhoto);
  const selectionRef = useRef({ cacheKey: currentPhotoCacheKey, url: currentPhoto.url, hasPhoto });
  selectionRef.current = { cacheKey: currentPhotoCacheKey, url: currentPhoto.url, hasPhoto };
  const [loadedPhotoId, setLoadedPhotoId] = useState<string | null>(null);

  const [aiStatus, setAiStatus] = useState<AiStatuses>({});
  const [autoToneBusy, setAutoToneBusy] = useState(false);
  const autoToneBusyRef = useRef(false);
  const [aiTick, setAiTick] = useState(0);
  const [histogramData, setHistogramData] = useState(() => ({
    r: new Uint32Array(256),
    g: new Uint32Array(256),
    b: new Uint32Array(256),
    lum: new Uint32Array(256),
    highlightClipped: false,
    shadowClipped: false,
  }));

  const ensureEngine = useCallback((): WebGLPhotoEngine | null => {
    const canvas = glCanvasRef.current;
    if (!canvas) return null;
    if (!engineRef.current || engineRef.current.getCanvas() !== canvas) {
      try {
        engineRef.current?.dispose();
        engineRef.current = new WebGLPhotoEngine(canvas, { maxWorkDim: profile.developMaxWorkDim });
        loadedWorkDimRef.current = null;
        loadedPhotoIdRef.current = null;
        loadedPhotoUrlRef.current = null;
        loadedPhotoCacheKeyRef.current = null;
        aiRequestsRef.current.clear();
        aiRevisionRef.current++;
      } catch (err) {
        console.error('WebGL init error:', err);
        showToast(String((err as Error).message));
        return null;
      }
    } else if (loadedWorkDimRef.current !== profile.developMaxWorkDim) {
      engineRef.current.setMaxWorkDim(profile.developMaxWorkDim);
    }
    return engineRef.current;
  }, [showToast, profile.developMaxWorkDim]);

  // Normal mode retains the engine across modules; low-memory mode releases it
  // together with the canvas DOM and decoded image as soon as Develop is left.
  const canvasMounted = hasPhoto && currentPhoto.sidecarState !== 'summary';
  const keepEngineMounted = canvasMounted && !suspendEngine && (profile.keepDevelopEngineAlive || moduleMode === 'develop');
  useLayoutEffect(() => {
    if (!keepEngineMounted) return;
    return () => {
      const previousPhotoId = loadedPhotoIdRef.current;
      engineRef.current?.dispose();
      engineRef.current = null;
      loadedPhotoIdRef.current = null;
      loadedPhotoUrlRef.current = null;
      loadedPhotoCacheKeyRef.current = null;
      aiRequestsRef.current.clear();
      aiRevisionRef.current++;
      loadedImageRef.current = null;
      loadedWorkDimRef.current = null;
      lastRenderRef.current = null;
      lastHistRef.current = null;
      setLoadedPhotoId(null);
      // Canceled jobs must not leave a permanent "loading" status on re-entry.
      setAiStatus(previous => {
        if (!previousPhotoId || !(previousPhotoId in previous)) return previous;
        const next = { ...previous };
        delete next[previousPhotoId];
        return next;
      });
    };
  }, [keepEngineMounted]);

  useEffect(() => {
    if (keepEngineMounted) return pinAiCache(currentPhotoCacheKey);
  }, [keepEngineMounted, currentPhotoCacheKey, workspace]);

  useLayoutEffect(() => {
    loadedPhotoIdRef.current = null;
    loadedPhotoUrlRef.current = null;
    loadedPhotoCacheKeyRef.current = null;
    aiRequestsRef.current.clear();
    aiRevisionRef.current++;
    setLoadedPhotoId(null);
    setAiStatus({});
  }, [workspace]);

  useEffect(() => photoStore.subscribe(() => {
    // The store's ID index keeps deletion cleanup independent of library size.
    setAiStatus(previous => {
      const removed = Object.keys(previous).filter(id => !photoStore.find(id));
      if (!removed.length) return previous;
      const next = { ...previous };
      for (const id of removed) delete next[id];
      return next;
    });
  }), [photoStore]);

  /* ------------------------------ 载入图像 ------------------------------ */

  useEffect(() => {
    if (!keepEngineMounted || !hasPhoto || moduleMode !== 'develop' || currentPhoto.sidecarState === 'summary') return;
    const existing = engineRef.current;
    if (
      existing &&
      existing.getCanvas() === glCanvasRef.current &&
      loadedPhotoIdRef.current === currentPhoto.id &&
      loadedPhotoUrlRef.current === currentPhoto.url &&
      loadedPhotoCacheKeyRef.current === currentPhotoCacheKey &&
      loadedWorkDimRef.current === profile.developMaxWorkDim
    ) {
      ensureLutAssets(photoStore.find(currentPhoto.id)?.params ?? currentPhoto.params, existing);
      if (loadedPhotoId !== currentPhoto.id) setLoadedPhotoId(currentPhoto.id);
      return;
    }
    // Detach jobs immediately, before decoding the replacement source.
    loadedPhotoCacheKeyRef.current = null;
    aiRequestsRef.current.clear();
    aiRevisionRef.current++;
    setAiStatus(previous => {
      if (!(currentPhoto.id in previous)) return previous;
      const next = { ...previous };
      delete next[currentPhoto.id];
      return next;
    });
    let cancelled = false;
    loadPhotoSource(currentPhoto.url, currentPhoto.name)
      .then((img) => {
        if (cancelled) return;
        const engine = ensureEngine();
        if (!engine) return;
        if (
          loadedPhotoIdRef.current !== currentPhoto.id ||
          loadedPhotoUrlRef.current !== currentPhoto.url ||
          loadedPhotoCacheKeyRef.current !== currentPhotoCacheKey ||
          loadedImageRef.current !== img ||
          loadedWorkDimRef.current !== profile.developMaxWorkDim
        ) {
          engine.setImage(img);
          loadedImageRef.current = img;
          loadedWorkDimRef.current = profile.developMaxWorkDim;
          loadedPhotoIdRef.current = currentPhoto.id;
          loadedPhotoUrlRef.current = currentPhoto.url;
          loadedPhotoCacheKeyRef.current = currentPhotoCacheKey;
          aiRequestsRef.current.clear();
          lastRenderRef.current = null;
          lastHistRef.current = null;
        }
        ensureLutAssets(photoStore.find(currentPhoto.id)?.params ?? currentPhoto.params, engine);
        const ws = engine.getWorkSize();
        setWorkSize((prev) => (prev.w === ws.w && prev.h === ws.h ? prev : ws));
        setLoadedPhotoId(currentPhoto.id);
        setAiTick((t) => t + 1);
        photoStore.update(currentPhoto.id, (p) => {
          const width = img.naturalWidth || img.width || p.width;
          const height = img.naturalHeight || img.height || p.height;
          return p.width === width && p.height === height ? p : { ...p, width, height };
        });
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
  }, [keepEngineMounted, currentPhoto.id, currentPhoto.url, currentPhotoCacheKey, currentPhoto.sidecarState, moduleMode, workspace, ensureEngine, profile.developMaxWorkDim]);

  /* ------------------------------ AI 调度 ------------------------------ */

  const requestAi = useCallback(
    (kind: AiMaskKind) => {
      const engine = engineRef.current;
      const photoId = loadedPhotoIdRef.current;
      const cacheKey = loadedPhotoCacheKeyRef.current;
      if (!engine || !photoId || !cacheKey || !selectionRef.current.hasPhoto ||
          selectionRef.current.cacheKey !== cacheKey || selectionRef.current.url !== loadedPhotoUrlRef.current ||
          !photoStore.find(photoId) || aiRequestsRef.current.has(kind)) return;
      const token = {};
      aiRequestsRef.current.set(kind, token);
      const isCurrent = () => loadedPhotoCacheKeyRef.current === cacheKey && engineRef.current === engine &&
        selectionRef.current.hasPhoto && selectionRef.current.cacheKey === cacheKey &&
        selectionRef.current.url === loadedPhotoUrlRef.current && aiRequestsRef.current.get(kind) === token &&
        !!photoStore.find(photoId) && maskAvailable(kind);
      setAiStatus((prev) => {
        const cur = prev[photoId]?.[kind];
        if (cur === 'loading') return prev;
        return { ...prev, [photoId]: { ...prev[photoId], [kind]: 'loading' } };
      });
      const src = engine.getSourceCanvas();
      const isPeople = aiGroupOf(kind) === 'people';
      if (isPeople) showToast(t('toast.aiPeople'));
      else if (kind === 'subject' || kind === 'background') showToast(t('toast.aiSubject'));
      else showToast(t('toast.aiScene'));
      loadDevelopMask(cacheKey, src, kind)
        .then(({ raw, faces }) => {
          if (!isCurrent()) return;
          if (raw) engine.setAiMask(kind, raw);
          if (faces) engine.setFaces(faces);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], [kind]: raw ? 'ready' : 'empty' } }));
          setAiTick((t) => t + 1);
        })
        .catch((err) => {
          if (!isCurrent()) return;
          console.error('AI mask failed', kind, err);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], [kind]: 'error' } }));
          showToast(t('toast.aiFailed', { err: (err as Error).message }));
        }).finally(() => {
          if (aiRequestsRef.current.get(kind) === token) aiRequestsRef.current.delete(kind);
        });
    },
    [showToast, photoStore]
  );

  const recomputeAi = useCallback((kind: AiMaskKind) => {
    const engine = engineRef.current;
    const photoId = loadedPhotoIdRef.current;
    const cacheKey = loadedPhotoCacheKeyRef.current;
    if (!engine || !photoId || !cacheKey || !selectionRef.current.hasPhoto || selectionRef.current.cacheKey !== cacheKey ||
        selectionRef.current.url !== loadedPhotoUrlRef.current || !photoStore.find(photoId)) return;
    const group = aiGroupOf(kind);
    aiRevisionRef.current++;
    clearAiCacheGroup(cacheKey, group);
    const kinds = AI_KINDS.filter(k => aiGroupOf(k) === group);
    for (const k of kinds) {
      aiRequestsRef.current.delete(k);
      engine.setAiMask(k, null);
    }
    if (group === 'people') engine.setFaces([]);
    setAiStatus(previous => {
      const next = { ...previous[photoId] };
      for (const k of kinds) delete next[k];
      return { ...previous, [photoId]: next };
    });
    setAiTick(tick => tick + 1);
    requestAi(kind);
  }, [requestAi, photoStore]);

  const installedModelKey = optionalModels.filter(m => m.installed).map(m => `${m.id}:${m.revision}`).join(',');
  useEffect(() => {
    // Recompute existing photo masks when an optional enhancement becomes available.
    aiRequestsRef.current.clear();
    aiRevisionRef.current++;
    setAiStatus({});
    const engine = engineRef.current;
    for (const kind of AI_KINDS) engine?.setAiMask(kind, null);
    engine?.setFaces([]);
    setAiTick(t => t + 1);
  }, [installedModelKey, settings.sceneModel, settings.aiGpu, settings.lowMemoryMode]);

  const neededAi = useMemo(() => developMaskKinds(params).sort().join(','), [params, optionalModels]);

  useEffect(() => {
    const engine = engineRef.current;
    const photoId = loadedPhotoIdRef.current;
    if (moduleMode !== 'develop' || !engine || !photoId || photoId !== currentPhoto.id ||
        loadedPhotoCacheKeyRef.current !== currentPhotoCacheKey || loadedPhotoUrlRef.current !== currentPhoto.url || !neededAi) return;
    const st = aiStatus[photoId] ?? {};
    neededAi.split(',').forEach((kind) => {
      const k = kind as AiMaskKind;
      if (engine.hasAiMask(k)) return;
      const s = st[k];
      if (s === 'loading' || s === 'empty' || s === 'error') return;
      requestAi(k);
    });
    // 注：切换照片后引擎 AI 纹理被清空，上面的循环会从缓存重新灌入（瞬间完成）
  }, [neededAi, loadedPhotoId, currentPhoto.id, currentPhoto.url, currentPhotoCacheKey, aiStatus, requestAi, moduleMode, aiTick]);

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

  const isMacDesktop = vrcpa?.platform === 'darwin';
  const renderRaf = useRef(0);
  const pointerDownRef = useRef(false);
  const lastWasInteractiveRef = useRef(false);
  const latestRenderRef = useRef<(() => void) | null>(null);
  const histRaf = useRef(0);
  const histTimer = useRef(0);

  // 仅 macOS：记录指针按住状态，拖动滑块/控件时降超采样（ss=1），松手瞬间立即补绘完整超采样高清帧
  useEffect(() => {
    if (!isMacDesktop) return;
    const onDown = () => { pointerDownRef.current = true; };
    const onUp = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      if (lastWasInteractiveRef.current || renderRaf.current !== 0) {
        cancelAnimationFrame(renderRaf.current);
        renderRaf.current = 0;
        latestRenderRef.current?.();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('blur', onUp);
    };
  }, [isMacDesktop]);
  const lastRenderRef = useRef<{
    engine: WebGLPhotoEngine;
    params: DevelopParams;
    renderOpts: typeof renderOpts;
    loadedPhotoId: string | null;
    aiTick: number;
    zoom: number;
    pan: { x: number; y: number };
    cssW: number;
    cssH: number;
    viewportSize: Size;
    lutPresets: PresetItem[];
  } | null>(null);
  const lastHistRef = useRef<{
    engine: WebGLPhotoEngine;
    params: DevelopParams;
    renderOpts: typeof renderOpts;
    loadedPhotoId: string | null;
    aiTick: number;
  } | null>(null);
  const computeView = useCallback(() => {
    const canvas = glCanvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return undefined;
    return computeViewportView(canvas.getBoundingClientRect(), stage.getBoundingClientRect(), window.devicePixelRatio || 1);
  }, []);

  // 视口渲染：参数拖动按每帧 rAF 合并避免阻塞滑块跟手；首次载入/缩放/平移/切选项则立即同步绘制避免闪白
  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (!engine || loadedPhotoId !== currentPhoto.id || moduleMode !== 'develop') return;
    const prev = lastRenderRef.current;
    const canvas = glCanvasRef.current;
    const sameContext =
      !!prev &&
      !!canvas &&
      canvas.width > 0 &&
      canvas.height > 0 &&
      prev.engine === engine &&
      prev.renderOpts === renderOpts &&
      prev.loadedPhotoId === loadedPhotoId &&
      prev.aiTick === aiTick &&
      prev.zoom === zoom &&
      prev.pan === pan &&
      prev.cssW === cssW &&
      prev.cssH === cssH &&
      prev.viewportSize === viewportSize &&
      prev.lutPresets === lutPresets;
    if (sameContext && prev.params === params) return;

    const runRender = (interactive: boolean) => {
      renderRaf.current = 0;
      if (engineRef.current !== engine || loadedPhotoIdRef.current !== currentPhoto.id) return;
      try {
        ensureLutAssets(params, engine);
        engine.render(params, { ...renderOpts, ...(interactive ? { interactive: true } : {}), view: computeView() });
        lastWasInteractiveRef.current = interactive;
        lastRenderRef.current = { engine, params, renderOpts, loadedPhotoId, aiTick, zoom, pan, cssW, cssH, viewportSize, lutPresets };
      } catch (e) {
        console.error(e);
      }
    };
    latestRenderRef.current = () => runRender(false);

    cancelAnimationFrame(renderRaf.current);
    renderRaf.current = 0;
    if (isMacDesktop && sameContext) {
      renderRaf.current = requestAnimationFrame(() => runRender(pointerDownRef.current));
    } else {
      runRender(false);
    }
    return () => {
      cancelAnimationFrame(renderRaf.current);
      renderRaf.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, renderOpts, loadedPhotoId, aiTick, moduleMode, zoom, pan, cssW, cssH, viewportSize, lutPresets]);

  // 直方图：节流（拖动滑块中途不触发同步 gl.readPixels 阻塞 GPU 管线）
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || loadedPhotoId !== currentPhoto.id || moduleMode !== 'develop') return;
    const prev = lastHistRef.current;
    if (
      prev &&
      prev.engine === engine &&
      prev.params === params &&
      prev.renderOpts === renderOpts &&
      prev.loadedPhotoId === loadedPhotoId &&
      prev.aiTick === aiTick
    ) {
      return;
    }
    window.clearTimeout(histTimer.current);
    cancelAnimationFrame(histRaf.current);
    histTimer.current = window.setTimeout(() => {
      histRaf.current = requestAnimationFrame(() => {
        if (engineRef.current === engine) {
          setHistogramData(engine.computeHistogram());
          lastHistRef.current = { engine, params, renderOpts, loadedPhotoId, aiTick };
        }
      });
    }, isMacDesktop ? 180 : 60);
    return () => {
      window.clearTimeout(histTimer.current);
      cancelAnimationFrame(histRaf.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, renderOpts, loadedPhotoId, aiTick, moduleMode]);

  /* ------------------------------ Shadowban 检测 ------------------------------ */

  const sbOn = !!vrcpa?.shadowbanCheck && settings.shadowban.enabled && settings.mcp.consentVersion >= MCP_TERMS_VERSION;
  /** 每张照片的检测结果（本次运行内缓存；打开照片时自动检测一次，之后只在点击“重新检测”时更新） */
  const [sbState, setSbState] = useState<ShadowbanState>({});
  const sbRunning = useRef(new Set<string>());

  const runShadowban = useCallback(async (photoId: string) => {
    const engine = engineRef.current;
    if (!vrcpa?.shadowbanCheck || !engine || loadedPhotoIdRef.current !== photoId || sbRunning.current.has(photoId)) return;
    sbRunning.current.add(photoId);
    setSbState((s) => ({ ...s, [photoId]: { status: 'loading' } }));
    try {
      // 检测调整后的效果（也就是要发到 X 上的样子）
      const currentParams = agentCtxRef.current.params;
      ensureLutAssets(currentParams, engine);
      const image = toJpeg(engine.renderPreview(currentParams, 1024), 0.85);
      const r = await vrcpa.shadowbanCheck(image, getLocale());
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


  const handleAutoTone = async () => {
    if (autoToneBusyRef.current) return;
    const engine = engineRef.current;
    const photoId = loadedPhotoIdRef.current;
    const cacheKey = loadedPhotoCacheKeyRef.current;
    if (!engine || !photoId || !cacheKey || !selectionRef.current.hasPhoto ||
        selectionRef.current.cacheKey !== cacheKey || selectionRef.current.url !== loadedPhotoUrlRef.current || !photoStore.find(photoId)) return;
    const sourceUrl = loadedPhotoUrlRef.current;
    const aiRevision = aiRevisionRef.current;
    const isCurrent = () => engineRef.current === engine && loadedPhotoCacheKeyRef.current === cacheKey &&
      selectionRef.current.hasPhoto && selectionRef.current.cacheKey === cacheKey && selectionRef.current.url === sourceUrl &&
      aiRevisionRef.current === aiRevision && !!photoStore.find(photoId);
    const sign = (v: number | undefined) => `${(v ?? 0) > 0 ? '+' : ''}${v ?? 0}`;

    autoToneBusyRef.current = true;
    setAutoToneBusy(true);
    try {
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
        if (!isAiCached(cacheKey, 'subject')) showToast(t('toast.aiSubject'));
        subject = await getAiMask(cacheKey, src, 'subject');
        if (subject && isCurrent() && !engine.hasAiMask('subject')) {
          engine.setAiMask('subject', subject);
          setAiStatus((prev) => ({ ...prev, [photoId]: { ...prev[photoId], subject: 'ready' } }));
        }
      } catch (err) {
        console.warn('auto: subject mask unavailable', err);
      }
      if (!isCurrent()) return;
      const { params: auto, night } = computeVrcAuto(src, subject);
      handleUpdateParams(auto);
      handleCommitHistory(t('hist.autoVrc'));
      showToast(
        t(night ? 'toast.autoVrcNight' : 'toast.autoVrc', { exp: sign(auto.exposure), hi: String(auto.highlights), sh: sign(auto.shadows) })
      );
    } finally {
      autoToneBusyRef.current = false;
      setAutoToneBusy(false);
    }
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

  return {
    keepEngineMounted,
    glCanvasRef, engineRef, loadedPhotoIdRef, loadedPhotoId, histogramData,
    aiStatus, autoToneBusy, handleAutoTone, handleAiPortraitOneClick, requestAi, recomputeAi, sbOn, sbState, setSbState, runShadowban,
  };
}

interface StudioDiagnosticsOptions {
  photoStore: PhotoStore;
  params: DevelopParams;
  engineRef: RefObject<WebGLPhotoEngine | null>;
  aiStatus: AiStatuses;
  photos: PhotoItem[];
  workspace: string | null;
  presets: PresetItem[];
  handleUpdateParams: UpdateParams;
  handleCommitHistory: CommitHistory;
  handleApplyPreset: (preset: PresetItem) => void;
  handleAutoTone: () => Promise<void>;
  handleExportCurrentImage: (opts?: ExportSettings) => Promise<number>;
  handleApplyXSplit: (value: NonNullable<DevelopParams['crop']['xSplit']> | null) => void;
  setCurrentPhotoId: (id: string) => void;
  setModuleMode: (mode: ModuleMode) => void;
  setActiveTool: (tool: DevelopEngineOptions['activeTool']) => void;
  setActiveMaskId: (id: string | null) => void;
  setActiveComponentId: (id: string | null) => void;
  ensureHydrated: (id: string) => Promise<PhotoItem>;
  savePhotos: (ids: string[], quiet?: boolean) => Promise<number>;
  updatePhotoMeta: (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>) => void;
  loadWorkspace: (open: () => Promise<WorkspacePick | null>) => Promise<void>;
}

const diagnosticCatalogs = new WeakMap<PhotoStore, { version: number; state: { total: number; done: number; errors: number } }>();

export function publishStudioDiagnostics({
  params, engineRef, aiStatus, photos, photoStore, workspace, presets, handleUpdateParams, handleCommitHistory, handleApplyPreset,
  handleAutoTone, handleExportCurrentImage, handleApplyXSplit, setCurrentPhotoId, setModuleMode,
  setActiveTool, setActiveMaskId, setActiveComponentId, ensureHydrated, savePhotos, updatePhotoMeta, loadWorkspace,
}: StudioDiagnosticsOptions): void {
  (window as any).__vrcpa = {
    update: handleUpdateParams,
    commit: handleCommitHistory,
    params,
    engine: engineRef.current,
    aiStatus,
    selectPhoto: setCurrentPhotoId,
    ensureHydrated,
    savePhotos: (ids: string[]) => savePhotos(ids, true),
    updatePhotoMeta,
    openWorkspace: (dir: string) => loadWorkspace(() => vrcpa!.openWorkspace(dir)),
    get photos() {
      return photos.map((p) => p.id);
    },
    get photoList() {
      return photos.map((p) => ({
        id: p.id, rel: p.relPath, name: p.name, dirty: isPhotoDirty(p), rating: p.rating, flag: p.flag, tags: p.tags ?? [],
        steps: p.history.length, snapshots: p.snapshots.length, metaStatus: p.metaStatus, sidecarState: p.sidecarState, vrc: p.vrc,
      }));
    },
    workspace,
    setMode: setModuleMode,
    setTool: setActiveTool,
    exportImage: handleExportCurrentImage,
    applyXSplit: handleApplyXSplit,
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
  const version = photoStore.getCatalogVersion();
  let catalog = diagnosticCatalogs.get(photoStore);
  if (!catalog || catalog.version !== version) {
    const catalogPhotos = photoStore.get();
    const state = { total: catalogPhotos.length, done: 0, errors: 0 };
    for (const photo of catalogPhotos) {
      if (photo.metaStatus !== 'pending') state.done++;
      if (photo.metaStatus === 'error') state.errors++;
    }
    catalog = { version, state };
    diagnosticCatalogs.set(photoStore, catalog);
  }
  (window as any).__vrcpaBench = { version: 1, state: catalog.state };
}
