import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Dropdown, ToggleButton } from '@heroui/react';
import { Download, FilePlus, LayoutTemplate, Minus, Plus, Redo2, Scaling, SlidersHorizontal, Undo2 } from 'lucide-react';
import { BUBBLE_PRESETS, SFX_PRESETS, createTextPreset, type TextPreset } from '../../comic/text/presets';
import { drawTextItem, textItemBounds } from '../../comic/text/draw';
import { useT, type DictKey } from '../../i18n';
import { IconButton, Tip } from '../ui';
import { guideAnchor, type GuideAnchorId } from '../../guide/anchors';

const PRESET_KEY: Record<TextPreset, DictKey> = {
  oval: 'comic.preset.oval', shout: 'comic.preset.shout', thought: 'comic.preset.thought', box: 'comic.preset.box', wavy: 'comic.preset.wavy', flash: 'comic.preset.flash',
  impact: 'comic.preset.impact', pressure: 'comic.preset.pressure', burst: 'comic.preset.burst', whisper: 'comic.preset.whisper',
};

function PresetThumb({ preset }: { preset: TextPreset }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current; if (!target) return;
    const item = createTextPreset(preset, { x: 0, y: 0 });
    const bounds = textItemBounds(item);
    target.width = 84; target.height = 56;
    const ctx = target.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, 84, 56);
    const scale = Math.min(76 / Math.max(1, bounds.width), 48 / Math.max(1, bounds.height));
    ctx.translate(42, 28); ctx.scale(scale, scale); ctx.translate(-item.center.x, -item.center.y);
    drawTextItem(ctx, item);
  }, [preset]);
  return <canvas ref={canvas} className="comic-preset-thumb" width={84} height={56} aria-hidden />;
}

function PresetMenu({ label, tip, presets, onSelect, guideId }: { label: string; tip: string; presets: readonly TextPreset[]; onSelect: (preset: TextPreset) => void; guideId?: GuideAnchorId }) {
  const t = useT();
  return <Dropdown>
    <Tip tip={tip}><Button {...(guideId ? guideAnchor(guideId) : {})} size="sm" variant="ghost" aria-label={tip}><Plus size={14} /><span className="comic-btn-label">{label}</span></Button></Tip>
    <Dropdown.Popover placement="bottom start" className="comic-preset-popover">
      <Dropdown.Menu aria-label={label} onAction={key => { if (presets.includes(key as TextPreset)) onSelect(key as TextPreset); }}>
        {presets.map(preset => <Dropdown.Item key={preset} id={preset} textValue={t(PRESET_KEY[preset])} className="comic-preset-item">
          <PresetThumb preset={preset} /><span>{t(PRESET_KEY[preset])}</span>
        </Dropdown.Item>)}
      </Dropdown.Menu>
    </Dropdown.Popover>
  </Dropdown>;
}

export function ComicToolbar({
  canUndo, canRedo, scale, saved, saveError, onUndo, onRedo, onTemplate, onInsert, onFit, onZoomOut, onZoomIn, onActual, onNew, onExport, layoutEditing = false, onLayoutEditingChange, projectMenu,
}: {
  canUndo: boolean; canRedo: boolean; scale: number; saved: boolean; saveError: boolean;
  onUndo: () => void; onRedo: () => void; onTemplate: () => void; onInsert: (preset: TextPreset) => void;
  onFit: () => void; onZoomOut: () => void; onZoomIn: () => void; onActual: () => void; onNew: () => void; onExport: () => void;
  layoutEditing?: boolean; onLayoutEditingChange?: (value: boolean) => void;
  projectMenu: ReactNode;
}) {
  const t = useT();
  const percent = `${Math.round(scale * 100)}%`;
  return <div className="comic-toolbar" role="toolbar" aria-label={t('more.nav.comic')}>
    <Tip tip={t('comic.template')}><Button {...guideAnchor('comic-template')} size="sm" variant="ghost" aria-label={t('comic.template')} onPress={onTemplate}><LayoutTemplate size={16} /><span className="comic-btn-label">{t('comic.template')}</span></Button></Tip>
    {onLayoutEditingChange && <Tip tip={t('comic.layout.modeTip')}><ToggleButton {...guideAnchor('comic-layout-mode')} size="sm" className="comic-layout-toggle" isSelected={layoutEditing} onChange={onLayoutEditingChange} aria-label={t('comic.layout.mode')}>
      <SlidersHorizontal size={16} /><span className="comic-btn-label">{t('comic.layout.mode')}</span>
    </ToggleButton></Tip>}
    <span className="toolbar-sep" aria-hidden />
    <IconButton icon={<Undo2 size={16} />} label={t('comic.undo')} tip={t('comic.undoTip')} isDisabled={!canUndo} onPress={onUndo} />
    <IconButton icon={<Redo2 size={16} />} label={t('comic.redo')} tip={t('comic.redoTip')} isDisabled={!canRedo} onPress={onRedo} />
    <span className="toolbar-sep" aria-hidden />
    <PresetMenu label={t('comic.addBubble')} tip={t('comic.addBubble')} presets={BUBBLE_PRESETS} onSelect={onInsert} guideId="comic-bubble" />
    <PresetMenu label={t('comic.addSfx')} tip={t('comic.addSfx')} presets={SFX_PRESETS} onSelect={onInsert} guideId="comic-sfx" />
    <span className="toolbar-sep" aria-hidden />
    <IconButton icon={<Scaling size={16} />} label={t('comic.fit')} tip={t('comic.fitTip')} onPress={onFit} />
    <IconButton icon={<Minus size={16} />} label={t('comic.zoomOut')} onPress={onZoomOut} />
    <Tip tip={t('comic.zoomActual')}><Button size="sm" variant="ghost" className="comic-zoom-readout" aria-label={`${percent} ${t('comic.zoomActual')}`} onPress={onActual}>{percent}</Button></Tip>
    <IconButton icon={<Plus size={16} />} label={t('comic.zoomIn')} onPress={onZoomIn} />
    <span className="comic-toolbar-spacer" />
    <span className="comic-save-status" role={saveError ? 'alert' : 'status'}>{saveError ? t('comic.saveError') : saved ? t('comic.saved') : t('comic.saving')}</span>
    {projectMenu}
    <Tip tip={t('comic.new')}><Button {...guideAnchor('comic-new')} size="sm" variant="ghost" aria-label={t('comic.new')} onPress={onNew}><FilePlus size={16} /><span className="comic-btn-label">{t('comic.new')}</span></Button></Tip>
    <Tip tip={t('comic.export')}><Button {...guideAnchor('comic-export')} size="sm" variant="primary" aria-label={t('comic.export')} onPress={onExport}><Download size={16} /><span className="comic-btn-label">{t('comic.export')}</span></Button></Tip>
  </div>;
}
