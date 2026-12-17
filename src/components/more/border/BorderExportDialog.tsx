import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Input,
  Label,
  Modal,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  toast,
  type Key,
} from '@heroui/react';
import { Loader2, Upload } from 'lucide-react';
import { cleanFilePart } from '../../../export/exportUtils';
import { useT } from '../../../i18n';
import { NumberSlider, SelectField } from '../../ui';

export interface BorderExportOptions {
  size: 'original' | '4096' | '2048' | '1080';
  format: 'png' | 'jpeg' | 'webp';
  quality: number;
  name: string;
}

export interface BorderExportProgress {
  done: number;
  total: number;
  currentName?: string;
}

export interface BorderExportDialogProps {
  open: boolean;
  naturalSize: { w: number; h: number } | null;
  defaultName: string;
  onExport: (opts: BorderExportOptions) => Promise<'done' | 'canceled'>;
  onClose: () => void;
  batchCount?: number;
  progress?: BorderExportProgress | null;
  failedNames?: readonly string[];
  onRetryFailed?: (opts: BorderExportOptions) => Promise<'done' | 'canceled'>;
  onCancelBatch?: () => void;
}

const SIZE_IDS: readonly BorderExportOptions['size'][] = ['original', '4096', '2048', '1080'];

export function BorderExportDialog({
  open,
  naturalSize,
  defaultName,
  onExport,
  onClose,
  batchCount,
  progress,
  failedNames,
  onRetryFailed,
  onCancelBatch,
}: BorderExportDialogProps) {
  const t = useT();
  const isBatch = (batchCount ?? 0) > 0;
  const [size, setSize] = useState<BorderExportOptions['size']>('original');
  const [format, setFormat] = useState<BorderExportOptions['format']>('png');
  const [quality, setQuality] = useState(92);
  const [name, setName] = useState(isBatch ? (defaultName || '_border') : defaultName);
  const [busy, setBusy] = useState(false);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      setSize('original');
      setFormat('png');
      setQuality(92);
      setName(isBatch ? (defaultName || '_border') : defaultName);
    }
  }, [open, defaultName, isBatch]);

  const maxNatural = naturalSize ? Math.max(naturalSize.w, naturalSize.h) : 0;
  const isSizeDisabled = (id: BorderExportOptions['size']): boolean =>
    !isBatch && id !== 'original' && (!naturalSize || maxNatural <= Number(id));

  useEffect(() => {
    if (!isBatch && size !== 'original' && (!naturalSize || maxNatural <= Number(size))) {
      setSize('original');
    }
  }, [isBatch, size, naturalSize, maxNatural]);

  const pixels = useMemo(() => {
    if (isBatch || !naturalSize) return '';
    if (size === 'original') return t('border.exportPixels', { w: naturalSize.w, h: naturalSize.h });
    const longEdge = Number(size);
    const scale = Math.min(1, longEdge / Math.max(naturalSize.w, naturalSize.h));
    const w = Math.max(1, Math.round(naturalSize.w * scale));
    const h = Math.max(1, Math.round(naturalSize.h * scale));
    return t('border.exportPixels', { w, h });
  }, [isBatch, naturalSize, size, t]);

  const cleanName = cleanFilePart(name).slice(0, 80);
  const canSubmit = isBatch ? true : Boolean(cleanName);

  const hasRetryFailed = Boolean(isBatch && !busy && failedNames && failedNames.length > 0 && onRetryFailed);

  const run = async (handler: (opts: BorderExportOptions) => Promise<'done' | 'canceled'> = onExport) => {
    if (busy || !canSubmit) return;
    setBusy(true);
    try {
      const result = await handler({ size, format, quality, name: cleanName });
      if (result === 'done') {
        if (!isBatch) toast(t('border.exportDone'), { timeout: 2800 });
        onClose();
      }
    } catch {
      toast(t('border.exportError'), { timeout: 3200 });
    } finally {
      setBusy(false);
    }
  };

  const progressPct = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.done / progress.total) * 100))
    : 0;

  return (
    <Modal.Backdrop
      variant="blur"
      isOpen={open}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={v => { if (!v && !busy) onClose(); }}
    >
      <Modal.Container size="sm" scroll="inside">
        <Modal.Dialog className="vrcpa-modal border-export-dialog">
          <Modal.CloseTrigger isDisabled={busy} />
          <Modal.Header>
            <Modal.Heading>
              {isBatch ? t('border.batch.exportTitle', { n: batchCount! }) : t('border.exportTitle')}
            </Modal.Heading>
          </Modal.Header>
          <Modal.Body className="border-export-body">
            <div className="border-export-row">
              <span className="border-export-label">{t('border.exportSize')}</span>
              <ToggleButtonGroup
                aria-label={t('border.exportSize')}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={new Set<Key>([size])}
                onSelectionChange={keys => {
                  const k = [...keys][0];
                  if (k !== undefined) {
                    const next = String(k) as BorderExportOptions['size'];
                    if (!isSizeDisabled(next)) setSize(next);
                  }
                }}
                size="sm"
                fullWidth
                isDisabled={busy}
                className="vrcpa-segmented"
              >
                {SIZE_IDS.map(id => (
                  <ToggleButton
                    key={id}
                    id={id}
                    isDisabled={busy || isSizeDisabled(id)}
                    className="vrcpa-segment"
                  >
                    {id === 'original' ? t('border.exportSize.original') : id}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              {pixels && <p className="border-export-pixels">{pixels}</p>}
            </div>
            <SelectField
              label={t('border.exportFormat')}
              value={format}
              onChange={setFormat}
              isDisabled={busy}
              options={[
                { id: 'png', label: 'PNG' },
                { id: 'jpeg', label: 'JPEG' },
                { id: 'webp', label: 'WebP' },
              ]}
            />
            {format === 'png' ? (
              <p className="border-export-pixels">{t('comic.exportLossless')}</p>
            ) : (
              <div inert={busy ? true : undefined}>
                <NumberSlider
                  label={t('border.exportQuality')}
                  min={1}
                  max={100}
                  unit="%"
                  value={quality}
                  onChange={v => { if (!busy) setQuality(v); }}
                  onCommit={() => {}}
                />
              </div>
            )}
            <TextField className="vrcpa-field" value={name} onChange={setName} isDisabled={busy}>
              <Label>{isBatch ? t('border.batch.suffix') : t('border.exportName')}</Label>
              <Input />
            </TextField>
            {!isBatch && !canSubmit && (
              <p className="form-hint is-error" role="alert">{t('border.exportName')}</p>
            )}
            {isBatch && progress && (
              <div className="border-export-progress" role="status">
                <div className="border-export-progress-head">
                  <span>{t('border.batch.progress', { done: progress.done, total: progress.total })}</span>
                  {progress.currentName && (
                    <span className="border-export-progress-name" title={progress.currentName}>
                      {progress.currentName}
                    </span>
                  )}
                </div>
                <div className="border-export-progress-track">
                  <div className="border-export-progress-bar" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            )}
            {isBatch && !busy && failedNames && failedNames.length > 0 && (
              <div className="border-export-failed" role="alert">
                <p className="border-export-failed-title">{t('border.batch.failedList', { n: failedNames.length })}</p>
                <ul className="border-export-failed-list">
                  {failedNames.map((fn, idx) => (
                    <li key={`${fn}-${idx}`} title={fn}>{fn}</li>
                  ))}
                </ul>
              </div>
            )}
          </Modal.Body>
          <Modal.Footer className="border-export-actions">
            <Button
              variant="secondary"
              isDisabled={busy && !(isBatch && onCancelBatch)}
              onPress={() => {
                if (busy && isBatch && onCancelBatch) onCancelBatch();
                else onClose();
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              isDisabled={busy || !canSubmit}
              onPress={() => { void run(hasRetryFailed ? onRetryFailed : onExport); }}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}
              {busy
                ? t('border.exporting')
                : hasRetryFailed
                  ? t('border.retryFailed', { count: failedNames!.length })
                  : t('border.export')}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
