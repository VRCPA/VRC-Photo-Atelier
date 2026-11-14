import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Crop,
  Droplet,
  Eye,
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
import {
  CropSettings,
  DevelopParams,
  HSLColorBand,
  PhotoItem,
} from '../types/editor';
import { HSL_BANDS, createDefaultHSL } from '../constants/defaults';
import { Histogram } from './Histogram';
import { ProSlider } from './ProSlider';
import { ToneCurveEditor } from './ToneCurveEditor';
import { ColorWheels } from './ColorWheels';
import { MaskingPanel } from './MaskingPanel';
import { HslMixer } from './HslMixer';
import type { AiStatus } from './MaskingPanel';

interface RightDevelopDockProps {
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
  activeTool: 'develop' | 'crop' | 'mask';
  onChangeActiveTool: (tool: 'develop' | 'crop' | 'mask') => void;
  wbPickerActive: boolean;
  onToggleWbPicker: () => void;
  onAutoTone: () => void;
  onAiPortraitOneClick: () => void;
  onApplyAspect: (ratio: CropSettings['aspectRatio']) => void;
  maskPanel: React.ComponentProps<typeof MaskingPanel>;
  portraitAiStatus: AiStatus;
}

export const RightDevelopDock: React.FC<RightDevelopDockProps> = ({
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
}) => {
  const [openPanels, setOpenPanels] = useState<Record<string, boolean>>({
    basic: true,
    portrait: true,
    curve: true,
    hsl: true,
    grading: false,
    detail: false,
    effects: false,
  });

  const [hslMode, setHslMode] = useState<'hue' | 'sat' | 'lum' | 'all'>('sat');
  const [selectedHslBand, setSelectedHslBand] = useState<HSLColorBand>('orange');

  const togglePanel = (key: string) => {
    setOpenPanels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const updateHsl = (band: HSLColorBand, field: 'hue' | 'sat' | 'lum', val: number) => {
    onUpdateParams({
      hsl: {
        ...params.hsl,
        [band]: {
          ...params.hsl[band],
          [field]: val,
        },
      },
    });
  };

  const applyAspectRatio = onApplyAspect;

  return (
    <aside className="right-develop-dock">
      {/* Live RGB + Luminance Histogram */}
      <Histogram
        data={histogramData}
        showClipping={showClipping}
        onToggleClipping={onToggleClipping}
        photo={photo}
        cursorRgb={cursorRgb}
      />

      {/* Develop Tool Strip */}
      <div className="develop-toolstrip">
        <button
          type="button"
          className={`toolstrip-btn ${activeTool === 'develop' ? 'is-active' : ''}`}
          onClick={() => onChangeActiveTool('develop')}
          title="全局光影与色彩调整面板"
        >
          <Sliders size={15} />
          <span>全局调整</span>
        </button>

        <button
          type="button"
          className={`toolstrip-btn ${activeTool === 'crop' ? 'is-active' : ''}`}
          onClick={() => onChangeActiveTool(activeTool === 'crop' ? 'develop' : 'crop')}
          title="裁剪、旋转与水平校正 (快捷键 R)"
        >
          <Crop size={15} />
          <span>裁剪旋转</span>
        </button>

        <button
          type="button"
          className={`toolstrip-btn ${activeTool === 'mask' ? 'is-active' : ''}`}
          onClick={() => onChangeActiveTool(activeTool === 'mask' ? 'develop' : 'mask')}
          title="局部蒙版：线性渐变、径向渐变、画笔 (快捷键 M)"
        >
          <Layers size={15} />
          <span>局部蒙版</span>
          {params.masks.length > 0 && (
            <span className="tool-count-badge">{params.masks.length}</span>
          )}
        </button>
      </div>

      {/* Quick AI Smart Actions Bar */}
      <div className="smart-ai-bar">
        <button
          type="button"
          className="smart-ai-btn"
          onClick={onAutoTone}
          title="根据图像直方图自动平衡曝光、高光与阴影"
        >
          <Wand2 size={14} />
          <span>自动 (Auto)</span>
        </button>

        <button
          type="button"
          className="smart-ai-btn ai-glow"
          onClick={onAiPortraitOneClick}
          title="一键人像精修：AI 识别皮肤/眼睛/牙齿后磨皮、美白、亮眼"
        >
          <Sparkles size={14} />
          <span>AI 一键人像</span>
        </button>

        <button
          type="button"
          className={`smart-ai-btn icon-only ${wbPickerActive ? 'is-active' : ''}`}
          onClick={onToggleWbPicker}
          title="白平衡吸管工具 (快捷键 W)：点击画面中的中性灰/白色区域自动校准色温与色调"
        >
          <Droplet size={14} />
        </button>
      </div>

      {/* Tool Content Area */}
      <div className="develop-scroll-area">
        {activeTool === 'crop' && (
          <section className="dock-section">
            <header className="dock-section-header">
              <div className="dock-header-left">
                <Crop size={15} className="accent-icon" />
                <span>裁剪与几何变换 (Crop & Geometry)</span>
              </div>
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => applyAspectRatio('original')}
              >
                复位裁剪
              </button>
            </header>
            <div className="dock-section-body">
              <div className="aspect-ratio-grid">
                {(
                  [
                    { key: 'original', label: '原始比例' },
                    { key: 'free', label: '自由' },
                    { key: '1:1', label: '1:1' },
                    { key: '4:5', label: '4:5' },
                    { key: '3:2', label: '3:2' },
                    { key: '4:3', label: '4:3' },
                    { key: '16:9', label: '16:9' },
                    { key: '9:16', label: '9:16' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`aspect-btn ${
                      params.crop.aspectRatio === item.key ? 'is-active' : ''
                    }`}
                    onClick={() => applyAspectRatio(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="rotate-flip-row">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => {
                    const nextRot = (((params.crop.rotate90 - 90) % 360) + 360) % 360;
                    onUpdateParams({
                      crop: { ...params.crop, rotate90: nextRot as 0 | 90 | 180 | 270 },
                    });
                    onCommit('逆时针旋转 90°');
                  }}
                >
                  <RotateCcw size={14} /> 左转 90°
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => {
                    const nextRot = (params.crop.rotate90 + 90) % 360;
                    onUpdateParams({
                      crop: { ...params.crop, rotate90: nextRot as 0 | 90 | 180 | 270 },
                    });
                    onCommit('顺时针旋转 90°');
                  }}
                >
                  <RotateCw size={14} /> 右转 90°
                </button>
                <button
                  type="button"
                  className={`secondary-btn ${params.crop.flipH ? 'is-active' : ''}`}
                  onClick={() => {
                    onUpdateParams({
                      crop: { ...params.crop, flipH: !params.crop.flipH },
                    });
                    onCommit('水平镜像翻转');
                  }}
                  title="水平翻转"
                >
                  <FlipHorizontal size={14} />
                </button>
                <button
                  type="button"
                  className={`secondary-btn ${params.crop.flipV ? 'is-active' : ''}`}
                  onClick={() => {
                    onUpdateParams({
                      crop: { ...params.crop, flipV: !params.crop.flipV },
                    });
                    onCommit('垂直镜像翻转');
                  }}
                  title="垂直翻转"
                >
                  <FlipVertical size={14} />
                </button>
              </div>

              <ProSlider
                label="水平线矫正角度 (Straighten)"
                value={params.crop.straighten}
                min={-45}
                max={45}
                step={0.2}
                defaultValue={0}
                unit="°"
                onChange={(v) =>
                  onUpdateParams({ crop: { ...params.crop, straighten: v } })
                }
                onCommit={onCommit}
              />
            </div>
          </section>
        )}

        {activeTool === 'mask' && (
          <section className="dock-section">
            <header className="dock-section-header">
              <div className="dock-header-left">
                <Layers size={15} className="accent-icon" />
                <span>局部蒙版精修 (Local Masking)</span>
              </div>
            </header>
            <div className="dock-section-body">
              <MaskingPanel {...maskPanel} />
            </div>
          </section>
        )}

        {activeTool !== 'mask' && (
          <>

        {/* 1. Basic Panel (基础光影与色彩) */}
        <section className="dock-section">
          <header className="dock-section-header" onClick={() => togglePanel('basic')}>
            <div className="dock-header-left">
              {openPanels.basic ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <span>基础光影 (Basic)</span>
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({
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
                });
                onCommit('复位基础光影面板');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.basic && (
            <div className="dock-section-body">
              <div className="section-subtitle">白平衡 (White Balance)</div>
              <ProSlider
                label="色温 (Temp)"
                value={params.temp}
                min={-100}
                max={100}
                trackGradient="linear-gradient(to right, #2563eb, #94a3b8, #f59e0b)"
                onChange={(temp) => onUpdateParams({ temp })}
                onCommit={onCommit}
              />
              <ProSlider
                label="色调 (Tint)"
                value={params.tint}
                min={-100}
                max={100}
                trackGradient="linear-gradient(to right, #10b981, #94a3b8, #ec4899)"
                onChange={(tint) => onUpdateParams({ tint })}
                onCommit={onCommit}
              />

              <div className="section-subtitle">影调控制 (Tone)</div>
              <ProSlider
                label="曝光度 (Exposure)"
                value={params.exposure}
                min={-5}
                max={5}
                step={0.05}
                unit=" EV"
                onChange={(exposure) => onUpdateParams({ exposure })}
                onCommit={onCommit}
              />
              <ProSlider
                label="对比度 (Contrast)"
                value={params.contrast}
                min={-100}
                max={100}
                onChange={(contrast) => onUpdateParams({ contrast })}
                onCommit={onCommit}
              />
              <ProSlider
                label="高光 (Highlights)"
                value={params.highlights}
                min={-100}
                max={100}
                onChange={(highlights) => onUpdateParams({ highlights })}
                onCommit={onCommit}
              />
              <ProSlider
                label="阴影 (Shadows)"
                value={params.shadows}
                min={-100}
                max={100}
                onChange={(shadows) => onUpdateParams({ shadows })}
                onCommit={onCommit}
              />
              <ProSlider
                label="白色色阶 (Whites)"
                value={params.whites}
                min={-100}
                max={100}
                onChange={(whites) => onUpdateParams({ whites })}
                onCommit={onCommit}
              />
              <ProSlider
                label="黑色色阶 (Blacks)"
                value={params.blacks}
                min={-100}
                max={100}
                onChange={(blacks) => onUpdateParams({ blacks })}
                onCommit={onCommit}
              />

              <div className="section-subtitle">偏好与质感 (Presence)</div>
              <ProSlider
                label="纹理 (Texture)"
                value={params.texture}
                min={-100}
                max={100}
                onChange={(texture) => onUpdateParams({ texture })}
                onCommit={onCommit}
              />
              <ProSlider
                label="清晰度 (Clarity)"
                value={params.clarity}
                min={-100}
                max={100}
                onChange={(clarity) => onUpdateParams({ clarity })}
                onCommit={onCommit}
              />
              <ProSlider
                label="去朦胧 (Dehaze)"
                value={params.dehaze}
                min={-100}
                max={100}
                onChange={(dehaze) => onUpdateParams({ dehaze })}
                onCommit={onCommit}
              />
              <ProSlider
                label="鲜艳度 (Vibrance)"
                value={params.vibrance}
                min={-100}
                max={100}
                onChange={(vibrance) => onUpdateParams({ vibrance })}
                onCommit={onCommit}
              />
              <ProSlider
                label="饱和度 (Saturation)"
                value={params.saturation}
                min={-100}
                max={100}
                onChange={(saturation) => onUpdateParams({ saturation })}
                onCommit={onCommit}
              />
            </div>
          )}
        </section>

        {/* 2. AI Portrait Panel */}
        <section className="dock-section">
          <header
            className="dock-section-header"
            onClick={() => togglePanel('portrait')}
          >
            <div className="dock-header-left">
              {openPanels.portrait ? (
                <ChevronDown size={15} />
              ) : (
                <ChevronRight size={15} />
              )}
              <UserCheck size={15} className="accent-icon" />
              <span>AI 人像精修 (Portrait)</span>
              {portraitAiStatus === 'loading' && <span className="comp-status loading">识别中…</span>}
              {portraitAiStatus === 'ready' && <span className="comp-status ok">AI 已识别</span>}
              {portraitAiStatus === 'empty' && <span className="comp-status warn">未检测到人脸</span>}
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({
                  skinSmooth: 0,
                  skinUnify: 0,
                  skinWhiten: 0,
                  skinRuddy: 0,
                  faceSlim: 0,
                  eyeBrighten: 0,
                  teethWhiten: 0,
                });
                onCommit('复位人像精修面板');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.portrait && (
            <div className="dock-section-body">
              <ProSlider
                label="磨皮 (导向滤波频率分离)"
                value={params.skinSmooth}
                min={0}
                max={100}
                accentColor="#f472b6"
                onChange={(skinSmooth) => onUpdateParams({ skinSmooth })}
                onCommit={onCommit}
              />
              <ProSlider
                label="肤色统一 (Skin Unify)"
                value={params.skinUnify}
                min={0}
                max={100}
                accentColor="#f472b6"
                onChange={(skinUnify) => onUpdateParams({ skinUnify })}
                onCommit={onCommit}
              />
              <ProSlider
                label="美白提亮 (Skin Whiten)"
                value={params.skinWhiten}
                min={0}
                max={100}
                accentColor="#f472b6"
                onChange={(skinWhiten) => onUpdateParams({ skinWhiten })}
                onCommit={onCommit}
              />
              <ProSlider
                label="红润 (Skin Ruddy)"
                value={params.skinRuddy}
                min={-50}
                max={50}
                accentColor="#f472b6"
                onChange={(skinRuddy) => onUpdateParams({ skinRuddy })}
                onCommit={onCommit}
              />
              <ProSlider
                label="瘦脸 (人脸关键点液化)"
                value={params.faceSlim}
                min={0}
                max={100}
                accentColor="#f472b6"
                onChange={(faceSlim) => onUpdateParams({ faceSlim })}
                onCommit={onCommit}
              />
              <ProSlider
                label="亮眼 (眼白/虹膜)"
                value={params.eyeBrighten}
                min={0}
                max={100}
                accentColor="#f472b6"
                onChange={(eyeBrighten) => onUpdateParams({ eyeBrighten })}
                onCommit={onCommit}
              />
              <ProSlider
                label="美牙 (Teeth Whiten)"
                value={params.teethWhiten}
                min={0}
                max={100}
                accentColor="#f472b6"
                onChange={(teethWhiten) => onUpdateParams({ teethWhiten })}
                onCommit={onCommit}
              />
            </div>
          )}
        </section>

        {/* 3. Tone Curve (色调曲线) */}
        <section className="dock-section">
          <header className="dock-section-header" onClick={() => togglePanel('curve')}>
            <div className="dock-header-left">
              {openPanels.curve ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <span>色调曲线 (Tone Curve)</span>
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({
                  toneCurve: {
                    parametricHighlights: 0,
                    parametricLights: 0,
                    parametricDarks: 0,
                    parametricShadows: 0,
                    rgb: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                    r: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                    g: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                    b: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
                  },
                });
                onCommit('复位色调曲线');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.curve && (
            <div className="dock-section-body">
              <ToneCurveEditor
                curve={params.toneCurve}
                onChange={(toneCurve) => onUpdateParams({ toneCurve })}
                onCommit={onCommit}
              />
            </div>
          )}
        </section>

        {/* 4. 8-Channel HSL Color Mixer */}
        <section className="dock-section">
          <header className="dock-section-header" onClick={() => togglePanel('hsl')}>
            <div className="dock-header-left">
              {openPanels.hsl ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <span>HSL / 八色混色器 (Color Mixer)</span>
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({ hsl: createDefaultHSL() });
                onCommit('复位 HSL 混色器');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.hsl && (
            <div className="dock-section-body">
              <HslMixer hsl={params.hsl} onChange={(hsl) => onUpdateParams({ hsl })} onCommit={onCommit} />
            </div>
          )}
        </section>

        {/* 5. 3-Way Color Grading */}
        <section className="dock-section">
          <header className="dock-section-header" onClick={() => togglePanel('grading')}>
            <div className="dock-header-left">
              {openPanels.grading ? (
                <ChevronDown size={15} />
              ) : (
                <ChevronRight size={15} />
              )}
              <span>色彩分级三色轮 (Color Grading)</span>
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({
                  colorGrading: {
                    shadows: { hue: 220, sat: 0, lum: 0 },
                    midtones: { hue: 40, sat: 0, lum: 0 },
                    highlights: { hue: 45, sat: 0, lum: 0 },
                    global: { hue: 0, sat: 0, lum: 0 },
                    blending: 50,
                    balance: 0,
                  },
                });
                onCommit('复位色彩分级三色轮');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.grading && (
            <div className="dock-section-body">
              <ColorWheels
                grading={params.colorGrading}
                onChange={(colorGrading) => onUpdateParams({ colorGrading })}
                onCommit={onCommit}
              />
            </div>
          )}
        </section>

        {/* 6. Detail & Noise Reduction */}
        <section className="dock-section">
          <header className="dock-section-header" onClick={() => togglePanel('detail')}>
            <div className="dock-header-left">
              {openPanels.detail ? (
                <ChevronDown size={15} />
              ) : (
                <ChevronRight size={15} />
              )}
              <span>细节与降噪 (Detail & Denoise)</span>
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({
                  sharpenAmount: 0,
                  sharpenRadius: 1.0,
                  sharpenDetail: 25,
                  sharpenMasking: 0,
                  noiseLuminance: 0,
                  noiseLumDetail: 50,
                  noiseColor: 0,
                });
                onCommit('复位细节与降噪面板');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.detail && (
            <div className="dock-section-body">
              <div className="section-subtitle">锐化 (Sharpening)</div>
              <ProSlider label="数量 (Amount)" value={params.sharpenAmount} min={0} max={150} defaultValue={0} onChange={(sharpenAmount) => onUpdateParams({ sharpenAmount })} onCommit={onCommit} />
              <ProSlider label="半径 (Radius)" value={params.sharpenRadius} min={0.5} max={3.0} step={0.1} defaultValue={1.0} unit=" px" onChange={(sharpenRadius) => onUpdateParams({ sharpenRadius })} onCommit={onCommit} />
              <ProSlider label="细节 (Detail)" value={params.sharpenDetail ?? 25} min={0} max={100} defaultValue={25} onChange={(sharpenDetail) => onUpdateParams({ sharpenDetail })} onCommit={onCommit} />
              <ProSlider label="蒙版 (Masking)" value={params.sharpenMasking ?? 0} min={0} max={100} defaultValue={0} onChange={(sharpenMasking) => onUpdateParams({ sharpenMasking })} onCommit={onCommit} />
              <div className="section-subtitle">减少杂色 (Noise Reduction)</div>
              <ProSlider label="明亮度 (Luminance)" value={params.noiseLuminance} min={0} max={100} defaultValue={0} onChange={(noiseLuminance) => onUpdateParams({ noiseLuminance })} onCommit={onCommit} />
              <ProSlider label="细节 (Detail)" value={params.noiseLumDetail ?? 50} min={0} max={100} defaultValue={50} onChange={(noiseLumDetail) => onUpdateParams({ noiseLumDetail })} onCommit={onCommit} />
              <ProSlider label="颜色 (Color)" value={params.noiseColor} min={0} max={100} defaultValue={0} onChange={(noiseColor) => onUpdateParams({ noiseColor })} onCommit={onCommit} />
            </div>
          )}
        </section>

        {/* 7. Effects & Lens Optics */}
        <section className="dock-section">
          <header className="dock-section-header" onClick={() => togglePanel('effects')}>
            <div className="dock-header-left">
              {openPanels.effects ? (
                <ChevronDown size={15} />
              ) : (
                <ChevronRight size={15} />
              )}
              <span>效果与光学矫正 (Effects & Optics)</span>
            </div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateParams({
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
                });
                onCommit('复位效果与光学面板');
              }}
            >
              复位
            </button>
          </header>

          {openPanels.effects && (
            <div className="dock-section-body">
              <div className="section-subtitle">裁剪后暗角 (Post-Crop Vignetting)</div>
              <ProSlider label="数量" value={params.vignetteAmount} min={-100} max={100} onChange={(vignetteAmount) => onUpdateParams({ vignetteAmount })} onCommit={onCommit} />
              <ProSlider label="中点" value={params.vignetteMidpoint} min={0} max={100} defaultValue={50} onChange={(vignetteMidpoint) => onUpdateParams({ vignetteMidpoint })} onCommit={onCommit} />
              <ProSlider label="圆度" value={params.vignetteRoundness ?? 0} min={-100} max={100} defaultValue={0} onChange={(vignetteRoundness) => onUpdateParams({ vignetteRoundness })} onCommit={onCommit} />
              <ProSlider label="羽化" value={params.vignetteFeather} min={0} max={100} defaultValue={50} onChange={(vignetteFeather) => onUpdateParams({ vignetteFeather })} onCommit={onCommit} />
              <ProSlider label="高光" value={params.vignetteHighlights ?? 0} min={0} max={100} defaultValue={0} onChange={(vignetteHighlights) => onUpdateParams({ vignetteHighlights })} onCommit={onCommit} />

              <div className="section-subtitle">颗粒 (Grain)</div>
              <ProSlider label="数量" value={params.grainAmount} min={0} max={100} onChange={(grainAmount) => onUpdateParams({ grainAmount })} onCommit={onCommit} />
              <ProSlider label="大小" value={params.grainSize} min={0} max={100} defaultValue={25} onChange={(grainSize) => onUpdateParams({ grainSize })} onCommit={onCommit} />
              <ProSlider label="粗糙度" value={params.grainRoughness ?? 50} min={0} max={100} defaultValue={50} onChange={(grainRoughness) => onUpdateParams({ grainRoughness })} onCommit={onCommit} />

              <div className="section-subtitle">镜头校正 (Lens Corrections)</div>
              <ProSlider label="扭曲度" value={params.lensDistortion} min={-100} max={100} onChange={(lensDistortion) => onUpdateParams({ lensDistortion })} onCommit={onCommit} />
              <ProSlider label="暗角校正" value={params.lensVignette ?? 0} min={-100} max={100} onChange={(lensVignette) => onUpdateParams({ lensVignette })} onCommit={onCommit} />
              <ProSlider label="横向色差 (红/青)" value={params.chromaticAberration} min={-100} max={100} onChange={(chromaticAberration) => onUpdateParams({ chromaticAberration })} onCommit={onCommit} />
            </div>
          )}
        </section>
          </>
        )}
      </div>
    </aside>
  );
};
