import React, { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@heroui/react';
import { Download, ImagePlus, UserRound, X } from 'lucide-react';
import type { PhotoItem } from '../types/editor';
import { useT } from '../i18n';
import { Segmented } from './ui';
import { loadImageElement } from '../engine/imageLoader';
import { rps } from '../workspace/bridge';
import { DEFAULT_CARD, cardCropRect, cropCardImage, loadPersonalCard, renderPersonalCard, savePersonalCard, type PersonalCard } from '../cards/personalCard';
import '../styles/personal-card.css';

export function PersonalCardModal({ open, onClose, photos }: { open: boolean; onClose: () => void; photos: PhotoItem[] }) {
  const t = useT();
  const [card, setCard] = useState<PersonalCard>(DEFAULT_CARD);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState<'banner' | 'avatar' | null>(null);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 0.5, y: 0.5 });
  const preview = useRef<HTMLCanvasElement>(null);
  const crop = useRef<HTMLCanvasElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const loadId = useRef(0);
  const saveQueue = useRef(Promise.resolve());
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const ratio = slot === 'banner' ? 3 : 1;
  useEffect(() => {
    let canceled = false;
    loadPersonalCard().then(value => { if (!canceled) { setCard(value); setReady(true); } })
      .catch(() => { if (!canceled) { setReady(true); setError(t('card.storageError')); } });
    return () => { canceled = true; };
  }, []);
  useEffect(() => {
    if (!ready) return;
    let current = true;
    setSaved(false);
    // Serialize writes so a slow image save cannot overwrite a newer text edit.
    saveQueue.current = saveQueue.current.catch(() => {}).then(() => savePersonalCard(card));
    saveQueue.current.then(() => { if (current) setSaved(true); }).catch(() => { if (current) setError(t('card.storageError')); });
    return () => { current = false; };
  }, [card, ready]);
  useEffect(() => {
    if (!open || !ready) return;
    let current = true;
    renderPersonalCard(card).then(canvas => {
      if (!current || !preview.current) return;
      preview.current.width = canvas.width; preview.current.height = canvas.height;
      preview.current.getContext('2d')!.drawImage(canvas, 0, 0);
    }).catch(() => { if (current) setError(t('card.imageError')); });
    return () => { current = false; };
  }, [card, open, ready, slot]);
  useEffect(() => {
    if (!source || !crop.current) return;
    const canvas = crop.current;
    canvas.width = 900; canvas.height = 900 / ratio;
    const r = cardCropRect(source.naturalWidth, source.naturalHeight, ratio, zoom, position.x, position.y);
    canvas.getContext('2d')!.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
  }, [source, ratio, zoom, position]);
  useEffect(() => {
    if (!open) { loadId.current++; setSlot(null); setSource(null); setLoading(false); }
  }, [open]);
  const change = <K extends keyof PersonalCard>(key: K, value: PersonalCard[K]) => setCard(old => ({ ...old, [key]: value }));
  const selectImage = async (url: string) => {
    const id = ++loadId.current;
    setLoading(true); setError('');
    try {
      const img = await loadImageElement(url);
      if (id !== loadId.current) return;
      setSource(img); setZoom(1); setPosition({ x: 0.5, y: 0.5 });
    } catch { if (id === loadId.current) setError(t('card.imageError')); }
    finally { if (id === loadId.current) setLoading(false); }
  };
  const endCrop = () => { loadId.current++; setSlot(null); setSource(null); setLoading(false); };
  const close = () => { if (!busy) { endCrop(); onClose(); } };
  const exportCard = async () => {
    setBusy(true); setError('');
    try {
      const canvas = await renderPersonalCard(card);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG')), 'image/png'));
      const name = `${card.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'profile'}-card.png`;
      if (rps) {
        await rps.writeExport({ name, data: await blob.arrayBuffer(), location: 'ask', customDir: '', useSubfolder: false, subfolder: '', conflict: 'rename', reveal: false });
      } else {
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
    } catch { setError(t('card.exportError')); }
    finally { setBusy(false); }
  };
  const fields: (keyof PersonalCard)[] = ['name', 'handle', 'bio', 'badge', 'heading', 'about', 'link', 'details', 'stats', 'note', card.template === 'vrc' ? 'status' : 'action'];
  return <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={v => { if (!v) close(); }}>
    <Modal.Container size="full" scroll="inside">
      <Modal.Dialog className="rps-modal personal-card-modal">
        <Modal.Header className="personal-card-header">
          <div><Modal.Heading>{t('card.title')}</Modal.Heading><p>{t('card.subtitle')}</p></div>
          <Button isIconOnly variant="ghost" aria-label={t('common.close')} onPress={close} isDisabled={busy}><X size={20} /></Button>
        </Modal.Header>
        <Modal.Body className="personal-card-body">
          {error && <div className="personal-card-error" role="alert">{error}</div>}
          {slot ? <div className="card-picker">
            <div className="card-picker-heading"><h3>{slot === 'banner' ? t('card.banner') : `${t('card.avatar')} · 1:1`}</h3><Button variant="ghost" onPress={endCrop}>{t('common.back')}</Button></div>
            <p>{t('card.cropHint')}</p>
            {source && <div className="card-crop-editor">
              <canvas ref={crop} className={`card-crop ${slot}`} aria-label={t('card.cropHint')}
                onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: position.x, py: position.y }; }}
                onPointerMove={e => {
                  if (!drag.current) return;
                  const rect = cardCropRect(source.naturalWidth, source.naturalHeight, ratio, zoom, 0.5, 0.5);
                  const scale = rect.w / e.currentTarget.getBoundingClientRect().width;
                  setPosition({ x: Math.max(0, Math.min(1, drag.current.px - (e.clientX - drag.current.x) * scale / Math.max(1, source.naturalWidth - rect.w))), y: Math.max(0, Math.min(1, drag.current.py - (e.clientY - drag.current.y) * scale / Math.max(1, source.naturalHeight - rect.h))) });
                }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }} />
              <div className="card-crop-controls">
                <label>{t('card.zoom')}<input type="range" min="1" max="4" step="0.01" value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
                <label>{t('card.horizontal')}<input type="range" min="0" max="1" step="0.01" value={position.x} onChange={e => setPosition(p => ({ ...p, x: Number(e.target.value) }))} /></label>
                <label>{t('card.vertical')}<input type="range" min="0" max="1" step="0.01" value={position.y} onChange={e => setPosition(p => ({ ...p, y: Number(e.target.value) }))} /></label>
                <Button variant="primary" isDisabled={loading} onPress={() => {
                  try { change(slot, cropCardImage(source, ratio, zoom, position.x, position.y)); endCrop(); }
                  catch { setError(t('card.imageError')); }
                }}>{t('card.useCrop')}</Button>
              </div>
            </div>}
            <div className="card-picker-heading"><h3>{t('card.library')}</h3><Button variant="secondary" onPress={() => upload.current?.click()}><ImagePlus size={16} />{t('card.upload')}</Button></div>
            <input ref={upload} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={async e => {
              const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
              const url = URL.createObjectURL(file); try { await selectImage(url); } finally { URL.revokeObjectURL(url); }
            }} />
            {loading && <p role="status">{t('card.loading')}</p>}
            {!photos.length && <p>{t('card.empty')}</p>}
            <div className="card-photo-grid">{photos.map(photo => <button type="button" key={photo.id} onClick={() => selectImage(photo.url)} title={photo.name} aria-label={photo.name}>
              <img loading="lazy" src={photo.thumbUrl || photo.url} alt="" /><span>{photo.name}</span>
            </button>)}</div>
          </div> : <div className="personal-card-layout">
            <div className="personal-card-preview"><canvas ref={preview} aria-label={t('card.preview')} /><span>{t('card.outputHint')}</span></div>
            <aside className="personal-card-inspector" aria-label={t('card.title')}>
              <Segmented value={card.template} onChange={v => change('template', v)} ariaLabel={t('card.template')} options={[{ id: 'vrc', label: 'VRChat' }, { id: 'x', label: 'X' }]} />
              <div className="card-image-slots">{(['banner', 'avatar'] as const).map(key => <div key={key}>
                <button type="button" onClick={() => { setSlot(key); setSource(null); }} disabled={!ready}>
                  {card[key] ? <img src={card[key]} alt="" /> : key === 'avatar' ? <UserRound size={25} /> : <ImagePlus size={25} />}
                  <span>{t(key === 'banner' ? 'card.banner' : 'card.avatar')}</span>
                </button>
                {card[key] && <Button size="sm" variant="ghost" onPress={() => change(key, '')}>{t('card.remove')}</Button>}
              </div>)}</div>
              <label className="card-field">{t('card.accent')}<input type="color" value={card.accent} onChange={e => change('accent', e.target.value)} disabled={!ready} /></label>
              {fields.map(key => <label className="card-field" key={key}>{t(`card.field.${key}` as Parameters<typeof t>[0])}
                {['bio', 'note', 'details', 'stats'].includes(key)
                  ? <textarea rows={key === 'bio' ? 4 : 2} maxLength={key === 'bio' ? 1500 : 300} value={card[key]} disabled={!ready} onChange={e => change(key, e.target.value)} />
                  : <input maxLength={120} value={card[key]} disabled={!ready} onChange={e => change(key, e.target.value)} />}
              </label>)}
            </aside>
          </div>}
        </Modal.Body>
        <Modal.Footer className="personal-card-footer"><span role="status">{saved ? t('card.saved') : t('card.saving')}</span><Button variant="primary" isDisabled={!ready || busy || !!slot} onPress={exportCard}><Download size={16} />{busy ? t('card.exporting') : t('card.export')}</Button></Modal.Footer>
      </Modal.Dialog>
    </Modal.Container>
  </Modal.Backdrop>;
}
