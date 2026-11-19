import { useModels, modelInstalled } from '../ai/optionalModels';
import { LayersPanel } from './LayersPanel';
import React, { useState } from 'react';
import { Button, Chip } from '@heroui/react';
import {
  Aperture,
  Crop,
  Droplet,
  Minus,
  Plus,
  FlipHorizontal,
  FlipVertical,
  Layers,
  RotateCcw,
  RotateCw,
  Sliders,
  Sparkles,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { CropSettings, DevelopParams, PhotoItem, XPanelRatio, XSplitSettings } from '../types/editor';
import { createDefaultHSL } from '../constants/defaults';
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

type Tool = 'develop' | 'crop' | 'mask' | 'layers';

interface RightDevelopDockProps {
  openSections?: Record<string, boolean>;
  onChangeOpenSections?: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  activeOverlayId: string | null;
  onSelectOverlay: (id: string | null) => void;
  photo: PhotoItem;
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
  wbPickerActive: boolean;
  onToggleWbPicker: () => void;
  onAutoTone: () => void;
  onAiPortraitOneClick: () => void;
  onApplyAspect: (ratio: CropSettings['aspectRatio']) => void;
  maskPanel: React.ComponentProps<typeof MaskingPanel>;
  portraitAiStatus: AiStatus;
  /** AI 主体识别状态（背景虚化用） */
  subjectAiStatus: AiStatus;
  /** 设置 / 取消 X 分割 */
  onApplyXSplit: (xs: XSplitSettings | null) => void;
  /** 当前输出尺寸（像素，裁剪后） */
  outSize: { w: number; h: number };
}

const X_RATIOS: XPanelRatio[] = ['auto', '3:4', '4:5', '1:1', '20:17', '9:16'];

const ASPECTS: Array<CropSettings['aspectRatio']> = ['original', 'free', '1:1', '4:5', '3:2', '4:3', '16:9', '9:16'];

const WB_TEMP = 'linear-gradient(to right, #3b6fd8, #8b95a5, #e0a030)';
const WB_TINT = 'linear-gradient(to right, #2fb36e, #8b95a5, #d84a9a)';

export const DEFAULT_RIGHT_SECTIONS: Record<string, boolean> = {
  basic: true, portrait: true, curve: true, hsl: true,
  grading: false, fx: true, detail: false, effects: false,
};

export const RightDevelopDock: React.FC<RightDevelopDockProps> = ({
  openSections,
  onChangeOpenSections,
  activeOverlayId,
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
  wbPickerActive,
  onToggleWbPicker,
  onAutoTone,
  onAiPortraitOneClick,
  onApplyAspect,
  maskPanel,
  portraitAiStatus,
  subjectAiStatus,
  onApplyXSplit,
  outSize,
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
    ['eyeBrighten', 'teethWhiten'].includes(key) && !modelInstalled('faceparse') ? <p key={key} className="hint-text">{t(label)}: {t('extra.unavailable')}</p> : <ProSlider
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

  const crop = params.crop;
  const xs = crop.aspectRatio === 'x' ? crop.xSplit ?? null : null;
  const setXs = (patch: Partial<XSplitSettings>) =>
    onApplyXSplit({ count: xs?.count ?? 3, ratio: xs?.ratio ?? 'auto', ...patch });
  const setCrop = (patch: Partial<CropSettings>, label: DictKey) => {
    onUpdateParams({ crop: { ...crop, ...patch } });
    onCommit(t(label));
  };

  return (
    <aside className="side-panel right-panel" aria-label={t('top.develop')} {...guideAnchor('dock')}>
      <Histogram
        data={histogramData}
        showClipping={showClipping}
        onToggleClipping={onToggleClipping}
        photo={photo}
        cursorRgb={cursorRgb}
      />

      <div className="dock-toolbar">
        <Segmented<Tool>
          guideId="dock-tools"
          ariaLabel={t('top.develop')}
          value={activeTool}
          onChange={(v) => onChangeActiveTool(v)}
          size="sm"
          options={[
            { id: 'develop', icon: <Sliders size={14} />, label: t('tool.edit'), tip: t('tool.editTip') },
            { id: 'crop', icon: <Crop size={14} />, label: t('tool.crop'), tip: t('tool.cropTip') },
            {
              id: 'mask',
              icon: <Layers size={14} />,
              label: (
                <>
                  {t('tool.mask')}
                  {params.masks.length > 0 && <span className="count-pill is-accent">{params.masks.length}</span>}
                </>
              ),
              ariaLabel: t('tool.mask'),
              tip: t('tool.maskTip'),
            },
            { id: 'layers', icon: <Layers size={14} />, label: t('layers.title'), tip: t('layers.hint') },
          ]}
        />
        <div className="dock-quick-actions" style={{ display: activeTool === 'layers' ? 'none' : undefined }}>
          <Tip tip={autoStyle === 'vrchat' ? t('tool.autoTipVrc') : t('tool.autoTip')}>
            <Button {...guideAnchor('dock-auto')} size="sm" variant="secondary" className="grow" onPress={onAutoTone}>
              <Wand2 size={14} />
              {t('tool.auto')}
            </Button>
          </Tip>
          <Tip tip={t('tool.aiPortraitTip')}>
            <Button {...guideAnchor('dock-ai-portrait')} size="sm" variant="secondary" className="grow ai-btn" onPress={onAiPortraitOneClick}>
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
              onPress={onToggleWbPicker}
            />
          </span>
        </div>
      </div>

      <div className="dock-scroll">
        {activeTool === 'crop' && (
          <PanelSection
            guideId="dock-crop"
            title={t('crop.title')}
            icon={<Crop size={14} className="accent-icon" />}
            onReset={() => onApplyAspect('original')}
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
                  onClick={() => onApplyAspect(key)}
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
                  onChange={(on) => onApplyXSplit(on ? { count: crop.xSplit?.count ?? 3, ratio: crop.xSplit?.ratio ?? 'auto' } : null)}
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
                onChange={(v) => onUpdateParams({ crop: { ...crop, straighten: v } })}
                onCommit={onCommit}
              />
            </div>
          </PanelSection>
        )}

        {activeTool === 'mask' && (
          <PanelSection title={t('panel.masking')} icon={<Layers size={14} className="accent-icon" />}>
            <MaskingPanel {...maskPanel} />
          </PanelSection>
        )}

        {activeTool === 'layers' && <PanelSection title={t('layers.title')} icon={<Layers size={14} />}>
          <LayersPanel key={photo.id} layers={params.overlays ?? []} masks={params.masks} selectedId={activeOverlayId}
            onSelect={onSelectOverlay} onChange={overlays => onUpdateParams({ overlays })} onCommit={onCommit} outSize={outSize} photo={photo} />
        </PanelSection>}
        {activeTool !== 'mask' && activeTool !== 'layers' && (
          <>
            <PanelSection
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
            </PanelSection>

            <PanelSection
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
            </PanelSection>

            <PanelSection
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
              <ToneCurveEditor curve={params.toneCurve} onChange={field('toneCurve')} onCommit={commit} />
            </PanelSection>

            <PanelSection
              guideId="dock-sec-hsl"
              title={t('panel.hsl')}
              open={open.hsl}
              onToggle={() => toggle('hsl')}
              resetLabel={t('common.resetPanel', { panel: t('panel.hsl') })}
              onReset={() => resetPanel('panel.hsl', { hsl: createDefaultHSL() })}
            >
              <HslMixer hsl={params.hsl} onChange={field('hsl')} onCommit={commit} />
            </PanelSection>

            <PanelSection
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
              <ColorWheels grading={params.colorGrading} onChange={field('colorGrading')} onCommit={commit} />
            </PanelSection>

            <PanelSection
              guideId="dock-sec-fx"
              title={t('panel.fx')}
              icon={<Aperture size={14} />}
              badge={
                (params.bgBlur ?? 0) > 0 && subjectAiStatus === 'loading' ? (
                  <Chip size="sm" variant="soft" color="accent">
                    {t('fx.detecting')}
                  </Chip>
                ) : (params.bgBlur ?? 0) > 0 && (subjectAiStatus === 'empty' || subjectAiStatus === 'error') ? (
                  <Chip size="sm" variant="soft" color="warning">
                    {t('fx.noSubject')}
                  </Chip>
                ) : null
              }
              open={open.fx}
              onToggle={() => toggle('fx')}
              resetLabel={t('common.resetPanel', { panel: t('panel.fx') })}
              onReset={() => resetPanel('panel.fx', { bgBlur: 0, glowSoft: 0, glowBloom: 0, glowSize: 50 })}
            >
              {modelInstalled('subject') ? S('bgBlur', 'fx.bgBlur', 0, 100) : <p className="hint-text">{t('fx.bgBlur')}: {t('extra.unavailable')}</p>}
              {(params.bgBlur ?? 0) > 0 && <p className="hint-text">{t('fx.bgHint')}</p>}
              {S('glowSoft', 'fx.glowSoft', 0, 100)}
              {S('glowBloom', 'fx.glowBloom', 0, 100)}
              {S('glowSize', 'fx.glowSize', 0, 100, { defaultValue: 50 })}
            </PanelSection>

            <PanelSection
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
            </PanelSection>

            <PanelSection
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
            </PanelSection>
          </>
        )}
      </div>
    </aside>
  );
};
