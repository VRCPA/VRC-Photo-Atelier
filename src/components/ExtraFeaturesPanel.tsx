import { useEffect, useState } from 'react';
import { Button, Checkbox, Chip, Label, ProgressBar, toast } from '@heroui/react';
import { Check, Download, ExternalLink, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { vrcpa, OptionalModelStatus } from '../workspace/bridge';
import { refreshModels, useModels } from '../ai/optionalModels';
import { useWebGpuAvailable } from '../ai/gpuSupport';
import { useT, DictKey } from '../i18n';
import { SettingRow, Toggle } from './ui';
import { updateSettings, useSettings } from '../settings/settings';
import { guideAnchor } from '../guide/anchors';
import { liveCamActions, useLiveCamStatus } from '../livecam/session';
import { useVcamDriver } from '../livecam/useLiveVcam';

export function ExtraFeaturesPanel() {
  const t = useT();
  const s = useSettings();
  const liveSupported = !!vrcpa?.livecam;
  const gpuOk = useWebGpuAvailable();
  const models = useModels();
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const hasInstalled = models.some((m) => m.installed);
  const anyDownloading = models.some((m) => m.downloading);

  useEffect(() => {
    void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    const timer = window.setInterval(() => {
      void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    }, 300);
    return () => window.clearInterval(timer);
  }, []);

  const verifyAll = async () => {
    if (verifying || !vrcpa?.modelVerify) return;
    setError('');
    setVerifying(true);
    try {
      const res = await vrcpa.modelVerify();
      await refreshModels();
      if (res.failed.length > 0) {
        toast(t('extra.verifyFailed', { count: res.failed.length }), { timeout: 4500 });
      } else if (res.checked > 0) {
        toast(t('extra.verifyOk', { count: res.checked }), { timeout: 3000 });
      }
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="extra-panel">
      <section className="settings-group extra-livecam" {...guideAnchor('settings-livecam')}>
        <SettingRow
          label={t('livecam.settingTitle')}
          description={
            <>
              {t('livecam.settingDesc')}
              {!liveSupported && <span className="extra-livecam-note">{t('livecam.settingWinOnly')}</span>}
            </>
          }
          disabled={!liveSupported}
        >
          <Toggle
            ariaLabel={t('livecam.settingTitle')}
            isSelected={liveSupported && s.livecam.enabled}
            isDisabled={!liveSupported}
            onChange={(enabled) => updateSettings({ livecam: { ...s.livecam, enabled } })}
          />
        </SettingRow>
        {liveSupported && s.livecam.enabled && <VcamDriverSettingRow />}
      </section>
      <section className="settings-group extra-gpu">
        <SettingRow
          label={t('extra.gpu')}
          description={
            <>
              {t('extra.gpuDesc')}
              {gpuOk === false && <span className="extra-gpu-note">{t('extra.gpuUnsupported')}</span>}
            </>
          }
          disabled={gpuOk === false}
        >
          <Toggle
            ariaLabel={t('extra.gpu')}
            isSelected={gpuOk !== false && s.aiGpu}
            isDisabled={gpuOk === false}
            onChange={(aiGpu) => updateSettings({ aiGpu })}
          />
        </SettingRow>
      </section>
      <div className="extra-header">
        <p className="settings-group-hint extra-intro">{t('extra.intro')}</p>
        {vrcpa?.modelVerify && hasInstalled && (
          <Button
            size="sm"
            variant="secondary"
            className="extra-verify-btn"
            isDisabled={verifying || anyDownloading}
            onPress={() => void verifyAll()}
          >
            {verifying ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />}
            {verifying ? t('extra.verifying') : t('extra.verify')}
          </Button>
        )}
      </div>
      {!vrcpa?.modelDownload && <p className="settings-group-hint extra-intro">{t('extra.desktop')}</p>}
      <div className="extra-model-list">
        {models.map((m) => (
          <ModelCard key={m.id} model={m} />
        ))}
      </div>
      {error && (
        <p role="alert" className="extra-model-error">
          {error}
        </p>
      )}
    </div>
  );
}

function VcamDriverSettingRow() {
  const t = useT();
  const status = useLiveCamStatus();
  const showToast = (message: string) => { toast(message, { timeout: 3500 }); };
  const driver = useVcamDriver(showToast);
  const state = status.vcam.driver;
  const installed = state === 'installed';
  const needsAction = state === 'not_installed' || state === 'mismatch';
  useEffect(() => { void liveCamActions.vcamRefreshDriver().catch(() => {}); }, []);
  return (
    <SettingRow label={t('livecam.vcam.extraTitle')} description={t('livecam.vcam.extraDesc')}>
      <Chip size="sm" variant="soft" color={installed ? 'success' : needsAction || state === 'unavailable' ? 'warning' : 'default'}>
        {t(`livecam.vcam.driver.${state}` as DictKey)}
      </Chip>
      <Button size="sm" variant={installed ? 'ghost' : 'primary'}
        isDisabled={driver.busy || (!installed && !needsAction)}
        onPress={installed ? driver.uninstall : driver.install}>
        {driver.busy ? <Loader2 size={13} className="spin" /> : installed ? <Trash2 size={13} /> : <Download size={13} />}
        {t(installed ? 'livecam.vcam.uninstall' : state === 'mismatch' ? 'livecam.vcam.reinstall' : 'livecam.vcam.install')}
      </Button>
    </SettingRow>
  );
}

/** Each model card owns its independent consent and request state; other cards cannot enable or block it. */
function ModelCard({ model: m }: { model: OptionalModelStatus }) {
  const t = useT();
  const [accepted, setAccepted] = useState(false);
  const [action, setAction] = useState<'idle' | 'downloading' | 'removing'>('idle');
  const [error, setError] = useState('');
  const busy = action !== 'idle';
  const isDownloading = m.downloading || action === 'downloading';

  useEffect(() => {
    if (m.installed) setAccepted(false);
  }, [m.installed]);

  const download = async () => {
    if (!accepted || busy || m.downloading || !vrcpa?.modelDownload) return;
    setError('');
    setAction('downloading');
    try {
      await vrcpa.modelDownload(m.id, m.revision, true);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setAction('idle');
      await refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    }
  };

  const remove = async () => {
    if (busy || m.downloading || !vrcpa?.modelRemove) return;
    setError('');
    setAction('removing');
    try {
      await vrcpa.modelRemove(m.id);
      setAccepted(false);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setAction('idle');
      await refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    }
  };

  const pct = m.size > 0 ? Math.min(100, Math.round((m.downloaded / m.size) * 100)) : 0;

  return (
    <section className="settings-group extra-model-card">
      <div className="extra-model-head">
        <div className="extra-model-info">
          <div className="extra-model-title-row">
            <strong className="extra-model-name">{m.name}</strong>
            <span className="extra-model-size mono">{(m.size / 1048576).toFixed(1)} MB</span>
          </div>
          <p className="extra-model-desc">{t(`extra.${m.id}` as DictKey)}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="extra-model-license-btn"
          onPress={() => void vrcpa?.modelLicense?.(m.id)}
        >
          {t('extra.license')} <ExternalLink size={13} />
        </Button>
      </div>

      <div className="extra-model-footer">
        {m.installed ? (
          <div className="extra-model-action-row">
            <Chip size="sm" variant="soft" color="success" className="extra-model-badge">
              <Check size={12} /> {t('extra.installed')}
            </Chip>
            <Button
              size="sm"
              variant="ghost"
              className="danger-hover extra-model-remove-btn"
              isDisabled={!vrcpa?.modelRemove || busy || m.downloading}
              onPress={() => void remove()}
            >
              <Trash2 size={13} /> {action === 'removing' ? t('extra.removing') : t('extra.remove')}
            </Button>
          </div>
        ) : isDownloading ? (
          <ProgressBar
            color="accent"
            size="sm"
            minValue={0}
            maxValue={Math.max(1, m.size)}
            value={Math.min(m.size, m.downloaded)}
            isIndeterminate={m.downloaded <= 0}
            className="extra-model-progress"
          >
            <Label>{t('extra.downloading')}</Label>
            <ProgressBar.Output className="mono">
              {m.size > 0
                ? `${(m.downloaded / 1048576).toFixed(1)} / ${(m.size / 1048576).toFixed(1)} MB · ${pct}%`
                : undefined}
            </ProgressBar.Output>
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
        ) : (
          <div className="extra-model-action-row">
            <Checkbox
              isSelected={accepted}
              onChange={setAccepted}
              isDisabled={!vrcpa?.modelDownload || busy}
              className="vrcpa-checkbox extra-model-checkbox"
            >
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span>{t('extra.accept')}</span>
              </Checkbox.Content>
            </Checkbox>
            <Button
              size="sm"
              variant="primary"
              className="extra-model-download-btn"
              isDisabled={!accepted || !vrcpa?.modelDownload || busy}
              onPress={() => void download()}
            >
              <Download size={13} /> {t('extra.download')}
            </Button>
          </div>
        )}

        {(error || m.error) && (
          <p role="alert" className="extra-model-error">
            {error || m.error}
          </p>
        )}
      </div>
    </section>
  );
}
