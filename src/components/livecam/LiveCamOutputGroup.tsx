import { guideAnchor } from '../../guide/anchors';
import { Button, Chip } from '@heroui/react';
import { Check, Download, Loader2, RefreshCw, Trash2, TriangleAlert, Video } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import type { LiveCamStatus } from '../../livecam/types';
import { LIVECAM_VCAM_FPS, LIVECAM_VCAM_RES, type LiveVcamFps, type LiveVcamResolution } from '../../settings/settings';
import { ConfirmButton, Segmented, Tip, TipTrigger, Toggle } from '../ui';
import '../../styles/livecam-output.css';

export interface LiveCamOutputGroupProps {
  status: LiveCamStatus;
  printMode: boolean;
  printBusy: boolean;
  onPrintModeChange: (on: boolean) => void;
  vcamEnabled: boolean;
  vcamBusy: boolean;
  vcamResolution: LiveVcamResolution;
  vcamFps: LiveVcamFps;
  onVcamToggle: (on: boolean) => void;
  onVcamResolutionChange: (res: LiveVcamResolution) => void;
  onVcamFpsChange: (fps: LiveVcamFps) => void;
  onVcamInstallDriver: () => void;
  onVcamUninstallDriver: () => void;
}

export function LiveCamOutputGroup(p: LiveCamOutputGroupProps) {
  const t = useT();
  const s = p.status;
  const vcam = s.vcam;
  const driverInstalled = vcam.driver === 'installed';
  const driverNeedsAction = vcam.driver === 'not_installed' || vcam.driver === 'mismatch';
  const driverUnavailable = vcam.driver === 'unavailable';
  const printActive = s.camera === 'on' && s.vrcCameraMode === 5;
  const printNeedsCamera = s.camera === 'on' && s.vrcCamera === 'fail';
  const chipColor = vcam.state === 'running' || driverInstalled
    ? 'success'
    : driverNeedsAction || driverUnavailable ? 'warning' : 'default';

  return (
    <section className="livecam-cp-group livecam-out-group" aria-label={t('livecam.cp.streamOutput')}>
      <h4>{t('livecam.cp.streamOutput')}</h4>

      <div className="livecam-out-block" {...guideAnchor('livecam-print')}>
        <div className="livecam-cp-switch">
          <span className="livecam-out-label">
            <span>{t('livecam.print.title')}</span>
            <Chip size="sm" variant="soft" color={printActive ? 'accent' : 'default'} className="livecam-out-chip">
              {t('livecam.print.badge')}
            </Chip>
          </span>
          <Toggle
            ariaLabel={t('livecam.print.title')}
            isSelected={p.printMode}
            isDisabled={p.printBusy || printNeedsCamera}
            onChange={p.onPrintModeChange}
          />
        </div>
        <p className="livecam-cp-hint">
          {t(printNeedsCamera ? 'livecam.print.needCamera' : printActive ? 'livecam.print.active' : 'livecam.print.tip')}
        </p>
      </div>

      <div className="livecam-out-sep" aria-hidden />

      <div className="livecam-out-block" {...guideAnchor('livecam-vcam')}>
        <div className="livecam-cp-switch">
          <span className="livecam-out-label">
            <Video size={13} className="livecam-out-ico" aria-hidden />
            <span>{t('livecam.vcam.title')}</span>
          </span>
          <Tip tip={t(driverInstalled ? 'livecam.vcam.tip' : 'livecam.err.vcamNotInstalled')} placement="left">
            <TipTrigger as="div" className="livecam-out-toggle-wrap" tabIndex={-1}>
              <Toggle
                ariaLabel={t('livecam.vcam.title')}
                isSelected={p.vcamEnabled}
                isDisabled={p.vcamBusy || !driverInstalled}
                onChange={p.onVcamToggle}
              />
            </TipTrigger>
          </Tip>
        </div>

        <div className="livecam-out-driver">
          <Chip size="sm" variant="soft" color={chipColor} className="livecam-out-chip">
            {driverInstalled && <Check size={11} />}
            {(driverNeedsAction || driverUnavailable) && <TriangleAlert size={11} />}
            {t(`livecam.vcam.driver.${vcam.driver}` as DictKey)}
          </Chip>

          {driverNeedsAction && (
            <Button
              size="sm"
              variant="primary"
              className="livecam-out-btn"
              isDisabled={p.vcamBusy}
              onPress={p.onVcamInstallDriver}
            >
              {p.vcamBusy ? <Loader2 size={12} className="spin" /> : vcam.driver === 'mismatch' ? <RefreshCw size={12} /> : <Download size={12} />}
              {t(vcam.driver === 'mismatch' ? 'livecam.vcam.reinstall' : 'livecam.vcam.install')}
            </Button>
          )}

          {driverInstalled && (
            <ConfirmButton
              size="sm"
              variant="ghost"
              className="livecam-out-btn livecam-out-btn-danger"
              confirmLabel={t('common.confirmAgain')}
              isDisabled={p.vcamBusy}
              onConfirm={p.onVcamUninstallDriver}
            >
              {p.vcamBusy ? <Loader2 size={12} className="spin" /> : <Trash2 size={12} />}
              {t('livecam.vcam.uninstall')}
            </ConfirmButton>
          )}
        </div>

        <div className="livecam-cp-row">
          <span>{t('livecam.vcam.res')}</span>
          <Segmented<LiveVcamResolution>
            ariaLabel={t('livecam.vcam.res')}
            value={p.vcamResolution}
            isDisabled={p.vcamBusy}
            onChange={p.onVcamResolutionChange}
            options={LIVECAM_VCAM_RES.map((id) => ({ id, label: id.toUpperCase() }))}
          />
        </div>

        <div className="livecam-cp-row">
          <span>{t('livecam.vcam.fps')}</span>
          <Segmented<string>
            ariaLabel={t('livecam.vcam.fps')}
            value={String(p.vcamFps)}
            isDisabled={p.vcamBusy}
            onChange={(v) => p.onVcamFpsChange(Number(v) as LiveVcamFps)}
            options={LIVECAM_VCAM_FPS.map((fps) => ({ id: String(fps), label: `${fps} fps` }))}
          />
        </div>

        <p className="livecam-cp-hint">
          {driverNeedsAction
            ? t('livecam.vcam.uacHint')
            : p.vcamEnabled && s.camera !== 'on'
              ? t('livecam.vcam.needCamera')
              : t('livecam.vcam.deviceHint', { name: vcam.deviceName })}
        </p>
      </div>
    </section>
  );
}
