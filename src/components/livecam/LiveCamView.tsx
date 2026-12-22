import { findTopic, useGuideState, isGuideActive, startGuide } from '../../guide/store';
import React, { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { presetName } from '../../constants/defaults';
import { guideAnchor } from '../../guide/anchors';
import type { SettingsTabKey } from '../../guide/types';
import { useT, type DictKey } from '../../i18n';
import type { LutImportSummary } from '../../lut/lutStore';
import { updateSettings, useSettings, type LiveGuideSettings, LIVE_GUIDE_STYLES } from '../../settings/settings';
import type { DevelopParams, ModuleMode, PresetItem } from '../../types/editor';
import { clearAiActivity, useAiActivity } from '../../livecam/aiControl';
import { type LiveBookmark, getBookmarks, saveBookmark } from '../../livecam/bookmarks';
import { createLiveDockRestriction } from '../../livecam/caps';
import { createSpoutFrameSource } from '../../livecam/frameSource';
import { compareShotToVl2, useLastShotSize, VL2_RESOLUTION_LABEL } from '../../livecam/lastShot';
import { applyLivePreset, getLiveParamsSnapshot, resetLiveParams, updateLiveParams, useLiveParams } from '../../livecam/liveParams';
import { samplePathAt, transitionPath, validatePath, type PathProblem } from '../../livecam/path';
import { getPathState, playPath, stopPath, usePathPlayer } from '../../livecam/pathPlayer';
import { adoptRemotePose, getPose, resetPose, setPose } from '../../livecam/pose';
import { ROLL_RANGE_DEG, sliderFromSpeed, speedFromSlider } from '../../livecam/poseMath';
import { liveCamActions, useLiveCamStatus } from '../../livecam/session';
import type { LivePose, LiveShotResult } from '../../livecam/types';
import { useLiveControls } from '../../livecam/useLiveControls';
import { useLiveEngine } from '../../livecam/useLiveEngine';
import { useLiveLens } from '../../livecam/useLiveLens';
import { useLiveVcam } from '../../livecam/useLiveVcam';
import { useVl2Settings } from '../../livecam/useVl2';
import { registerLiveCamController } from '../../mcp/livecamBridge';
import { LeftSidebar } from '../LeftSidebar';
import { RightDevelopDock } from '../RightDevelopDock';
import { Segmented } from '../ui';
import { LiveCamCameraPanel } from './LiveCamCameraPanel';
import { LiveCamControlPanel } from './LiveCamControlPanel';
import { LiveCamCurveWindow } from './LiveCamCurveWindow';
import { LiveCamGuides, useCanvasBox } from './LiveCamGuides';
import { LiveCamOnboarding } from './LiveCamOnboarding';
import { LiveCamShotsPanel } from './LiveCamShotsPanel';
import { buildDraftPath, commitPathDraft, draftDuration, getPathDraft } from '../../livecam/pathDraft';
import { adjustSpansAfterInsert, insertKeyAt, nextInsertTime } from '../../livecam/timeline';
import { LiveCamStageOverlay } from './LiveCamStageOverlay';
import '../../styles/livecam.css';
import '../../styles/livecam-side.css';
import '../../styles/livecam-curve.css';

/* ---------------- 顶层功能开关守卫（App.tsx 仅调用此 hook） ---------------- */

export function useLiveCamFeatureGuard(opts: {
  enabled: boolean;
  moduleMode: ModuleMode;
  setModuleMode: Dispatch<SetStateAction<ModuleMode>>;
  showToast: (msg: string) => void;
}): { liveCamOn: boolean; vcamRunning: boolean } {
  const { enabled, moduleMode, setModuleMode, showToast } = opts;
  const t = useT();
  const status = useLiveCamStatus();
  const prevEnabledRef = useRef(enabled);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const wasEnabled = prevEnabledRef.current;
    prevEnabledRef.current = enabled;

    if (!enabled && moduleMode === 'livecam') {
      setModuleMode('library');
    }

    if (wasEnabled && !enabled) {
      const s = statusRef.current;
      const hadSession = s.camera !== 'off' || s.takeover;
      void liveCamActions.endSession().then(() => {
        if (hadSession) showToast(t('livecam.toast.restored'));
      }).catch(() => {});
    }
  }, [enabled, moduleMode, setModuleMode, showToast, t]);

  return {
    liveCamOn: status.camera === 'on' || status.camera === 'opening',
    vcamRunning: status.vcam.state === 'running' || status.vcam.state === 'starting',
  };
}

/* ---------------- 空直方图占位（与 App 初始值写法一致） ---------------- */

const EMPTY_HISTOGRAM = {
  r: new Uint32Array(256),
  g: new Uint32Array(256),
  b: new Uint32Array(256),
  lum: new Uint32Array(256),
  highlightClipped: false,
  shadowClipped: false,
};

const TAKEOVER_HINT_COOLDOWN_MS = 5000;
const TIMER_SECONDS = 3;
const THUMB_WIDTH = 160;

export interface LiveCamViewProps {
  pageActive?: boolean;
  presets: PresetItem[];
  missingLut: { name: string } | null;
  onSaveCustomPreset: (name: string, fromParams?: DevelopParams) => void;
  onImportLutFiles: (files: File[], opts: { apply: boolean }) => Promise<LutImportSummary>;
  onDeleteLutPreset: (id: string) => void;
  showToast: (msg: string) => void;
  openManual: (topicId?: string) => void;
  openSettings: (tab?: SettingsTabKey) => void;
  onShutter?: (paramsSnapshot: DevelopParams) => Promise<LiveShotResult | undefined>;
}

export const LiveCamView: React.FC<LiveCamViewProps> = ({
  pageActive = true,
  presets,
  missingLut,
  onSaveCustomPreset,
  onImportLutFiles,
  onDeleteLutPreset,
  showToast,
  openManual,
  onShutter,
}) => {
  const t = useT();
  const settings = useSettings();
  const status = useLiveCamStatus();
  const liveParams = useLiveParams();
  const guide = settings.livecam.guide;
  const avatar = status.osc === 'ok' ? status.avatarId ?? '' : null;
  const lensContext = status.vl2 === 'ok' ? avatar : null;
  const poseContext = status.rig === 'ok' && avatar !== null
    ? `${avatar}:${status.pose?.roll === undefined ? 5 : 6}`
    : null;
  const { lens, setLens } = useLiveLens(status.lens, lensContext, status.controlReadVersion);
  const { settings: vl2, setVl2 } = useVl2Settings(status.vl2Settings, (code) => showToast(t(`livecam.err.${code}` as DictKey)));
  const lastShot = useLastShotSize();
  const aiActivity = useAiActivity();
  const pathState = usePathPlayer();

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [presetCategory, setPresetCategory] = useState('all');
  const [leftTab, setLeftTab] = useState<'presets' | 'shots'>('presets');
  const [rightTab, setRightTab] = useState<'grade' | 'camera'>('grade');
  const guideState = useGuideState();
  const guideTab = guideState.topicId ? findTopic(guideState.topicId)?.topic.steps[guideState.stepIndex]?.livecamTab : undefined;
  useEffect(() => {
    if (guideTab === 'shots') setLeftTab('shots');
    else if (guideTab) setRightTab(guideTab);
  }, [guideTab, guideState.stepIndex]);

  const [preview, setPreview] = useState(true);
  const [bypass, setBypass] = useState(false);
  const [cameraReqBusy, setCameraReqBusy] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const printBusyRef = useRef(false);
  const [takeoverBusy, setTakeoverBusy] = useState(false);
  const [worldLockBusy, setWorldLockBusy] = useState(false);
  const [markerBusy, setMarkerBusy] = useState(false);
  const [shutterState, setShutterState] = useState<'ready' | 'sending' | 'cooldown' | 'captured'>('ready');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [flashKey, setFlashKey] = useState(0);
  const [af, setAf] = useState<{ x: number; y: number; key: number } | null>(null);
  const [pathProblem, setPathProblem] = useState<string | null>(null);
  const [curveOpen, setCurveOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(() => !settings.livecam.onboardingSeen);
  useEffect(() => {
    if (!pageActive || onboardingOpen || status.osc !== 'ok' || status.vl2 !== 'ok' || status.rig !== 'ok') return;
    const timer = window.setInterval(() => {
      if (isGuideActive()) return;
      try {
        if (localStorage.getItem('vrcpa.vl2.connectionTourSeen')) { window.clearInterval(timer); return; }
        localStorage.setItem('vrcpa.vl2.connectionTourSeen', '1');
      } catch { return; }
      startGuide('purpose-vl2-tour');
      window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [pageActive, onboardingOpen, status.osc, status.vl2, status.rig]);

  const [docVisible, setDocVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );

  const manualTakeoverOffRef = useRef(false);
  const lastTakeoverHintAtRef = useRef(-Infinity);
  const takeoverBusyRef = useRef(false);
  const shutterRef = useRef<{ timer?: ReturnType<typeof setTimeout> } | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const lensRef = useRef(lens);
  lensRef.current = lens;
  const vl2Ref = useRef(vl2);
  vl2Ref.current = vl2;

  const updateLivecam = useCallback((patch: Partial<typeof settings.livecam>) => {
    const current = settingsRef.current.livecam;
    updateSettings({ livecam: { ...current, ...patch } });
  }, []);
  const openCameraTab = useCallback(() => setRightTab('camera'), []);
  const vcam = useLiveVcam({ status, settings: settings.livecam, updateLivecam, showToast, openCameraTab });
  const uiActive = pageActive && docVisible;

  // 页面可见性监听（隐藏时视为不活跃）
  useEffect(() => {
    const onVis = () => setDocVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // 主进程轮询活跃态（卸载时不结束会话，仅 setActive(false)）
  useEffect(() => {
    void liveCamActions.setActive(pageActive || vcam.active);
    return () => {
      void liveCamActions.setActive(false);
    };
  }, [pageActive, vcam.active]);

  useEffect(() => {
    return () => {
      clearTimeout(shutterRef.current?.timer);
      shutterRef.current = null;
      if (countdownRef.current) clearInterval(countdownRef.current);
      countdownRef.current = null;
      if (getPathState().source === 'ui') stopPath('user');
    };
  }, []);

  useEffect(() => {
    adoptRemotePose(status.pose, poseContext, status.controlReadVersion);
  }, [status.pose, poseContext, status.controlReadVersion]);

  // 关相机 / 换模型 / 断开时停止运镜
  useEffect(() => {
    if (status.camera !== 'on' && status.takeover === false) stopPath('camera');
  }, [status.camera, status.takeover]);
  useEffect(() => {
    stopPath('avatar');
  }, [status.avatarId]);

  // Spout 帧来源：仅在 preview 开启且相机非关闭（或已在接收）时激活
  const spoutSource = useMemo(() => createSpoutFrameSource(), []);
  const cameraHasPreview = status.camera === 'opening' || status.camera === 'on' ||
    (!cameraReqBusy && status.camera === 'off' && status.spout.state === 'receiving');
  const activeSource = (preview || vcam.active) && cameraHasPreview ? spoutSource : null;
  const engineActive = activeSource !== null && (uiActive || vcam.active);
  const previewActive = uiActive && preview && activeSource !== null;

  const { hasFrame: engineHasFrame, histogram } = useLiveEngine({
    canvasRef,
    containerRef: stageRef,
    source: activeSource,
    params: liveParams,
    bypass,
    active: uiActive,
    keepAlive: vcam.active,
    output: vcam.output,
  });

  const hasFrame = previewActive && engineHasFrame;
  const canGrade = preview && hasFrame;
  const restriction = useMemo(() => createLiveDockRestriction(t('livecam.locked')), [t]);
  const canvasBox = useCanvasBox(canvasRef, stageRef, `${previewActive}:${hasFrame}`);

  const showTakeoverHint = useCallback(() => {
    const now = performance.now();
    if (now - lastTakeoverHintAtRef.current < TAKEOVER_HINT_COOLDOWN_MS) return;
    lastTakeoverHintAtRef.current = now;
    showToast(t('livecam.toast.takeoverHint'));
  }, [showToast, t]);

  const handleTakeoverChange = useCallback(
    async (on: boolean, auto = false) => {
      if (takeoverBusyRef.current) return;
      takeoverBusyRef.current = true;
      setTakeoverBusy(true);
      try {
        if (!on) manualTakeoverOffRef.current = true;
        const res = await liveCamActions.setTakeover(on);
        if (!res.ok) {
          if (res.error) showToast(t(`livecam.err.${res.error}` as DictKey));
          return;
        }
        if (on && auto) {
          showToast(t('livecam.toast.takeoverAuto'));
        }
      } finally {
        takeoverBusyRef.current = false;
        setTakeoverBusy(false);
      }
    },
    [showToast, t],
  );

  // 首次操作控制器时的自动接管 / 提示规则；任何手动操作都会停止运镜
  const handleFirstInput = useCallback(() => {
    stopPath('user');
    const s = statusRef.current;
    if (s.takeover) return;
    if (s.camera === 'off') {
      if (!manualTakeoverOffRef.current && s.vl2 === 'ok' && s.rig === 'ok') {
        void handleTakeoverChange(true, true);
      } else {
        showTakeoverHint();
      }
    } else {
      showTakeoverHint();
    }
  }, [handleTakeoverChange, showTakeoverHint]);

  const handleRollChange = useCallback((degrees: number) => {
    if (statusRef.current.pose?.roll === undefined) return;
    handleFirstInput();
    setPose({ ...getPose(), roll: degrees / ROLL_RANGE_DEG }, 'user');
  }, [handleFirstInput]);

  const handleResetPose = useCallback(() => {
    stopPath('user');
    resetPose();
  }, []);

  const handleWorldLockChange = useCallback(async (on: boolean) => {
    setWorldLockBusy(true);
    try {
      const result = await liveCamActions.setWorldLock(on);
      if (!result.ok && result.error) showToast(t(`livecam.err.${result.error}` as DictKey));
      return result.ok;
    } catch {
      showToast(t('livecam.err.oscUnavailable'));
      return false;
    } finally {
      setWorldLockBusy(false);
    }
  }, [showToast, t]);

  const handleMarkerChange = useCallback(async (on: boolean) => {
    setMarkerBusy(true);
    try {
      const result = await liveCamActions.setMarkerVisible(on);
      if (!result.ok && result.error) showToast(t(`livecam.err.${result.error}` as DictKey));
      return result.ok;
    } catch {
      showToast(t('livecam.err.oscUnavailable'));
      return false;
    } finally {
      setMarkerBusy(false);
    }
  }, [showToast, t]);

  const canCapture = status.camera === 'on' && status.vrcCamera !== 'fail' && !!onShutter;

  /** 立即按快门；返回是否触发成功（运镜拍摄点也用它） */
  const fireShutter = useCallback((): Promise<boolean> => {
    if (statusRef.current.camera !== 'on' || statusRef.current.vrcCamera === 'fail' || !onShutter || shutterRef.current) return Promise.resolve(false);
    const operation: { timer?: ReturnType<typeof setTimeout> } = {};
    shutterRef.current = operation;
    setShutterState('sending');
    const unlock = () => {
      if (shutterRef.current !== operation) return;
      shutterRef.current = null;
      setShutterState('ready');
    };
    return onShutter(getLiveParamsSnapshot()).then((shot) => {
      if (shutterRef.current !== operation) return !!shot?.ok;
      if (shot?.ok) setFlashKey((k) => k + 1);
      if (!shot?.cooldownMs) {
        unlock();
        return !!shot?.ok;
      }
      setShutterState(shot.ok ? 'captured' : 'cooldown');
      operation.timer = setTimeout(unlock, shot.cooldownMs);
      return !!shot.ok;
    }, () => {
      unlock();
      return false;
    });
  }, [onShutter]);

  const cancelCountdown = useCallback(() => {
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = null;
    setCountdown(null);
  }, []);

  /** 快门按钮 / 空格：定时拍摄时先倒数，倒数中再按一次取消 */
  const handleShutterPress = useCallback(() => {
    if (countdownRef.current) {
      cancelCountdown();
      return;
    }
    if (statusRef.current.camera !== 'on' || statusRef.current.vrcCamera === 'fail' || shutterRef.current) return;
    if (!settingsRef.current.livecam.timer) {
      void fireShutter();
      return;
    }
    let left = TIMER_SECONDS;
    setCountdown(left);
    countdownRef.current = setInterval(() => {
      left -= 1;
      if (left > 0) {
        setCountdown(left);
        return;
      }
      cancelCountdown();
      void fireShutter();
    }, 1000);
  }, [cancelCountdown, fireShutter]);

  useEffect(() => {
    if (status.camera !== 'on') cancelCountdown();
  }, [status.camera, cancelCountdown]);

  useEffect(() => {
    if (!uiActive) setBypass(false);
  }, [uiActive]);

  useEffect(() => {
    if (pageActive) return;
    setBypass(false);
    cancelCountdown();
    setCurveOpen(false);
    setOnboardingOpen((wasOpen) => {
      if (wasOpen && !settingsRef.current.livecam.onboardingSeen) updateLivecam({ onboardingSeen: true });
      return false;
    });
    if (getPathState().source === 'ui') stopPath('user');
  }, [pageActive, cancelCountdown, updateLivecam]);

  const speedMps = settings.livecam.moveSpeed;
  const speedSlider = sliderFromSpeed(speedMps);

  const controls = useLiveControls({
    targetRef: stageRef,
    enabled: status.rig === 'ok',
    active: uiActive,
    speedMps,
    onFirstInput: handleFirstInput,
    onCapture: handleShutterPress,
  });

  const handleCameraChange = useCallback(
    async (on: boolean) => {
      setCameraReqBusy(true);
      try {
        const res = await liveCamActions.setCamera(on, { printMode: settingsRef.current.livecam.printMode });
        if (!res.ok) {
          if (res.error) showToast(t(`livecam.err.${res.error}` as DictKey));
          return;
        }
        if (on) {
          manualTakeoverOffRef.current = false;
        }
        if (res.warning) showToast(t(`livecam.err.${res.warning}` as DictKey));
      } finally {
        setCameraReqBusy(false);
      }
    },
    [showToast, t],
  );

  const handlePrintModeChange = useCallback(async (on: boolean) => {
    if (printBusyRef.current) return;
    printBusyRef.current = true;
    setPrintBusy(true);
    try {
      const result = await liveCamActions.setPrintMode(on);
      if (result.ok) {
        updateLivecam({ printMode: on });
      } else if (result.error) {
        showToast(t(`livecam.err.${result.error}` as DictKey));
      }
    } catch {
      showToast(t('livecam.err.oscUnavailable'));
    } finally {
      printBusyRef.current = false;
      setPrintBusy(false);
    }
  }, [showToast, t, updateLivecam]);

  const updateGuide = useCallback((patch: Partial<LiveGuideSettings>) => {
    const current = settingsRef.current.livecam;
    updateSettings({ livecam: { ...current, guide: { ...current.guide, ...patch } } });
  }, []);

  const handleSpeedSliderChange = useCallback(
    (sliderVal: number) => updateLivecam({ moveSpeed: speedFromSlider(sliderVal) }),
    [updateLivecam],
  );

  const handleCloseOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    if (!settingsRef.current.livecam.onboardingSeen) updateLivecam({ onboardingSeen: true });
  }, [updateLivecam]);

  const handleOpenManual = useCallback(() => {
    handleCloseOnboarding();
    openManual('settings-livecam');
  }, [handleCloseOnboarding, openManual]);

  const handleApplyPreset = useCallback(
    (preset: PresetItem) => {
      applyLivePreset(preset);
      showToast(t('toast.presetApplied', { name: presetName(preset) }));
    },
    [showToast, t],
  );

  const handleChangePresetIntensity = useCallback((presetIntensity: number) => {
    updateLiveParams({ presetIntensity });
  }, []);

  const handleSaveCustomPreset = useCallback(
    (name: string) => {
      onSaveCustomPreset(name, getLiveParamsSnapshot());
    },
    [onSaveCustomPreset],
  );

  const handleImportLutFiles = useCallback(
    async (files: File[]) => {
      const res = await onImportLutFiles(files, { apply: false });
      const count = res.imported.length + res.duplicates.length;
      if (count === 1) {
        const ref = res.imported[0] ?? res.duplicates[0];
        if (ref) {
          applyLivePreset({
            id: ref.id,
            name: ref.name,
            category: 'lut',
            categoryLabel: 'LUT',
            description: '',
            params: { lut: ref },
          });
        }
      }
      return res;
    },
    [onImportLutFiles],
  );

  /* ---------------- 点画面对焦 ---------------- */

  useEffect(() => {
    if (!uiActive) return;
    const el = stageRef.current;
    if (!el) return;
    const onPointerDown = (e: PointerEvent) => {
      if (document.pointerLockElement === el || (e.buttons & 2) !== 0) return;
      const canvas = canvasRef.current;
      if (e.button !== 0 || !canvas || e.target !== canvas) return;
      const s = statusRef.current;
      if (s.osc !== 'ok' || s.vl2 !== 'ok') return;
      if (!s.vl2Info?.touch) {
        showToast(t('livecam.focus.noTouch'));
        return;
      }
      const r = canvas.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width;
      const v = (e.clientY - r.top) / r.height;
      if (u < 0 || u > 1 || v < 0 || v > 1) return;
      const f = vl2Ref.current;
      // 手动对焦时点画面 = 切回点对焦
      if (f && typeof f.distance === 'number' && f.distance > 0) setVl2('distance', 0);
      if (f && f.afMode !== null && f.afMode !== 0 && f.afMode !== 1) setVl2('afMode', 0);
      setAf({ x: u, y: v, key: performance.now() });
      void liveCamActions.touchFocus(u * 2 - 1, 1 - v * 2).then((res) => {
        if (!res.ok && res.error) showToast(t(`livecam.err.${res.error}` as DictKey));
      });
    };
    el.addEventListener('pointerdown', onPointerDown);
    return () => el.removeEventListener('pointerdown', onPointerDown);
  }, [uiActive, setVl2, showToast, t]);

  useEffect(() => {
    if (!af) return;
    const id = window.setTimeout(() => setAf(null), 1400);
    return () => window.clearTimeout(id);
  }, [af]);

  /* ---------------- 机位书签与运镜 ---------------- */

  const canMove = status.osc === 'ok' && status.rig === 'ok';

  const captureThumb = useCallback((): string | null => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.width || !canvas.height) return null;
    try {
      const c = document.createElement('canvas');
      c.width = THUMB_WIDTH;
      c.height = Math.round((THUMB_WIDTH * canvas.height) / canvas.width);
      c.getContext('2d')?.drawImage(canvas, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.72);
    } catch {
      return null;
    }
  }, []);

  const handleSaveBookmark = useCallback((slot: number) => {
    if (!canMove) return;
    const existing = getBookmarks().find((b) => b.slot === slot);
    const f = vl2Ref.current;
    const persisted = saveBookmark({
      slot,
      name: existing?.name ?? '',
      pose: { ...getPose(), roll: getPose().roll ?? 0 } as LiveBookmark['pose'],
      lens: statusRef.current.vl2 === 'ok' ? { ...lensRef.current } : null,
      focus: f ? { afMode: typeof f.afMode === 'number' ? f.afMode : null, distance: typeof f.distance === 'number' ? f.distance : null } : null,
      thumb: hasFrame ? captureThumb() : existing?.thumb ?? null,
    });
    showToast(persisted ? t('livecam.bm.saved', { n: slot }) : t('livecam.bm.memoryOnly'));
  }, [canMove, captureThumb, hasFrame, showToast, t]);

  const handleRecallBookmark = useCallback((b: LiveBookmark) => {
    if (!canMove) return;
    void playPath(transitionPath(getPose(), b.pose), { source: 'ui', label: `bookmark:${b.slot}` });
    if (b.lens && statusRef.current.vl2 === 'ok') setLens(b.lens);
    if (b.focus) {
      if (b.focus.afMode !== null) setVl2('afMode', b.focus.afMode);
      if (b.focus.distance !== null) setVl2('distance', b.focus.distance);
    }
  }, [canMove, setLens, setVl2]);

  const describeProblem = useCallback((problem: PathProblem): string => {
    if (problem.kind === 'range') {
      return t(problem.axis === 'pitch' ? 'livecam.path.problemPitch' : 'livecam.path.problemRange', { t: problem.t, axis: problem.axis.toUpperCase() });
    }
    if (problem.kind === 'keys') return t('livecam.path.needKeys');
    return t(problem.kind === 'shots' ? 'livecam.path.problemShots' : 'livecam.path.problemDuration');
  }, [t]);

  const handlePlayPath = useCallback(async () => {
    const d = getPathDraft();
    const start = d.preset !== 'custom' && scrubAnchorRef.current?.preset === d.preset
      ? scrubAnchorRef.current.pose
      : getPose();
    scrubAnchorRef.current = null;
    const path = buildDraftPath(d, start);
    const shots = d.shots.filter((s) => s <= draftDuration(d));
    const problem = validatePath(path, shots);
    if (problem) {
      setPathProblem(describeProblem(problem));
      return;
    }
    setPathProblem(null);
    const s = statusRef.current;
    if (d.lockWorld && s.worldLocked === false) {
      const ok = await handleWorldLockChange(true);
      if (!ok) return;
    }
    if (d.preset === 'custom') {
      // 先平滑移到第一个关键帧
      const first = path.sample(0).pose;
      const reason = await playPath(transitionPath(getPose(), first), { source: 'ui', label: 'path:move' });
      if (reason !== 'done') return;
    }
    const reason = await playPath(path, { source: 'ui', label: `path:${d.preset}`, shots, capture: fireShutter });
    if (reason === 'done' && shots.length > 0) showToast(t('livecam.path.doneShots', { n: getPathState().shotsTaken }));
  }, [describeProblem, fireShutter, handleWorldLockChange, showToast, t]);

  const scrubAnchorRef = useRef<{ preset: string; pose: LivePose } | null>(null);

  const handleScrub = useCallback((sec: number) => {
    if (getPathState().playing) stopPath('user');
    const s = statusRef.current;
    if (s.rig !== 'ok' || s.osc !== 'ok') return;
    const d = getPathDraft();
    if (d.preset === 'custom' && d.keys.length < 2) return;
    try {
      let anchor: LivePose;
      if (d.preset === 'custom') {
        scrubAnchorRef.current = null;
        anchor = getPose();
      } else {
        if (!scrubAnchorRef.current || scrubAnchorRef.current.preset !== d.preset) {
          scrubAnchorRef.current = { preset: d.preset, pose: getPose() };
        }
        anchor = scrubAnchorRef.current.pose;
      }
      const path = buildDraftPath(d, anchor);
      const { pose, lens: sampledLens } = samplePathAt(path, sec);
      setPose(pose, 'user', { immediate: true, quietUi: true });
      if (sampledLens && s.vl2 === 'ok') setLens(sampledLens);
    } catch {
      // 拖播放头时静默忽略无效路径，不弹提示
    }
  }, [setLens]);

  const handlePreviewLens = useCallback((patch: Partial<typeof lens>) => {
    const s = statusRef.current;
    if (s.osc === 'ok' && s.vl2 === 'ok') setLens(patch);
  }, [setLens]);

  const handleAddKeyAt = useCallback((sec: number) => {
    const d = getPathDraft();
    const pose = { ...getPose(), roll: getPose().roll ?? 0 } as LiveBookmark['pose'];
    const nextKeys = d.keys.map((k) => ({ ...k }));
    const idx = insertKeyAt(nextKeys, sec, pose, d.customDuration);
    if (idx === null) return;
    commitPathDraft({ keys: nextKeys, spans: adjustSpansAfterInsert(d.spans, idx) });
  }, []);

  const handleAddKey = useCallback(() => {
    const d = getPathDraft();
    handleAddKeyAt(nextInsertTime(d.keys, d.customDuration));
  }, [handleAddKeyAt]);

  /* ---------------- 页面快捷键：O / Shift+O · 1–9 / Ctrl+1–9 · Esc ---------------- */

  useEffect(() => {
    if (!uiActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (document.querySelector('[role=dialog]')) return;
      if (e.code === 'KeyO' && !e.ctrlKey) {
        e.preventDefault();
        const g = settingsRef.current.livecam.guide;
        if (e.shiftKey) updateGuide({ orientation: ((g.orientation + 1) % 4) as LiveGuideSettings['orientation'] });
        else updateGuide({ style: LIVE_GUIDE_STYLES[(LIVE_GUIDE_STYLES.indexOf(g.style) + 1) % LIVE_GUIDE_STYLES.length] });
        return;
      }
      if (e.key === 'Escape' && getPathState().playing) {
        e.preventDefault();
        stopPath('user');
        return;
      }
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (!digit || e.shiftKey) return;
      const slot = Number(digit[1]);
      e.preventDefault();
      if (e.ctrlKey) handleSaveBookmark(slot);
      else {
        const b = getBookmarks().find((x) => x.slot === slot);
        if (b) handleRecallBookmark(b);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [uiActive, handleRecallBookmark, handleSaveBookmark, updateGuide]);

  /* ---------------- MCP：与界面共用同一套操作 ---------------- */

  const hasFrameRef = useRef(hasFrame);
  hasFrameRef.current = hasFrame;
  const mcpRef = useRef({ setVl2, setLens, handleCameraChange, handleTakeoverChange, handleWorldLockChange, fireShutter });
  mcpRef.current = { setVl2, setLens, handleCameraChange, handleTakeoverChange, handleWorldLockChange, fireShutter };
  useEffect(() => registerLiveCamController(() => ({
    status: () => statusRef.current,
    vl2: () => vl2Ref.current,
    setVl2: (name, value) => mcpRef.current.setVl2(name, value),
    setLens: (patch) => mcpRef.current.setLens(patch),
    setCamera: async (on) => {
      const res = await liveCamActions.setCamera(on, { printMode: settingsRef.current.livecam.printMode });
      if (res.ok && on) manualTakeoverOffRef.current = false;
      return res;
    },
    setTakeover: (on) => liveCamActions.setTakeover(on),
    setWorldLock: async (on) => (await mcpRef.current.handleWorldLockChange(on)) === true,
    touch: (u, v) => {
      setAf({ x: u, y: v, key: performance.now() });
      return liveCamActions.touchFocus(u * 2 - 1, 1 - v * 2);
    },
    capture: () => mcpRef.current.fireShutter(),
    canvas: () => canvasRef.current,
    hasFrame: () => hasFrameRef.current,
  })), []);

  /* ---------------- AI 操控横幅与分辨率提醒 ---------------- */

  const aiBanner = pathState.playing && pathState.source === 'ai'
    ? t('livecam.ai.path', { t: pathState.t.toFixed(1), d: pathState.duration.toFixed(1) })
    : aiActivity ? t('livecam.ai.active') : null;
  const handleStopAi = useCallback(() => {
    stopPath('user');
    clearAiActivity();
    showToast(t('livecam.ai.stopped'));
  }, [showToast, t]);

  const vl2Res = typeof vl2?.resolution === 'number' ? vl2.resolution : null;
  const match = lastShot && vl2Res !== null ? compareShotToVl2(lastShot, vl2Res) : null;
  const resolutionWarning = match && match !== 'match' && lastShot && vl2Res !== null
    ? t('livecam.out.pill', { w: lastShot.width, h: lastShot.height, vl2: VL2_RESOLUTION_LABEL[vl2Res] })
    : null;

  const noop = useCallback(() => {}, []);

  const cameraBusy = status.camera === 'opening' || status.camera === 'closing' || cameraReqBusy;

  return (
    <>
      <div className="studio-main-workspace livecam-workspace">
        <div className="livecam-side-slot">
          <div className="livecam-side-tabs">
            <Segmented
              ariaLabel={t('livecam.tab.left')}
              value={leftTab}
              onChange={setLeftTab}
              options={[{ id: 'presets', label: t('livecam.tab.presets') }, { id: 'shots', label: t('livecam.tab.shots') }]}
            />
          </div>
          {leftTab === 'presets' ? (
            <div className={`livecam-grade-slot ${!canGrade ? 'is-live-disabled' : ''}`} aria-disabled={!canGrade || undefined} inert={!canGrade}>
              <LeftSidebar
                visibleSections={['presets']}
                activeCategory={presetCategory}
                setActiveCategory={setPresetCategory}
                presets={presets}
                activePresetId={liveParams.activePresetId}
                presetIntensity={liveParams.presetIntensity}
                onApplyPreset={handleApplyPreset}
                onChangePresetIntensity={handleChangePresetIntensity}
                onSaveCustomPreset={handleSaveCustomPreset}
                onImportLutFiles={handleImportLutFiles}
                onDeleteLutPreset={onDeleteLutPreset}
                missingLut={missingLut}
              />
            </div>
          ) : (
            <LiveCamShotsPanel
              status={status}
              canSave={canMove}
              curveOpen={curveOpen}
              onToggleCurve={() => setCurveOpen((v) => !v)}
              onSaveBookmark={handleSaveBookmark}
              onRecallBookmark={handleRecallBookmark}
              onAddKey={handleAddKey}
              onPlay={() => void handlePlayPath()}
              onStop={() => stopPath('user')}
              motion={settings.livecam.motion}
              onMotion={(motion) => updateLivecam({ motion })}
              problem={pathProblem}
            />
          )}
        </div>
        <main className="center-stage livecam-center" {...guideAnchor('livecam-stage')}>
          <div
            ref={stageRef}
            className="livecam-canvas-wrap"
            tabIndex={-1}
            data-locked={controls.pointerLocked || undefined}
            data-focusable={(status.vl2Info?.touch && hasFrame) || undefined}
          >
            <canvas key={engineActive ? 'engine' : 'idle'} ref={canvasRef} className="livecam-canvas" hidden={!preview || !engineHasFrame} />
            {hasFrame && canvasBox && (
              <LiveCamGuides box={canvasBox} guide={guide} canvasRef={canvasRef} af={af} />
            )}
            <LiveCamStageOverlay
              status={status}
              preview={preview}
              hasFrame={hasFrame}
              pointerLocked={controls.pointerLocked}
              atEdge={controls.atEdge}
              flashKey={flashKey}
              bypass={bypass}
              onBypassChange={setBypass}
              onEnableCamera={() => void handleCameraChange(true)}
              onEnablePreview={() => setPreview(true)}
              onOpenHelp={() => setOnboardingOpen(true)}
              guide={guide}
              onGuideChange={updateGuide}
              touchFocus={status.vl2Info?.touch === true}
              countdown={countdown}
              aiBanner={aiBanner}
              onStopAi={handleStopAi}
              resolutionWarning={resolutionWarning}
              vcamEnabled={vcam.active}
              vcamBusy={vcam.busy}
              onVcamToggle={() => vcam.toggle(!vcam.active)}
            />
          </div>
        </main>
        <div className="livecam-side-slot">
          <div className="livecam-side-tabs">
            <Segmented
              ariaLabel={t('livecam.tab.right')}
              value={rightTab}
              onChange={setRightTab}
              options={[{ id: 'grade', label: t('livecam.tab.grade') }, { id: 'camera', label: t('livecam.tab.camera') }]}
            />
          </div>
          {rightTab === 'grade' ? (
            <div className={`livecam-grade-slot ${!canGrade ? 'is-live-disabled' : ''}`} aria-disabled={!canGrade || undefined} inert={!canGrade}>
              <RightDevelopDock
                restriction={restriction}
                onResetGrade={resetLiveParams}
                activeTool="develop"
                onChangeActiveTool={noop}
                params={liveParams}
                onUpdateParams={updateLiveParams}
                onCommit={noop}
                histogramData={canGrade && histogram ? histogram : EMPTY_HISTOGRAM}
                showClipping={false}
                onToggleClipping={noop}
                cursorRgb={null}
              />
            </div>
          ) : (
            <LiveCamCameraPanel status={status} vl2={vl2} onVl2={setVl2} output={{
              status,
              printMode: settings.livecam.printMode,
              printBusy,
              onPrintModeChange: (on) => void handlePrintModeChange(on),
              vcamEnabled: vcam.active,
              vcamBusy: vcam.busy,
              vcamResolution: settings.livecam.vcam.resolution,
              vcamFps: settings.livecam.vcam.fps,
              onVcamToggle: vcam.toggle,
              onVcamResolutionChange: (resolution) => vcam.configure({ resolution }),
              onVcamFpsChange: (fps) => vcam.configure({ fps }),
              onVcamInstallDriver: vcam.install,
              onVcamUninstallDriver: vcam.uninstall,
            }} />
          )}
        </div>
      </div>
      {curveOpen ? (
        <LiveCamCurveWindow
          open={curveOpen}
          onClose={() => setCurveOpen(false)}
          onAddKey={handleAddKey}
          onAddKeyAt={handleAddKeyAt}
          onScrub={handleScrub}
          onPlay={() => void handlePlayPath()}
          onStop={() => stopPath('user')}
          canPlay={canMove}
          problem={pathProblem}
          playing={pathState.playing && pathState.source === 'ui' && pathState.label.startsWith('path:')}
          playhead={pathState.t}
          lens={lens}
          lensRanges={status.lensRanges}
          vl2Ok={status.osc === 'ok' && status.vl2 === 'ok'}
          onPreviewLens={handlePreviewLens}
        />
      ) : (
        <LiveCamControlPanel
          status={status}
          cameraBusy={cameraBusy}
          onCameraChange={(on) => void handleCameraChange(on)}
          preview={preview}
          onPreviewChange={setPreview}
          takeoverBusy={takeoverBusy}
          onTakeoverChange={(v) => void handleTakeoverChange(v, false)}
          markerBusy={markerBusy}
          onMarkerChange={(on) => void handleMarkerChange(on)}
          onOpenHelp={() => setOnboardingOpen(true)}
          moveEnabled={status.rig === 'ok'}
          onJoystick={controls.setJoystick}
          onLift={controls.setLift}
          onLook={controls.setLook}
          speedSlider={speedSlider}
          onSpeedSliderChange={handleSpeedSliderChange}
          onRollChange={handleRollChange}
          onResetPose={handleResetPose}
          worldLockBusy={worldLockBusy}
          onWorldLockChange={(on) => void handleWorldLockChange(on)}
          lens={lens}
          onLensChange={setLens}
          vl2={vl2}
          onVl2={setVl2}
          canCapture={canCapture}
          shutterBusy={shutterState !== 'ready'}
          capturing={shutterState === 'captured'}
          countdown={countdown}
          onCapture={handleShutterPress}
          autoEdit={settings.livecam.autoEdit}
          onAutoEditChange={(autoEdit) => updateLivecam({ autoEdit })}
          timer={settings.livecam.timer}
          onTimerChange={(timer) => updateLivecam({ timer })}
        />
      )}

      <LiveCamOnboarding
        open={onboardingOpen}
        status={status}
        onClose={handleCloseOnboarding}
        onOpenManual={handleOpenManual}
      />
    </>
  );
};
