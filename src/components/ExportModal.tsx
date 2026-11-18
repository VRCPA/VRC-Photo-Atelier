import React, { useEffect, useState } from 'react';
import { Button, Checkbox, Modal } from '@heroui/react';
import { Download, FileJson, Palette, Share } from 'lucide-react';
import { PhotoItem } from '../types/editor';
import { ExportSettings, getSettings } from '../settings/settings';
import { exportScale, withXPreset } from '../export/exportUtils';
import { ExportSettingsForm } from './ExportSettingsForm';
import { useT } from '../i18n';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  currentPhoto: PhotoItem;
  allPhotos: PhotoItem[];
  isDesktop: boolean;
  workspace: string | null;
  onBrowseDir: (current: string) => Promise<string | null>;
  onExport: (settings: ExportSettings, remember: boolean, forX: boolean) => void;
  /** 从“导出到 X”打开：预填 X 设置 */
  forX?: boolean;
  onExportPresetJson: () => void;
  onExportLut?: () => void;
  /** X 分割张数（1 = 不分割） */
  splitCount?: number;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  currentPhoto,
  allPhotos,
  isDesktop,
  workspace,
  onBrowseDir,
  onExport,
  onExportPresetJson,
  onExportLut,
  splitCount = 1,
  forX = false,
}) => {
  const t = useT();
  const [draft, setDraft] = useState<ExportSettings>(() => getSettings().export);
  const [remember, setRemember] = useState(true);

  // 每次打开都从“默认导出”设置初始化；导出到 X 时套用 X 设置，且默认不覆盖默认值
  useEffect(() => {
    if (!open) return;
    setDraft(forX ? withXPreset(getSettings().export) : getSettings().export);
    setRemember(!forX);
  }, [open, forX]);

  const srcW = Math.round(currentPhoto.width * currentPhoto.params.crop.w);
  const srcH = Math.round(currentPhoto.height * currentPhoto.params.crop.h);
  const panelW = Math.round(srcW / Math.max(1, splitCount));
  const k = exportScale(draft, panelW, srcH);
  const outW = Math.max(1, Math.round(panelW * k));
  const outH = Math.max(1, Math.round(srcH * k));
  const canExport = !(isDesktop && draft.location === 'custom' && !draft.customDir);

  return (
    <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={(v) => !v && onClose()}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className="rps-modal export-modal">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="modal-icon">
              <Share size={18} />
            </Modal.Icon>
            <Modal.Heading>{forX ? t('export.titleX') : t('export.title')}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <dl className="export-summary">
              <div>
                <dt>{t('export.file')}</dt>
                <dd title={currentPhoto.name}>{currentPhoto.name}</dd>
              </div>
              <div>
                <dt>{t('export.outputSize')}</dt>
                <dd className="mono">
                  {splitCount > 1 ? `${splitCount} × ` : ''}
                  {outW} × {outH} px
                </dd>
              </div>
              <div>
                <dt>{t('export.library')}</dt>
                <dd>{t('export.libraryStat', { count: allPhotos.length, picked: allPhotos.filter((p) => p.flag === 'picked').length })}</dd>
              </div>
            </dl>
            {!isDesktop && <p className="form-hint">{t('export.webNote')}</p>}
            {splitCount > 1 && <p className="form-hint is-accent">{t('export.splitNote', { n: splitCount })}</p>}
            <ExportSettingsForm
              value={draft}
              onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              isDesktop={isDesktop}
              workspace={workspace}
              sampleName={currentPhoto.name}
              onBrowseDir={async () => {
                const dir = await onBrowseDir(draft.customDir);
                if (dir) setDraft((d) => ({ ...d, customDir: dir }));
              }}
            />
          </Modal.Body>
          <Modal.Footer className="export-footer">
            <Button variant="ghost" size="sm" onPress={onExportPresetJson}>
              <FileJson size={15} />
              {t('export.presetJson')}
            </Button>
            {onExportLut && (
              <Button variant="ghost" size="sm" onPress={() => { onClose(); onExportLut(); }}>
                <Palette size={15} />
                {t('export.lut')}
              </Button>
            )}
            <div className="footer-right">
              <Checkbox isSelected={remember} onChange={setRemember} className="rps-checkbox">
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  {t('export.remember')}
                </Checkbox.Content>
              </Checkbox>
              <Button slot="close" variant="secondary">
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                isDisabled={!canExport}
                onPress={() => {
                  onExport(draft, remember, forX);
                  onClose();
                }}
              >
                <Download size={15} />
                {t('export.run')}
              </Button>
            </div>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
