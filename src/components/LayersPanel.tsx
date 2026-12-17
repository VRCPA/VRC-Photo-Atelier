import { DEFAULT_FRAME_STYLE, FRAME_PALETTES } from '../engine/frames';
import { useEffect, useRef, useState } from 'react';
import { Button, Input, TextArea } from '@heroui/react';
import { ArrowUp, ArrowDown, Copy, Eye, EyeOff, Lock, Unlock, Trash2, ImagePlus, Type, MessageCircle, Sparkles, Frame, Zap } from 'lucide-react';
import { createOverlay, loadOverlayAssets, cssFontFamily } from '../engine/overlays';
import type { OverlayLayer, MaskLayer, PhotoItem } from '../types/editor';
import { FrameStylePicker } from './FrameStylePicker';
import { FrameCustomizer } from './FrameCustomizer';
import { LayerColorPicker } from './LayerColorPicker';
import { IconButton, SelectField, Segmented } from './ui';
import { ProSlider } from './ProSlider';
import { useT } from '../i18n';
import { vrcpa } from '../platform/bridge';
import { guideAnchor } from '../guide/anchors';

export function LayersPanel({ layers, masks, selectedId, onSelect, onChange, onCommit, outSize, photo }: {
  layers: OverlayLayer[]; masks: MaskLayer[]; selectedId: string | null; onSelect: (id: string | null) => void;
  onChange: (layers: OverlayLayer[]) => void; onCommit: (label: string) => void; outSize: { w: number; h: number }; photo?: PhotoItem | null;
}) {
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const latest = useRef(layers); latest.current = layers;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fonts, setFonts] = useState(['sans-serif', 'serif', 'monospace']);
  const [fontQuery, setFontQuery] = useState('');
  const selected = layers.find(l => l.id === selectedId);
  const apply = (next: OverlayLayer[], label = t('layers.edit')) => { onChange(next); onCommit(label); };
  const patch = (data: Partial<OverlayLayer>, commit = false) => {
    if (!selected || selected.locked) return;
    const next = layers.map(l => l.id === selected.id ? { ...l, ...data } : l);
    if (commit) apply(next); else onChange(next);
  };
  const add = (kind: OverlayLayer['kind']) => {
    if (layers.length >= 64) { setError(t('layers.limit')); return; }
    const layer = createOverlay(kind, t(`layers.${kind}`));
    if (kind === 'frame') Object.assign(layer, { frameStyle: DEFAULT_FRAME_STYLE, ...FRAME_PALETTES[DEFAULT_FRAME_STYLE] });
    if (['bubble', 'burst', 'text'].includes(kind)) layer.text = t('layers.sample');
    if (['anger', 'surprise'].includes(kind)) { layer.w = .14; layer.h = .14 * Math.max(1, outSize.w) / Math.max(1, outSize.h); }
    apply([...layers, layer], t('layers.add')); onSelect(layer.id);
  };
  const importPng = async (f?: File) => {
    if (!f) return;
    setError(''); setBusy(true);
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error(t('layers.fileSize'));
      const signature = new Uint8Array(await f.slice(0, 8).arrayBuffer());
      if (!mountedRef.current) return;
      if (signature.join(',') !== '137,80,78,71,13,10,26,10') throw new Error(t('layers.pngOnly'));
      const src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve('data:image/png;base64,' + String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(f);
      });
      if (!mountedRef.current) return;
      const png = new Image(); png.src = src; await png.decode();
      if (!mountedRef.current) return;
      if (png.naturalWidth * png.naturalHeight > 64e6) throw new Error(t('layers.fileSize'));
      const layer = createOverlay('image', f.name.replace(/\.png$/i, ''));
      layer.src = src; layer.h = layer.w * Math.max(1, outSize.w) / Math.max(1, outSize.h) * png.naturalHeight / Math.max(1, png.naturalWidth);
      if (layer.h > .8) { layer.w *= .8 / layer.h; layer.h = .8; }
      await loadOverlayAssets([layer]);
      if (!mountedRef.current) return;
      if (latest.current.length >= 64) throw new Error(t('layers.limit'));
      apply([...latest.current, layer], t('layers.add')); onSelect(layer.id);
    } catch (e) { if (mountedRef.current) setError(e instanceof Error ? e.message : t('layers.importError')); }
    finally { if (mountedRef.current) setBusy(false); }
  };
  const loadFonts = async () => {
    setError('');
    try {
      let families: string[] = [];
      if (vrcpa?.listFonts) {
        try { families = await vrcpa.listFonts(); } catch { families = []; }
      }
      if (!families.length) {
        const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
        if (!query) throw new Error(t('layers.fontUnavailable'));
        families = (await query()).map(f => f.family);
      }
      setFonts([...new Set(['sans-serif', 'serif', 'monospace', ...families])].sort((a, b) => a.localeCompare(b)));
    } catch { setError(t('layers.fontUnavailable')); }
  };
  const resetValues = { x: .5, y: .5, w: selected?.kind === 'frame' ? 1 : .32, h: selected?.kind === 'frame' ? 1 : .24, rotation: 0, opacity: 100, fontSize: 4, strokeWidth: selected?.kind === 'frame' ? 2 : .35 };
  const slider = (key: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity' | 'fontSize' | 'strokeWidth', label: string, min: number, max: number, factor = 1, step = 1) => selected &&
    <ProSlider label={label} value={selected[key] * factor} min={min} max={max} step={step} defaultValue={resetValues[key] * factor}
      onChange={v => patch({ [key]: Math.max(min, Math.min(max, v)) / factor })} onCommit={() => onCommit(t('layers.edit'))} />;
  const move = (id: string, offset: number) => {
    const i = layers.findIndex(l => l.id === id), j = i + offset;
    if (j < 0 || j >= layers.length) return;
    const next = [...layers]; [next[i], next[j]] = [next[j], next[i]]; apply(next, t('layers.reorder'));
  };
  const fontOptions = [...new Set([selected?.fontFamily ?? 'sans-serif', ...fonts.filter(f => f.toLowerCase().includes(fontQuery.toLowerCase()))])].map(f => ({ id: f, label: f }));
  return <div className="layers-panel">
    <div className="layer-add-grid" {...guideAnchor('layers-add')}>
      <Button variant="secondary" size="sm" isDisabled={busy} onPress={() => file.current?.click()}><ImagePlus size={15} /><span className="layer-add-label">{t('layers.image')}</span></Button>
      {([['text', Type], ['bubble', MessageCircle], ['burst', Sparkles], ['surprise', Zap], ['anger', Sparkles], ['frame', Frame]] as const).map(([kind, Icon]) =>
        <Button key={kind} size="sm" variant="secondary" onPress={() => add(kind)}><Icon size={15} /><span className="layer-add-label">{t(`layers.${kind}`)}</span></Button>)}
    </div>
    <input ref={file} type="file" accept="image/png,.png" hidden onChange={e => { void importPng(e.target.files?.[0]); e.target.value = ''; }} />
    {error && <p className="layer-error" role="alert">{error}</p>}
    {!layers.length ? <div className="layer-empty"><ImagePlus size={26} /><p>{t('layers.empty')}</p><small>{t('layers.hint')}</small></div> : <>
      <p className="layer-caption">{t('layers.stack')}</p>
      <div className="layer-list" {...guideAnchor('layers-list')}>
        {[...layers].reverse().map(l => <div key={l.id} className={`layer-row ${selectedId === l.id ? 'is-selected' : ''}`}>
          <IconButton icon={l.visible ? <Eye size={14} /> : <EyeOff size={14} />} label={t('layers.visibility')}
            onPress={() => apply(layers.map(x => x.id === l.id ? { ...x, visible: !x.visible } : x))} />
          <button className="layer-name" onClick={() => onSelect(l.id)} aria-pressed={selectedId === l.id}>
            {l.src ? <img src={l.src} alt="" /> : <span className="layer-kind">{l.kind === 'text' ? 'T' : l.kind === 'surprise' ? '!!' : '◇'}</span>}
            <span>{l.name}</span>
          </button>
          <IconButton icon={l.locked ? <Lock size={13} /> : <Unlock size={13} />} label={t('layers.lock')}
            onPress={() => apply(layers.map(x => x.id === l.id ? { ...x, locked: !x.locked } : x))} />
        </div>)}
      </div>
    </>}
    {selected && <div className="layer-inspector" key={selected.id}>
      <div className="layer-actions">
        <span className="layer-actions-name" title={selected.name}>{selected.name}</span>
        <IconButton icon={selected.visible ? <Eye size={14} /> : <EyeOff size={14} />} label={t('layers.visibility')} onPress={() => patch({ visible: !selected.visible }, true)} />
        <IconButton icon={<ArrowUp size={15} />} label={t('layers.up')} isDisabled={selected.locked || layers.at(-1)?.id === selected.id} onPress={() => move(selected.id, 1)} />
        <IconButton icon={<ArrowDown size={15} />} label={t('layers.down')} isDisabled={selected.locked || layers[0]?.id === selected.id} onPress={() => move(selected.id, -1)} />
        <IconButton icon={<Copy size={15} />} label={t('layers.copy')} isDisabled={layers.length >= 64} onPress={() => { const copy = { ...selected, id: crypto.randomUUID(), locked: false, x: selected.x + .02, y: selected.y + .02 }; apply([...layers, copy]); onSelect(copy.id); }} />
        <IconButton icon={<Trash2 size={15} />} label={t('layers.delete')} isDisabled={selected.locked} onPress={() => { apply(layers.filter(l => l.id !== selected.id)); onSelect(null); }} />
      </div>
      <fieldset disabled={selected.locked} className="layer-fields">
        <label className="layer-field">{t('layers.name')}<Input aria-label={t('layers.name')} value={selected.name} maxLength={160} onChange={e => patch({ name: e.target.value })} onBlur={() => onCommit(t('layers.edit'))} /></label>
        {selected.kind === 'frame' && (
          <>
            <FrameStylePicker
              value={selected.frameStyle ?? 'simple'}
              stroke={selected.stroke}
              fill={selected.fill}
              isDisabled={selected.locked}
              onSelect={(frameStyle, palette) => patch({ frameStyle, ...palette, frameConfig: undefined }, true)}
              onResetPalette={(palette) => patch(palette, true)}
            />
            <FrameCustomizer
              layer={selected}
              photo={photo}
              isDisabled={selected.locked}
              onChangeConfig={(frameConfig, commit) => patch({ frameConfig }, commit)}
              onCommit={() => onCommit(t('layers.edit'))}
            />
          </>
        )}
        {['text', 'bubble', 'burst'].includes(selected.kind) && <>
          <label className="layer-field">{t('layers.content')}<TextArea aria-label={t('layers.content')} value={selected.text} maxLength={4000} rows={3} onChange={e => patch({ text: e.target.value })} onBlur={() => onCommit(t('layers.edit'))} /></label>
          <div className="layer-font-heading"><span>{t('layers.font')}</span><Button size="sm" variant="ghost" onPress={() => void loadFonts()}>{t('layers.loadFonts')}</Button></div>
          <Input aria-label={t('layers.searchFonts')} placeholder={t('layers.searchFonts')} value={fontQuery} onChange={e => setFontQuery(e.target.value)} />
          <SelectField ariaLabel={t('layers.font')} value={selected.fontFamily} options={fontOptions} isDisabled={selected.locked} onChange={async v => {
            const id = selected.id;
            try {
              await document.fonts.load(`16px ${cssFontFamily(v)}`);
              if (!mountedRef.current) return;
              apply(latest.current.map(l => l.id === id && !l.locked ? { ...l, fontFamily: v } : l));
            } catch { if (mountedRef.current) setError(t('layers.fontUnavailable')); }
          }} />
          {slider('fontSize', t('layers.fontSize'), .2, 30, 1, .1)}
          <Segmented ariaLabel={t('layers.direction')} value={selected.vertical ? 'vertical' : 'horizontal'} isDisabled={selected.locked} options={[{ id: 'horizontal', label: t('layers.horizontal') }, { id: 'vertical', label: t('layers.vertical') }]} onChange={v => patch({ vertical: v === 'vertical' }, true)} />
          {!selected.vertical && <Segmented ariaLabel={t('layers.align')} value={selected.align} isDisabled={selected.locked} options={(['left', 'center', 'right'] as const).map(id => ({ id, label: t(`layers.${id}`) }))} onChange={align => patch({ align }, true)} />}
          <Button size="sm" variant={selected.bold ? 'secondary' : 'ghost'} isDisabled={selected.locked} aria-pressed={selected.bold} onPress={() => patch({ bold: !selected.bold }, true)}>{t('layers.bold')}</Button>
          <p className="layer-caption">{t('layers.textHint')}</p>
        </>}
        <div className="layer-colors">
          {(selected.kind === 'image' ? [] : selected.kind === 'frame' ? ['stroke', 'fill'] : selected.kind === 'anger' ? ['stroke'] : selected.kind === 'text' ? ['color'] : ['color', 'fill', 'stroke']).map(key => (
            <LayerColorPicker
              key={key}
              label={t(`layers.${key}` as 'layers.color')}
              value={selected[key as 'color' | 'fill' | 'stroke']}
              isDisabled={selected.locked}
              onChange={hex => patch({ [key]: hex })}
              onCommit={() => onCommit(t('layers.edit'))}
            />
          ))}
        </div>
        {slider('opacity', t('layers.opacity'), 0, 100)}
        {slider('x', t('layers.x'), -100, 200, 100, .1)}
        {slider('y', t('layers.y'), -100, 200, 100, .1)}
        {slider('w', t('layers.width'), 1, 200, 100, .1)}
        {slider('h', t('layers.height'), 1, 200, 100, .1)}
        {slider('rotation', t('layers.rotation'), -180, 180)}
        {!['image', 'text'].includes(selected.kind) && slider('strokeWidth', t('layers.lineWidth'), 0, 10, 1, .1)}
        <SelectField label={t('layers.behind')} ariaLabel={t('layers.behind')} value={selected.behindMaskId ?? ''}
          options={[{ id: '', label: t('layers.above') }, ...masks.filter(m => m.enabled).map(m => ({ id: m.id, label: m.name })),
            ...(selected.behindMaskId && !masks.some(m => m.enabled && m.id === selected.behindMaskId) ? [{ id: selected.behindMaskId, label: t('layers.missingMask') }] : [])]}
          onChange={id => patch({ behindMaskId: id || null }, true)} />
        <p className="layer-caption">{t('layers.maskHint')}</p>
      </fieldset>
    </div>}
  </div>;
}
