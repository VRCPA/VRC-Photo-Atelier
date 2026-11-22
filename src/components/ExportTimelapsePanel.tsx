import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@heroui/react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import {
  createGlassScratch,
  disposeGlassScratch,
  type BadgePosition,
  type BadgeSurfaceStyle,
} from '../export/liquidGlass';
import {
  drawTimelapseFrame,
  prepareTimelapseEngine,
  type StageLabelResolver,
  type TimelapseExportProgress,
  type TimelapseRenderContext,
} from '../export/timelapseEncode';
import {
  computeTimelapseSize,
  sampleTimelapseFrame,
  type TimelapseBadgeLang,
  type TimelapseFps,
  type TimelapseOptions,
  type TimelapsePace,
  type TimelapsePlan,
  type TimelapseResolution,
  type TimelapseStageKind,
} from '../export/timelapsePlan';
import { tIn, useT, type DictKey } from '../i18n';
import type { DevelopParams, PhotoItem } from '../types/editor';
import { Segmented, SelectField, Toggle } from './ui';

export function createStageLabelResolver(lang: TimelapseBadgeLang, t: ReturnType<typeof useT>): StageLabelResolver {
  return (kind: TimelapseStageKind, customName?: string) => {
    const key = `export.timelapse.stage.${kind}` as DictKey;
    const vars = customName ? { name: customName } : undefined;
    return lang === 'en' ? tIn('en', key, vars) : t(key, vars);
  };
}

interface TimelapsePreviewProps {
  photo: PhotoItem;
  params: DevelopParams;
  outWidth: number;
  outHeight: number;
  options: TimelapseOptions;
  plan: TimelapsePlan;
  exportProgress: TimelapseExportProgress | null;
  onCancelExport: () => void;
}

export const ExportTimelapsePreview: React.FC<TimelapsePreviewProps> = ({
  photo,
  params,
  outWidth,
  outHeight,
  options,
  plan,
  exportProgress,
  onCancelExport,
}) => {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rcRef = useRef<TimelapseRenderContext | null>(null);
  const playingRef = useRef(true);
  const timeRef = useRef(0);
  const lastRafRef = useRef<number | null>(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [playTime, setPlayTime] = useState(0);

  const resolveLabel = useMemo(() => createStageLabelResolver(options.badgeLang, t), [options.badgeLang, t]);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const planRef = useRef(plan);
  planRef.current = plan;
  const resolveRef = useRef(resolveLabel);
  resolveRef.current = resolveLabel;

  // 预览画布尺寸按视频输出比例缩放至长边 ≤ 960px，保证实时播放流畅
  const previewDims = useMemo(() => {
    const target = computeTimelapseSize(outWidth, outHeight, options.resolution);
    const scale = Math.min(1, 960 / Math.max(target.width, target.height));
    const even = (n: number) => Math.max(16, Math.round(n) & ~1);
    return { width: even(target.width * scale), height: even(target.height * scale) };
  }, [outWidth, outHeight, options.resolution]);

  const drawAt = useCallback((sec: number) => {
    const rc = rcRef.current;
    if (!rc) return;
    const frame = sampleTimelapseFrame(planRef.current, sec);
    drawTimelapseFrame(rc, frame, {
      opts: optionsRef.current,
      resolveLabel: resolveRef.current,
      quality: 'preview',
    });
  }, []);

  // 初始化独立离屏 WebGL 预览引擎（卸载时严格释放，不干扰主修图画布）
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setReady(false);
    setError(null);
    timeRef.current = 0;
    setPlayTime(0);

    const cleanup = () => {
      const prev = rcRef.current;
      if (!prev) return;
      disposeGlassScratch(prev.scratch);
      prev.engine.dispose();
      rcRef.current = null;
    };

    void prepareTimelapseEngine(photo, params, 1280, controller.signal)
      .then((engine) => {
        if (!active) {
          engine.dispose();
          return;
        }
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) {
          engine.dispose();
          return;
        }
        const scratch = createGlassScratch();
        rcRef.current = {
          engine,
          canvas,
          ctx,
          scratch,
          width: previewDims.width,
          height: previewDims.height,
        };
        setReady(true);
        drawAt(0);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        console.error('Timelapse preview failed:', err);
        setError((err as Error).message || t('err.render'));
      });

    return () => {
      active = false;
      controller.abort();
      cleanup();
    };
  }, [photo, params, previewDims.width, previewDims.height, drawAt, t]);

  // 正在离屏导出视频时自动暂停实时预览，把 GPU 全部让给编码器
  const pausedForExport = exportProgress !== null;
  useEffect(() => {
    playingRef.current = playing && !pausedForExport;
  }, [playing, pausedForExport]);

  // 配置变更时（如改玻璃角标位置/节奏/语言）立即重绘当前帧
  useEffect(() => {
    if (!ready) return;
    if (timeRef.current > plan.durationSec) {
      timeRef.current = 0;
      setPlayTime(0);
    }
    if (rcRef.current) rcRef.current.smoothedLuma = undefined;
    drawAt(timeRef.current);
  }, [ready, options, plan, resolveLabel, drawAt]);

  // 实时预览播放循环（约 30fps 节流渲染，保证界面交互顺滑不掉帧）
  useEffect(() => {
    if (!ready || pausedForExport) return;
    let rafId = 0;
    let lastDrawTs = 0;
    lastRafRef.current = null;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (!playingRef.current) {
        lastRafRef.current = null;
        return;
      }
      if (lastRafRef.current === null) {
        lastRafRef.current = now;
        return;
      }
      const dt = Math.min(0.1, (now - lastRafRef.current) / 1000);
      lastRafRef.current = now;
      const dur = planRef.current.durationSec;
      timeRef.current = (timeRef.current + dt) % Math.max(0.1, dur);
      if (now - lastDrawTs >= 30) {
        lastDrawTs = now;
        drawAt(timeRef.current);
        setPlayTime(timeRef.current);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [ready, pausedForExport, drawAt]);

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(plan.durationSec, sec));
    timeRef.current = clamped;
    setPlayTime(clamped);
    drawAt(clamped);
  };

  const activeStageId = useMemo(() => {
    const found = plan.stages.find((s) => playTime >= s.startSec && playTime < s.endSec);
    return found?.id ?? plan.stages[plan.stages.length - 1]?.id ?? '';
  }, [plan.stages, playTime]);

  return (
    <div className="export-visual-pane">
      <div className="export-preview-stage is-timelapse">
        {!ready && !error && (
          <div className="export-preview-status">{t('export.timelapse.preparing')}</div>
        )}
        {error && <div className="export-preview-status is-error">{error}</div>}
        <canvas ref={canvasRef} className="export-preview-canvas" hidden={!ready} />

        {exportProgress && (
          <div className="export-encode-overlay" role="status" aria-live="polite">
            <div className="export-encode-card">
              <div className="export-encode-title">
                {t('export.timelapse.rendering', {
                  frame: exportProgress.frame,
                  total: exportProgress.totalFrames,
                  percent: exportProgress.percent,
                })}
              </div>
              <div className="export-encode-track">
                <div className="export-encode-fill" style={{ width: `${exportProgress.percent}%` }} />
              </div>
              <div className="export-encode-meta">
                <span>
                  {exportProgress.etaSec !== null
                    ? t('export.timelapse.eta', { sec: Math.max(1, Math.ceil(exportProgress.etaSec)) })
                    : ''}
                </span>
                <Button size="sm" variant="secondary" onPress={onCancelExport}>
                  <X size={13} />
                  {t('export.timelapse.cancel')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="export-timelapse-bar">
        <Button
          size="sm"
          variant="secondary"
          isDisabled={!ready || pausedForExport}
          onPress={() => setPlaying((p) => !p)}
          aria-label={playing ? t('export.timelapse.pause') : t('export.timelapse.play')}
        >
          {playing && !pausedForExport ? <Pause size={14} /> : <Play size={14} />}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          isDisabled={!ready || pausedForExport}
          onPress={() => {
            seekTo(0);
            setPlaying(true);
          }}
          aria-label={t('export.timelapse.replay')}
        >
          <RotateCcw size={14} />
        </Button>
        <input
          type="range"
          className="export-scrubber"
          aria-label={t('export.timelapse.summaryPlan')}
          min={0}
          max={plan.durationSec}
          step={0.02}
          value={playTime}
          disabled={!ready || pausedForExport}
          onChange={(e) => {
            setPlaying(false);
            seekTo(Number(e.target.value));
          }}
        />
        <span className="export-time-readout mono">
          {playTime.toFixed(1)}s / {plan.durationSec.toFixed(1)}s
        </span>
      </div>

      {plan.hasEdits ? (
        <div className="export-stage-chips" aria-label={t('export.timelapse.stagesLabel')}>
          {plan.stages.map((st) => {
            const label = resolveLabel(st.kind, st.customName);
            const active = st.id === activeStageId;
            return (
              <button
                key={st.id}
                type="button"
                className={`export-stage-chip ${active ? 'is-active' : ''}`}
                disabled={!ready || pausedForExport}
                onClick={() => {
                  setPlaying(false);
                  const targetSec = st.transitionSec > 0 ? st.startSec + st.transitionSec * 0.92 : st.startSec + 0.05;
                  seekTo(targetSec);
                }}
              >
                {st.stepIndex > 0 && <span className="export-stage-num">{st.stepIndex}</span>}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="export-preview-hint">{t('export.timelapse.noEdits')}</p>
      )}
    </div>
  );
};

interface TimelapseControlsProps {
  options: TimelapseOptions;
  onChange: (patch: Partial<TimelapseOptions>) => void;
  disabled: boolean;
}

export const ExportTimelapseControls: React.FC<TimelapseControlsProps> = ({ options, onChange, disabled }) => {
  const t = useT();
  return (
    <section className="form-section">
      <h4 className="form-section-title">{t('export.timelapse.title')}</h4>
      <div className="export-compare-grid">
        <div className="export-control-row">
          <span className="export-control-label">{t('export.timelapse.resolution')}</span>
          <Segmented<TimelapseResolution>
            ariaLabel={t('export.timelapse.resolution')}
            value={options.resolution}
            fullWidth={false}
            isDisabled={disabled}
            onChange={(resolution) => onChange({ resolution })}
            options={[
              { id: '720p', label: '720p' },
              { id: '1080p', label: '1080p' },
              { id: '2k', label: '2K' },
            ]}
          />
        </div>

        <div className="export-control-row">
          <span className="export-control-label">{t('export.timelapse.fps')}</span>
          <Segmented<string>
            ariaLabel={t('export.timelapse.fps')}
            value={String(options.fps)}
            fullWidth={false}
            isDisabled={disabled}
            onChange={(v) => onChange({ fps: Number(v) === 60 ? 60 : (30 as TimelapseFps) })}
            options={[
              { id: '30', label: '30 fps' },
              { id: '60', label: '60 fps' },
            ]}
          />
        </div>

        <div className="export-control-row">
          <span className="export-control-label">{t('export.timelapse.pace')}</span>
          <Segmented<TimelapsePace>
            ariaLabel={t('export.timelapse.pace')}
            value={options.pace}
            fullWidth={false}
            isDisabled={disabled}
            onChange={(pace) => onChange({ pace })}
            options={[
              { id: 'compact', label: t('export.timelapse.paceCompact') },
              { id: 'standard', label: t('export.timelapse.paceStandard') },
              { id: 'relaxed', label: t('export.timelapse.paceRelaxed') },
            ]}
          />
        </div>

        <div className="export-toggle-pair">
          <Toggle
            isSelected={options.showBadge}
            isDisabled={disabled}
            onChange={(showBadge) => onChange({ showBadge })}
            label={t('export.timelapse.badge')}
          />
          <Toggle
            isSelected={options.endCompareSweep}
            isDisabled={disabled}
            onChange={(endCompareSweep) => onChange({ endCompareSweep })}
            label={t('export.timelapse.endSweep')}
          />
        </div>

        {options.showBadge && (
          <>
            <div className="export-control-row">
              <span className="export-control-label">{t('export.badgeStyle')}</span>
              <Segmented<BadgeSurfaceStyle>
                ariaLabel={t('export.badgeStyle')}
                value={options.badgeStyle}
                fullWidth={false}
                isDisabled={disabled}
                onChange={(badgeStyle) => onChange({ badgeStyle })}
                options={[
                  { id: 'glass', label: t('export.badgeStyle.glass') },
                  { id: 'frosted-dark', label: t('export.badgeStyle.frostedDark') },
                  { id: 'frosted-light', label: t('export.badgeStyle.frostedLight') },
                ]}
              />
            </div>

            <div className="form-grid">
              <SelectField<BadgePosition>
                label={t('export.timelapse.badgePos')}
                value={options.badgePosition}
                isDisabled={disabled}
                onChange={(badgePosition) => onChange({ badgePosition })}
                options={[
                  { id: 'bottom-left', label: t('export.timelapse.posBL') },
                  { id: 'top-left', label: t('export.timelapse.posTL') },
                  { id: 'bottom-right', label: t('export.timelapse.posBR') },
                  { id: 'bottom-center', label: t('export.timelapse.posBC') },
                ]}
              />
              <div className="form-inline">
                <Toggle
                  isSelected={options.showStepCounter}
                  isDisabled={disabled}
                  onChange={(showStepCounter) => onChange({ showStepCounter })}
                  label={t('export.timelapse.showCounter')}
                />
              </div>
            </div>

            <div className="export-control-row">
              <span className="export-control-label">{t('export.timelapse.badgeLang')}</span>
              <Segmented<TimelapseBadgeLang>
                ariaLabel={t('export.timelapse.badgeLang')}
                value={options.badgeLang}
                fullWidth={false}
                isDisabled={disabled}
                onChange={(badgeLang) => onChange({ badgeLang })}
                options={[
                  { id: 'ui', label: t('export.compare.langUi') },
                  { id: 'en', label: 'English' },
                ]}
              />
            </div>
          </>
        )}
      </div>
    </section>
  );
};
