import React, { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { presetName } from '../../constants/defaults';
import { guideAnchor } from '../../guide/anchors';
import type { SettingsTabKey } from '../../guide/types';
import { useT, type DictKey } from '../../i18n';
import type { LutImportSummary } from '../../lut/lutStore';
import { updateSettings, useSettings } from '../../settings/settings';
import type { DevelopParams, ModuleMode, PresetItem } from '../../types/editor';
import { createLiveDockRestriction } from '../../livecam/caps';
import { createSpoutFrameSource } from '../../livecam/frameSource';
import { applyLivePreset, getLiveParamsSnapshot, resetLiveParams, updateLiveParams, useLiveParams } from '../../livecam/liveParams';
import { adoptRemotePose, getPose, resetPose, setPose } from '../../livecam/pose';
import { ROLL_RANGE_DEG, sliderFromSpeed, speedFromSlider } from '../../livecam/poseMath';
import { liveCamActions, useLiveCamStatus } from '../../livecam/session';
import type { LiveShotResult } from '../../livecam/types';
import { useLiveControls } from '../../livecam/useLiveControls';
import { useLiveEngine } from '../../livecam/useLiveEngine';
import { useLiveLens } from '../../livecam/useLiveLens';
import { LeftSidebar } from '../LeftSidebar';
import { RightDevelopDock } from '../RightDevelopDock';
import { LiveCamControlPanel } from './LiveCamControlPanel';
import { LiveCamOnboarding } from './LiveCamOnboarding';
import { LiveCamStageOverlay } from './LiveCamStageOverlay';
import '../../styles/livecam.css';

/* ---------------- 顶层功能开关守卫（App.tsx 仅调用此 hook） ---------------- */

export function useLiveCamFeatureGuard(opts: {
  enabled: boolean;
  moduleMode: ModuleMode;
  setModuleMode: Dispatch<SetStateAction<ModuleMode>>;
  showToast: (msg: string) => void;
}): { liveCamOn: boolean } {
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

  return { liveCamOn: status.camera === 'on' || status.camera === 'opening' };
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

export interface LiveCamViewProps {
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
  const avatar = status.osc === 'ok' ? status.avatarId ?? '' : null;
  const lensContext = status.vl2 === 'ok' ? avatar : null;
  const poseContext = status.rig === 'ok' && avatar !== null
    ? `${avatar}:${status.pose?.roll === undefined ? 5 : 6}`
    : null;
  const { lens, setLens } = useLiveLens(status.lens, lensContext, status.controlReadVersion);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [presetCategory, setPresetCategory] = useState('all');
  const [preview, setPreview] = useState(true);
  const [bypass, setBypass] = useState(false);
  const [cameraReqBusy, setCameraReqBusy] = useState(false);
  const [takeoverBusy, setTakeoverBusy] = useState(false);
  const [worldLockBusy, setWorldLockBusy] = useState(false);
  const [shutterState, setShutterState] = useState<'ready' | 'sending' | 'cooldown' | 'captured'>('ready');
  const [flashKey, setFlashKey] = useState(0);
  const [onboardingOpen, setOnboardingOpen] = useState(() => !settings.livecam.onboardingSeen);
  const [docVisible, setDocVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );

  const manualTakeoverOffRef = useRef(false);
  const lastTakeoverHintAtRef = useRef(-Infinity);
  const takeoverBusyRef = useRef(false);
  const shutterRef = useRef<{ timer?: ReturnType<typeof setTimeout> } | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  // 页面可见性监听（隐藏时视为不活跃）
  useEffect(() => {
    const onVis = () => setDocVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // 主进程轮询活跃态（卸载时不结束会话，仅 setActive(false)）
  useEffect(() => {
    void liveCamActions.setActive(docVisible);
    return () => {
      void liveCamActions.setActive(false);
    };
  }, [docVisible]);

  useEffect(() => {
    return () => {
      clearTimeout(shutterRef.current?.timer);
      shutterRef.current = null;
    };
  }, []);

  useEffect(() => {
    adoptRemotePose(status.pose, poseContext, status.controlReadVersion);
  }, [status.pose, poseContext, status.controlReadVersion]);

  // Spout 帧来源：仅在 preview 开启且相机非关闭（或已在接收）时激活
  const spoutSource = useMemo(() => createSpoutFrameSource(), []);
  const cameraHasPreview = status.camera === 'opening' || status.camera === 'on' ||
    (!cameraReqBusy && status.camera === 'off' && status.spout.state === 'receiving');
  const activeSource = preview && cameraHasPreview ? spoutSource : null;
  const previewActive = docVisible && activeSource !== null;

  const { hasFrame: engineHasFrame, histogram } = useLiveEngine({
    canvasRef,
    containerRef: stageRef,
    source: activeSource,
    params: liveParams,
    bypass,
    active: docVisible,
  });

  const hasFrame = previewActive && engineHasFrame;
  const canGrade = preview && hasFrame;
  const restriction = useMemo(() => createLiveDockRestriction(t('livecam.locked')), [t]);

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

  // 首次操作控制器时的自动接管 / 提示规则
  const handleFirstInput = useCallback(() => {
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

  const handleWorldLockChange = useCallback(async (on: boolean) => {
    setWorldLockBusy(true);
    try {
      const result = await liveCamActions.setWorldLock(on);
      if (!result.ok && result.error) showToast(t(`livecam.err.${result.error}`));
    } catch {
      showToast(t('livecam.err.oscUnavailable'));
    } finally {
      setWorldLockBusy(false);
    }
  }, [showToast, t]);

  const canCapture = status.camera === 'on' && !!onShutter;

  const handleCapture = useCallback(() => {
    if (!canCapture || !onShutter || shutterRef.current) return;
    const operation: { timer?: ReturnType<typeof setTimeout> } = {};
    shutterRef.current = operation;
    setShutterState('sending');
    const unlock = () => {
      if (shutterRef.current !== operation) return;
      shutterRef.current = null;
      setShutterState('ready');
    };
    void onShutter(getLiveParamsSnapshot()).then((shot) => {
      if (shutterRef.current !== operation) return;
      if (shot?.ok) setFlashKey((k) => k + 1);
      if (!shot?.cooldownMs) {
        unlock();
        return;
      }
      setShutterState(shot.ok ? 'captured' : 'cooldown');
      operation.timer = setTimeout(unlock, shot.cooldownMs);
    }, unlock);
  }, [canCapture, onShutter]);

  const speedMps = settings.livecam.moveSpeed;
  const speedSlider = sliderFromSpeed(speedMps);

  const controls = useLiveControls({
    targetRef: stageRef,
    enabled: status.rig === 'ok',
    active: docVisible,
    speedMps,
    onFirstInput: handleFirstInput,
    onCapture: handleCapture,
  });

  const handleCameraChange = useCallback(
    async (on: boolean) => {
      setCameraReqBusy(true);
      try {
        const res = await liveCamActions.setCamera(on);
        if (!res.ok) {
          if (res.error) showToast(t(`livecam.err.${res.error}` as DictKey));
          return;
        }
        if (on) {
          manualTakeoverOffRef.current = false;
        }
      } finally {
        setCameraReqBusy(false);
      }
    },
    [showToast, t],
  );

  const handleAutoEditChange = useCallback(
    (autoEdit: boolean) => {
      updateSettings({ livecam: { ...settings.livecam, autoEdit } });
    },
    [settings.livecam],
  );

  const handleSpeedSliderChange = useCallback(
    (sliderVal: number) => {
      updateSettings({ livecam: { ...settings.livecam, moveSpeed: speedFromSlider(sliderVal) } });
    },
    [settings.livecam],
  );

  const handleCloseOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    if (!settings.livecam.onboardingSeen) {
      updateSettings({ livecam: { ...settings.livecam, onboardingSeen: true } });
    }
  }, [settings.livecam]);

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

  const noop = useCallback(() => {}, []);

  const cameraBusy = status.camera === 'opening' || status.camera === 'closing' || cameraReqBusy;

  return (
    <>
      <div className="studio-main-workspace livecam-workspace">
        <div
          className={`livecam-side-slot ${!canGrade ? 'is-live-disabled' : ''}`}
          aria-disabled={!canGrade || undefined}
          inert={!canGrade}
        >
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

        <main className="center-stage livecam-center" {...guideAnchor('livecam-stage')}>
          <div
            ref={stageRef}
            className="livecam-canvas-wrap"
            tabIndex={-1}
            data-locked={controls.pointerLocked || undefined}
          >
            <canvas key={previewActive ? 'preview' : 'idle'} ref={canvasRef} className="livecam-canvas" />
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
            />
          </div>
        </main>

        <div
          className={`livecam-side-slot ${!canGrade ? 'is-live-disabled' : ''}`}
          aria-disabled={!canGrade || undefined}
          inert={!canGrade}
        >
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
      </div>

      <LiveCamControlPanel
        status={status}
        canCapture={canCapture}
        shutterBusy={shutterState !== 'ready'}
        capturing={shutterState === 'captured'}
        onCapture={handleCapture}
        autoEdit={settings.livecam.autoEdit}
        onAutoEditChange={handleAutoEditChange}
        takeoverBusy={takeoverBusy}
        onTakeoverChange={(v) => void handleTakeoverChange(v, false)}
        moveEnabled={status.rig === 'ok'}
        onJoystick={controls.setJoystick}
        onLift={controls.setLift}
        onLook={controls.setLook}
        speedSlider={speedSlider}
        onSpeedSliderChange={handleSpeedSliderChange}
        onRollChange={handleRollChange}
        lensEnabled={status.vl2 === 'ok'}
        lens={lens}
        onLensChange={setLens}
        cameraBusy={cameraBusy}
        onCameraChange={(on) => void handleCameraChange(on)}
        preview={preview}
        onPreviewChange={setPreview}
        onResetPose={resetPose}
        worldLockBusy={worldLockBusy}
        onWorldLockChange={handleWorldLockChange}
        onOpenHelp={() => setOnboardingOpen(true)}
      />

      <LiveCamOnboarding
        open={onboardingOpen}
        status={status}
        onClose={handleCloseOnboarding}
        onOpenManual={handleOpenManual}
      />
    </>
  );
};
