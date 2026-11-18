import { useEffect, useState } from 'react';
import { Button, Modal, toast } from '@heroui/react';
import { Download, Loader2 } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { ComicProject } from '../../comic/types';
import { comicExportSize, exportComicPng, loadComicImages, withComicImageSizes } from '../../comic/render';
import { comicFileName, writeComicPng } from '../../comic/export';
import { useT } from '../../i18n';
import { Segmented } from '../ui';

function stamp(date = new Date()): string {
  const part = (value: number) => String(value).padStart(2, '0');
  return `comic-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}`;
}

export function ComicExportDialog({ open, project, photos, onClose }: { open: boolean; project: ComicProject; photos: PhotoItem[]; onClose: () => void }) {
  const t = useT();
  const [scale, setScale] = useState<'1' | '2'>('2');
  const [name, setName] = useState(stamp);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setScale('2'); setName(stamp()); setBusy(false); } }, [open]);
  const size = comicExportSize(project, Number(scale));
  const exportPng = async () => {
    setBusy(true);
    try {
      const { images, sizes } = await loadComicImages(project, photos);
      const blob = await exportComicPng(withComicImageSizes(project, sizes), images, Number(scale));
      const result = await writeComicPng(blob, comicFileName(name));
      if (result.status === 'canceled') return;
      toast(t('comic.exportDone'), { timeout: 2800 });
      onClose();
    } catch { toast(t('comic.exportError'), { timeout: 3200 }); }
    finally { setBusy(false); }
  };
  return <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <Modal.Container size="sm"><Modal.Dialog className="rps-modal comic-export-dialog">
      <Modal.CloseTrigger isDisabled={busy} />
      <Modal.Header><Modal.Heading>{t('comic.exportTitle')}</Modal.Heading></Modal.Header>
      <Modal.Body>
        <Segmented value={scale} onChange={setScale} ariaLabel={t('comic.exportScale')} options={[{ id: '1', label: '1×' }, { id: '2', label: '2×' }]} />
        <p className="comic-export-size">{t('comic.exportPixels', { w: size.width, h: size.height })}</p>
        <label className="comic-field-label">{t('comic.exportName')}
          <input className="comic-field" value={name} aria-label={t('comic.exportName')} onChange={event => setName(event.target.value)} />
        </label>
      </Modal.Body>
      <Modal.Footer className="comic-dialog-actions">
        <Button variant="primary" isDisabled={busy} onPress={() => { void exportPng(); }}>{busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}{busy ? t('comic.exporting') : t('comic.export')}</Button>
      </Modal.Footer>
    </Modal.Dialog></Modal.Container>
  </Modal.Backdrop>;
}
