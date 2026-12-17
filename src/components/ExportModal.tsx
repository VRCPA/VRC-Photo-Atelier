import React, { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Button, ButtonGroup, Checkbox, Modal, Separator } from '@heroui/react';
import { Columns, FileJson, Film, Palette, Share, Upload } from 'lucide-react';
import { outputSize } from '../engine/geometry';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import {
  DEFAULT_COMPARE_OPTIONS,
  type CompareExportOptions,
  type CompareLabelTexts,
} from '../export/compareExport';
import { exportScale, isXPreset, withXPreset } from '../export/exportUtils';
import type { StageLabelResolver, TimelapseExportProgress } from '../export/timelapseEncode';
import {
  buildTimelapsePlan,
  computeTimelapseSize,
  DEFAULT_TIMELAPSE_OPTIONS,
  type TimelapseOptions,
} from '../export/timelapsePlan';
import { useT } from '../i18n';
import { ExportSettings, getSettings } from '../settings/settings';
import type { PhotoItem } from '../types/editor';
import {
  ExportCompareControls,
  ExportComparePreview,
  resolveCompareLabels,
} from './ExportComparePanel';
import { ExportSettingsForm } from './ExportSettingsForm';
import {
  createStageLabelResolver,
  ExportTimelapseControls,
  ExportTimelapsePreview,
} from './ExportTimelapsePanel';
import { Segmented } from './ui';

type ExportMode = 'custom' | 'x' | 'compare' | 'timelapse';

interface ExportModalProps {
  open: boolean;
  exportBusy?: boolean;
  onClose: () => void;
  currentPhoto: PhotoItem;
  allPhotos: PhotoItem[];
  isDesktop: boolean;
  workspace: string | null;
  engineRef: RefObject<WebGLPhotoEngine | null>;
  loadedPhotoIdRef: RefObject<string | null>;
  /** 若修图区正在使用分屏对比，打开对比图模式时自动继承分割线位置 */
  initialSplitPos?: number;
  onBrowseDir: (current: string) => Promise<string | null>;
  onExport: (settings: ExportSettings, remember: boolean) => void;
  onExportCompare: (
    settings: ExportSettings,
    compareOpts: CompareExportOptions,
    texts: CompareLabelTexts,
    remember: boolean,
  ) => Promise<number>;
  onCopyCompare: (compareOpts: CompareExportOptions, texts: CompareLabelTexts) => Promise<boolean>;
  onExportTimelapse: (
    settings: ExportSettings,
    timelapseOpts: TimelapseOptions,
    resolveLabel: StageLabelResolver,
    onProgress: (p: TimelapseExportProgress) => void,
    signal: AbortSignal,
  ) => Promise<'written' | 'canceled' | 'failed'>;
  onExportPresetJson: () => void;
  onExportLut?: () => void;
  /** X 分割张数（1 = 不分割） */
  splitCount?: number;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  exportBusy = false,
  onClose,
  currentPhoto,
  allPhotos,
  isDesktop,
  workspace,
  engineRef,
  loadedPhotoIdRef,
  initialSplitPos = 0.5,
  onBrowseDir,
  onExport,
  onExportCompare,
  onCopyCompare,
  onExportTimelapse,
  onExportPresetJson,
  onExportLut,
  splitCount = 1,
}) => {
  const t = useT();
  const [draft, setDraft] = useState<ExportSettings>(() => getSettings().export);
  const [remember, setRemember] = useState(true);
  const [mode, setMode] = useState<ExportMode>('custom');
  const [compareOpts, setCompareOpts] = useState<CompareExportOptions>(DEFAULT_COMPARE_OPTIONS);
  const [timelapseOpts, setTimelapseOpts] = useState<TimelapseOptions>(DEFAULT_TIMELAPSE_OPTIONS);
  const [copyingCompare, setCopyingCompare] = useState(false);
  const [videoProgress, setVideoProgress] = useState<TimelapseExportProgress | null>(null);

  // 为常规单图 / 对比图 / 过程视频独立记忆后缀，切模式时不互相污染
  const suffixesRef = useRef({ image: '_edit', compare: '_compare', timelapse: '_process' });
  const videoAbortRef = useRef<AbortController | null>(null);

  // 每次打开都从“默认导出”设置初始化，并同步当前修图区分割线位置
  useEffect(() => {
    if (!open) {
      videoAbortRef.current?.abort();
      videoAbortRef.current = null;
      setVideoProgress(null);
      return;
    }
    const base = getSettings().export;
    suffixesRef.current = {
      image: base.suffix,
      compare: '_compare',
      timelapse: '_process',
    };
    setDraft(base);
    setRemember(true);
    setMode(isXPreset(base) ? 'x' : 'custom');
    setCompareOpts((prev) => ({ ...prev, splitPos: initialSplitPos }));
    setVideoProgress(null);
  }, [open, initialSplitPos]);

  useEffect(() => {
    return () => {
      videoAbortRef.current?.abort();
    };
  }, []);

  const videoBusy = videoProgress !== null;
  const isVisual = mode === 'compare' || mode === 'timelapse';

  const switchMode = (next: ExportMode) => {
    if (videoBusy || next === mode) return;
    // 保存离开模式前的后缀
    if (mode === 'compare') suffixesRef.current.compare = draft.suffix;
    else if (mode === 'timelapse') suffixesRef.current.timelapse = draft.suffix;
    else suffixesRef.current.image = draft.suffix;

    setDraft((prev) => {
      let updated = { ...prev };
      if (next === 'x') {
        updated = withXPreset(updated);
        updated.suffix = suffixesRef.current.image;
      } else if (next === 'custom') {
        if (mode === 'x' && isXPreset(prev)) {
          updated = { ...updated, resizeEnabled: false, maxFileMB: 0 };
        }
        updated.suffix = suffixesRef.current.image;
      } else if (next === 'compare') {
        updated.suffix = suffixesRef.current.compare;
      } else if (next === 'timelapse') {
        updated.suffix = suffixesRef.current.timelapse;
      }
      return updated;
    });
    setMode(next);
  };

  const fullDims = useMemo(() => {
    const w = currentPhoto.width || 1920;
    const h = currentPhoto.height || 1080;
    return outputSize(w, h, currentPhoto.params.crop);
  }, [currentPhoto.width, currentPhoto.height, currentPhoto.params.crop]);

  const effectiveSplit = mode === 'compare' ? 1 : Math.max(1, splitCount);
  const panelW = Math.round(fullDims.w / effectiveSplit);
  const k = exportScale(draft, panelW, fullDims.h);
  const outW = Math.max(1, Math.round(panelW * k));
  const outH = Math.max(1, Math.round(fullDims.h * k));

  const timelapsePlan = useMemo(
    () => (mode === 'timelapse' ? buildTimelapsePlan(currentPhoto.params, timelapseOpts) : null),
    [mode, currentPhoto.params, timelapseOpts],
  );
  const videoSize = useMemo(
    () => computeTimelapseSize(fullDims.w, fullDims.h, timelapseOpts.resolution),
    [fullDims.w, fullDims.h, timelapseOpts.resolution],
  );

  const canExportDir = !(isDesktop && draft.location === 'custom' && !draft.customDir);
  const canRun =
    canExportDir &&
    !exportBusy &&
    !videoBusy &&
    (mode !== 'timelapse' || Boolean(timelapsePlan?.hasEdits));
  const disabledReason = !canExportDir
    ? t('export.noFolder')
    : mode === 'timelapse' && !timelapsePlan?.hasEdits
      ? t('export.timelapse.noEdits')
      : null;

  const handleCopyCompare = async () => {
    if (copyingCompare || exportBusy) return;
    setCopyingCompare(true);
    try {
      await onCopyCompare(compareOpts, resolveCompareLabels(compareOpts.labelLang, t));
    } finally {
      setCopyingCompare(false);
    }
  };

  const handleRun = async () => {
    if (!canRun) return;
    if (mode === 'compare') {
      const texts = resolveCompareLabels(compareOpts.labelLang, t);
      onClose();
      void onExportCompare(draft, compareOpts, texts, remember);
      return;
    }
    if (mode === 'timelapse') {
      const controller = new AbortController();
      videoAbortRef.current = controller;
      const totalFrames = timelapsePlan?.totalFrames ?? 1;
      setVideoProgress({ frame: 0, totalFrames, percent: 0, etaSec: null });
      const resolveLabel = createStageLabelResolver(timelapseOpts.badgeLang, t);
      try {
        const status = await onExportTimelapse(
          draft,
          timelapseOpts,
          resolveLabel,
          (p) => setVideoProgress(p),
          controller.signal,
        );
        if (status === 'written') {
          setVideoProgress(null);
          onClose();
        } else {
          setVideoProgress(null);
        }
      } finally {
        if (videoAbortRef.current === controller) videoAbortRef.current = null;
      }
      return;
    }
    onExport(draft, remember);
    onClose();
  };

  const handleClose = () => {
    if (videoBusy) {
      videoAbortRef.current?.abort();
      return;
    }
    onClose();
  };

  const leftPct = Math.round(compareOpts.splitPos * 100);

  return (
    <Modal.Backdrop
      variant="blur"
      isOpen={open}
      isDismissable={!videoBusy}
      isKeyboardDismissDisabled={videoBusy}
      onOpenChange={(v) => {
        if (!v) handleClose();
      }}
    >
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className={`vrcpa-modal export-modal ${isVisual ? 'is-visual' : ''}`}>
          <Modal.CloseTrigger isDisabled={videoBusy} />
          <Modal.Header>
            <Modal.Icon className="modal-icon">
              {mode === 'compare' ? <Columns size={18} /> : mode === 'timelapse' ? <Film size={18} /> : <Share size={18} />}
            </Modal.Icon>
            <Modal.Heading>{t('export.title')}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className={isVisual ? 'export-body-visual' : undefined}>
            <dl className="export-summary">
              <div>
                <dt>{t('export.file')}</dt>
                <dd title={currentPhoto.name}>{currentPhoto.name}</dd>
              </div>
              {mode === 'timelapse' ? (
                <>
                  <div>
                    <dt>{t('export.timelapse.summaryVideo')}</dt>
                    <dd className="mono">
                      {videoSize.width} × {videoSize.height} · {timelapseOpts.fps}fps
                    </dd>
                  </div>
                  <div>
                    <dt>{t('export.timelapse.summaryPlan')}</dt>
                    <dd>
                      {t('export.timelapse.planStat', {
                        steps: timelapsePlan?.totalSteps ?? 0,
                        sec: (timelapsePlan?.durationSec ?? 0).toFixed(1),
                      })}
                    </dd>
                  </div>
                </>
              ) : mode === 'compare' ? (
                <>
                  <div>
                    <dt>{t('export.outputSize')}</dt>
                    <dd className="mono">
                      {outW} × {outH} px
                    </dd>
                  </div>
                  <div>
                    <dt>{t('export.compare.summarySplit')}</dt>
                    <dd className="mono">
                      {leftPct}% / {100 - leftPct}%
                    </dd>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <dt>{t('export.outputSize')}</dt>
                    <dd className="mono">
                      {effectiveSplit > 1 ? `${effectiveSplit} × ` : ''}
                      {outW} × {outH} px
                    </dd>
                  </div>
                  <div>
                    <dt>{t('export.library')}</dt>
                    <dd>
                      {t('export.libraryStat', {
                        count: allPhotos.length,
                        picked: allPhotos.filter((p) => p.flag === 'picked').length,
                      })}
                    </dd>
                  </div>
                </>
              )}
            </dl>

            <div className="export-preset-row export-mode-row">
              <span className="export-preset-label">{t('export.preset')}</span>
              <Segmented<ExportMode>
                ariaLabel={t('export.preset')}
                value={mode}
                fullWidth={false}
                isDisabled={videoBusy}
                onChange={switchMode}
                options={[
                  { id: 'custom', label: t('export.presetCustom') },
                  { id: 'x', label: t('export.presetX') },
                  { id: 'compare', label: t('export.presetCompare') },
                  { id: 'timelapse', label: t('export.presetTimelapse') },
                ]}
              />
            </div>

            {!isDesktop && <p className="form-hint">{t('export.webNote')}</p>}
            {mode !== 'compare' && mode !== 'timelapse' && effectiveSplit > 1 && (
              <p className="form-hint is-accent">{t('export.splitNote', { n: effectiveSplit })}</p>
            )}

            {isVisual ? (
              <div className="export-visual-layout">
                {mode === 'compare' ? (
                  <ExportComparePreview
                    photo={currentPhoto}
                    params={currentPhoto.params}
                    engineRef={engineRef}
                    loadedPhotoIdRef={loadedPhotoIdRef}
                    options={compareOpts}
                    onChange={(patch) => setCompareOpts((prev) => ({ ...prev, ...patch }))}
                    onCopy={() => { void handleCopyCompare(); }}
                    copying={copyingCompare}
                    copyDisabled={exportBusy}
                  />
                ) : (
                  timelapsePlan && (
                    <ExportTimelapsePreview
                      photo={currentPhoto}
                      params={currentPhoto.params}
                      outWidth={fullDims.w}
                      outHeight={fullDims.h}
                      options={timelapseOpts}
                      plan={timelapsePlan}
                      exportProgress={videoProgress}
                      onCancelExport={() => videoAbortRef.current?.abort()}
                    />
                  )
                )}

                <div className="export-visual-controls">
                  {mode === 'compare' ? (
                    <ExportCompareControls
                      options={compareOpts}
                      onChange={(patch) => setCompareOpts((prev) => ({ ...prev, ...patch }))}
                      onApplyXSpec={() => setDraft((d) => ({ ...withXPreset(d), suffix: d.suffix }))}
                    />
                  ) : (
                    <ExportTimelapseControls
                      options={timelapseOpts}
                      onChange={(patch) => setTimelapseOpts((prev) => ({ ...prev, ...patch }))}
                      disabled={videoBusy}
                    />
                  )}
                  <ExportSettingsForm
                    value={draft}
                    onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
                    isDesktop={isDesktop}
                    workspace={workspace}
                    sampleName={currentPhoto.name}
                    hidePresetRow
                    mediaKind={mode === 'timelapse' ? 'video' : 'image'}
                    extOverride={mode === 'timelapse' ? 'mp4' : undefined}
                    onBrowseDir={async () => {
                      const dir = await onBrowseDir(draft.customDir);
                      if (dir) setDraft((d) => ({ ...d, customDir: dir }));
                    }}
                  />
                </div>
              </div>
            ) : (
              <ExportSettingsForm
                value={draft}
                onChange={(patch) => {
                  const next = { ...draft, ...patch };
                  setDraft(next);
                  if (mode === 'x' && !isXPreset(next)) setMode('custom');
                  else if (mode === 'custom' && isXPreset(next)) setMode('x');
                }}
                isDesktop={isDesktop}
                workspace={workspace}
                sampleName={currentPhoto.name}
                hidePresetRow
                onBrowseDir={async () => {
                  const dir = await onBrowseDir(draft.customDir);
                  if (dir) setDraft((d) => ({ ...d, customDir: dir }));
                }}
              />
            )}
          </Modal.Body>

          <Modal.Footer className="export-footer">
            <Separator />
            {mode !== 'timelapse' && (
              <div className="export-footer-option">
                <Checkbox isSelected={remember} onChange={setRemember} className="vrcpa-checkbox">
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    {t('export.remember')}
                  </Checkbox.Content>
                </Checkbox>
              </div>
            )}
            <div className="export-footer-actions">
              {onExportLut ? (
                <ButtonGroup variant="outline" size="sm" className="export-aux-group">
                  <Button isDisabled={videoBusy} onPress={onExportPresetJson}>
                    <FileJson size={14} />
                    {t('export.presetJson')}
                  </Button>
                  <Button isDisabled={videoBusy} onPress={() => { onClose(); onExportLut(); }}>
                    <ButtonGroup.Separator />
                    <Palette size={14} />
                    {t('export.lut')}
                  </Button>
                </ButtonGroup>
              ) : (
                <Button variant="outline" size="sm" className="export-aux-btn" isDisabled={videoBusy} onPress={onExportPresetJson}>
                  <FileJson size={14} />
                  {t('export.presetJson')}
                </Button>
              )}
              <div className="export-footer-primary">
                {disabledReason && !exportBusy && !videoBusy && (
                  <span className="form-hint is-error" role="status">{disabledReason}</span>
                )}
                <Button variant="secondary" onPress={handleClose}>
                  {videoBusy ? t('export.timelapse.cancel') : t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  isDisabled={!canRun}
                  onPress={() => { void handleRun(); }}
                >
                  {mode === 'timelapse' ? <Film size={15} /> : <Upload size={15} />}
                  {mode === 'compare'
                    ? t('export.runCompare')
                    : mode === 'timelapse'
                      ? t('export.runTimelapse')
                      : t('export.run')}
                </Button>
              </div>
            </div>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
