import { useModels, modelInstalled } from '../ai/optionalModels';
import { LayersPanel } from './LayersPanel';
import React, { useState } from 'react';
import { Button, Chip } from '@heroui/react';
import {
  Aperture,
  Circle,
  CircleDashed,
  Crop,
  Droplet,
  Minus,
  Plus,
  FlipHorizontal,
  FlipVertical,
  Heart,
  Hexagon,
  Layers,
  Loader2,
  LocateFixed,
  RotateCcw,
  RotateCw,
  Sliders,
  Sparkles,
  Sun,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { CropSettings, DevelopParams, PhotoItem, XPanelRatio, XSplitSettings } from '../types/editor';
import { createDefaultHSL, createDefaultParams, QUALITY_FIX_PRESET } from '../constants/defaults';
import { fitCropToRotatedBounds } from '../develop/cropDrag';
import { computeGeometry } from '../engine/geometry';
import { Histogram } from './Histogram';
import { ProSlider } from './ProSlider';
import { ToneCurveEditor } from './ToneCurveEditor';
import { ColorWheels } from './ColorWheels';
import { MaskingPanel } from './MaskingPanel';
import { HslMixer } from './HslMixer';
import { IconButton, PanelSection, Segmented, SettingRow, SubTitle, Tip, Toggle } from './ui';
import type { AiStatus } from './MaskingPanel';
import { DictKey, useT } from '../i18n';
import { useSettings } from '../settings/settings';
import { guideAnchor } from '../guide/anchors';
import { useFieldSetters, useStableCallback } from '../app/hooks/useStableCallback';
import type { LiveDockRestriction } from '../livecam/caps';

type Tool = 'develop' | 'crop' | 'mask' | 'layers';

interface RightDevelopDockProps {
  disabled?: boolean;
  restriction?: LiveDockRestriction;
  onResetGrade?: () => void;
  openSections?: Record<string, boolean>;
  onChangeOpenSections?: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  activeOverlayId?: string | null;
  onSelectOverlay?: (id: string | null) => void;
  photo?: PhotoItem;
  params: DevelopParams;
  onUpdateParams: (patch: Partial<DevelopParams>) => void;
  onCommit: (label: string) => void;
  histogramData: {
    r: Uint32Array;
    g: Uint32Array;
    b: Uint32Array;
    lum: Uint32Array;
    highlightClipped: boolean;
    shadowClipped: boolean;
  };
  showClipping: boolean;
  onToggleClipping: () => void;
  cursorRgb: { r: number; g: number; b: number } | null;
  activeTool: Tool;
  onChangeActiveTool: (tool: Tool) => void;
  wbPickerActive?: boolean;
  onToggleWbPicker?: () => void;
  onAutoTone?: () => void;
  autoToneBusy?: boolean;
  onAiPortraitOneClick?: () => void;
  onApplyAspect?: (ratio: CropSettings['aspectRatio']) => void;
  maskPanel?: React.ComponentProps<typeof MaskingPanel>;
  portraitAiStatus?: AiStatus;
  onRetryPortraitAi?: () => void;
  /** AI 主体识别状态（背景虚化用） */
  subjectAiStatus?: AiStatus;
  onRetrySubjectAi?: () => void;
  /** 自动找光源（67 接线；未传时不显示按钮） */
  onLocateLight?: () => void;
  /** 设置 / 取消 X 分割 */
  onApplyXSplit?: (xs: XSplitSettings | null) => void;
  /** 当前输出尺寸（像素，裁剪后） */
  outSize?: { w: number; h: number };
}

const X_RATIOS: XPanelRatio[] = ['auto', '3:4', '4:5', '1:1', '20:17', '9:16'];

const ASPECTS: Array<CropSettings['aspectRatio']> = ['original', 'free', '1:1', '4:5', '3:2', '4:3', '16:9', '9:16'];

const WB_TEMP = 'linear-gradient(to right, #3b6fd8, #8b95a5, #e0a030)';
const WB_TINT = 'linear-gradient(to right, #2fb36e, #8b95a5, #d84a9a)';
const HUE_TRACK =
  'linear-gradient(to right, hsl(0 85% 60%), hsl(60 85% 60%), hsl(120 85% 60%), hsl(180 85% 60%), hsl(240 85% 60%), hsl(300 85% 60%), hsl(360 85% 60%))';

export const DEFAULT_RIGHT_SECTIONS: Record<string, boolean> = {
  basic: true, portrait: true, curve: true, hsl: true,
  grading: false, fx: true, light: false, detail: false, effects: false,
};

export const RightDevelopDock: React.FC<RightDevelopDockProps> = ({
  disabled = false,
  restriction,
  onResetGrade,
  openSections,
  onChangeOpenSections,
  activeOverlayId = null,
  onSelectOverlay,
  photo,
  params,
  onUpdateParams,
  onCommit,
  histogramData,
  showClipping,
  onToggleClipping,
  cursorRgb,
  activeTool,
  onChangeActiveTool,
  wbPickerActive = false,
  onToggleWbPicker,
  onAutoTone,
  autoToneBusy = false,
  onAiPortraitOneClick,
  onApplyAspect,
  maskPanel,
  portraitAiStatus = 'idle',
  onRetryPortraitAi,
  subjectAiStatus = 'idle',
  onRetrySubjectAi,
  onLocateLight,
  onApplyXSplit,
  outSize = { w: 0, h: 0 },
}) => {
  const t = useT();
  useModels();
  // Stable handlers so memoized sliders/panels skip renders when their own value is unchanged.
  const commit = useStableCallback(onCommit);
  const field = useFieldSetters<DevelopParams>(onUpdateParams);
  const autoStyle = useSettings().autoStyle;
  const [localOpen, setLocalOpen] = useState(DEFAULT_RIGHT_SECTIONS);
  const open = openSections ?? localOpen;
  const setOpen = onChangeOpenSections ?? setLocalOpen;
  const toggle = (k: string) => setOpen((p) => ({ ...p, [k]: !p[k] }));
  const showSection = (k: string) => !restriction?.hiddenSections.includes(k);
  const showTool = (tool: Tool) => !restriction?.hiddenTools.includes(tool);

  /** 面板复位：同时写入历史 */
  const resetPanel = (panel: DictKey, patch: Partial<DevelopParams>) => {
    onUpdateParams(patch);
    onCommit(t('common.resetPanel', { panel: t(panel) }));
  };

  /** 数值滑块（键名即参数名） */
  const S = (
    key: keyof DevelopParams,
    label: DictKey,
    min: number,
    max: number,
    extra: Partial<React.ComponentProps<typeof ProSlider>> = {}
  ) => (
    restriction?.isLocked(key)
      ? <p key={key} className="hint-text">{t(label)}: {restriction.lockedLabel}</p>
      : <ProSlider
          key={key}
          label={t(label)}
          value={(params[key] as number | undefined) ?? (extra.defaultValue ?? 0)}
          min={min}
          max={max}
          onChange={field(key) as (v: number) => void}
          onCommit={commit}
          {...extra}
        />
  );

  const on = (key: keyof DevelopParams) => ((params[key] as number | undefined) ?? 0) > 0;
  const needSubject = !modelInstalled('subject');

  const crop = params.crop;
  const xs = crop.aspectRatio === 'x' ? crop.xSplit ?? null : null;
  const setXs = (patch: Partial<XSplitSettings>) =>
    onApplyXSplit?.({ count: xs?.count ?? 3, ratio: xs?.ratio ?? 'auto', ...patch });
  const fitCanvasCrop = (next: CropSettings): CropSettings => {
    if (next.space !== 'canvas') return next;
    const g = computeGeometry(photo?.width || 1, photo?.height || 1, next);
    const fitted = fitCropToRotatedBounds(
      { x: next.x, y: next.y, w: next.w, h: next.h },
      { orientedW: g.orientedW, orientedH: g.orientedH, straighten: next.straighten },
    );
    return { ...next, ...fitted };
  };
  const setCrop = (patch: Partial<CropSettings>, label: DictKey) => {
    onUpdateParams({ crop: fitCanvasCrop({ ...crop, ...patch }) });
    onCommit(t(label));
  };

  const allToolOptions: Array<React.ComponentProps<typeof Segmented<Tool>>['options'][number]> = [
    {
      id: 'develop',
      icon: <Sliders size={15} />,
      label: <span className="dock-tool-label">{t('tool.edit')}</span>,
      ariaLabel: t('tool.edit'),
      tip: t('tool.editTip'),
    },
    {
      id: 'crop',
      icon: <Crop size={15} />,
      label: <span className="dock-tool-label">{t('tool.crop')}</span>,
      ariaLabel: t('tool.crop'),
      tip: t('tool.cropTip'),
    },
    {
      id: 'mask',
      icon: <CircleDashed size={15} />,
      label: (
        <>
          <span className="dock-tool-label">{t('tool.mask')}</span>
          {params.masks.length > 0 && (
            <span className="dock-tool-badge" aria-hidden="true">
              {params.masks.length}
            </span>
          )}
        </>
      ),
      ariaLabel: params.masks.length > 0 ? `${t('tool.mask')} (${params.masks.length})` : t('tool.mask'),
      tip: t('tool.maskTip'),
    },
    {
      id: 'layers',
      icon: <Layers size={15} />,
      label: <span className="dock-tool-label">{t('layers.title')}</span>,
      ariaLabel: t('layers.title'),
      tip: t('layers.hint'),
    },
  ];
  const visibleToolOptions = restriction
    ? allToolOptions.filter((opt) => !restriction.hiddenTools.includes(opt.id))
    : allToolOptions;

  return (
    <aside
      className={`side-panel right-panel${disabled ? ' is-disabled' : ''}`}
      aria-label={t('top.develop')}
      aria-disabled={disabled || undefined}
      inert={disabled ? true : undefined}
      {...guideAnchor('dock')}
    >
      <Histogram
        data={histogramData}
        showClipping={showClipping}
        onToggleClipping={onToggleClipping}
        photo={photo}
        cursorRgb={cursorRgb}
      />

      <div className="dock-toolbar">
        {visibleToolOptions.length > 1 && (
          <Segmented<Tool>
            guideId="dock-tools"
            ariaLabel={t('top.develop')}
            value={activeTool}
            onChange={(v) => onChangeActiveTool(v)}
            size="sm"
            className="dock-tool-tabs"
            options={visibleToolOptions}
          />
        )}
        {restriction?.quickActions === 'resetOnly' ? (
          <div className="dock-quick-actions">
            <Tip tip={t('livecam.resetGradeTip')}>
              <Button size="sm" variant="secondary" className="grow" onPress={() => onResetGrade?.()}>
                <RotateCcw size={14} />
                {t('livecam.resetGrade')}
              </Button>
            </Tip>
          </div>
        ) : (
          <div className="dock-quick-actions" style={{ display: activeTool === 'layers' ? 'none' : undefined }}>
            <Tip tip={autoStyle === 'vrchat' ? t('tool.autoTipVrc') : t('tool.autoTip')}>
              <Button {...guideAnchor('dock-auto')} size="sm" variant="secondary" className="grow" isDisabled={autoToneBusy} onPress={() => onAutoTone?.()}>
                {autoToneBusy ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />}
                {t('tool.auto')}
              </Button>
            </Tip>
            <Tip tip={t('tool.aiPortraitTip')}>
              <Button {...guideAnchor('dock-ai-portrait')} size="sm" variant="secondary" className="grow ai-btn" onPress={() => onAiPortraitOneClick?.()}>
                <Sparkles size={14} />
                {t('tool.aiPortrait')}
              </Button>
            </Tip>
            <span style={{ display: 'contents' }} {...guideAnchor('dock-wb-picker')}>
              <IconButton
                icon={<Droplet size={14} />}
                label={t('tool.wbTip')}
                variant="secondary"
                isActive={wbPickerActive}
                onPress={() => onToggleWbPicker?.()}
              />
            </span>
          </div>
        )}
      </div>

      <div className="dock-scroll">
        {activeTool === 'crop' && showTool('crop') && (
          <PanelSection
            guideId="dock-crop"
            title={t('crop.title')}
            icon={<Crop size={14} className="accent-icon" />}
            onReset={() => resetPanel('crop.title', { crop: createDefaultParams().crop })}
            resetLabel={t('common.reset')}
          >
            <div className="aspect-grid" role="radiogroup" aria-label={t('crop.title')} {...guideAnchor('dock-crop-aspect')}>
              {ASPECTS.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={crop.aspectRatio === key}
                  className={`chip-btn ${crop.aspectRatio === key ? 'is-active' : ''}`}
                  onClick={() => onApplyAspect?.(key)}
                >
                  {key === 'original' ? t('crop.original') : key === 'free' ? t('crop.free') : key}
                </button>
              ))}
            </div>
            <div className="rotate-row" {...guideAnchor('dock-crop-rotate')}>
              <Button
                size="sm"
                variant="secondary"
                className="grow"
                onPress={() =>
                  setCrop({ rotate90: ((((crop.rotate90 - 90) % 360) + 360) % 360) as 0 | 90 | 180 | 270 }, 'hist.rotL')
                }
              >
                <RotateCcw size={14} /> {t('crop.rotL')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="grow"
                onPress={() => setCrop({ rotate90: ((crop.rotate90 + 90) % 360) as 0 | 90 | 180 | 270 }, 'hist.rotR')}
              >
                <RotateCw size={14} /> {t('crop.rotR')}
              </Button>
              <IconButton
                icon={<FlipHorizontal size={14} />}
                label={t('crop.flipH')}
                variant="secondary"
                isActive={crop.flipH}
                onPress={() => setCrop({ flipH: !crop.flipH }, 'hist.flipH')}
              />
              <IconButton
                icon={<FlipVertical size={14} />}
                label={t('crop.flipV')}
                variant="secondary"
                isActive={crop.flipV}
                onPress={() => setCrop({ flipV: !crop.flipV }, 'hist.flipV')}
              />
            </div>
            <div style={{ display: 'contents' }} {...guideAnchor('dock-crop-xsplit')}>
              <SubTitle>X</SubTitle>
              <SettingRow label={t('crop.xSplit')} description={t('crop.xSplitDesc')}>
                <Toggle
                  ariaLabel={t('crop.xSplit')}
                  isSelected={!!xs}
                  onChange={(on) => onApplyXSplit?.(on ? { count: crop.xSplit?.count ?? 3, ratio: crop.xSplit?.ratio ?? 'auto' } : null)}
                />
              </SettingRow>
              {xs && (
                <div className="x-split-box">
                  <div className="x-split-row">
                    <span className="x-split-label">{t('crop.xCount')}</span>
                    <div className="x-stepper">
                      <IconButton
                        icon={<Minus size={13} />}
                        label="-1"
                        isDisabled={xs.count <= 2}
                        onPress={() => setXs({ count: Math.max(2, xs.count - 1) })}
                      />
                      <span className="x-count" aria-live="polite">
                        {xs.count}
                      </span>
                      <IconButton
                        icon={<Plus size={13} />}
                        label="+1"
                        isDisabled={xs.count >= 20}
                        onPress={() => setXs({ count: Math.min(20, xs.count + 1) })}
                      />
                    </div>
                  </div>
                  <div className="x-split-label">{t('crop.xRatio')}</div>
                  <Segmented<XPanelRatio>
                    ariaLabel={t('crop.xRatio')}
                    value={xs.ratio}
                    onChange={(ratio) => setXs({ ratio })}
                    options={X_RATIOS.map((r) => ({ id: r, label: r === 'auto' ? t('crop.xAuto') : r }))}
                    className="panel-segmented x-ratio-seg"
                  />
                  <p className="hint-text">
                    {xs.ratio === 'auto' ? t('crop.xAutoHint') : xs.ratio === '9:16' ? t('crop.x916Hint') : t('crop.xHint')}
                  </p>
                  <p className="hint-text x-panels-info">
                    {t('crop.xPanels', {
                      n: xs.count,
                      w: Math.round(outSize.w / xs.count),
                      h: Math.round(outSize.h),
                    })}
                  </p>
                </div>
              )}
            </div>

            <div style={{ display: 'contents' }} {...guideAnchor('dock-crop-straighten')}>
              <ProSlider
                label={t('crop.straighten')}
                value={crop.straighten}
                min={-45}
                max={45}
                step={0.2}
                defaultValue={0}
                unit="°"
                onChange={(v) => onUpdateParams({ crop: fitCanvasCrop({ ...crop, straighten: v }) })}
                onCommit={onCommit}
              />
            </div>
          </PanelSection>
        )}

        {activeTool === 'mask' && showTool('mask') && maskPanel && (
          <PanelSection title={t('panel.masking')} icon={<Layers size={14} className="accent-icon" />}>
            <MaskingPanel {...maskPanel} />
          </PanelSection>
        )}

        {activeTool === 'layers' && showTool('layers') && photo && <PanelSection title={t('layers.title')} icon={<Layers size={14} />}>
          <LayersPanel key={photo.id} layers={params.overlays ?? []} masks={params.masks} selectedId={activeOverlayId}
            onSelect={(id) => onSelectOverlay?.(id)} onChange={overlays => onUpdateParams({ overlays })} onCommit={onCommit} outSize={outSize} photo={photo} />
        </PanelSection>}
        {activeTool !== 'mask' && activeTool !== 'layers' && (
          <>
            {showSection('basic') && <PanelSection
              guideId="dock-sec-basic"
              title={t('panel.basic')}
              open={open.basic}
              onToggle={() => toggle('basic')}
              resetLabel={t('common.resetPanel', { panel: t('panel.basic') })}
              onReset={() =>
                resetPanel('panel.basic', {
                  temp: 0,
                  tint: 0,
                  exposure: 0,
                  contrast: 0,
                  highlights: 0,
                  shadows: 0,
                  whites: 0,
                  blacks: 0,
                  texture: 0,
                  clarity: 0,
                  dehaze: 0,
                  vibrance: 0,
                  saturation: 0,
                })
              }
            >
              <SubTitle>{t('basic.wb')}</SubTitle>
              {S('temp', 'basic.temp', -100, 100, { trackGradient: WB_TEMP })}
              {S('tint', 'basic.tint', -100, 100, { trackGradient: WB_TINT })}
              <SubTitle>{t('basic.tone')}</SubTitle>
              {S('exposure', 'basic.exposure', -5, 5, { step: 0.05, unit: ' EV' })}
              {S('contrast', 'basic.contrast', -100, 100)}
              {S('highlights', 'basic.highlights', -100, 100)}
              {S('shadows', 'basic.shadows', -100, 100)}
              {S('whites', 'basic.whites', -100, 100)}
              {S('blacks', 'basic.blacks', -100, 100)}
              <SubTitle>{t('basic.presence')}</SubTitle>
              {S('texture', 'basic.texture', -100, 100)}
              {S('clarity', 'basic.clarity', -100, 100)}
              {S('dehaze', 'basic.dehaze', -100, 100)}
              {S('vibrance', 'basic.vibrance', -100, 100)}
              {S('saturation', 'basic.saturation', -100, 100)}
            </PanelSection>}

            {showSection('portrait') && <PanelSection
              guideId="dock-sec-portrait"
              title={t('panel.portrait')}
              icon={<UserCheck size={14} className="portrait-icon" />}
              badge={
                portraitAiStatus === 'loading' ? (
                  <Chip size="sm" variant="soft" color="accent">
                    {t('portrait.detecting')}
                  </Chip>
                ) : portraitAiStatus === 'ready' ? (
                  <Chip size="sm" variant="soft" color="success">
                    {t('portrait.ready')}
                  </Chip>
                ) : portraitAiStatus === 'empty' ? (
                  <Chip size="sm" variant="soft" color="warning">
                    {t('portrait.noFace')}
                  </Chip>
                ) : portraitAiStatus === 'error' && onRetryPortraitAi ? (
                  <button
                    type="button"
                    className="comp-retry"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRetryPortraitAi();
                    }}
                  >
                    {t('mask.retry')}
                  </button>
                ) : null
              }
              open={open.portrait}
              onToggle={() => toggle('portrait')}
              resetLabel={t('common.resetPanel', { panel: t('panel.portrait') })}
              onReset={() =>
                resetPanel('panel.portrait', {
                  skinSmooth: 0,
                  skinUnify: 0,
                  skinWhiten: 0,
                  skinRuddy: 0,
                  faceSlim: 0,
                  eyeBrighten: 0,
                  teethWhiten: 0,
                })
              }
            >
              {S('skinSmooth', 'portrait.skinSmooth', 0, 100)}
              {S('skinUnify', 'portrait.skinUnify', 0, 100)}
              {S('skinWhiten', 'portrait.skinWhiten', 0, 100)}
              {S('skinRuddy', 'portrait.skinRuddy', -50, 50)}
              {S('faceSlim', 'portrait.faceSlim', 0, 100)}
              {S('eyeBrighten', 'portrait.eyeBrighten', 0, 100)}
              {S('teethWhiten', 'portrait.teethWhiten', 0, 100)}
            </PanelSection>}

            {showSection('curve') && <PanelSection
              guideId="dock-sec-curve"
              title={t('panel.curve')}
              open={open.curve}
              onToggle={() => toggle('curve')}
              resetLabel={t('common.resetPanel', { panel: t('panel.curve') })}
              onReset={() =>
                resetPanel('panel.curve', {
                  toneCurve: {
                    ...params.toneCurve,
                    parametricHighlights: 0,
                    parametricLights: 0,
                    parametricDarks: 0,
                    parametricShadows: 0,
                    rgb: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                    r: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                    g: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                    b: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                  },
                })
              }
            >
              {restriction?.isLocked('toneCurve')
                ? <p className="hint-text">{t('panel.curve')}: {restriction.lockedLabel}</p>
                : <ToneCurveEditor curve={params.toneCurve} onChange={field('toneCurve')} onCommit={commit} />}
            </PanelSection>}

            {showSection('hsl') && <PanelSection
              guideId="dock-sec-hsl"
              title={t('panel.hsl')}
              open={open.hsl}
              onToggle={() => toggle('hsl')}
              resetLabel={t('common.resetPanel', { panel: t('panel.hsl') })}
              onReset={() => resetPanel('panel.hsl', { hsl: createDefaultHSL() })}
            >
              {restriction?.isLocked('hsl')
                ? <p className="hint-text">{t('panel.hsl')}: {restriction.lockedLabel}</p>
                : <HslMixer hsl={params.hsl} onChange={field('hsl')} onCommit={commit} />}
            </PanelSection>}

            {showSection('grading') && <PanelSection
              guideId="dock-sec-grading"
              title={t('panel.grading')}
              open={open.grading}
              onToggle={() => toggle('grading')}
              resetLabel={t('common.resetPanel', { panel: t('panel.grading') })}
              onReset={() =>
                resetPanel('panel.grading', {
                  colorGrading: {
                    shadows: { hue: 220, sat: 0, lum: 0 },
                    midtones: { hue: 40, sat: 0, lum: 0 },
                    highlights: { hue: 45, sat: 0, lum: 0 },
                    global: { hue: 0, sat: 0, lum: 0 },
                    blending: 50,
                    balance: 0,
                  },
                })
              }
            >
              {restriction?.isLocked('colorGrading')
                ? <p className="hint-text">{t('panel.grading')}: {restriction.lockedLabel}</p>
                : <ColorWheels grading={params.colorGrading} onChange={field('colorGrading')} onCommit={commit} />}
            </PanelSection>}

            {showSection('fx') && <PanelSection
              guideId="dock-sec-fx"
              title={t('panel.fx')}
              icon={<Aperture size={14} />}
              badge={
                restriction?.isLocked('bgBlur') ? null : (params.bgBlur ?? 0) > 0 && subjectAiStatus === 'loading' ? (
                  <Chip size="sm" variant="soft" color="accent">
                    {t('fx.detecting')}
                  </Chip>
                ) : (params.bgBlur ?? 0) > 0 && subjectAiStatus === 'empty' ? (
                  <Chip size="sm" variant="soft" color="warning">
                    {t('fx.noSubject')}
                  </Chip>
                ) : (params.bgBlur ?? 0) > 0 && subjectAiStatus === 'error' ? (
                  onRetrySubjectAi ? (
                    <button
                      type="button"
                      className="comp-retry"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRetrySubjectAi();
                      }}
                    >
                      {t('mask.retry')}
                    </button>
                  ) : (
                    <Chip size="sm" variant="soft" color="danger">
                      {t('fx.noSubject')}
                    </Chip>
                  )
                ) : null
              }
              open={open.fx}
              onToggle={() => toggle('fx')}
              resetLabel={t('common.resetPanel', { panel: t('panel.fx') })}
              onReset={() => resetPanel('panel.fx', { bgBlur: 0, glowSoft: 0, glowBloom: 0, glowSize: 50, bokehShape: 'circle', bokehHighlights: 0 })}
            >
              {restriction?.isLocked('bgBlur')
                ? <p className="hint-text">{t('fx.bgBlur')}: {restriction.lockedLabel}</p>
                : modelInstalled('subject')
                  ? S('bgBlur', 'fx.bgBlur', 0, 100)
                  : <p className="hint-text">{t('fx.bgBlur')}: {t('extra.unavailable')}</p>}
              {!restriction?.isLocked('bgBlur') && (params.bgBlur ?? 0) > 0 && <p className="hint-text">{t('fx.bgHint')}</p>}
              {!restriction?.isLocked('bgBlur') && modelInstalled('subject') && (params.bgBlur ?? 0) > 0 && (
                <>
                  <SubTitle>{t('fx.bokeh')}</SubTitle>
                  {restriction?.isLocked('bokehShape') ? (
                    <p className="hint-text">{t('fx.bokehShape')}: {restriction.lockedLabel}</p>
                  ) : (
                    <Segmented<DevelopParams['bokehShape']>
                      ariaLabel={t('fx.bokehShape')}
                      value={params.bokehShape ?? 'circle'}
                      onChange={(v) => {
                        onUpdateParams({ bokehShape: v });
                        onCommit(t('fx.bokehShape'));
                      }}
                      size="sm"
                      className="light-seg"
                      options={[
                        { id: 'circle', icon: <Circle size={13} />, label: t('fx.bokehCircle') },
                        { id: 'hexagon', icon: <Hexagon size={13} />, label: t('fx.bokehHexagon') },
                        { id: 'heart', icon: <Heart size={13} />, label: t('fx.bokehHeart') },
                      ]}
                    />
                  )}
                  {S('bokehHighlights', 'fx.bokehHighlights', 0, 100)}
                </>
              )}
              {S('glowSoft', 'fx.glowSoft', 0, 100)}
              {S('glowBloom', 'fx.glowBloom', 0, 100)}
              {S('glowSize', 'fx.glowSize', 0, 100, { defaultValue: 50 })}
            </PanelSection>}

            {showSection('light') && <PanelSection
              guideId="dock-sec-light"
              title={t('panel.light')}
              icon={<Sun size={14} />}
              badge={
                (on('raysAmount') || on('rimAmount')) && subjectAiStatus === 'loading' ? (
                  <Chip size="sm" variant="soft" color="accent">
                    {t('fx.detecting')}
                  </Chip>
                ) : (on('raysAmount') || on('rimAmount')) && subjectAiStatus === 'empty' ? (
                  <Chip size="sm" variant="soft" color="warning">
                    {t('fx.noSubject')}
                  </Chip>
                ) : (on('raysAmount') || on('rimAmount')) && subjectAiStatus === 'error' && onRetrySubjectAi ? (
                  <button
                    type="button"
                    className="comp-retry"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRetrySubjectAi();
                    }}
                  >
                    {t('mask.retry')}
                  </button>
                ) : null
              }
              open={open.light}
              onToggle={() => toggle('light')}
              resetLabel={t('common.resetPanel', { panel: t('panel.light') })}
              onReset={() =>
                resetPanel('panel.light', {
                  flareAmount: 0, flareRainbow: 50, flareGhosts: 50, flareSize: 50, flareDust: 0,
                  leakAmount: 0, leakHue: 30,
                  raysAmount: 0, raysLength: 50, raysThreshold: 50,
                  starAmount: 0, starPoints: 4, starLength: 50, starAngle: 0, starRainbow: 30,
                  streakAmount: 0, streakLength: 50, streakHue: 210, glintThreshold: 60,
                  rimAmount: 0, rimAngle: 90, rimWidth: 30, rimFeather: 40, rimHue: 40, rimSat: 35,
                })
              }
            >
              {/* 光源（眩光 / 漏光 / 体积光共用） */}
              <SubTitle
                action={
                  onLocateLight ? (
                    <Tip tip={t('light.locateTip')}>
                      <Button size="sm" variant="ghost" className="panel-subtitle-action" onPress={onLocateLight}>
                        <LocateFixed size={13} />
                        {t('light.locate')}
                      </Button>
                    </Tip>
                  ) : undefined
                }
              >
                {t('light.source')}
              </SubTitle>
              {(on('flareAmount') || on('leakAmount') || on('raysAmount')) && (
                <p className="hint-text">{t('light.dragHint')}</p>
              )}

              {/* 彩色眩光 */}
              <SubTitle>{t('light.flare')}</SubTitle>
              {S('flareAmount', 'light.flareAmount', 0, 100)}
              {on('flareAmount') && (
                <>
                  {S('flareRainbow', 'light.flareRainbow', 0, 100, { defaultValue: 50 })}
                  {S('flareGhosts', 'light.flareGhosts', 0, 100, { defaultValue: 50 })}
                  {S('flareSize', 'light.flareSize', 0, 100, { defaultValue: 50 })}
                </>
              )}
              {S('flareDust', 'light.flareDust', 0, 100)}

              {/* 漏光 */}
              <SubTitle>{t('light.leak')}</SubTitle>
              {S('leakAmount', 'light.leakAmount', 0, 100)}
              {on('leakAmount') && S('leakHue', 'light.leakHue', 0, 360, { defaultValue: 30, unit: '°', trackGradient: HUE_TRACK })}

              {/* 体积光 */}
              <SubTitle>{t('light.rays')}</SubTitle>
              {S('raysAmount', 'light.raysAmount', 0, 100)}
              {on('raysAmount') && (
                <>
                  {S('raysLength', 'light.raysLength', 0, 100, { defaultValue: 50 })}
                  {S('raysThreshold', 'light.raysThreshold', 0, 100, { defaultValue: 50 })}
                  {needSubject && <p className="hint-text">{t('light.raysHint')}</p>}
                </>
              )}

              {/* 星芒与拉丝 */}
              <SubTitle>{t('light.star')}</SubTitle>
              {S('starAmount', 'light.starAmount', 0, 100)}
              {on('starAmount') && (
                <>
                  <Segmented<'4' | '6' | '8'>
                    ariaLabel={t('light.starPoints')}
                    value={String(params.starPoints ?? 4) as '4' | '6' | '8'}
                    onChange={(v) => {
                      onUpdateParams({ starPoints: Number(v) as 4 | 6 | 8 });
                      onCommit(t('light.starPoints'));
                    }}
                    size="sm"
                    className="light-seg"
                    options={[
                      { id: '4', label: '4' },
                      { id: '6', label: '6' },
                      { id: '8', label: '8' },
                    ]}
                  />
                  {S('starLength', 'light.starLength', 0, 100, { defaultValue: 50 })}
                  {S('starAngle', 'light.starAngle', 0, 180, { unit: '°' })}
                  {S('starRainbow', 'light.starRainbow', 0, 100, { defaultValue: 30 })}
                </>
              )}
              {S('streakAmount', 'light.streakAmount', 0, 100)}
              {on('streakAmount') && (
                <>
                  {S('streakLength', 'light.streakLength', 0, 100, { defaultValue: 50 })}
                  {S('streakHue', 'light.streakHue', 0, 360, { defaultValue: 210, unit: '°', trackGradient: HUE_TRACK })}
                </>
              )}
              {(on('starAmount') || on('streakAmount')) && S('glintThreshold', 'light.glintThreshold', 0, 100, { defaultValue: 60 })}

              {/* 轮廓光 */}
              <SubTitle>{t('light.rim')}</SubTitle>
              {needSubject ? (
                <p className="hint-text">{t('light.rim')}: {t('light.needSubject')}</p>
              ) : (
                <>
                  {S('rimAmount', 'light.rimAmount', 0, 100)}
                  {on('rimAmount') && (
                    <>
                      {S('rimAngle', 'light.rimAngle', 0, 360, { defaultValue: 90, unit: '°' })}
                      {S('rimWidth', 'light.rimWidth', 0, 100, { defaultValue: 30 })}
                      {S('rimFeather', 'light.rimFeather', 0, 100, { defaultValue: 40 })}
                      {S('rimHue', 'light.rimHue', 0, 360, { defaultValue: 40, unit: '°', trackGradient: HUE_TRACK })}
                      {S('rimSat', 'light.rimSat', 0, 100, { defaultValue: 35 })}
                    </>
                  )}
                </>
              )}
            </PanelSection>}

            {showSection('detail') && <PanelSection
              guideId="dock-sec-detail"
              title={t('panel.detail')}
              open={open.detail}
              onToggle={() => toggle('detail')}
              resetLabel={t('common.resetPanel', { panel: t('panel.detail') })}
              onReset={() =>
                resetPanel('panel.detail', {
                  sharpenAmount: 0,
                  sharpenRadius: 1.0,
                  sharpenDetail: 25,
                  sharpenMasking: 0,
                  noiseLuminance: 0,
                  noiseLumDetail: 50,
                  noiseColor: 0,
                  antialias: 0,
                  deband: 0,
                })
              }
            >
              <SubTitle>{t('detail.sharpening')}</SubTitle>
              {S('sharpenAmount', 'detail.amount', 0, 150)}
              {S('sharpenRadius', 'detail.radius', 0.5, 3, { step: 0.1, defaultValue: 1, unit: ' px' })}
              {S('sharpenDetail', 'detail.detail', 0, 100, { defaultValue: 25 })}
              {S('sharpenMasking', 'detail.masking', 0, 100)}
              <SubTitle>{t('detail.noise')}</SubTitle>
              {S('noiseLuminance', 'detail.luminance', 0, 100)}
              {S('noiseLumDetail', 'detail.detail', 0, 100, { defaultValue: 50 })}
              {S('noiseColor', 'detail.color', 0, 100)}
              <SubTitle
                action={
                  restriction?.isLocked('antialias') && restriction?.isLocked('deband') ? undefined : (
                    <Tip tip={t('detail.qualityFixTip')}>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="panel-subtitle-action"
                        onPress={() => {
                          onUpdateParams({ ...QUALITY_FIX_PRESET });
                          onCommit(t('history.qualityFix'));
                        }}
                      >
                        <Wand2 size={13} />
                        {t('detail.qualityFix')}
                      </Button>
                    </Tip>
                  )
                }
              >
                {t('detail.quality')}
              </SubTitle>
              {S('antialias', 'detail.antialias', 0, 100)}
              {S('deband', 'detail.deband', 0, 100)}
            </PanelSection>}

            {showSection('effects') && <PanelSection
              guideId="dock-sec-effects"
              title={t('panel.effects')}
              open={open.effects}
              onToggle={() => toggle('effects')}
              resetLabel={t('common.resetPanel', { panel: t('panel.effects') })}
              onReset={() =>
                resetPanel('panel.effects', {
                  vignetteAmount: 0,
                  vignetteMidpoint: 50,
                  vignetteRoundness: 0,
                  vignetteFeather: 50,
                  vignetteHighlights: 0,
                  grainAmount: 0,
                  grainSize: 25,
                  grainRoughness: 50,
                  lensDistortion: 0,
                  lensVignette: 0,
                  chromaticAberration: 0,
                })
              }
            >
              <SubTitle>{t('effects.vignette')}</SubTitle>
              {S('vignetteAmount', 'effects.amount', -100, 100)}
              {S('vignetteMidpoint', 'effects.midpoint', 0, 100, { defaultValue: 50 })}
              {S('vignetteRoundness', 'effects.roundness', -100, 100)}
              {S('vignetteFeather', 'effects.feather', 0, 100, { defaultValue: 50 })}
              {S('vignetteHighlights', 'effects.highlights', 0, 100)}
              <SubTitle>{t('effects.grain')}</SubTitle>
              {S('grainAmount', 'effects.amount', 0, 100)}
              {S('grainSize', 'effects.size', 0, 100, { defaultValue: 25 })}
              {S('grainRoughness', 'effects.roughness', 0, 100, { defaultValue: 50 })}
              <SubTitle>{t('effects.lens')}</SubTitle>
              {S('lensDistortion', 'effects.distortion', -100, 100)}
              {S('lensVignette', 'effects.lensVignette', -100, 100)}
              {S('chromaticAberration', 'effects.ca', -100, 100)}
            </PanelSection>}
          </>
        )}
      </div>
    </aside>
  );
};
