import { useEffect, useState } from 'react';
import { Button, Modal, toast } from '@heroui/react';
import { Download, Loader2 } from 'lucide-react';
import type { PhotoItem } from '../../types/editor';
import type { ComicProject } from '../../comic/types';
import { comicExportSize, exportComicPng, loadComicImages } from '../../comic/render';
import { rps } from '../../workspace/bridge';
import { useT } from '../../i18n';
import { Segmented } from '../ui';

function stamp(date = new Date()): string {
  const part = (value: number) => String(value).padStart(2, '0');
  return `comic-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}`;
}

function fileName(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 80);
  const base = cleaned || stamp();
  return /\.png$/i.test(base) ? base : `${base}.png`;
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
      const { images } = await loadComicImages(project, photos);
      const blob = await exportComicPng(project, images, Number(scale));
      const filename = fileName(name);
      if (rps) {
        const result = await rps.writeExport({ name: filename, data: await blob.arrayBuffer(), location: 'ask', customDir: '', useSubfolder: false, subfolder: '', conflict: 'rename', reveal: false });
        if (result.status === 'canceled') return;
      } else {
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = filename; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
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
