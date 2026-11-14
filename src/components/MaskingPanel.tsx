import React, { useState } from 'react';
import {
  Brush,
  CircleDot,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Loader2,
  Minus,
  Mountain,
  Palette,
  Pipette,
  Plus,
  RotateCcw,
  ScanFace,
  Sparkles,
  SplitSquareVertical,
  Sun,
  Trash2,
  User,
  Image as ImageIcon,
  Contrast,
} from 'lucide-react';
import {
  AiMaskKind,
  LocalAdjustments,
  MaskCombineMode,
  MaskComponent,
  MaskComponentType,
  MaskLayer,
} from '../types/editor';
import {
  AI_MASK_LABELS,
  componentLabel,
  createDefaultLocalAdjustments,
  createMask,
  createMaskComponent,
} from '../constants/defaults';
import { ProSlider } from './ProSlider';
import { HslMixer } from './HslMixer';
import { ToneCurveEditor } from './ToneCurveEditor';
import { ColorWheels } from './ColorWheels';
import { createDefaultHSL, createDefaultParams } from '../constants/defaults';

type NumericAdjKey = {
  [K in keyof LocalAdjustments]-?: NonNullable<LocalAdjustments[K]> extends number ? K : never;
}[keyof LocalAdjustments];

export type AiStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

export interface BrushSettings {
  radius: number; // 相对长边
  feather: number; // 0..100
  flow: number; // 0..100
  erase: boolean;
}

interface MaskingPanelProps {
  masks: MaskLayer[];
  activeMaskId: string | null;
  activeComponentId: string | null;
  onSelect: (maskId: string | null, componentId: string | null) => void;
  onChangeMasks: (next: MaskLayer[]) => void;
  onCommit: (label: string) => void;
  showMaskOverlay: boolean;
  onToggleMaskOverlay: () => void;
  brush: BrushSettings;
  onChangeBrush: (b: BrushSettings) => void;
  aiStatus: Partial<Record<AiMaskKind, AiStatus>>;
  onRequestAi: (kind: AiMaskKind) => void;
  samplingColor: boolean;
  onToggleSamplingColor: (v: boolean) => void;
}

const PEOPLE_PARTS: AiMaskKind[] = [
  'person',
  'faceSkin',
  'bodySkin',
  'hair',
  'eyebrows',
  'sclera',
  'iris',
  'lips',
  'teeth',
  'clothes',
];
const LANDSCAPE_PARTS: AiMaskKind[] = ['sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground'];

type ToolSpec =
  | { kind: 'ai'; ai: AiMaskKind }
  | { kind: 'aiMulti'; group: 'people' | 'landscape' }
  | { kind: 'tool'; type: Exclude<MaskComponentType, 'ai'> };

const MAIN_TOOLS: Array<{ spec: ToolSpec; label: string; icon: React.ReactNode; hint: string }> = [
  { spec: { kind: 'ai', ai: 'subject' }, label: '主体', icon: <Sparkles size={14} />, hint: 'AI 自动识别画面主体（人物/动物/物体）' },
  { spec: { kind: 'ai', ai: 'sky' }, label: '天空', icon: <Sun size={14} />, hint: 'AI 自动识别天空' },
  { spec: { kind: 'ai', ai: 'background' }, label: '背景', icon: <ImageIcon size={14} />, hint: 'AI 自动识别背景（主体之外）' },
  { spec: { kind: 'aiMulti', group: 'people' }, label: '人物', icon: <User size={14} />, hint: '人物部件：面部/身体皮肤、头发、眼睛、嘴唇、牙齿、衣服' },
  { spec: { kind: 'aiMulti', group: 'landscape' }, label: '风景', icon: <Mountain size={14} />, hint: '天空、植被、水体、山地、建筑、地面' },
  { spec: { kind: 'tool', type: 'brush' }, label: '画笔', icon: <Brush size={14} />, hint: '自由涂抹' },
  { spec: { kind: 'tool', type: 'linear' }, label: '线性渐变', icon: <SplitSquareVertical size={14} />, hint: '拖动两端控制点' },
  { spec: { kind: 'tool', type: 'radial' }, label: '径向渐变', icon: <CircleDot size={14} />, hint: '椭圆区域' },
  { spec: { kind: 'tool', type: 'colorRange' }, label: '颜色范围', icon: <Palette size={14} />, hint: '吸取画面颜色建立选区' },
  { spec: { kind: 'tool', type: 'lumRange' }, label: '亮度范围', icon: <Contrast size={14} />, hint: '按亮度区间建立选区' },
];

function compIcon(c: MaskComponent) {
  switch (c.type) {
    case 'brush':
      return <Brush size={13} />;
    case 'linear':
      return <SplitSquareVertical size={13} />;
    case 'radial':
      return <CircleDot size={13} />;
    case 'colorRange':
      return <Palette size={13} />;
    case 'lumRange':
      return <Contrast size={13} />;
    default:
      return c.aiKind && PEOPLE_PARTS.includes(c.aiKind) ? <ScanFace size={13} /> : <Sparkles size={13} />;
  }
}

const MODE_LABEL: Record<MaskCombineMode, string> = { add: '添加', subtract: '减去', intersect: '交集' };

export const MaskingPanel: React.FC<MaskingPanelProps> = ({
  masks,
  activeMaskId,
  activeComponentId,
  onSelect,
  onChangeMasks,
  onCommit,
  showMaskOverlay,
  onToggleMaskOverlay,
  brush,
  onChangeBrush,
  aiStatus,
  onRequestAi,
  samplingColor,
  onToggleSamplingColor,
}) => {
  const activeMask = masks.find((m) => m.id === activeMaskId) || null;
  const activeComp = activeMask?.components.find((c) => c.id === activeComponentId) || null;
  /** 当前打开的创建菜单：new = 新建蒙版，add/subtract/intersect = 向当前蒙版添加组件 */
  const [menu, setMenu] = useState<null | { target: 'new' | MaskCombineMode; group?: 'people' | 'landscape' }>(null);
  const [multiSel, setMultiSel] = useState<AiMaskKind[]>(['faceSkin', 'bodySkin']);

  const makeComponents = (spec: ToolSpec, mode: MaskCombineMode, kinds?: AiMaskKind[]): MaskComponent[] => {
    if (spec.kind === 'ai') {
      onRequestAi(spec.ai);
      return [createMaskComponent('ai', { aiKind: spec.ai, mode })];
    }
    if (spec.kind === 'aiMulti') {
      const list = kinds ?? [];
      list.forEach((k) => onRequestAi(k));
      return list.map((k, i) => createMaskComponent('ai', { aiKind: k, mode: i === 0 ? mode : mode === 'add' ? 'add' : mode }));
    }
    const c = createMaskComponent(spec.type, { mode });
    if (spec.type === 'colorRange') onToggleSamplingColor(true);
    return [c];
  };

  const apply = (spec: ToolSpec, kinds?: AiMaskKind[]) => {
    if (!menu) return;
    if (menu.target === 'new') {
      if (masks.length >= 12) {
        alert('最多同时支持 12 个蒙版');
        return;
      }
      const comps = makeComponents(spec, 'add', kinds);
      if (!comps.length) return;
      const name =
        spec.kind === 'aiMulti'
          ? `蒙版 ${masks.length + 1} · ${(kinds ?? []).map((k) => AI_MASK_LABELS[k]).join('+')}`
          : undefined;
      const mk = createMask(comps[0], masks.length + 1, name);
      mk.components = comps;
      onChangeMasks([...masks, mk]);
      onSelect(mk.id, comps[comps.length - 1].id);
      onCommit(`新建${mk.name}`);
    } else if (activeMask) {
      const comps = makeComponents(spec, menu.target, kinds);
      // 多部件同时“减去”时，每个部件都使用减去
      const next = masks.map((m) =>
        m.id === activeMask.id ? { ...m, components: [...m.components, ...comps] } : m
      );
      onChangeMasks(next);
      onSelect(activeMask.id, comps[comps.length - 1]?.id ?? null);
      onCommit(`${MODE_LABEL[menu.target]}${comps.map(componentLabel).join('+')}`);
    }
    setMenu(null);
  };

  const updateMask = (id: string, patch: Partial<MaskLayer>) =>
    onChangeMasks(masks.map((m) => (m.id === id ? { ...m, ...patch } : m)));

  const updateComp = (patch: Partial<MaskComponent>) => {
    if (!activeMask || !activeComp) return;
    updateMask(activeMask.id, {
      components: activeMask.components.map((c) => (c.id === activeComp.id ? { ...c, ...patch } : c)),
    });
  };

  const [openExtra, setOpenExtra] = useState<Record<string, boolean>>({});
  const toggleExtra = (k: string) => setOpenExtra((p) => ({ ...p, [k]: !p[k] }));
  const patchAdj = (patch: Partial<LocalAdjustments>) => {
    if (!activeMask) return;
    updateMask(activeMask.id, { adjustments: { ...activeMask.adjustments, ...patch } });
  };

  const updateAdj = (key: NumericAdjKey, val: number) => {
    if (!activeMask) return;
    updateMask(activeMask.id, { adjustments: { ...activeMask.adjustments, [key]: val } });
  };

  const deleteMask = (id: string) => {
    const target = masks.find((m) => m.id === id);
    const next = masks.filter((m) => m.id !== id);
    onChangeMasks(next);
    if (activeMaskId === id) onSelect(next[0]?.id ?? null, next[0]?.components[0]?.id ?? null);
    onCommit(`删除 ${target?.name ?? '蒙版'}`);
  };

  const deleteComp = (cid: string) => {
    if (!activeMask) return;
    if (activeMask.components.length <= 1) {
      deleteMask(activeMask.id);
      return;
    }
    const comps = activeMask.components.filter((c) => c.id !== cid);
    if (comps[0] && comps[0].mode !== 'add') comps[0] = { ...comps[0], mode: 'add' };
    updateMask(activeMask.id, { components: comps });
    onSelect(activeMask.id, comps[comps.length - 1].id);
    onCommit('删除蒙版组件');
  };

  const slider = (
    key: NumericAdjKey,
    label: string,
    min = -100,
    max = 100,
    extra: Partial<React.ComponentProps<typeof ProSlider>> = {}
  ) =>
    activeMask && (
      <ProSlider
        key={key}
        label={label}
        value={activeMask.adjustments[key] ?? 0}
        min={min}
        max={max}
        onChange={(v) => updateAdj(key, v)}
        onCommit={(l) => onCommit(`蒙版 ${l}`)}
        {...extra}
      />
    );

  const renderMenu = () => {
    if (!menu) return null;
    if (menu.group) {
      const parts = menu.group === 'people' ? PEOPLE_PARTS : LANDSCAPE_PARTS;
      return (
        <div className="mask-tool-menu">
          <div className="mask-menu-title">
            {menu.group === 'people' ? '选择人物部件（可多选）' : '选择风景元素（可多选）'}
          </div>
          <div className="mask-part-grid">
            {parts.map((k) => (
              <label key={k} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={multiSel.includes(k)}
                  onChange={(e) =>
                    setMultiSel((prev) => (e.target.checked ? [...prev, k] : prev.filter((x) => x !== k)))
                  }
                />
                <span>{AI_MASK_LABELS[k]}</span>
                {aiStatus[k] === 'loading' && <Loader2 size={11} className="spin" />}
              </label>
            ))}
          </div>
          <div className="mask-menu-actions">
            <button type="button" className="secondary-btn" onClick={() => setMenu({ target: menu.target })}>
              返回
            </button>
            <button
              type="button"
              className="primary-btn"
              disabled={!multiSel.filter((k) => parts.includes(k)).length}
              onClick={() =>
                apply({ kind: 'aiMulti', group: menu.group! }, multiSel.filter((k) => parts.includes(k)))
              }
            >
              创建
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="mask-tool-menu">
        <div className="mask-menu-title">
          {menu.target === 'new' ? '创建新蒙版' : `${MODE_LABEL[menu.target]}到「${activeMask?.name ?? ''}」`}
          <button type="button" className="mini-icon-btn" onClick={() => setMenu(null)} title="关闭">
            ×
          </button>
        </div>
        <div className="mask-create-grid">
          {MAIN_TOOLS.map((t) => (
            <button
              key={t.label}
              type="button"
              className="mask-create-btn"
              title={t.hint}
              onClick={() => {
                if (t.spec.kind === 'aiMulti') {
                  setMultiSel(t.spec.group === 'people' ? ['faceSkin', 'bodySkin'] : ['sky']);
                  setMenu({ target: menu.target, group: t.spec.group });
                } else apply(t.spec);
              }}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.spec.kind === 'ai' && aiStatus[t.spec.ai] === 'loading' && <Loader2 size={11} className="spin" />}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const statusText = (c: MaskComponent) => {
    if (c.type !== 'ai' || !c.aiKind) return null;
    const s = aiStatus[c.aiKind];
    if (s === 'loading') return <span className="comp-status loading"><Loader2 size={11} className="spin" /> 识别中</span>;
    if (s === 'empty') return <span className="comp-status warn">未检测到</span>;
    if (s === 'error')
      return (
        <button
          type="button"
          className="comp-status warn comp-retry"
          title="重新识别"
          onClick={(e) => {
            e.stopPropagation();
            onRequestAi(c.aiKind!);
          }}
        >
          失败 · 重试
        </button>
      );
    return null;
  };

  return (
    <div className="masking-panel">
      {!menu && (
        <button type="button" className="primary-btn mask-new-btn" onClick={() => setMenu({ target: 'new' })}>
          <Plus size={14} /> 创建新蒙版
        </button>
      )}
      {menu && renderMenu()}

      {masks.length === 0 && !menu ? (
        <div className="empty-mask-state">
          <Sparkles size={22} className="muted-icon" />
          <p>一键选择主体 / 天空 / 背景 / 人物部件，或使用画笔、渐变、颜色与亮度范围</p>
        </div>
      ) : (
        <>
          <div className="mask-list">
            {masks.map((m) => {
              const isSel = m.id === activeMaskId;
              return (
                <div key={m.id} className={`mask-layer-block ${isSel ? 'is-selected' : ''}`}>
                  <div
                    className={`mask-layer-item ${isSel ? 'is-selected' : ''}`}
                    onClick={() => onSelect(m.id, m.components[m.components.length - 1]?.id ?? null)}
                  >
                    <div className="mask-layer-left">
                      {m.components[0] ? compIcon(m.components[0]) : <Sparkles size={13} />}
                      <span className="mask-layer-name">{m.name}</span>
                    </div>
                    <div className="mask-layer-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`mini-icon-btn ${m.inverted ? 'is-active' : ''}`}
                        onClick={() => {
                          updateMask(m.id, { inverted: !m.inverted });
                          onCommit(`反相 ${m.name}`);
                        }}
                        title="反相整个蒙版"
                      >
                        <FlipHorizontal2 size={13} />
                      </button>
                      <button
                        type="button"
                        className="mini-icon-btn"
                        onClick={() => {
                          updateMask(m.id, { enabled: !m.enabled });
                          onCommit(m.enabled ? `隐藏 ${m.name}` : `显示 ${m.name}`);
                        }}
                        title={m.enabled ? '停用蒙版' : '启用蒙版'}
                      >
                        {m.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button type="button" className="mini-icon-btn danger" onClick={() => deleteMask(m.id)} title="删除蒙版">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {isSel && (
                    <div className="mask-components">
                      {m.components.map((c, ci) => (
                        <div
                          key={c.id}
                          className={`mask-comp-item ${c.id === activeComponentId ? 'is-selected' : ''}`}
                          onClick={() => onSelect(m.id, c.id)}
                        >
                          <div className="mask-layer-left">
                            <span className={`comp-mode-tag mode-${c.mode}`}>
                              {ci === 0 ? '' : c.mode === 'add' ? '+' : c.mode === 'subtract' ? '−' : '∩'}
                            </span>
                            {compIcon(c)}
                            <span>{componentLabel(c)}</span>
                            {statusText(c)}
                          </div>
                          <div className="mask-layer-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className={`mini-icon-btn ${c.inverted ? 'is-active' : ''}`}
                              title="反相此组件"
                              onClick={() => {
                                updateMask(m.id, {
                                  components: m.components.map((x) => (x.id === c.id ? { ...x, inverted: !x.inverted } : x)),
                                });
                                onCommit('反相蒙版组件');
                              }}
                            >
                              <FlipHorizontal2 size={12} />
                            </button>
                            <button type="button" className="mini-icon-btn danger" title="删除组件" onClick={() => deleteComp(c.id)}>
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                      <div className="mask-comp-add-row">
                        <button type="button" className="channel-pill" onClick={() => setMenu({ target: 'add' })}>
                          <Plus size={11} /> 添加
                        </button>
                        <button type="button" className="channel-pill" onClick={() => setMenu({ target: 'subtract' })}>
                          <Minus size={11} /> 减去
                        </button>
                        <button type="button" className="channel-pill" onClick={() => setMenu({ target: 'intersect' })}>
                          ∩ 交集
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mask-overlay-bar">
            <label className="checkbox-row">
              <input type="checkbox" checked={showMaskOverlay} onChange={onToggleMaskOverlay} />
              <span>显示叠加 (O)</span>
            </label>
          </div>
        </>
      )}

      {activeMask && (
        <div className="active-mask-controls">
          {activeComp?.type === 'brush' && (
            <div className="brush-settings-box">
              <div className="brush-mode-pills">
                <button type="button" className={`channel-pill ${!brush.erase ? 'is-active' : ''}`} onClick={() => onChangeBrush({ ...brush, erase: false })}>
                  <Plus size={12} /> 涂抹
                </button>
                <button type="button" className={`channel-pill ${brush.erase ? 'is-active' : ''}`} onClick={() => onChangeBrush({ ...brush, erase: true })}>
                  橡皮擦 (Alt)
                </button>
                <button
                  type="button"
                  className="channel-pill"
                  onClick={() => {
                    updateComp({ strokes: [] });
                    onCommit('清空画笔笔触');
                  }}
                >
                  清空
                </button>
              </div>
              <ProSlider label="大小" value={Math.round(brush.radius * 1000)} min={3} max={300} defaultValue={50} onChange={(v) => onChangeBrush({ ...brush, radius: v / 1000 })} />
              <ProSlider label="羽化" value={brush.feather} min={0} max={100} defaultValue={60} onChange={(v) => onChangeBrush({ ...brush, feather: v })} />
              <ProSlider label="流畅度" value={brush.flow} min={1} max={100} defaultValue={70} onChange={(v) => onChangeBrush({ ...brush, flow: v })} />
              <div className="hint-text">在画面上涂抹；按住 Alt 临时擦除，[ / ] 调整大小</div>
            </div>
          )}
          {activeComp?.type === 'radial' && (
            <ProSlider
              label="羽化"
              value={activeComp.feather}
              min={0}
              max={100}
              defaultValue={50}
              onChange={(v) => updateComp({ feather: v })}
              onCommit={onCommit}
            />
          )}
          {activeComp?.type === 'linear' && <div className="hint-text">拖动画面上的两个控制点：实心点 = 100% 效果，空心点 = 0%</div>}
          {activeComp?.type === 'colorRange' && (
            <div className="brush-settings-box">
              <div className="brush-mode-pills">
                <button type="button" className={`channel-pill ${samplingColor ? 'is-active' : ''}`} onClick={() => onToggleSamplingColor(!samplingColor)}>
                  <Pipette size={12} /> {samplingColor ? '点击画面取样中…' : '取样颜色'}
                </button>
                <button
                  type="button"
                  className="channel-pill"
                  onClick={() => {
                    updateComp({ samples: [] });
                    onCommit('清空颜色取样');
                  }}
                >
                  清空取样
                </button>
              </div>
              <div className="color-sample-row">
                {(activeComp.samples ?? []).map((s, i) => (
                  <span
                    key={i}
                    className="color-sample-dot"
                    style={{ background: `rgb(${s.r * 255},${s.g * 255},${s.b * 255})` }}
                  />
                ))}
                {!(activeComp.samples ?? []).length && <span className="hint-text">点击画面取样，Shift+点击追加（最多 5 个）</span>}
              </div>
              <ProSlider label="调整 (Refine)" value={activeComp.refine ?? 40} min={0} max={100} defaultValue={40} onChange={(v) => updateComp({ refine: v })} onCommit={onCommit} />
            </div>
          )}
          {activeComp?.type === 'lumRange' && (
            <div className="brush-settings-box">
              <ProSlider label="亮度下限" value={Math.round((activeComp.lumMin ?? 0.6) * 100)} min={0} max={100} defaultValue={60} onChange={(v) => updateComp({ lumMin: Math.min(v / 100, activeComp.lumMax ?? 1) })} onCommit={onCommit} />
              <ProSlider label="亮度上限" value={Math.round((activeComp.lumMax ?? 1) * 100)} min={0} max={100} defaultValue={100} onChange={(v) => updateComp({ lumMax: Math.max(v / 100, activeComp.lumMin ?? 0) })} onCommit={onCommit} />
              <ProSlider label="过渡平滑" value={Math.round((activeComp.lumFeather ?? 0.15) * 100)} min={0} max={50} defaultValue={15} onChange={(v) => updateComp({ lumFeather: v / 100 })} onCommit={onCommit} />
            </div>
          )}

          <div className="section-subtitle-row">
            <div className="section-subtitle">蒙版调整</div>
            <button
              type="button"
              className="mini-action-btn"
              onClick={() => {
                updateMask(activeMask.id, { adjustments: createDefaultLocalAdjustments() });
                onCommit('复位蒙版调整');
              }}
            >
              <RotateCcw size={11} /> 复位
            </button>
          </div>
          <ProSlider
            label="蒙版数量 (Amount)"
            value={activeMask.amount ?? 100}
            min={0}
            max={200}
            defaultValue={100}
            onChange={(v) => updateMask(activeMask.id, { amount: v })}
            onCommit={onCommit}
          />
          <div className="section-subtitle">光线</div>
          {slider('exposure', '曝光度', -4, 4, { step: 0.01, unit: ' EV' })}
          {slider('contrast', '对比度')}
          {slider('highlights', '高光')}
          {slider('shadows', '阴影')}
          {slider('whites', '白色色阶')}
          {slider('blacks', '黑色色阶')}
          <div className="section-subtitle">颜色</div>
          {slider('temp', '色温', -100, 100, { trackGradient: 'linear-gradient(to right, #2563eb, #94a3b8, #f59e0b)' })}
          {slider('tint', '色调', -100, 100, { trackGradient: 'linear-gradient(to right, #10b981, #94a3b8, #ec4899)' })}
          {slider('hue', '色相')}
          {slider('saturation', '饱和度')}
          {slider('vibrance', '鲜艳度')}
          <div className="local-color-row">
            <span>着色</span>
            <input
              type="range"
              min={0}
              max={360}
              value={activeMask.adjustments.colorHue ?? 30}
              className="hue-strip-input"
              onChange={(e) => updateAdj('colorHue', Number(e.target.value))}
              onPointerUp={() => onCommit('蒙版着色色相')}
            />
            <input
              type="range"
              min={0}
              max={100}
              value={activeMask.adjustments.colorSat ?? 0}
              onChange={(e) => updateAdj('colorSat', Number(e.target.value))}
              onPointerUp={() => onCommit('蒙版着色强度')}
              title="着色强度"
            />
            <span
              className="color-sample-dot"
              style={{
                background: `hsla(${activeMask.adjustments.colorHue ?? 30}, 90%, 55%, ${0.2 + (activeMask.adjustments.colorSat ?? 0) / 125})`,
              }}
            />
          </div>
          {(() => {
            const a = activeMask.adjustments;
            const defaults = createDefaultParams();
            const sections: Array<{ key: string; title: string; active: boolean; reset: () => void; body: React.ReactNode }> = [
              {
                key: 'curve',
                title: '色调曲线',
                active: !!a.toneCurve,
                reset: () => patchAdj({ toneCurve: undefined }),
                body: (
                  <ToneCurveEditor
                    curve={a.toneCurve ?? defaults.toneCurve}
                    onChange={(toneCurve) => patchAdj({ toneCurve })}
                    onCommit={(l) => onCommit(`蒙版曲线 ${l}`)}
                  />
                ),
              },
              {
                key: 'hsl',
                title: 'HSL 混色器',
                active: !!a.hsl,
                reset: () => patchAdj({ hsl: undefined }),
                body: (
                  <HslMixer hsl={a.hsl ?? createDefaultHSL()} onChange={(hsl) => patchAdj({ hsl })} onCommit={onCommit} labelPrefix="蒙版 HSL" />
                ),
              },
              {
                key: 'grading',
                title: '色彩分级',
                active: !!a.colorGrading,
                reset: () => patchAdj({ colorGrading: undefined }),
                body: (
                  <ColorWheels
                    grading={a.colorGrading ?? defaults.colorGrading}
                    onChange={(colorGrading) => patchAdj({ colorGrading })}
                    onCommit={(l) => onCommit(`蒙版${l}`)}
                  />
                ),
              },
            ];
            return sections.map((sec) => (
              <div key={sec.key} className="mask-extra-section">
                <div className="mask-extra-header" onClick={() => toggleExtra(sec.key)}>
                  <span>
                    {openExtra[sec.key] ? '▾' : '▸'} {sec.title}
                    {sec.active && <span className="comp-status ok">已调整</span>}
                  </span>
                  {sec.active && (
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        sec.reset();
                        onCommit(`复位蒙版${sec.title}`);
                      }}
                    >
                      复位
                    </button>
                  )}
                </div>
                {openExtra[sec.key] && <div className="mask-extra-body">{sec.body}</div>}
              </div>
            ));
          })()}
          <div className="section-subtitle">效果</div>
          {slider('texture', '纹理')}
          {slider('clarity', '清晰度')}
          {slider('dehaze', '去朦胧')}
          {slider('skinSmooth', '柔化皮肤', 0, 100)}
          <div className="section-subtitle">细节</div>
          {slider('sharpness', '锐化程度')}
          {slider('noise', '杂色（减少）', 0, 100)}
        </div>
      )}
    </div>
  );
};
