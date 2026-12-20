import { useModels, maskAvailable, hasCapability } from '../ai/optionalModels';
import React, { useEffect, useRef, useState } from 'react';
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
  RotateCw,
  ScanFace,
  Sparkles,
  SplitSquareVertical,
  Sun,
  Trash2,
  User,
  Image as ImageIcon,
  Contrast,
  ChevronRight,
  Combine,
  Layers,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Grid3x3,
  Sparkle,
  X,
} from 'lucide-react';
import {
  AiMaskKind,
  LocalAdjustments,
  MaskCombineMode,
  MaskComponent,
  MaskComponentType,
  MaskEffect,
  MaskLayer,
  MaskSettingsClip,
} from '../types/editor';
import {
  aiMaskLabel,
  componentLabel,
  createDefaultLocalAdjustments,
  createMask,
  createMaskComponent,
  copyMaskSettings,
  duplicateMask,
  pasteMaskSettings,
  combineMaskShapes,
  MaskShapeOp,
} from '../constants/defaults';
import { ProSlider } from './ProSlider';
import { HslMixer } from './HslMixer';
import { ToneCurveEditor } from './ToneCurveEditor';
import { ColorWheels } from './ColorWheels';
import { createDefaultHSL, createDefaultParams } from '../constants/defaults';
import { Button, Checkbox, Chip, toast } from '@heroui/react';
import { IconButton, Segmented, SubTitle, Tip, TipTrigger, Toggle } from './ui';
import { DictKey, t as tr, useT } from '../i18n';
import { guideAnchor } from '../guide/anchors';

type NumericAdjKey = {
  [K in keyof LocalAdjustments]-?: NonNullable<LocalAdjustments[K]> extends number ? K : never;
}[keyof LocalAdjustments];

export type AiStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

export interface BrushSettings {
  radius: number; // 相对长边
  feather: number; // 0..100
  flow: number; // 0..100
  erase: boolean;
  straight: boolean;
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
  onRecomputeAi?: (kind: AiMaskKind) => void;
  samplingColor: boolean;
  onToggleSamplingColor: (v: boolean) => void;
  /** 应用内的蒙版参数剪贴板（切换照片后仍可粘贴） */
  maskClip: MaskSettingsClip | null;
  onCopyMaskSettings: (clip: MaskSettingsClip) => void;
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
  | { kind: 'tool'; type: Exclude<MaskComponentType, 'ai'> }
  | { kind: 'fx'; fx: MaskEffect };

const COVER_TOOLS: Array<{ fx: MaskEffect; label: DictKey; icon: React.ReactNode; hint: DictKey }> = [
  { fx: 'holyLight', label: 'mask.holyLight', icon: <Sparkle size={15} />, hint: 'mask.holyLightTip' },
  { fx: 'mosaic', label: 'mask.mosaic', icon: <Grid3x3 size={15} />, hint: 'mask.mosaicTip' },
];
const effectLabel = (e: MaskEffect) => tr(e === 'holyLight' ? 'mask.holyLight' : 'mask.mosaic');

const MAIN_TOOLS: Array<{ spec: ToolSpec; label: DictKey; icon: React.ReactNode; hint: DictKey }> = [
  { spec: { kind: 'ai', ai: 'subject' }, label: 'mask.subject', icon: <Sparkles size={15} />, hint: 'mask.subjectTip' },
  { spec: { kind: 'ai', ai: 'sky' }, label: 'mask.sky', icon: <Sun size={15} />, hint: 'mask.skyTip' },
  { spec: { kind: 'ai', ai: 'background' }, label: 'mask.background', icon: <ImageIcon size={15} />, hint: 'mask.backgroundTip' },
  { spec: { kind: 'aiMulti', group: 'people' }, label: 'mask.people', icon: <User size={15} />, hint: 'mask.peopleTip' },
  { spec: { kind: 'aiMulti', group: 'landscape' }, label: 'mask.landscape', icon: <Mountain size={15} />, hint: 'mask.landscapeTip' },
  { spec: { kind: 'tool', type: 'brush' }, label: 'mask.brush', icon: <Brush size={15} />, hint: 'mask.brushTip' },
  { spec: { kind: 'tool', type: 'linear' }, label: 'mask.linear', icon: <SplitSquareVertical size={15} />, hint: 'mask.linearTip' },
  { spec: { kind: 'tool', type: 'radial' }, label: 'mask.radial', icon: <CircleDot size={15} />, hint: 'mask.radialTip' },
  { spec: { kind: 'tool', type: 'colorRange' }, label: 'mask.colorRange', icon: <Palette size={15} />, hint: 'mask.colorRangeTip' },
  { spec: { kind: 'tool', type: 'lumRange' }, label: 'mask.lumRange', icon: <Contrast size={15} />, hint: 'mask.lumRangeTip' },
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
    case 'group':
      return <Layers size={13} />;
    default:
      return c.aiKind && PEOPLE_PARTS.includes(c.aiKind) ? <ScanFace size={13} /> : <Sparkles size={13} />;
  }
}

const modeLabel = (m: MaskCombineMode) => tr(`mask.mode.${m}` as DictKey);

/** Next i18n name whose full string is not already used. `format` keeps the existing template. */
function uniqueMaskName(taken: Set<string>, format: (n: number) => string): string {
  let n = 1;
  let name = format(n);
  while (taken.has(name)) name = format(++n);
  return name;
}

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
  onRecomputeAi,
  samplingColor,
  onToggleSamplingColor,
  maskClip,
  onCopyMaskSettings,
}) => {
  const t = useT();
  useModels();
  const activeMask = masks.find((m) => m.id === activeMaskId) || null;
  const activeComp = activeMask?.components.find((c) => c.id === activeComponentId) || null;
  /** 当前打开的创建菜单：new = 新建蒙版，add/subtract/intersect = 向当前蒙版添加组件 */
  const [menu, setMenu] = useState<null | { target: 'new' | MaskCombineMode; group?: 'people' | 'landscape' }>(null);
  const [multiSel, setMultiSel] = useState<AiMaskKind[]>(['faceSkin', 'bodySkin']);
  /** 形状组合面板（与其他蒙版求并集 / 交集 / 差集） */
  const [combineOpen, setCombineOpen] = useState(false);
  const [combineOp, setCombineOp] = useState<MaskShapeOp>('union');
  const tintDirtyRef = useRef<'hue' | 'sat' | null>(null);

  useEffect(() => {
    setMenu(null);
    setCombineOpen(false);
  }, [activeMaskId]);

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
    if (spec.kind === 'fx') return [createMaskComponent('brush', { mode })];
    const c = createMaskComponent(spec.type, { mode });
    if (spec.type === 'colorRange') onToggleSamplingColor(true);
    return [c];
  };

  const apply = (spec: ToolSpec, kinds?: AiMaskKind[]) => {
    if (!menu) return;
    if (spec.kind === 'ai' && !maskAvailable(spec.ai)) return;
    if (spec.kind === 'aiMulti' && kinds?.some(k => !maskAvailable(k))) return;
    if (menu.target === 'new') {
      if (masks.length >= 12) {
        toast(t('toast.maxMasks'));
        return;
      }
      const comps = makeComponents(spec, 'add', kinds);
      if (!comps.length) return;
      const taken = new Set(masks.map((m) => m.name));
      const label =
        spec.kind === 'aiMulti'
          ? (kinds ?? []).map(aiMaskLabel).join('+')
          : spec.kind === 'fx'
            ? effectLabel(spec.fx)
            : componentLabel(comps[0]);
      const name = uniqueMaskName(taken, (n) => t('mask.name', { n, label }));
      const mk = createMask(comps[0], masks.length + 1, name);
      mk.components = comps;
      if (spec.kind === 'fx') {
        mk.effect = spec.fx;
        mk.effectAmount = 50;
      }
      onChangeMasks([...masks, mk]);
      onSelect(mk.id, comps[comps.length - 1].id);
      onCommit(t('mask.hist.new', { name: mk.name }));
    } else if (activeMask) {
      const comps = makeComponents(spec, menu.target, kinds);
      // 多部件同时“减去”时，每个部件都使用减去
      const next = masks.map((m) =>
        m.id === activeMask.id ? { ...m, components: [...m.components, ...comps] } : m
      );
      onChangeMasks(next);
      onSelect(activeMask.id, comps[comps.length - 1]?.id ?? null);
      onCommit(t('mask.hist.add', { mode: modeLabel(menu.target), parts: comps.map(componentLabel).join('+') }));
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

  const handleDuplicate = (m: MaskLayer) => {
    if (masks.length >= 12) {
      toast(t('toast.maxMasks'));
      return;
    }
    const taken = new Set(masks.map((m) => m.name));
    const copyLabel = t('mask.copyName', { name: m.name });
    const copy = duplicateMask(m, uniqueMaskName(taken, (n) => (n === 1 ? copyLabel : `${copyLabel} ${n}`)));
    const idx = masks.findIndex((x) => x.id === m.id);
    const next = [...masks.slice(0, idx + 1), copy, ...masks.slice(idx + 1)];
    onChangeMasks(next);
    onSelect(copy.id, copy.components[copy.components.length - 1]?.id ?? null);
    onCommit(t('mask.hist.duplicate', { name: m.name }));
  };

  const handleCombine = (a: MaskLayer, b: MaskLayer, op: MaskShapeOp) => {
    if (masks.length >= 12) {
      toast(t('toast.maxMasks'));
      return;
    }
    const sym = op === 'union' ? '∪' : op === 'intersect' ? '∩' : '−';
    const mk = combineMaskShapes(a, b, op, `${a.name} ${sym} ${b.name}`);
    onChangeMasks([...masks, mk]);
    onSelect(mk.id, mk.components[mk.components.length - 1].id);
    onCommit(t('mask.hist.combine', { name: mk.name }));
    setCombineOpen(false);
  };

  const handlePaste = (m: MaskLayer) => {
    if (!maskClip) return;
    onChangeMasks(masks.map((x) => (x.id === m.id ? pasteMaskSettings(x, maskClip) : x)));
    onCommit(t('mask.hist.paste', { name: m.name }));
  };

  const deleteMask = (id: string) => {
    const target = masks.find((m) => m.id === id);
    const next = masks.filter((m) => m.id !== id);
    onChangeMasks(next);
    if (activeMaskId === id) onSelect(next[0]?.id ?? null, next[0]?.components[0]?.id ?? null);
    onCommit(t('mask.hist.delete', { name: target?.name ?? '' }));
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
    onCommit(t('mask.hist.deleteComp'));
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
        value={activeMask.adjustments[key] ?? extra.defaultValue ?? 0}
        min={min}
        max={max}
        onChange={(v) => updateAdj(key, v)}
        onCommit={(l) => onCommit(t('mask.hist.prefix', { label: l }))}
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
            {menu.group === 'people' ? t('mask.pickPeople') : t('mask.pickLandscape')}
          </div>
          {parts.some((k) => !maskAvailable(k)) && <p className="hint-text">{t('extra.unavailable')}</p>}
          <div className="mask-part-grid">
            {parts.map((k) => (
              <Checkbox
                key={k}
                isDisabled={!maskAvailable(k)}
                isSelected={multiSel.includes(k)}
                onChange={(on) => setMultiSel((prev) => (on ? [...prev, k] : prev.filter((x) => x !== k)))}
                className="vrcpa-checkbox"
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  {aiMaskLabel(k)}
                  {aiStatus[k] === 'loading' && <Loader2 size={11} className="spin" />}
                </Checkbox.Content>
              </Checkbox>
            ))}
          </div>
          <div className="mask-menu-actions">
            <Button size="sm" variant="secondary" onPress={() => setMenu({ target: menu.target })}>
              {t('common.back')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              isDisabled={!multiSel.filter((k) => parts.includes(k)).length}
              onPress={() => apply({ kind: 'aiMulti', group: menu.group! }, multiSel.filter((k) => parts.includes(k)))}
            >
              {t('common.create')}
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div className="mask-tool-menu" {...(menu.target === 'new' ? guideAnchor('mask-create') : {})}>
        <div className="mask-menu-title">
          <span>
            {menu.target === 'new' ? t('mask.createNew') : t('mask.addTo', { mode: modeLabel(menu.target), name: activeMask?.name ?? '' })}
          </span>
          <IconButton icon={<X size={14} />} label={t('common.close')} onPress={() => setMenu(null)} />
        </div>
        {(!hasCapability('subject') || !hasCapability('scene')) && <p className="hint-text">{t('extra.unavailable')}</p>}
        <div className="mask-create-grid">
          {MAIN_TOOLS.map((tool) => (
            <button
              key={tool.label}
              type="button"
              className="mask-create-btn"
              disabled={tool.spec.kind === 'ai' ? !maskAvailable(tool.spec.ai) : tool.spec.kind === 'aiMulti' && tool.spec.group === 'landscape' && !hasCapability('scene')}
              title={t(tool.hint)}
              onClick={() => {
                if (tool.spec.kind === 'aiMulti') {
                  setMultiSel(tool.spec.group === 'people' ? ['faceSkin', 'bodySkin'] : ['sky']);
                  setMenu({ target: menu.target, group: tool.spec.group });
                } else apply(tool.spec);
              }}
            >
              {tool.icon}
              <span>{t(tool.label)}</span>
              {tool.spec.kind === 'ai' && aiStatus[tool.spec.ai] === 'loading' && <Loader2 size={11} className="spin mask-create-spin" />}
            </button>
          ))}
        </div>
        {menu.target === 'new' && (
          <>
            <div className="mask-menu-subtitle">{t('mask.cover')}</div>
            <div className="mask-create-grid is-cover">
              {COVER_TOOLS.map((tool) => (
                <button
                  key={tool.fx}
                  type="button"
                  className="mask-create-btn"
                  title={t(tool.hint)}
                  onClick={() => apply({ kind: 'fx', fx: tool.fx })}
                >
                  {tool.icon}
                  <span>{t(tool.label)}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    );
  };

  const aiKindsOf = (c: MaskComponent): AiMaskKind[] =>
    c.type === 'ai' && c.aiKind ? [c.aiKind] : (c.children ?? []).flatMap(aiKindsOf);

  const statusText = (c: MaskComponent) => {
    if (c.type === 'group') {
      const kinds = aiKindsOf(c);
      if (kinds.some((k) => aiStatus[k] === 'loading')) {
        return (
          <Chip size="sm" variant="soft" color="accent" className="comp-status">
            <Loader2 size={10} className="spin" /> {t('mask.detecting')}
          </Chip>
        );
      }
      const failedKinds = kinds.filter((k) => aiStatus[k] === 'error');
      if (failedKinds.length) {
        return (
          <Tip tip={t('mask.retryTip')}>
            <TipTrigger
              as="button"
              type="button"
              className="comp-retry"
              onClick={(e) => {
                e.stopPropagation();
                failedKinds.forEach((k) => onRequestAi(k));
              }}
            >
              {t('mask.retry')}
            </TipTrigger>
          </Tip>
        );
      }
      return null;
    }
    if (c.type !== 'ai' || !c.aiKind) return null;
    if (!maskAvailable(c.aiKind)) return <span className="hint-text" title={t('extra.unavailable')}>{t('extra.unavailable')}</span>;
    const s = aiStatus[c.aiKind];
    if (s === 'loading')
      return (
        <Chip size="sm" variant="soft" color="accent" className="comp-status">
          <Loader2 size={10} className="spin" /> {t('mask.detecting')}
        </Chip>
      );
    if (s === 'empty')
      return (
        <Chip size="sm" variant="soft" color="warning" className="comp-status">
          {t('mask.notFound')}
        </Chip>
      );
    if (s === 'error')
      return (
        <Tip tip={t('mask.retryTip')}>
          <TipTrigger
            as="button"
            type="button"
            className="comp-retry"
            onClick={(e) => {
              e.stopPropagation();
              onRequestAi(c.aiKind!);
            }}
          >
            {t('mask.retry')}
          </TipTrigger>
        </Tip>
      );
    return null;
  };

  return (
    <div className="masking-panel">
      {!menu && (
        <Button {...guideAnchor('mask-create')} variant="primary" size="sm" fullWidth className="mask-new-btn" onPress={() => setMenu({ target: 'new' })}>
          <Plus size={14} /> {t('mask.createNew')}
        </Button>
      )}
      {menu && renderMenu()}

      {masks.length === 0 && !menu ? (
        <div className="empty-mask-state">
          <Sparkles size={22} className="muted-icon" />
          <p>{t('mask.empty')}</p>
        </div>
      ) : (
        <>
          <div className="mask-list" {...guideAnchor('mask-list')}>
            {masks.map((m) => {
              const isSel = m.id === activeMaskId;
              return (
                <div key={m.id} className={`mask-layer-block ${isSel ? 'is-selected' : ''}`}>
                  <div
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSel}
                    className={`mask-layer-item ${isSel ? 'is-selected' : ''}`}
                    onClick={() => {
                      if (m.id !== activeMaskId) setCombineOpen(false);
                      onSelect(m.id, m.components[m.components.length - 1]?.id ?? null);
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (m.id !== activeMaskId) setCombineOpen(false);
                        onSelect(m.id, m.components[m.components.length - 1]?.id ?? null);
                      }
                    }}
                  >
                    <div className="mask-layer-left">
                      {m.effect === 'holyLight' ? (
                        <Sparkle size={13} />
                      ) : m.effect === 'mosaic' ? (
                        <Grid3x3 size={13} />
                      ) : m.components[0] ? (
                        compIcon(m.components[0])
                      ) : (
                        <Sparkles size={13} />
                      )}
                      <span className="mask-layer-name">{m.name}</span>
                    </div>
                    <div className="mask-layer-actions" onClick={(e) => e.stopPropagation()}>
                      <IconButton
                        icon={<FlipHorizontal2 size={13} />}
                        label={t('mask.invert')}
                        isActive={m.inverted}
                        onPress={() => {
                          updateMask(m.id, { inverted: !m.inverted });
                          onCommit(t('mask.hist.invert', { name: m.name }));
                        }}
                      />
                      <IconButton
                        icon={m.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                        label={m.enabled ? t('mask.disable') : t('mask.enable')}
                        onPress={() => {
                          updateMask(m.id, { enabled: !m.enabled });
                          onCommit(t(m.enabled ? 'mask.hist.hide' : 'mask.hist.show', { name: m.name }));
                        }}
                      />
                      <IconButton icon={<CopyPlus size={13} />} label={t('mask.duplicate')} onPress={() => handleDuplicate(m)} />
                      <IconButton icon={<Trash2 size={13} />} label={t('mask.delete')} className="danger-hover" onPress={() => deleteMask(m.id)} />
                    </div>
                  </div>

                  {isSel && (
                    <div className="mask-components">
                      {m.components.map((c, ci) => (
                        <div
                          key={c.id}
                          role="button"
                          tabIndex={0}
                          aria-pressed={c.id === activeComponentId}
                          className={`mask-comp-item ${c.id === activeComponentId ? 'is-selected' : ''}`}
                          onClick={() => onSelect(m.id, c.id)}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelect(m.id, c.id);
                            }
                          }}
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
                            {c.type === 'ai' && c.aiKind && onRecomputeAi && (aiStatus[c.aiKind] === 'ready' || aiStatus[c.aiKind] === 'empty') && (
                              <IconButton
                                icon={<RotateCw size={12} />}
                                label={t('mask.recomputeTip')}
                                onPress={() => onRecomputeAi(c.aiKind!)}
                              />
                            )}
                            <IconButton
                              icon={<FlipHorizontal2 size={12} />}
                              label={t('mask.invertComp')}
                              isActive={c.inverted}
                              onPress={() => {
                                updateMask(m.id, {
                                  components: m.components.map((x) => (x.id === c.id ? { ...x, inverted: !x.inverted } : x)),
                                });
                                onCommit(t('mask.hist.invertComp'));
                              }}
                            />
                            <IconButton icon={<Trash2 size={12} />} label={t('mask.deleteComp')} className="danger-hover" onPress={() => deleteComp(c.id)} />
                          </div>
                        </div>
                      ))}
                      <div className="mask-comp-add-row" {...guideAnchor('mask-combine')}>
                        <Button size="sm" variant="secondary" className="grow" onPress={() => setMenu({ target: 'add' })}>
                          <Plus size={12} /> {t('mask.mode.add')}
                        </Button>
                        <Button size="sm" variant="secondary" className="grow" onPress={() => setMenu({ target: 'subtract' })}>
                          <Minus size={12} /> {t('mask.mode.subtract')}
                        </Button>
                        <Button size="sm" variant="secondary" className="grow" onPress={() => setMenu({ target: 'intersect' })}>
                          ∩ {t('mask.mode.intersect')}
                        </Button>
                      </div>
                      {masks.length > 1 && !combineOpen && (
                        <Button size="sm" variant="ghost" fullWidth className="mask-combine-btn" onPress={() => setCombineOpen(true)}>
                          <Combine size={12} /> {t('mask.combine')}
                        </Button>
                      )}
                      {combineOpen && (
                        <div className="mask-combine-box">
                          <div className="mask-menu-title">
                            <span>{t('mask.combineTitle', { name: m.name })}</span>
                            <IconButton icon={<X size={14} />} label={t('common.close')} onPress={() => setCombineOpen(false)} />
                          </div>
                          <Segmented<MaskShapeOp>
                            ariaLabel={t('mask.combine')}
                            value={combineOp}
                            onChange={setCombineOp}
                            options={[
                              { id: 'union', label: `∪ ${t('mask.op.union')}` },
                              { id: 'intersect', label: `∩ ${t('mask.op.intersect')}` },
                              { id: 'subtract', label: `− ${t('mask.op.subtract')}` },
                            ]}
                            className="panel-segmented"
                          />
                          <div className="mask-combine-list">
                            {masks
                              .filter((x) => x.id !== m.id)
                              .map((x) => (
                                <button key={x.id} type="button" className="mask-combine-item" onClick={() => handleCombine(m, x, combineOp)}>
                                  {x.components[0] ? compIcon(x.components[0]) : <Sparkles size={13} />}
                                  <span>{x.name}</span>
                                </button>
                              ))}
                          </div>
                          <p className="hint-text">{t('mask.combineHint')}</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mask-overlay-bar" {...guideAnchor('mask-overlay')}>
            <Toggle isSelected={showMaskOverlay} onChange={() => onToggleMaskOverlay()} label={t('mask.overlay')} />
          </div>
        </>
      )}

      {activeMask && (
        <div className="active-mask-controls" {...guideAnchor('mask-adjust')}>
          <div className="mask-active-sticky">
            <span className="mask-active-sticky-name" title={activeMask.name}>{activeMask.name}</span>
            <IconButton
              icon={activeMask.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
              label={activeMask.enabled ? t('mask.disable') : t('mask.enable')}
              onPress={() => {
                updateMask(activeMask.id, { enabled: !activeMask.enabled });
                onCommit(t(activeMask.enabled ? 'mask.hist.hide' : 'mask.hist.show', { name: activeMask.name }));
              }}
            />
          </div>
          {activeComp?.type === 'brush' && (
            <div className="brush-settings-box">
              <div className="brush-mode-pills">
                <button type="button" className={`chip-btn ${!brush.erase ? 'is-active' : ''}`} aria-pressed={!brush.erase} onClick={() => onChangeBrush({ ...brush, erase: false })}>
                  <Plus size={12} /> {t('mask.paint')}
                </button>
                <button type="button" className={`chip-btn ${brush.erase ? 'is-active' : ''}`} aria-pressed={brush.erase} onClick={() => onChangeBrush({ ...brush, erase: true })}>
                  {t('mask.erase')}
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => {
                    updateComp({ strokes: [] });
                    onCommit(t('mask.hist.clearBrush'));
                  }}
                >
                  {t('mask.clear')}
                </button>
              </div>
              {activeMask.effect === 'holyLight' && (
                <Segmented<'freehand' | 'line'>
                  ariaLabel={t('mask.brushShape')}
                  value={brush.straight ? 'line' : 'freehand'}
                  onChange={(v) => onChangeBrush({ ...brush, straight: v === 'line' })}
                  options={[
                    { id: 'freehand', label: t('mask.brushFreehand') },
                    { id: 'line', label: t('mask.brushLine') },
                  ]}
                  className="panel-segmented"
                />
              )}
              <ProSlider label={t('mask.size')} value={Math.round(brush.radius * 1000)} min={3} max={300} defaultValue={50} onChange={(v) => onChangeBrush({ ...brush, radius: v / 1000 })} />
              <ProSlider label={t('mask.feather')} value={brush.feather} min={0} max={100} defaultValue={60} onChange={(v) => onChangeBrush({ ...brush, feather: v })} />
              <ProSlider label={t('mask.flow')} value={brush.flow} min={1} max={100} defaultValue={70} onChange={(v) => onChangeBrush({ ...brush, flow: v })} />
              <div className="hint-text">{t('mask.brushHint')}</div>
              {activeMask.effect === 'holyLight' && <div className="hint-text">{t('mask.brushLineHint')}</div>}
            </div>
          )}
          {activeComp?.type === 'radial' && (
            <ProSlider
              label={t('mask.feather')}
              value={activeComp.feather}
              min={0}
              max={100}
              defaultValue={50}
              onChange={(v) => updateComp({ feather: v })}
              onCommit={onCommit}
            />
          )}
          {activeComp?.type === 'linear' && <div className="hint-text">{t('mask.linearHint')}</div>}
          {activeComp?.type === 'group' && (
            <div className="hint-text">{t('mask.groupHint', { name: activeComp.groupName ?? '' })}</div>
          )}
          {activeComp?.type === 'colorRange' && (
            <div className="brush-settings-box">
              <div className="brush-mode-pills">
                <button type="button" className={`chip-btn ${samplingColor ? 'is-active' : ''}`} aria-pressed={samplingColor} onClick={() => onToggleSamplingColor(!samplingColor)}>
                  <Pipette size={12} /> {samplingColor ? t('mask.sampling') : t('mask.sample')}
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => {
                    updateComp({ samples: [] });
                    onCommit(t('mask.hist.clearSamples'));
                  }}
                >
                  {t('mask.clearSamples')}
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
                {!(activeComp.samples ?? []).length && <span className="hint-text">{t('mask.sampleHint')}</span>}
              </div>
              <ProSlider label={t('mask.refine')} value={activeComp.refine ?? 40} min={0} max={100} defaultValue={40} onChange={(v) => updateComp({ refine: v })} onCommit={onCommit} />
            </div>
          )}
          {activeComp?.type === 'lumRange' && (
            <div className="brush-settings-box">
              <ProSlider label={t('mask.lumMin')} value={Math.round((activeComp.lumMin ?? 0.6) * 100)} min={0} max={100} defaultValue={60} onChange={(v) => {
                const next = Math.min(1, Math.max(0, v / 100));
                const lumMax = Math.min(1, Math.max(0, activeComp.lumMax ?? 1));
                updateComp({ lumMin: next, lumMax: Math.max(lumMax, next) });
              }} onCommit={onCommit} />
              <ProSlider label={t('mask.lumMax')} value={Math.round((activeComp.lumMax ?? 1) * 100)} min={0} max={100} defaultValue={100} onChange={(v) => {
                const next = Math.min(1, Math.max(0, v / 100));
                const lumMin = Math.min(1, Math.max(0, activeComp.lumMin ?? 0.6));
                updateComp({ lumMax: next, lumMin: Math.min(lumMin, next) });
              }} onCommit={onCommit} />
              <ProSlider label={t('mask.lumSmooth')} value={Math.round((activeComp.lumFeather ?? 0.15) * 100)} min={0} max={50} defaultValue={15} onChange={(v) => updateComp({ lumFeather: v / 100 })} onCommit={onCommit} />
            </div>
          )}

          <SubTitle>{t('mask.effect')}</SubTitle>
          <Segmented<'none' | MaskEffect>
            ariaLabel={t('mask.effect')}
            value={activeMask.effect ?? 'none'}
            onChange={(v) => {
              updateMask(activeMask.id, { effect: v === 'none' ? undefined : v, effectAmount: activeMask.effectAmount ?? 50 });
              onCommit(t('mask.hist.effect', { effect: v === 'none' ? t('mask.effectNone') : effectLabel(v) }));
            }}
            options={[
              { id: 'none', label: t('mask.effectNone') },
              { id: 'holyLight', label: t('mask.holyLight') },
              { id: 'mosaic', label: t('mask.mosaic') },
            ]}
            className="panel-segmented"
          />
          {activeMask.effect && (
            <>
              <ProSlider
                label={activeMask.effect === 'holyLight' ? t('mask.lightSize') : t('mask.cellSize')}
                value={activeMask.effectAmount ?? 50}
                min={0}
                max={100}
                defaultValue={50}
                onChange={(v) => updateMask(activeMask.id, { effectAmount: v })}
                onCommit={onCommit}
              />
              {activeMask.effect === 'holyLight' ? (
                <>
                  <ProSlider
                    label={t('mask.lightBrightness')}
                    value={activeMask.lightBrightness ?? 100}
                    min={0}
                    max={100}
                    defaultValue={100}
                    unit="%"
                    onChange={(v) => updateMask(activeMask.id, { lightBrightness: v })}
                    onCommit={onCommit}
                  />
                  <ProSlider
                    label={t('mask.lightOpacity')}
                    value={activeMask.lightOpacity ?? 100}
                    min={0}
                    max={100}
                    defaultValue={100}
                    unit="%"
                    onChange={(v) => updateMask(activeMask.id, { lightOpacity: v })}
                    onCommit={onCommit}
                  />
                </>
              ) : (
                <p className="hint-text">{t('mask.coverHint')}</p>
              )}
            </>
          )}

          <SubTitle
            action={
              <div className="mask-adj-actions">
                <IconButton
                  icon={<Copy size={12} />}
                  label={t('mask.copySettings')}
                  onPress={() => onCopyMaskSettings(copyMaskSettings(activeMask))}
                />
                <IconButton
                  icon={<ClipboardPaste size={12} />}
                  label={maskClip ? t('mask.pasteSettingsFrom', { name: maskClip.sourceName }) : t('mask.pasteSettings')}
                  isDisabled={!maskClip}
                  onPress={() => handlePaste(activeMask)}
                />
                <IconButton
                  icon={<RotateCcw size={12} />}
                  label={t('mask.hist.reset')}
                  onPress={() => {
                    updateMask(activeMask.id, { adjustments: createDefaultLocalAdjustments() });
                    onCommit(t('mask.hist.reset'));
                  }}
                />
              </div>
            }
          >
            {t('mask.adjustments')}
          </SubTitle>
          <ProSlider
            label={t('mask.amount')}
            value={activeMask.amount ?? 100}
            min={0}
            max={200}
            defaultValue={100}
            onChange={(v) => updateMask(activeMask.id, { amount: v })}
            onCommit={onCommit}
          />
          <SubTitle>{t('mask.light')}</SubTitle>
          {slider('exposure', t('basic.exposure'), -4, 4, { step: 0.01, unit: ' EV' })}
          {slider('contrast', t('basic.contrast'))}
          {slider('highlights', t('basic.highlights'))}
          {slider('shadows', t('basic.shadows'))}
          {slider('whites', t('basic.whites'))}
          {slider('blacks', t('basic.blacks'))}
          <SubTitle>{t('mask.colorSec')}</SubTitle>
          {slider('temp', t('basic.temp'), -100, 100, { trackGradient: 'linear-gradient(to right, #3b6fd8, #8b95a5, #e0a030)' })}
          {slider('tint', t('basic.tint'), -100, 100, { trackGradient: 'linear-gradient(to right, #2fb36e, #8b95a5, #d84a9a)' })}
          {slider('hue', t('mask.hue'))}
          {slider('saturation', t('basic.saturation'))}
          {slider('vibrance', t('basic.vibrance'))}
          <div className="local-color-row">
            <span>{t('mask.tint')}</span>
            <input
              type="range"
              min={0}
              max={360}
              value={activeMask.adjustments.colorHue ?? 30}
              className="hue-strip-input"
              onChange={(e) => {
                tintDirtyRef.current = 'hue';
                updateAdj('colorHue', Number(e.target.value));
              }}
              aria-label={t('mask.hist.tintHue')}
              onPointerUp={() => { tintDirtyRef.current = null; onCommit(t('mask.hist.tintHue')); }}
              onPointerCancel={() => { tintDirtyRef.current = null; onCommit(t('mask.hist.tintHue')); }}
              onKeyUp={() => { if (tintDirtyRef.current === 'hue') { tintDirtyRef.current = null; onCommit(t('mask.hist.tintHue')); } }}
              onBlur={() => { if (tintDirtyRef.current === 'hue') { tintDirtyRef.current = null; onCommit(t('mask.hist.tintHue')); } }}
              onDoubleClick={() => { updateAdj('colorHue', 30); tintDirtyRef.current = null; onCommit(t('mask.hist.tintHue')); }}
            />
            <input
              type="range"
              min={0}
              max={100}
              value={activeMask.adjustments.colorSat ?? 0}
              onChange={(e) => {
                tintDirtyRef.current = 'sat';
                updateAdj('colorSat', Number(e.target.value));
              }}
              onPointerUp={() => { tintDirtyRef.current = null; onCommit(t('mask.hist.tintSat')); }}
              onPointerCancel={() => { tintDirtyRef.current = null; onCommit(t('mask.hist.tintSat')); }}
              onKeyUp={() => { if (tintDirtyRef.current === 'sat') { tintDirtyRef.current = null; onCommit(t('mask.hist.tintSat')); } }}
              onBlur={() => { if (tintDirtyRef.current === 'sat') { tintDirtyRef.current = null; onCommit(t('mask.hist.tintSat')); } }}
              onDoubleClick={() => { updateAdj('colorSat', 0); tintDirtyRef.current = null; onCommit(t('mask.hist.tintSat')); }}
              aria-label={t('mask.tintStrength')}
              title={t('mask.tintStrength')}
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
                title: t('panel.curve'),
                active: !!a.toneCurve,
                reset: () => patchAdj({ toneCurve: undefined }),
                body: (
                  <ToneCurveEditor
                    curve={a.toneCurve ?? defaults.toneCurve}
                    onChange={(toneCurve) => patchAdj({ toneCurve })}
                    onCommit={(l) => onCommit(t('mask.hist.prefix', { label: l }))}
                  />
                ),
              },
              {
                key: 'hsl',
                title: t('panel.hsl'),
                active: !!a.hsl,
                reset: () => patchAdj({ hsl: undefined }),
                body: (
                  <HslMixer hsl={a.hsl ?? createDefaultHSL()} onChange={(hsl) => patchAdj({ hsl })} onCommit={onCommit} labelPrefix={t('mask.hist.prefix', { label: t('panel.hsl') })} />
                ),
              },
              {
                key: 'grading',
                title: t('panel.grading'),
                active: !!a.colorGrading,
                reset: () => patchAdj({ colorGrading: undefined }),
                body: (
                  <ColorWheels
                    grading={a.colorGrading ?? defaults.colorGrading}
                    onChange={(colorGrading) => patchAdj({ colorGrading })}
                    onCommit={(l) => onCommit(t('mask.hist.prefix', { label: l }))}
                  />
                ),
              },
            ];
            return sections.map((sec) => (
              <div key={sec.key} className="mask-extra-section">
                <div className="mask-extra-header">
                  <button type="button" className="mask-extra-toggle" aria-expanded={!!openExtra[sec.key]} onClick={() => toggleExtra(sec.key)}>
                    {sec.title}
                    {sec.active && (
                      <Chip size="sm" variant="soft" color="success" className="comp-status">
                        {t('common.edited')}
                      </Chip>
                    )}
                  </button>
                  <div className="mask-extra-actions">
                    {sec.active && (
                      <IconButton
                        icon={<RotateCcw size={12} />}
                        label={t('mask.hist.resetSec', { section: sec.title })}
                        onPress={() => {
                          sec.reset();
                          onCommit(t('mask.hist.resetSec', { section: sec.title }));
                        }}
                      />
                    )}
                    <button type="button" className="panel-chevron-btn" tabIndex={-1} aria-hidden onClick={() => toggleExtra(sec.key)}>
                      <ChevronRight size={13} className={`panel-chevron ${openExtra[sec.key] ? 'is-open' : ''}`} />
                    </button>
                  </div>
                </div>
                {openExtra[sec.key] && <div className="mask-extra-body">{sec.body}</div>}
              </div>
            ));
          })()}
          <SubTitle>{t('mask.effectsSec')}</SubTitle>
          {slider('texture', t('basic.texture'))}
          {slider('clarity', t('basic.clarity'))}
          {slider('dehaze', t('basic.dehaze'))}
          {slider('glowSoft', t('fx.glowSoft'), 0, 100)}
          {slider('glowBloom', t('fx.glowBloom'), 0, 100)}
          {slider('grain', t('effects.grain'), 0, 100)}
          <SubTitle>{t('light.rim')}</SubTitle>
          {slider('rimAmount', t('light.rimAmount'), 0, 100)}
          {(activeMask.adjustments.rimAmount ?? 0) > 0 && (
            <>
              {slider('rimAngle', t('light.rimAngle'), 0, 360, { defaultValue: 90, unit: '°' })}
              {slider('rimWidth', t('light.rimWidth'), 0, 100, { defaultValue: 30 })}
              {slider('rimFeather', t('light.rimFeather'), 0, 100, { defaultValue: 40 })}
              {slider('rimHue', t('light.rimHue'), 0, 360, {
                defaultValue: 40,
                unit: '°',
                trackGradient:
                  'linear-gradient(to right, hsl(0 85% 60%), hsl(60 85% 60%), hsl(120 85% 60%), hsl(180 85% 60%), hsl(240 85% 60%), hsl(300 85% 60%), hsl(360 85% 60%))',
              })}
              {slider('rimSat', t('light.rimSat'), 0, 100, { defaultValue: 35 })}
            </>
          )}
          <SubTitle>{t('panel.portrait')}</SubTitle>
          {slider('skinSmooth', t('mask.softenSkin'), 0, 100)}
          {slider('skinUnify', t('portrait.skinUnify'), 0, 100)}
          {slider('skinWhiten', t('portrait.skinWhiten'), 0, 100)}
          {slider('skinRuddy', t('portrait.skinRuddy'), -50, 50)}
          <SubTitle>{t('mask.blurSec')}</SubTitle>
          {slider('blur', t('mask.blur'), 0, 100)}
          {slider('blurFeather', t('mask.blurFeather'), 0, 100)}
          <p className="hint-text">{t('mask.blurHint')}</p>
          <SubTitle>{t('mask.detailSec')}</SubTitle>
          {slider('sharpness', t('mask.sharpness'))}
          {slider('noise', t('mask.noise'), 0, 100)}
          {slider('noiseColor', t('detail.color'), 0, 100)}
        </div>
      )}
    </div>
  );
};
