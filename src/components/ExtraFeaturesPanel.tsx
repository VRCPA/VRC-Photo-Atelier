import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Chip, Label, ProgressBar, toast } from '@heroui/react';
import { Check, Download, ExternalLink, Loader2, RefreshCw, ShieldCheck, Square, Trash2, Video } from 'lucide-react';
import {
  vrcpa,
  type LiveCamExtensionStatus,
  type LiveCamHelperStatus,
  type OptionalModelSlot,
  type OptionalModelStatus,
  type OptionalModelTier,
} from '../platform/bridge';
import { activeSceneModel, refreshModels, slotOfModel, useModels } from '../ai/optionalModels';
import { useHardwareAdvice, useWebGpuAvailable } from '../ai/gpuSupport';
import type { HardwareAdvice, SceneRecommendationReason } from '../ai/hardwareAdvisor';
import { hasKey, useT, type DictKey } from '../i18n';
import { ConfirmButton, SettingRow, Toggle } from './ui';
import { getSettings, updateSettings, useSettings, type SceneModelPreference } from '../settings/settings';
import { guideAnchor } from '../guide/anchors';
import { liveCamActions, useLiveCamStatus } from '../livecam/session';
import { useVcamDriver } from '../livecam/useLiveVcam';

const SLOT_TITLE: Record<OptionalModelSlot, DictKey> = {
  subject: 'extra.slot.subject',
  scene: 'extra.scene',
  faceparse: 'extra.slot.face',
  aicheck: 'extra.slot.aicheck',
};

const SLOT_DESC: Record<OptionalModelSlot, DictKey> = {
  subject: 'extra.subject',
  scene: 'extra.scene.desc',
  faceparse: 'extra.faceparse',
  aicheck: 'extra.aicheck',
};

const TIER_TITLE: Partial<Record<OptionalModelTier, DictKey>> = {
  lite: 'extra.tier.lite',
  hq: 'extra.tier.hq',
};

const REASON_KEY: Record<SceneRecommendationReason, DictKey> = {
  discrete_webgpu: 'extra.hw.reason.discrete_webgpu',
  apple_silicon_webgpu: 'extra.hw.reason.apple_silicon_webgpu',
  gpu_disabled: 'extra.hw.reason.gpu_disabled',
  no_webgpu: 'extra.hw.reason.no_webgpu',
  integrated_only: 'extra.hw.reason.integrated_only',
  low_memory: 'extra.hw.reason.low_memory',
  unknown: 'extra.hw.reason.unknown',
};

const TIER_RANK: Record<OptionalModelTier, number> = { lite: 0, hq: 1, standard: 2, enhanced: 3 };

function formatMb(size: number) {
  return `${(size / 1048576).toFixed(1)} MB`;
}

function asScenePreference(id: string): Exclude<SceneModelPreference, 'auto'> | null {
  return id === 'scene-lite' || id === 'scene-hq' ? id : null;
}

function tradeoff(model: OptionalModelStatus): { pro: DictKey; con: DictKey } | null {
  const pro = `extra.tradeoff.${model.id}.pro`;
  const con = `extra.tradeoff.${model.id}.con`;
  if (!hasKey(pro) || !hasKey(con)) return null;
  return { pro, con };
}

function groupModels(models: OptionalModelStatus[]) {
  const grouped: Record<OptionalModelSlot, OptionalModelStatus[]> = {
    subject: [],
    scene: [],
    faceparse: [],
    aicheck: [],
  };
  for (const model of models) {
    const slot = slotOfModel(model);
    if (slot) grouped[slot].push(model);
  }
  grouped.scene.sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier]);
  return grouped;
}

export function ExtraFeaturesPanel() {
  const t = useT();
  const s = useSettings();
  const hasInlineLiveCam = !!vrcpa?.livecam;
  const hasLiveCamExt = !!vrcpa?.livecamExtension?.supported;
  const liveSupported = hasInlineLiveCam || hasLiveCamExt;
  const gpuOk = useWebGpuAvailable();
  const advice = useHardwareAdvice(s.aiGpu);
  const models = useModels();
  const grouped = groupModels(models);
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const hasInstalled = models.some((m) => m.installed);
  const anyDownloading = models.some((m) => m.downloading);

  useEffect(() => {
    void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
  }, []);

  useEffect(() => {
    if (!anyDownloading) return;
    const timer = window.setInterval(() => {
      void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    }, 300);
    return () => window.clearInterval(timer);
  }, [anyDownloading]);

  const verifyAll = async () => {
    if (verifying || !vrcpa?.modelVerify) return;
    setError('');
    setVerifying(true);
    void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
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
        {hasInlineLiveCam && s.livecam.enabled && <VcamDriverSettingRow />}
        {!hasInlineLiveCam && hasLiveCamExt && s.livecam.enabled && <LiveCamExtensionSettingRow />}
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
        <HardwareSummaryBanner advice={advice} />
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
        {grouped.subject.map((model) => (
          <OptionalModelCard key={model.id} model={model} />
        ))}
        {grouped.scene.length > 0 && <SceneModelCard models={grouped.scene} advice={advice} />}
        {grouped.faceparse.map((model, index) => (
          <OptionalModelCard key={model.id} model={model} builtinHint={index === 0} />
        ))}
        {grouped.aicheck.map((model) => (
          <OptionalModelCard key={model.id} model={model} />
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

function HardwareSummaryBanner({ advice }: { advice: HardwareAdvice | null }) {
  const t = useT();
  if (!advice) return null;
  const summary = !advice.webGpuAvailable
    ? t('extra.hw.cpuOnly')
    : advice.gpuLabel
      ? t('extra.hw.gpu', { name: advice.gpuLabel })
      : t('extra.hw.webgpu');
  return (
    <p className="extra-hw-banner">
      <span>{summary}</span>
      <span className="extra-hw-sep" aria-hidden="true" />
      <span>{t(REASON_KEY[advice.reason])}</span>
    </p>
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

/** Tauri Windows: on-demand standalone Electron LiveCam extension lifecycle (DG-5). */
function LiveCamExtensionSettingRow() {
  const t = useT();
  const ext = vrcpa?.livecamExtension;
  const [extStatus, setExtStatus] = useState<LiveCamExtensionStatus | null>(null);
  const [helperStatus, setHelperStatus] = useState<LiveCamHelperStatus | null>(null);
  const [busy, setBusy] = useState<'idle' | 'checking' | 'installing' | 'removing' | 'launching'>('idle');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!ext) return;
    try {
      const [s, h] = await Promise.all([ext.status(), ext.helperStatus()]);
      setExtStatus(s);
      setHelperStatus(h);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
  }, [ext]);

  useEffect(() => {
    void refresh();
    if (!ext) return;
    return ext.onHelperStatus((next) => setHelperStatus(next));
  }, [ext, refresh]);

  useEffect(() => {
    if (!ext || (!extStatus?.downloading && busy !== 'installing')) return;
    const timer = window.setInterval(() => {
      void ext.status().then(setExtStatus).catch(() => {});
    }, 300);
    return () => window.clearInterval(timer);
  }, [ext, extStatus?.downloading, busy]);

  if (!ext) return null;

  const installed = !!extStatus?.installed;
  const downloading = !!extStatus?.downloading || busy === 'installing';
  const running = !!helperStatus?.running;
  const hasUpdate = installed && !!extStatus?.latest && extStatus.latest.version !== extStatus.version;
  const totalBytes = extStatus?.totalBytes ?? 0;
  const downloaded = extStatus?.downloaded ?? 0;
  const pct = totalBytes > 0 ? Math.min(100, Math.round((downloaded / totalBytes) * 100)) : 0;

  const handleCheck = async () => {
    if (busy !== 'idle' || downloading) return;
    setError('');
    setBusy('checking');
    try {
      const manifest = await ext.check();
      await refresh();
      if (!manifest) toast(t('livecam.ext.noRelease'), { timeout: 3200 });
      else if (extStatus?.installed && manifest.version === extStatus.version) {
        toast(t('livecam.ext.upToDate'), { timeout: 2800 });
      }
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy('idle');
    }
  };

  const handleInstall = async () => {
    if (busy !== 'idle' || downloading) return;
    setError('');
    setBusy('installing');
    try {
      const next = await ext.install();
      setExtStatus(next);
      await refresh();
      toast(t('livecam.ext.installedToast'), { timeout: 3000 });
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy('idle');
    }
  };

  const handleRemove = async () => {
    if (busy !== 'idle' || downloading) return;
    setError('');
    setBusy('removing');
    try {
      const next = await ext.remove();
      setExtStatus(next);
      await refresh();
      toast(t('livecam.ext.removedToast'), { timeout: 2800 });
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy('idle');
    }
  };

  const handleOpenOrFocus = async () => {
    if (busy !== 'idle' || downloading) return;
    setError('');
    setBusy('launching');
    try {
      if (running) await ext.focusHelper();
      else await ext.openHelper();
      await refresh();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy('idle');
    }
  };

  const handleClose = async () => {
    if (busy !== 'idle') return;
    setError('');
    setBusy('launching');
    try {
      await ext.closeHelper();
      await refresh();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy('idle');
    }
  };

  const statusLabel = downloading
    ? t('extra.downloading')
    : running
      ? t('livecam.ext.statusRunning')
      : installed
        ? t('livecam.ext.statusInstalled', { version: extStatus?.version ?? '' })
        : t('livecam.ext.statusMissing');

  return (
    <>
      <SettingRow
        label={t('livecam.ext.title')}
        description={t('livecam.ext.desc')}
      >
        <div className="extra-livecam-ext-actions">
          <Chip size="sm" variant="soft" color={running ? 'accent' : installed ? 'success' : 'warning'}>
            {statusLabel}
          </Chip>
          {installed ? (
            <>
              <Button size="sm" variant="primary" isDisabled={busy !== 'idle' || downloading} onPress={() => void handleOpenOrFocus()}>
                {busy === 'launching' ? <Loader2 size={13} className="spin" /> : <Video size={13} />}
                {t(running ? 'livecam.ext.focus' : 'livecam.ext.open')}
              </Button>
              {running && (
                <Button size="sm" variant="secondary" isDisabled={busy !== 'idle'} onPress={() => void handleClose()}>
                  <Square size={12} /> {t('livecam.ext.close')}
                </Button>
              )}
              {hasUpdate ? (
                <Button size="sm" variant="secondary" isDisabled={busy !== 'idle' || downloading} onPress={() => void handleInstall()}>
                  <Download size={13} /> {t('livecam.ext.update', { version: extStatus!.latest!.version })}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" isDisabled={busy !== 'idle' || downloading} onPress={() => void handleCheck()}>
                  {busy === 'checking' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                  {t('livecam.ext.check')}
                </Button>
              )}
              <ConfirmButton
                size="sm"
                variant="ghost"
                className="danger-hover"
                confirmLabel={t('common.confirmAgain')}
                isDisabled={busy !== 'idle' || downloading}
                onConfirm={() => void handleRemove()}
              >
                <Trash2 size={13} /> {busy === 'removing' ? t('extra.removing') : t('extra.remove')}
              </ConfirmButton>
            </>
          ) : (
            <Button size="sm" variant="primary" isDisabled={busy !== 'idle' || downloading} onPress={() => void handleInstall()}>
              {downloading ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
              {t('livecam.ext.install')}
            </Button>
          )}
        </div>
      </SettingRow>
      {downloading && (
        <div className="extra-livecam-ext-progress">
          <ProgressBar
            color="accent"
            size="sm"
            minValue={0}
            maxValue={Math.max(1, totalBytes)}
            value={Math.min(totalBytes, downloaded)}
            isIndeterminate={downloaded <= 0}
            className="extra-model-progress"
          >
            <Label>{t('extra.downloading')}</Label>
            <ProgressBar.Output className="mono">
              {totalBytes > 0
                ? `${(downloaded / 1048576).toFixed(1)} / ${(totalBytes / 1048576).toFixed(1)} MB · ${pct}%`
                : undefined}
            </ProgressBar.Output>
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
        </div>
      )}
      {(error || extStatus?.error) && (
        <p role="alert" className="extra-model-error">
          {error || extStatus?.error}
        </p>
      )}
    </>
  );
}

function LicenseButton({ modelId }: { modelId: string }) {
  const t = useT();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="extra-model-license-btn"
      onPress={() => void vrcpa?.modelLicense?.(modelId)}
    >
      {t('extra.license')} <ExternalLink size={13} />
    </Button>
  );
}

function TradeoffCopy({ model }: { model: OptionalModelStatus }) {
  const t = useT();
  const copy = tradeoff(model);
  if (!copy) return null;
  return (
    <div className="extra-tier-copy">
      <p className="extra-tier-pro">{t(copy.pro)}</p>
      <p className="extra-tier-con">{t(copy.con)}</p>
    </div>
  );
}

/** Single-model card. Face enhancement reuses it and only adds the built-in hint. */
function OptionalModelCard({ model, builtinHint = false }: { model: OptionalModelStatus; builtinHint?: boolean }) {
  const t = useT();
  const slot = slotOfModel(model) ?? 'subject';
  return (
    <section className="settings-group extra-model-card" aria-label={t(SLOT_TITLE[slot])}>
      {builtinHint && <p className="extra-builtin-hint">{t('extra.face.builtin')}</p>}
      <div className="extra-model-info">
        <div className="extra-model-title-row">
          <strong className="extra-model-name">{t(SLOT_TITLE[slot])}</strong>
          <span className="extra-tier-model">{model.name}</span>
          <span className="extra-model-size mono">{formatMb(model.size)}</span>
        </div>
        <p className="extra-model-desc">{t(SLOT_DESC[slot])}</p>
      </div>
      <TradeoffCopy model={model} />
      <div className="extra-tier-license">
        <span className="extra-license-label">{model.licenseLabel}</span>
        <LicenseButton modelId={model.id} />
      </div>
      <ModelActionFooter model={model} />
    </section>
  );
}

function SceneModelCard({ models, advice }: { models: OptionalModelStatus[]; advice: HardwareAdvice | null }) {
  const t = useT();
  const settings = useSettings();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const pickRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tier = advice?.recommendedSceneTier ?? 'lite';
  const active = activeSceneModel(settings.sceneModel, tier);
  const installedCount = models.filter((model) => model.installed).length;
  const preferred = active ?? models.find((model) => model.tier === tier) ?? models[0];
  const selected = models.find((model) => model.id === pickedId) ?? preferred;

  const activate = (id: string) => {
    setPickedId(id);
    const pref = asScenePreference(id);
    if (pref) updateSettings({ sceneModel: pref });
  };

  const move = (from: number, direction: number) => {
    const next = models[(from + direction + models.length) % models.length];
    setPickedId(next.id);
    queueMicrotask(() => pickRefs.current[next.id]?.focus());
  };

  if (!selected) return null;

  return (
    <section className="settings-group extra-model-card extra-scene-card" aria-label={t('extra.scene')}>
      <div className="extra-model-info">
        <strong className="extra-model-name">{t('extra.scene')}</strong>
        <p className="extra-model-desc">{t('extra.scene.desc')}</p>
      </div>
      <div className="extra-tier-grid" role="radiogroup" aria-label={t('extra.scene.choose')}>
        {models.map((model, index) => (
          <SceneTierOption
            key={model.id}
            model={model}
            selected={model.id === selected.id}
            recommended={advice?.recommendedSceneTier === model.tier}
            showActive={installedCount >= 2 && model.installed && active?.id === model.id}
            showSwitch={installedCount >= 2 && model.installed && active?.id !== model.id}
            onSelect={() => setPickedId(model.id)}
            onActivate={() => activate(model.id)}
            onMove={(direction) => move(index, direction)}
            buttonRef={(node) => { pickRefs.current[model.id] = node; }}
          />
        ))}
      </div>
      <ModelActionFooter
        key={selected.id}
        model={selected}
        enabled={active?.id === selected.id}
        onEnable={() => activate(selected.id)}
        onRemoved={() => {
          if (getSettings().sceneModel === selected.id) updateSettings({ sceneModel: 'auto' });
        }}
        onLock={() => setPickedId(selected.id)}
      />
    </section>
  );
}

function SceneTierOption({
  model,
  selected,
  recommended,
  showActive,
  showSwitch,
  onSelect,
  onActivate,
  onMove,
  buttonRef,
}: {
  model: OptionalModelStatus;
  selected: boolean;
  recommended: boolean;
  showActive: boolean;
  showSwitch: boolean;
  onSelect: () => void;
  onActivate: () => void;
  onMove: (direction: number) => void;
  buttonRef: (node: HTMLButtonElement | null) => void;
}) {
  const t = useT();
  const tierLabel = TIER_TITLE[model.tier] ? t(TIER_TITLE[model.tier]!) : model.name;
  return (
    <div
      className={`extra-tier-option${selected ? ' is-selected' : ''}`}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('button, a')) return;
        onSelect();
      }}
    >
      <button
        type="button"
        role="radio"
        className="extra-tier-pick"
        aria-checked={selected}
        tabIndex={selected ? 0 : -1}
        ref={buttonRef}
        onClick={onSelect}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            event.preventDefault();
            onMove(1);
          } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            event.preventDefault();
            onMove(-1);
          }
        }}
      >
        <span className="extra-tier-title-row">
          <span className="extra-tier-name">{tierLabel}</span>
          <span className="extra-tier-model">{model.name}</span>
          <span className="extra-model-size mono">{formatMb(model.size)}</span>
          {recommended && (
            <Chip size="sm" variant="soft" color="accent">{t('extra.recommended')}</Chip>
          )}
        </span>
      </button>
      <div className="extra-tier-license">
        <span className="extra-license-label">{model.licenseLabel}</span>
        <LicenseButton modelId={model.id} />
      </div>
      <TradeoffCopy model={model} />
      {(model.installed || showSwitch) && (
        <div className="extra-tier-status">
          {model.installed && (
            <Chip size="sm" variant="soft" color="success" className="extra-model-badge">
              <Check size={12} /> {t('extra.downloaded')}
            </Chip>
          )}
          {showActive && (
            <Chip size="sm" variant="soft" color="accent">{t('extra.active')}</Chip>
          )}
          {showSwitch && (
            <Button size="sm" variant="secondary" className="extra-tier-switch" onPress={onActivate}>
              {t('extra.useThis')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Consent state lives here and remounts with `key`, so a new model never inherits another model's checkbox. */
function ModelActionFooter({
  model,
  enabled = true,
  onEnable,
  onRemoved,
  onLock,
}: {
  model: OptionalModelStatus;
  enabled?: boolean;
  onEnable?: () => void;
  onRemoved?: () => void;
  onLock?: () => void;
}) {
  const t = useT();
  const [accepted, setAccepted] = useState(false);
  const [action, setAction] = useState<'idle' | 'downloading' | 'removing'>('idle');
  const [error, setError] = useState('');
  const busy = action !== 'idle';
  const isDownloading = model.downloading || action === 'downloading';

  useEffect(() => {
    if (model.installed) setAccepted(false);
  }, [model.installed]);

  const download = async () => {
    if (!accepted || busy || model.downloading || !vrcpa?.modelDownload) return;
    setError('');
    setAction('downloading');
    try {
      const pending = vrcpa.modelDownload(model.id, model.revision, true);
      void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
      await pending;
      onEnable?.();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setAction('idle');
      await refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    }
  };

  const remove = async () => {
    if (busy || model.downloading || !vrcpa?.modelRemove) return;
    setError('');
    setAction('removing');
    void refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    try {
      await vrcpa.modelRemove(model.id);
      setAccepted(false);
      onRemoved?.();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setAction('idle');
      await refreshModels().catch((e) => setError(String((e as Error)?.message ?? e)));
    }
  };

  const pct = model.size > 0 ? Math.min(100, Math.round((model.downloaded / model.size) * 100)) : 0;

  return (
    <div className="extra-model-footer">
      {model.installed ? (
        <div className="extra-model-action-row">
          {enabled ? (
            <Chip size="sm" variant="soft" color="success" className="extra-model-badge">
              <Check size={12} /> {t('extra.installed')}
            </Chip>
          ) : (
            <Button
              size="sm"
              variant="primary"
              className="extra-model-download-btn"
              isDisabled={busy || model.downloading}
              onPress={() => onEnable?.()}
            >
              {t('extra.useThis')}
            </Button>
          )}
          <ConfirmButton
            size="sm"
            variant="ghost"
            className="danger-hover extra-model-remove-btn"
            confirmLabel={t('common.confirmAgain')}
            isDisabled={!vrcpa?.modelRemove || busy || model.downloading}
            onConfirm={() => void remove()}
          >
            <Trash2 size={13} /> {action === 'removing' ? t('extra.removing') : t('extra.remove')}
          </ConfirmButton>
        </div>
      ) : isDownloading ? (
        <ProgressBar
          color="accent"
          size="sm"
          minValue={0}
          maxValue={Math.max(1, model.size)}
          value={Math.min(model.size, model.downloaded)}
          isIndeterminate={model.downloaded <= 0}
          className="extra-model-progress"
        >
          <Label>{t('extra.downloading')}</Label>
          <ProgressBar.Output className="mono">
            {model.size > 0
              ? `${(model.downloaded / 1048576).toFixed(1)} / ${(model.size / 1048576).toFixed(1)} MB · ${pct}%`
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
            onChange={(value) => {
              setAccepted(value);
              onLock?.();
            }}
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
      {(error || model.error) && (
        <p role="alert" className="extra-model-error">
          {error || model.error}
        </p>
      )}
    </div>
  );
}
