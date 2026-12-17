import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Modal, Spinner } from '@heroui/react';
import { Palette, Upload } from 'lucide-react';
import type { DevelopParams } from '../types/editor';
import { useT } from '../i18n';
import { getLutExclusions, hasApproximation } from '../lut/lutCoverage';
import { Segmented, SettingRow } from './ui';

interface LutExportDialogProps {
  open: boolean;
  onClose: () => void;
  params: DevelopParams;
  defaultTitle: string;
  onExport: (opts: { format: 'cube' | 'unity'; size: number; title: string }) => Promise<'written' | 'canceled' | 'failed'>;
}

const DEFAULT_SIZE = { cube: 33, unity: 32 } as const;

/**
 * HeroUI v3 Button accepts React Aria `isPending` (data-pending, presses blocked).
 * The button stylesheet does not draw a spinner for that state, so the icon swaps
 * to Spinner while an export is in flight.
 */
export const LutExportDialog: React.FC<LutExportDialogProps> = ({
  open,
  onClose,
  params,
  defaultTitle,
  onExport,
}) => {
  const t = useT();
  const [format, setFormat] = useState<'cube' | 'unity'>('cube');
  const [size, setSize] = useState<number>(DEFAULT_SIZE.cube);
  const [title, setTitle] = useState(defaultTitle);
  const [busy, setBusy] = useState(false);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) setTitle(defaultTitle);
    wasOpen.current = open;
  }, [open, defaultTitle]);

  const exclusions = useMemo(() => getLutExclusions(params), [params]);
  const approx = hasApproximation(params);
  const sizeOptions = (format === 'cube' ? [17, 33, 65] : [16, 32]).map((n) => ({
    id: String(n),
    label: String(n),
    tip: format === 'cube' ? `${n}³` : `${n * n} × ${n}`,
  }));

  const run = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const status = await onExport({ format, size, title: name });
      if (status === 'written') onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal.Backdrop variant="blur" isOpen={open} isDismissable={!busy} isKeyboardDismissDisabled={busy} onOpenChange={(v) => !v && !busy && onClose()}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className="vrcpa-modal lut-export-modal">
          <Modal.CloseTrigger isDisabled={busy} />
          <Modal.Header>
            <Modal.Icon className="modal-icon"><Palette size={18} /></Modal.Icon>
            <Modal.Heading>{t('lutExport.title')}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <div className="lut-export-field">
              <div className="setting-row-label">{t('lutExport.format')}</div>
              <Segmented ariaLabel={t('lutExport.format')} value={format} isDisabled={busy} onChange={(next) => {
                setFormat(next);
                setSize(DEFAULT_SIZE[next]);
              }}
                options={[{ id: 'cube', label: t('lutExport.formatCube') }, { id: 'unity', label: t('lutExport.formatUnity') }]} />
            </div>
            <div className="lut-export-field">
              <div className="setting-row-label">{t('lutExport.size')}</div>
              <Segmented ariaLabel={t('lutExport.size')} value={String(size)} isDisabled={busy} onChange={(v) => setSize(Number(v))}
                options={sizeOptions} />
            </div>
            <SettingRow label={t('lutExport.name')}>
              <Input aria-label={t('lutExport.name')} value={title} maxLength={80} disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && title.trim() && !busy) { e.preventDefault(); void run(); } }}
                className="vrcpa-input" />
            </SettingRow>
            {!title.trim() && (
              <p className="form-hint is-error" role="alert">{t('lutExport.name')}</p>
            )}
            <div className="lut-export-notes">
              <p className="form-hint is-wrap">{t('lutExport.included')}</p>
              {exclusions.length > 0 && (
                <>
                  <p className="form-hint is-wrap">{t('lutExport.excludedTitle')}</p>
                  <ul className="lut-export-excluded">
                    {exclusions.map((k) => <li key={k}>{t(k)}</li>)}
                  </ul>
                </>
              )}
              {approx && <p className="form-hint is-wrap">{t('lutExport.approxNote')}</p>}
              {format === 'unity' && <p className="form-hint is-wrap">{t('lutExport.unityHint')}</p>}
            </div>
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="secondary" isDisabled={busy}>{t('common.cancel')}</Button>
            <Button variant="primary" isPending={busy} isDisabled={busy || !title.trim()} onPress={run}>
              {busy ? <Spinner size="sm" color="current" /> : <Upload size={15} />}
              {t('lutExport.run')}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
