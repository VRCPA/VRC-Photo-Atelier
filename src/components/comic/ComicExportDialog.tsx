import { useEffect, useState } from 'react';
import { Button, Input, Label, Modal, NumberField, TextField, toast } from '@heroui/react';
import { Loader2, Upload } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { ComicProject } from '../../comic/types';
import { COMIC_MAX_EXPORT_SIDE, comicExportSize, exportComicImage, loadComicImages, withComicImageSizes, type ComicImageFormat } from '../../comic/render';
import { comicFileName, writeComicImage } from '../../comic/export';
import { useT } from '../../i18n';
import { Segmented, SelectField } from '../ui';
import { ComicNumberSlider } from './ComicNumberSlider';

export function ComicExportDialog({ open, project, photos, onClose }: { open: boolean; project: ComicProject; photos: PhotoItem[]; onClose: () => void }) {
  const t = useT();
  const pageLong = Math.max(project.page.width, project.page.height);
  const [preset, setPreset] = useState<'1' | '2' | 'custom'>('2');
  const [longEdge, setLongEdge] = useState(2 * pageLong);
  const [format, setFormat] = useState<ComicImageFormat>('png');
  const [quality, setQuality] = useState(92);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const size = comicExportSize(project, 2);
    setPreset('2'); setLongEdge(Math.max(size.width, size.height)); setFormat('png'); setQuality(92);
    setName(project.name || comicFileName().slice(0, -4));
  }, [open]);
  const maxSize = comicExportSize(project, COMIC_MAX_EXPORT_SIDE / pageLong);
  const maxLongEdge = Math.max(maxSize.width, maxSize.height);
  const size = comicExportSize(project, preset === 'custom' ? Math.min(longEdge, maxLongEdge) / pageLong : Number(preset));
  const runExport = async () => {
    setBusy(true);
    try {
      const { images, sizes } = await loadComicImages(project, photos);
      const blob = await exportComicImage(withComicImageSizes(project, sizes), images, size.scale, format, quality);
      const result = await writeComicImage(blob, name, format);
      if (result.status === 'canceled') return;
      toast(t('comic.exportDone'), { timeout: 2800 });
      onClose();
    } catch { toast(t('comic.exportError'), { timeout: 3200 }); }
    finally { setBusy(false); }
  };
  return <Modal.Backdrop variant="blur" isOpen={open} isDismissable={!busy} isKeyboardDismissDisabled={busy} onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal comic-export-dialog">
      <Modal.CloseTrigger isDisabled={busy} />
      <Modal.Header><Modal.Heading>{t('comic.exportTitle')}</Modal.Heading></Modal.Header>
      <Modal.Body>
        <Segmented value={preset} onChange={setPreset} isDisabled={busy} ariaLabel={t('comic.exportScale')} options={[
          { id: '1', label: '1×' }, { id: '2', label: '2×' }, { id: 'custom', label: t('comic.exportCustom') },
        ]} />
        {preset === 'custom' && <NumberField className="comic-number-field comic-export-long-edge" value={Math.min(longEdge, maxLongEdge)}
          minValue={1} maxValue={maxLongEdge} step={1} isDisabled={busy} formatOptions={{ maximumFractionDigits: 0 }}
          onChange={value => { if (Number.isFinite(value)) setLongEdge(value); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLInputElement).blur(); } }}>
          <Label>{t('export.resizeLong')}</Label>
          <NumberField.Group><NumberField.Input /><span className="comic-number-unit" aria-hidden>px</span></NumberField.Group>
        </NumberField>}
        <p className="comic-export-size">{t('comic.exportPixels', { w: size.width, h: size.height })}</p>
        <SelectField label={t('export.format')} value={format} onChange={setFormat} isDisabled={busy} options={[
          { id: 'png', label: 'PNG' }, { id: 'jpeg', label: 'JPEG' }, { id: 'webp', label: 'WebP' },
        ]} />
        {format === 'png'
          ? <p className="comic-export-size">{t('comic.exportLossless')}</p>
          : <div inert={busy ? true : undefined}><ComicNumberSlider label={t('export.quality')} min={1} max={100} unit="%" value={quality} onChange={v => { if (!busy) setQuality(v); }} onCommit={() => {}} /></div>}
        <TextField className="vrcpa-field" value={name} onChange={setName} isDisabled={busy}>
          <Label>{t('comic.exportName')}</Label><Input />
        </TextField>
      </Modal.Body>
      <Modal.Footer className="comic-dialog-actions">
        <Button variant="secondary" isDisabled={busy} onPress={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" isDisabled={busy} onPress={() => { void runExport(); }}>{busy ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}{busy ? t('comic.exporting') : t('comic.export')}</Button>
      </Modal.Footer>
    </Modal.Dialog></Modal.Container>
  </Modal.Backdrop>;
}
