import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, toast } from '@heroui/react';
import { ImagePlus, RotateCcw, RotateCw, Upload, UserRound } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import { useT } from '../../i18n';
import { LibraryPhotoPickerModal } from '../LibraryPhotoPickerModal';
import { Segmented } from '../ui';
import { loadImageElement, loadPhotoSource } from '../../engine/imageLoader';
import { vrcpa } from '../../platform/bridge';
import { DEFAULT_CARD, cardCropTransform, cropCardImage, drawCardCrop, loadPersonalCard, panCardCropPosition, renderPersonalCard, savePersonalCard, type PersonalCard } from '../../cards/personalCard';
import '../../styles/personal-card.css';
import { guideAnchor } from '../../guide/anchors';

/** Embedded personal-card editor. Leaving the panel ends an in-progress pick/crop. */
export function PersonalCardPanel({ photos, active = true }: { photos: PhotoItem[]; active?: boolean }) {
  const t = useT();
  const [card, setCard] = useState<PersonalCard>(DEFAULT_CARD);
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saving');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState<'banner' | 'avatar' | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTitleSlot, setPickerTitleSlot] = useState<'banner' | 'avatar'>('banner');
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 0.5, y: 0.5 });
  const [quarterTurns, setQuarterTurns] = useState<0 | 90 | 180 | 270>(0);
  const [fineRotation, setFineRotation] = useState(0);
  const preview = useRef<HTMLCanvasElement>(null);
  const crop = useRef<HTMLCanvasElement>(null);
  const loadId = useRef(0);
  const sourceObjectUrl = useRef<string | null>(null);
  const saveQueue = useRef(Promise.resolve());
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const ratio = slot === 'banner' ? 3 : 1;
  const cropping = Boolean(slot && source);
  const rotation = quarterTurns + fineRotation;
  const displayAngle = (() => {
    let a = ((rotation % 360) + 360) % 360;
    if (a > 180) a -= 360;
    const rounded = Math.round(a * 10) / 10;
    return rounded === 0 ? 0 : rounded;
  })();

  const revokeSourceObjectUrl = useCallback(() => {
    if (sourceObjectUrl.current) {
      URL.revokeObjectURL(sourceObjectUrl.current);
      sourceObjectUrl.current = null;
    }
  }, []);

  const endCrop = useCallback(() => {
    loadId.current++;
    revokeSourceObjectUrl();
    setSlot(null);
    setPickerOpen(false);
    setPickerError(null);
    setSelectedPhotoId(null);
    setSource(null);
    setLoading(false);
    setQuarterTurns(0);
    setFineRotation(0);
    drag.current = null;
  }, [revokeSourceObjectUrl]);

  useEffect(() => revokeSourceObjectUrl, [revokeSourceObjectUrl]);
  useEffect(() => {
    let canceled = false;
    loadPersonalCard().then(value => { if (!canceled) { setCard(value); setLoadFailed(false); setReady(true); } })
      .catch(() => { if (!canceled) { setLoadFailed(true); setSaveState('error'); setError(t('card.storageError')); } });
    return () => { canceled = true; };
  }, []);
  useEffect(() => {
    if (!ready || loadFailed) return;
    let current = true;
    setSaveState('saving');
    // Serialize writes so a slow image save cannot overwrite a newer text edit.
    saveQueue.current = saveQueue.current.catch(() => {}).then(() => savePersonalCard(card));
    saveQueue.current
      .then(() => { if (current) setSaveState('saved'); })
      .catch(() => {
        if (current) {
          setSaveState('error');
          setError(t('card.storageError'));
        }
      });
    return () => { current = false; };
  }, [card, ready, loadFailed]);
  useEffect(() => {
    if (!active || (!ready && !loadFailed) || cropping) return;
    let current = true;
    renderPersonalCard(card).then(canvas => {
      if (!current || !preview.current) return;
      preview.current.width = canvas.width; preview.current.height = canvas.height;
      preview.current.getContext('2d')!.drawImage(canvas, 0, 0);
    }).catch(() => { if (current) setError(t('card.imageError')); });
    return () => { current = false; };
  }, [card, active, ready, loadFailed, cropping]);
  useEffect(() => {
    if (!source || !crop.current) return;
    const canvas = crop.current;
    canvas.width = 900; canvas.height = 900 / ratio;
    drawCardCrop(canvas.getContext('2d')!, source, canvas.width, canvas.height, ratio, zoom, position.x, position.y, rotation);
  }, [source, ratio, zoom, position, rotation]);
  useEffect(() => {
    if (!active) endCrop();
  }, [active, endCrop]);
  const change = <K extends keyof PersonalCard>(key: K, value: PersonalCard[K]) => {
    if (loadFailed) { setLoadFailed(false); setReady(true); }
    setCard(old => ({ ...old, [key]: value }));
  };
  const loadSource = async (loader: () => Promise<HTMLImageElement>, opts?: { objectUrl?: string; photoId?: string | null }) => {
    const id = ++loadId.current;
    setLoading(true); setPickerError(null); setError('');
    try {
      const img = await loader();
      if (id !== loadId.current) {
        if (opts?.objectUrl) URL.revokeObjectURL(opts.objectUrl);
        return;
      }
      revokeSourceObjectUrl();
      sourceObjectUrl.current = opts?.objectUrl ?? null;
      setSelectedPhotoId(opts?.photoId ?? null);
      setSource(img); setZoom(1); setPosition({ x: 0.5, y: 0.5 }); setQuarterTurns(0); setFineRotation(0);
      setPickerOpen(false);
    } catch {
      if (opts?.objectUrl) URL.revokeObjectURL(opts.objectUrl);
      if (id === loadId.current) setPickerError(t('card.imageError'));
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  };
  const selectPhoto = (photo: PhotoItem) => loadSource(() => loadPhotoSource(photo.url, photo.name), { photoId: photo.id });
  const selectFile = (file: File) => {
    const url = URL.createObjectURL(file);
    return loadSource(() => loadImageElement(url), { objectUrl: url, photoId: null });
  };
  const openSlotPicker = (key: 'banner' | 'avatar') => {
    setSlot(key);
    setPickerTitleSlot(key);
    setSelectedPhotoId(null);
    setSource(null);
    revokeSourceObjectUrl();
    setPickerError(null);
    setPickerOpen(true);
  };
  const closePicker = () => {
    if (loading) return;
    setPickerOpen(false);
    setPickerError(null);
    if (!source) setSlot(null);
  };
  const exportCard = async () => {
    setBusy(true); setError('');
    try {
      const canvas = await renderPersonalCard(card);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG')), 'image/png'));
      const name = `${card.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'profile'}-card.png`;
      if (vrcpa) {
        const res = await vrcpa.writeExport({ name, data: await blob.arrayBuffer(), location: 'ask', customDir: '', useSubfolder: false, subfolder: '', conflict: 'rename', reveal: false });
        if (res.status === 'written') toast(t('card.exported'), { timeout: 2800 });
      } else {
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
        toast(t('card.exported'), { timeout: 2800 });
      }
    } catch { setError(t('card.exportError')); }
    finally { setBusy(false); }
  };
  const fields: (keyof PersonalCard)[] = ['name', 'handle', 'bio', 'badge', 'heading', 'about', 'link', 'details', 'stats', 'note', card.template === 'vrc' ? 'status' : 'action'];
  return <section className="personal-card-panel" aria-label={t('card.title')}>
    <header className="personal-card-bar">
      <div className="personal-card-titles">
        <h2>{t('card.title')}</h2>
        <p title={t('card.subtitle')}>{t('card.subtitle')}</p>
      </div>
      <div className="personal-card-bar-actions">
        <span role="status">{saveState === 'saved' ? t('card.saved') : saveState === 'error' ? t('card.saveFailed') : t('card.saving')}</span>
        <Button {...guideAnchor('card-export')} variant="primary" size="sm" isDisabled={!ready || busy || !!slot} onPress={exportCard}><Upload size={16} />{busy ? t('card.exporting') : t('card.export')}</Button>
      </div>
    </header>
    <div className="personal-card-body">
      {error && <div className="personal-card-error" role="alert">{error}</div>}
      {cropping && slot && source ? <div className="card-picker">
        <div className="card-picker-heading">
          <h3>{slot === 'banner' ? t('card.banner') : `${t('card.avatar')} · 1:1`}</h3>
          <div className="card-picker-heading-actions">
            <Button variant="secondary" size="sm" onPress={() => { setPickerError(null); setPickerOpen(true); }}>
              <ImagePlus size={16} />{t('border.changePhoto')}
            </Button>
            <Button variant="ghost" size="sm" onPress={endCrop}>{t('common.back')}</Button>
          </div>
        </div>
        <p>{t('card.cropHint')}</p>
        <div className="card-crop-editor">
          <canvas ref={crop} className={`card-crop ${slot}`} aria-label={t('card.cropHint')}
            onPointerDown={e => {
              e.currentTarget.setPointerCapture(e.pointerId);
              const ct = cardCropTransform(source.naturalWidth, source.naturalHeight, ratio, zoom, position.x, position.y, rotation);
              drag.current = { x: e.clientX, y: e.clientY, cx: ct.cx, cy: ct.cy };
            }}
            onPointerMove={e => {
              if (!drag.current) return;
              const ct = cardCropTransform(source.naturalWidth, source.naturalHeight, ratio, zoom, position.x, position.y, rotation);
              const scale = ct.w / Math.max(1, e.currentTarget.getBoundingClientRect().width);
              setPosition(panCardCropPosition(
                source.naturalWidth,
                source.naturalHeight,
                ratio,
                zoom,
                rotation,
                drag.current.cx,
                drag.current.cy,
                -(e.clientX - drag.current.x) * scale,
                -(e.clientY - drag.current.y) * scale,
              ));
            }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }} />
          <div className="card-crop-controls">
            <label>{t('card.zoom')}<input type="range" min="1" max="4" step="0.01" value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
            <div className="card-crop-rotate">
              <div className="card-crop-rotate-head">
                <span>{t('card.rotate')}</span>
                <span className="card-crop-rotate-meta">
                  <span>{displayAngle}°</span>
                  <Button size="sm" variant="ghost" className="card-crop-rotate-reset" isDisabled={quarterTurns === 0 && fineRotation === 0} onPress={() => { setQuarterTurns(0); setFineRotation(0); }}>
                    {t('common.reset')}
                  </Button>
                </span>
              </div>
              <div className="card-crop-rotate-actions">
                <Button size="sm" variant="secondary" onPress={() => setQuarterTurns(q => ((((q - 90) % 360) + 360) % 360) as 0 | 90 | 180 | 270)}>
                  <RotateCcw size={14} />{t('crop.rotL')}
                </Button>
                <Button size="sm" variant="secondary" onPress={() => setQuarterTurns(q => ((q + 90) % 360) as 0 | 90 | 180 | 270)}>
                  <RotateCw size={14} />{t('crop.rotR')}
                </Button>
              </div>
              <input
                type="range"
                min="-45"
                max="45"
                step="0.5"
                value={fineRotation}
                aria-label={t('card.rotateFine')}
                onChange={e => setFineRotation(Number(e.target.value))}
                onDoubleClick={() => setFineRotation(0)}
              />
            </div>
            <label>{t('card.horizontal')}<input type="range" min="0" max="1" step="0.01" value={position.x} onChange={e => setPosition(p => ({ ...p, x: Number(e.target.value) }))} /></label>
            <label>{t('card.vertical')}<input type="range" min="0" max="1" step="0.01" value={position.y} onChange={e => setPosition(p => ({ ...p, y: Number(e.target.value) }))} /></label>
            <Button variant="primary" isDisabled={loading} onPress={() => {
              try { change(slot, cropCardImage(source, ratio, zoom, position.x, position.y, rotation)); endCrop(); }
              catch { setError(t('card.imageError')); }
            }}>{t('card.useCrop')}</Button>
          </div>
        </div>
      </div> : <div className="personal-card-layout">
        <div className="personal-card-preview" {...guideAnchor('card-preview')}><canvas ref={preview} aria-label={t('card.preview')} /><span>{t('card.outputHint')}</span></div>
        <aside className="personal-card-inspector" aria-label={t('card.title')}>
          <Segmented guideId="card-template" value={card.template} onChange={v => change('template', v)} ariaLabel={t('card.template')} options={[{ id: 'vrc', label: 'VRChat' }, { id: 'x', label: 'X' }]} />
          <div className="card-image-slots" {...guideAnchor('card-images')}>{(['banner', 'avatar'] as const).map(key => <div key={key}>
            <button type="button" onClick={() => openSlotPicker(key)} disabled={!ready}>
              {card[key] ? <img src={card[key]} alt="" /> : key === 'avatar' ? <UserRound size={25} /> : <ImagePlus size={25} />}
              <span>{t(key === 'banner' ? 'card.banner' : 'card.avatar')}</span>
            </button>
            {card[key] && <Button size="sm" variant="ghost" onPress={() => change(key, '')}>{t('card.remove')}</Button>}
          </div>)}</div>
          <div style={{ display: 'contents' }} {...guideAnchor('card-fields')}>
            <label className="card-field">{t('card.accent')}<input type="color" value={card.accent} onChange={e => change('accent', e.target.value)} disabled={!ready} /></label>
            {fields.map(key => <label className="card-field" key={key}>{t(`card.field.${key}` as Parameters<typeof t>[0])}
              {['bio', 'note', 'details', 'stats'].includes(key)
                ? <textarea rows={key === 'bio' ? 4 : 2} maxLength={key === 'bio' ? 1500 : 300} value={card[key]} disabled={!ready} onChange={e => change(key, e.target.value)} />
                : <input maxLength={120} value={card[key]} disabled={!ready} onChange={e => change(key, e.target.value)} />}
            </label>)}
          </div>
        </aside>
      </div>}
    </div>
    <LibraryPhotoPickerModal
      open={pickerOpen}
      photos={photos}
      title={pickerTitleSlot === 'banner' ? t('card.banner') : `${t('card.avatar')} · 1:1`}
      currentId={selectedPhotoId}
      loading={loading}
      error={pickerError}
      onSelectPhoto={photo => { void selectPhoto(photo); }}
      onUploadFile={file => { void selectFile(file); }}
      onClose={closePicker}
    />
  </section>;
}
