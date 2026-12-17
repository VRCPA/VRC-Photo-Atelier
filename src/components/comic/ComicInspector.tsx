import { useMemo, useState } from 'react';
import { Button, ToggleButton, ToggleButtonGroup } from '@heroui/react';
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, Circle, Cloud, Columns2, Combine, Copy, MessageCircle, Rows2, Square, Sun, Trash2, Waves } from 'lucide-react';
import type { ComicBubble, ComicPage, ComicProject, ComicSfx, ComicTextItem, PanelSide, TextStyle } from '../../comic/types';
import { addPanelToProject, panelAdditionAvailability } from '../../comic/panelAdd';
import { drawTextItem } from '../../comic/text/draw';
import { BUBBLE_PRESETS } from '../../comic/text/presets';
import type { ComicSelection } from './ComicCanvas';
import { ColorSwatches } from './ColorSwatches';
import { ComicFontField } from './ComicFontField';
import { duplicateText, leafIds, mapText, mergeProject, moveTextLayer, withPage, withPanelImage } from './editorModel';
import { useT } from '../../i18n';
import { IconButton, PanelSection, Segmented, SettingRow, Tip, Toggle } from '../ui';
import { ProSlider } from '../ProSlider';
import { findSplitHandles, type SplitPath } from '../../comic/geometry';
import { splitKey, updateProjectSplit, type SplitPatch } from '../../comic/layoutEdit';
import { ComicNumberSlider } from './ComicNumberSlider';
import { ComicPanelAddControls } from './ComicPanelAddControls';
import { guideAnchor } from '../../guide/anchors';

const SHAPE_ICON = { oval: Circle, shout: MessageCircle, thought: Cloud, box: Square, wavy: Waves, flash: Sun } as const;
const deg = (rad: number) => Math.round(rad * 180 / Math.PI);
const rad = (value: number) => value * Math.PI / 180;

function useSection(title: string) {
  const [open, setOpen] = useState(true);
  return { title, open, onToggle: () => setOpen(value => !value) };
}

function textOverflows(item: ComicBubble): boolean {
  const ctx = document.createElement('canvas').getContext('2d');
  return ctx ? drawTextItem(ctx, item).overflow : false;
}

export function ComicInspector({ project, selection, onChange, onCommit, onPickImage, onSelect, layoutEditing = false, splitPath = null, onAddPanel }: {
  project: ComicProject; selection: ComicSelection;
  onChange: (project: ComicProject) => void; onCommit: () => void;
  onPickImage: (id: string) => void; onSelect: (selection: ComicSelection) => void;
  layoutEditing?: boolean; splitPath?: SplitPath | null;
  onAddPanel?: (id: string, side: PanelSide) => void;
}) {
  const t = useT();
  const page = useSection(t('comic.group.page'));
  const image = useSection(t('comic.group.image'));
  const crop = useSection(t('comic.group.crop'));
  const panelGroup = useSection(t('comic.group.panel'));
  const text = useSection(t('comic.group.text'));
  const style = useSection(t('comic.group.style'));
  const layer = useSection(t('comic.group.layer'));
  const layout = useSection(t('comic.layout.group'));
  const split = layoutEditing && splitPath !== null ? findSplitHandles(project.page, project.layout).find(handle => splitKey(handle.path) === splitKey(splitPath)) : null;
  const setSplit = (patch: SplitPatch, done = false) => {
    if (!split) return;
    const next = updateProjectSplit(project, split.path, patch);
    if (next !== project) (done ? commit : onChange)(next);
  };
  const commit = (next: ComicProject) => { onChange(next); onCommit(); };
  const panel = selection?.kind === 'panel' ? project.panels[selection.id] : null;
  const allowedAdditions = useMemo(() => panel ? panelAdditionAvailability(project, panel.id) : null, [project.page, project.layout, panel?.id, Object.keys(project.panels).length]);
  const addPanel = (side: PanelSide) => {
    if (!panel) return;
    if (onAddPanel) { onAddPanel(panel.id, side); return; }
    const result = addPanelToProject(project, panel.id, side);
    if (result) { commit(result.project); onSelect({ kind: 'panel', id: result.panelId }); }
  };
  const item = selection?.kind === 'text' ? project.texts.find(entry => entry.id === selection.id) ?? null : null;
  const bubble = item?.kind === 'bubble' ? item : null;
  const sfx = item?.kind === 'sfx' ? item : null;
  const overflow = useMemo(() => bubble ? textOverflows(bubble) : false, [bubble]);
  const setPage = (patch: Partial<ComicPage>, done = false) => {
    const next = withPage(project, { ...project.page, ...patch, border: { ...project.page.border, ...patch.border } });
    (done ? commit : onChange)(next);
  };
  const setStyle = (patch: Partial<TextStyle>, done = false) => {
    if (!item) return;
    const next = mapText(project, item.id, current => ({ ...current, style: { ...current.style, ...patch } }));
    (done ? commit : onChange)(next);
  };
  const setItem = (recipe: (current: ComicTextItem) => ComicTextItem, done = false) => {
    if (!item) return;
    const next = mapText(project, item.id, recipe);
    (done ? commit : onChange)(next);
  };
  return <aside className="comic-inspector" aria-label={t('more.nav.comic')} {...guideAnchor('comic-inspector')}>
    {layoutEditing && !panel && project.layout.kind !== 'leaf' && <PanelSection {...layout}>
      {split ? <>
        <div className="comic-divider-summary">{split.dir === 'h' ? <Rows2 size={16} /> : <Columns2 size={16} />}<span>{t(split.dir === 'h' ? 'comic.layout.horizontal' : 'comic.layout.vertical')}</span><span>{t('comic.panelCount', { n: split.panelIds.length })}</span></div>
        <ComicNumberSlider label={t('comic.layout.position')} value={split.ratio * 100} min={5} max={95} step={0.1} unit="%" onChange={value => setSplit({ ratio: value / 100 })} onCommit={onCommit} />
        <ComicNumberSlider label={t('comic.layout.tilt')} value={split.tilt * 100} min={-50} max={50} step={0.1} unit="%" onChange={value => setSplit({ tilt: value / 100 })} onCommit={onCommit} />
        <div className="comic-action-row comic-divider-actions">
          <Button size="sm" variant="secondary" onPress={() => setSplit({ ratio: .5 }, true)}>{t('comic.layout.center')}</Button>
          <Button size="sm" variant="secondary" onPress={() => setSplit({ tilt: 0 }, true)}>{t('comic.layout.straighten')}</Button>
        </div>
        <p className="settings-group-hint">{t('comic.layout.affectedHint')}</p>
      </> : <p className="settings-group-hint">{t('comic.layout.selectHint')}</p>}
    </PanelSection>}
    {panel && selection?.kind === 'panel' && <>
      <PanelSection {...image}>
        <div className="comic-action-row">
          <Button size="sm" variant="secondary" onPress={() => onPickImage(panel.id)}>{t(panel.image ? 'comic.replaceImage' : 'comic.addImage')}</Button>
          <Button size="sm" variant="ghost" isDisabled={!panel.image} onPress={() => commit(withPanelImage(project, panel.id, null))}>{t('comic.removeImage')}</Button>
        </div>
      </PanelSection>
      {!layoutEditing && <PanelSection {...crop}>
        <ProSlider label={t('comic.zoom')} value={panel.image?.scale ?? 1} min={1} max={8} step={0.01} defaultValue={1} formatValue={value => `${Math.round(value * 100)}%`}
          onChange={value => panel.image && onChange(withPanelImage(project, panel.id, { ...panel.image, scale: value }))} onCommit={() => onCommit()} />
        <ProSlider label={t('comic.rotation')} value={deg(panel.image?.rotation ?? 0)} min={-180} max={180} defaultValue={0} unit="°"
          onChange={value => panel.image && onChange(withPanelImage(project, panel.id, { ...panel.image, rotation: rad(value) }))} onCommit={() => onCommit()} />
        <SettingRow label={t('comic.flip')}><Toggle ariaLabel={t('comic.flip')} isSelected={!!panel.image?.flipX} isDisabled={!panel.image} onChange={value => panel.image && commit(withPanelImage(project, panel.id, { ...panel.image, flipX: value }))} /></SettingRow>
        <Button size="sm" variant="ghost" isDisabled={!panel.image} onPress={() => panel.image && commit(withPanelImage(project, panel.id, { ...panel.image, scale: 1, offset: { x: 0, y: 0 }, rotation: 0, flipX: false }))}>{t('comic.resetCrop')}</Button>
      </PanelSection>}
      <PanelSection {...panelGroup}>
        <ColorSwatches
          label={t('comic.fill')}
          value={panel.fill}
          onChange={value => onChange({ ...project, panels: { ...project.panels, [panel.id]: { ...panel, fill: value } }, updatedAt: Date.now() })}
          onCommit={() => onCommit()}
        />
        {allowedAdditions && <ComicPanelAddControls allowed={allowedAdditions} onAdd={addPanel} />}
        <p className="settings-group-hint">{t(allowedAdditions && Object.values(allowedAdditions).some(Boolean) ? 'comic.addPanel.hint' : 'comic.addPanel.unavailable')}</p>
        <div className="comic-action-row">
          <Button size="sm" variant="ghost" isDisabled={leafIds(project.layout).length < 2} onPress={() => { commit(mergeProject(project, panel.id)); onSelect(null); }}><Combine size={14} />{t('comic.merge')}</Button>
        </div>
      </PanelSection>
    </>}
    {!layoutEditing && item && <>
      <PanelSection {...text}>
        <label className="comic-field-label">{t('comic.group.text')}
          <textarea className="comic-area" rows={4} value={item.text} aria-label={t('comic.group.text')} onChange={event => setItem(current => ({ ...current, text: event.target.value }))} onBlur={() => onCommit()} />
        </label>
        {bubble && overflow && <p className="comic-overflow" role="alert">{t('comic.overflow')}</p>}
      </PanelSection>
      <PanelSection {...style}>
        {bubble && <>
          <ToggleButtonGroup className="comic-shape-grid" isDetached selectionMode="single" disallowEmptySelection selectedKeys={new Set([bubble.shape])} aria-label={t('comic.shape')}
            onSelectionChange={keys => {
              const shape = BUBBLE_PRESETS.find(preset => keys.has(preset));
              if (shape) commit(mapText(project, bubble.id, current => current.kind === 'bubble' ? { ...current, shape } : current));
            }}>
            {BUBBLE_PRESETS.map(shape => { const Icon = SHAPE_ICON[shape]; return <Tip key={shape} tip={t(`comic.preset.${shape}`)}><ToggleButton id={shape} aria-label={t(`comic.preset.${shape}`)}>
              <Icon size={16} /><span>{t(`comic.preset.${shape}`)}</span>
            </ToggleButton></Tip>; })}
          </ToggleButtonGroup>
          <SettingRow label={t('comic.tail')}><Toggle ariaLabel={t('comic.tail')} isSelected={!!bubble.tail} onChange={value => commit(mapText(project, bubble.id, current => current.kind !== 'bubble' ? current : { ...current, tail: value ? current.tail ?? { tip: { x: current.center.x - current.size.w * .45, y: current.center.y + current.size.h * .55 }, baseWidth: 55 } : null }))} /></SettingRow>
        </>}
        <ComicFontField style={item.style} onChange={patch => setStyle(patch, true)} />
        <ProSlider label={t('comic.fontSize')} value={item.style.size} min={12} max={sfx ? 320 : 180} defaultValue={sfx ? 110 : 48} onChange={value => setStyle({ size: value })} onCommit={() => onCommit()} />
        <SettingRow label={t('comic.vertical')}><Toggle ariaLabel={t('comic.vertical')} isSelected={item.style.vertical} onChange={value => setStyle({ vertical: value }, true)} /></SettingRow>
        {bubble && <>
          <ProSlider label={t('comic.lineHeight')} value={item.style.lineHeight} min={0.8} max={2.4} step={0.05} defaultValue={1.25} onChange={value => setStyle({ lineHeight: value })} onCommit={() => onCommit()} />
          <ProSlider label={t('comic.tracking')} value={item.style.letterSpacing} min={-10} max={40} defaultValue={1} onChange={value => setStyle({ letterSpacing: value })} onCommit={() => onCommit()} />
          <Segmented ariaLabel={t('comic.align')} value={item.style.align} onChange={value => setStyle({ align: value }, true)} options={[
            { id: 'start', icon: <AlignLeft size={14} />, label: '', ariaLabel: t('comic.align.start') },
            { id: 'center', icon: <AlignCenter size={14} />, label: '', ariaLabel: t('comic.align.center') },
            { id: 'end', icon: <AlignRight size={14} />, label: '', ariaLabel: t('comic.align.end') },
          ]} />
          <ColorSwatches label={t('comic.textColor')} value={item.style.color} onChange={value => setStyle({ color: value })} onCommit={() => onCommit()} />
          <ColorSwatches label={t('comic.fillColor')} value={bubble.fill} onChange={value => onChange(mapText(project, bubble.id, current => current.kind === 'bubble' ? { ...current, fill: value } : current))} onCommit={() => onCommit()} />
          <ColorSwatches label={t('comic.strokeColor')} value={bubble.stroke} onChange={value => onChange(mapText(project, bubble.id, current => current.kind === 'bubble' ? { ...current, stroke: value } : current))} onCommit={() => onCommit()} />
          <ProSlider label={t('comic.strokeWidth')} value={bubble.strokeWidth} min={0} max={20} defaultValue={4} onChange={value => onChange(mapText(project, bubble.id, current => current.kind === 'bubble' ? { ...current, strokeWidth: value } : current))} onCommit={() => onCommit()} />
        </>}
        {sfx && <SfxStyle item={sfx} onChange={recipe => onChange(mapText(project, sfx.id, current => current.kind === 'sfx' ? recipe(current) : current))} onCommit={recipe => commit(mapText(project, sfx.id, current => current.kind === 'sfx' ? recipe(current) : current))} onSliderCommit={onCommit} />}
      </PanelSection>
      <PanelSection {...layer}>
        <div className="comic-action-row">
          <IconButton icon={<ArrowUp size={16} />} label={t('comic.layerUp')} onPress={() => commit(moveTextLayer(project, item.id, 'up'))} />
          <IconButton icon={<ArrowDown size={16} />} label={t('comic.layerDown')} onPress={() => commit(moveTextLayer(project, item.id, 'down'))} />
          <IconButton icon={<ChevronsUp size={16} />} label={t('comic.layerTop')} onPress={() => commit(moveTextLayer(project, item.id, 'top'))} />
          <IconButton icon={<ChevronsDown size={16} />} label={t('comic.layerBottom')} onPress={() => commit(moveTextLayer(project, item.id, 'bottom'))} />
          <IconButton icon={<Copy size={16} />} label={t('comic.duplicate')} tip={t('comic.duplicateTip')} onPress={() => { const next = duplicateText(project, item.id); if (next) { commit(next.project); onSelect({ kind: 'text', id: next.id }); } }} />
          <IconButton icon={<Trash2 size={16} />} label={t('comic.delete')} variant="danger" onPress={() => { commit({ ...project, texts: project.texts.filter(entry => entry.id !== item.id), updatedAt: Date.now() }); onSelect(null); }} />
        </div>
      </PanelSection>
    </>}
    <PanelSection {...page}>
      <p className="settings-group-hint">{t('comic.layout.pageHint')}</p>
      <ColorSwatches label={t('comic.paper')} value={project.page.background} onChange={value => setPage({ background: value })} onCommit={() => onCommit()} />
      <ComicNumberSlider label={t('comic.margin')} value={project.page.margin} min={0} max={240} onChange={value => setPage({ margin: value })} onCommit={onCommit} />
      <ComicNumberSlider label={t('comic.gutter')} value={project.page.gutter} min={0} max={120} onChange={value => setPage({ gutter: value })} onCommit={onCommit} />
      <ComicNumberSlider label={t('comic.borderWidth')} value={project.page.border.width} min={0} max={24} onChange={value => setPage({ border: { ...project.page.border, width: value } })} onCommit={onCommit} />
      <ColorSwatches label={t('comic.borderColor')} value={project.page.border.color} onChange={value => setPage({ border: { ...project.page.border, color: value } })} onCommit={() => onCommit()} />
    </PanelSection>
    {!selection && !layoutEditing && <p className="settings-group-hint">{t('comic.hint')}</p>}
  </aside>;
}

function SfxStyle({ item, onChange, onCommit, onSliderCommit }: { item: ComicSfx; onChange: (recipe: (item: ComicSfx) => ComicSfx) => void; onCommit: (recipe: (item: ComicSfx) => ComicSfx) => void; onSliderCommit: () => void }) {
  const t = useT();
  return <>
    <ProSlider label={t('comic.skew')} value={deg(item.skewX)} min={-45} max={45} defaultValue={-11} unit="°" onChange={value => onChange(current => ({ ...current, skewX: rad(value) }))} onCommit={onSliderCommit} />
    <ProSlider label={t('comic.jitter')} value={item.jitter ?? 0} min={0} max={40} defaultValue={0} onChange={value => onChange(current => ({ ...current, jitter: value }))} onCommit={onSliderCommit} />
    <ColorSwatches label={t('comic.fillColor')} value={item.fill} onChange={value => onChange(current => ({ ...current, fill: value }))} onCommit={onSliderCommit} />
    <ColorSwatches label={t('comic.innerStroke')} value={item.stroke.color} onChange={value => onChange(current => ({ ...current, stroke: { ...current.stroke, color: value } }))} onCommit={onSliderCommit} />
    <ProSlider label={t('comic.strokeWidth')} value={item.stroke.width} min={0} max={24} defaultValue={3} onChange={value => onChange(current => ({ ...current, stroke: { ...current.stroke, width: value } }))} onCommit={onSliderCommit} />
    <SettingRow label={t('comic.outerStroke')}><Toggle ariaLabel={t('comic.outerStroke')} isSelected={!!item.outerStroke} onChange={value => onCommit(current => ({ ...current, outerStroke: value ? current.outerStroke ?? { color: '#ffffff', width: 14 } : null }))} /></SettingRow>
    {item.outerStroke && <>
      <ColorSwatches label={t('comic.strokeColor')} value={item.outerStroke.color} onChange={value => onChange(current => ({ ...current, outerStroke: current.outerStroke ? { ...current.outerStroke, color: value } : null }))} onCommit={onSliderCommit} />
      <ProSlider label={t('comic.strokeWidth')} value={item.outerStroke.width} min={0} max={40} defaultValue={14} onChange={value => onChange(current => ({ ...current, outerStroke: current.outerStroke ? { ...current.outerStroke, width: value } : null }))} onCommit={onSliderCommit} />
    </>}
    <SettingRow label={t('comic.shadow')}><Toggle ariaLabel={t('comic.shadow')} isSelected={!!item.shadow} onChange={value => onCommit(current => ({ ...current, shadow: value ? current.shadow ?? { color: '#111111', dx: 8, dy: 8 } : null }))} /></SettingRow>
  </>;
}
