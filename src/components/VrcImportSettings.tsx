import { useEffect, useRef, useState } from 'react';
import { Button, Chip, ProgressBar } from '@heroui/react';
import { FolderOpen, RefreshCw } from 'lucide-react';
import { getLocale, LOCALE_TAG, useT } from '../i18n';
import { vrcpa } from '../platform/bridge';
import type { VrcImportCandidate, VrcImportError, VrcImportFrequency, VrcImportState } from '../platform/bridge';
import { SelectField, SettingRow, Toggle } from './ui';

export interface VrcImportSettingsProps {
  workspace: string | null;
  state: VrcImportState | null;
  embedded?: boolean;
  autoStartSetup?: boolean;
  onConfigured?: () => void;
  overlapNotice?: string;
}

export function VrcImportSettings({ workspace, state, embedded = false, autoStartSetup = false, onConfigured, overlapNotice }: VrcImportSettingsProps) {
  const t = useT();
  const importer = vrcpa?.vrcImport;
  const [stage, setStage] = useState<'source' | 'frequency' | null>(null);
  const [candidate, setCandidate] = useState<VrcImportCandidate | null>(null);
  const [draft, setDraft] = useState<VrcImportFrequency>('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VrcImportError | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const autoStarted = useRef<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const perform = async (action: (root: string) => Promise<{ error?: VrcImportError }>) => {
    if (!importer || !workspace || busy) return;
    setError(null);
    setBusy(true);
    try {
      const reply = await action(workspace);
      setError(reply.error ?? null);
    } catch {
      setError('io');
    } finally {
      setBusy(false);
    }
  };

  const findSource = (manual: boolean) => perform(async (root) => {
    const reply = await (manual ? importer!.choose(root) : importer!.detect(root));
    if (reply.candidate || reply.error) {
      setCandidate(reply.candidate ?? null);
      setSuggestion(reply.path ?? null);
    }
    return reply;
  });

  const setup = () => {
    setDraft(state?.frequency ?? 'manual');
    setStage('source');
    setCandidate(null);
    setSuggestion(null);
    void findSource(false);
  };

  const options = [
    { id: 'manual', label: t('vrcImport.manual') },
    { id: 'startup', label: t('vrcImport.startup') },
    ...(['1', '5', '10'] as const).map(id => ({ id, label: t('vrcImport.interval', { n: id }) })),
  ] satisfies Array<{ id: VrcImportFrequency; label: string }>;
  const report = state?.progress ?? state?.last;
  const needsSource = state?.last?.error === 'sourceUnavailable' || state?.last?.error === 'sourceChanged';
  const canConfigure = Boolean(workspace && state && !(state.last?.error === 'io' && !state.source));
  useEffect(() => {
    if (!importer || !autoStartSetup || !canConfigure || busy || state?.enabled || (state?.source && !needsSource) || autoStarted.current === workspace) return;
    autoStarted.current = workspace;
    setup();
  }, [importer, autoStartSetup, canConfigure, busy, state?.enabled, state?.source, needsSource, workspace]);
  if (!importer) return null;
  const frequencyControl = (value: VrcImportFrequency, change: (value: VrcImportFrequency) => void) => (
    <SelectField<VrcImportFrequency> ariaLabel={t('vrcImport.frequency')} value={value} onChange={change}
      options={options} isDisabled={busy} className="setting-select" />
  );

  return (
    <>
      {!embedded && <h4 className="settings-group-title">{t('vrcImport.title')}</h4>}
      <div className={`settings-group vrc-import-settings${embedded ? ' is-embedded' : ''}`} aria-busy={busy}>
        <SettingRow label={t('vrcImport.enable')} description={t(workspace ? 'vrcImport.description' : 'vrcImport.noWorkspace')}
          disabled={!canConfigure}>
          <Toggle ariaLabel={t('vrcImport.enable')} isSelected={Boolean(state?.enabled || stage)} isDisabled={!canConfigure || busy}
            onChange={enabled => {
              if (enabled && (!state?.source || needsSource)) return setup();
              if (!enabled && stage) {
                setStage(null);
                setError(null);
                if (!state?.enabled) return;
              }
              void perform(async root => {
                const reply = await importer.configure(root, { enabled, frequency: state?.frequency ?? 'manual' });
                if (!reply.error && enabled && mounted.current) onConfigured?.();
                return reply;
              });
            }} />
        </SettingRow>

        {stage ? (
          <div className="vrc-import-flow">
            {stage === 'source' ? (
              <>
                <div className="vrc-import-source">
                  <div className="setting-row-label">{t('vrcImport.confirmSource')}</div>
                  <div className="setting-row-desc">{t('vrcImport.confirmHint')}</div>
                  {(candidate || suggestion) && <div className="vrc-import-path" title={embedded ? undefined : candidate?.path ?? suggestion ?? undefined}>
                    {candidate?.path ?? suggestion}
                  </div>}
                </div>
                <div className="vrc-import-actions">
                  <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => { setStage(null); setError(null); }}>{t('common.cancel')}</Button>
                  <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => findSource(true)}>{t('vrcImport.choose')}</Button>
                  {candidate && <Button size="sm" variant="ghost" isDisabled={busy}
                    onPress={() => perform(root => importer.reveal(root, candidate.token))}><FolderOpen size={14} />{t('vrcImport.reveal')}</Button>}
                  <Button size="sm" variant="primary" isDisabled={busy || !candidate} onPress={() => { setError(null); setStage('frequency'); }}>
                    {t('vrcImport.useSource')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <SettingRow label={t('vrcImport.frequency')} description={t('vrcImport.firstRun')}>
                  {frequencyControl(draft, setDraft)}
                </SettingRow>
                <div className="vrc-import-actions">
                  <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => { setStage('source'); setError(null); }}>{t('vrcImport.back')}</Button>
                  <Button size="sm" variant="primary" isDisabled={busy || !candidate} onPress={() => perform(async root => {
                    const reply = await importer.configure(root, { token: candidate?.token, enabled: true, frequency: draft });
                    if (!reply.error) {
                      setStage(null);
                      if (mounted.current) onConfigured?.();
                    }
                    return reply;
                  })}>{t('common.save')}</Button>
                </div>
              </>
            )}
          </div>
        ) : state?.source && (
          <>
            <div className="vrc-import-flow">
              <div className="vrc-import-source">
                <div className="vrc-import-source-label">
                  <div className="setting-row-label">{t('vrcImport.source')}</div>
                  <Chip size="sm" variant="soft" color={needsSource ? 'warning' : 'success'}>
                    {t(needsSource ? 'vrcImport.reconfirm' : 'vrcImport.confirmed')}
                  </Chip>
                </div>
                <div className="vrc-import-path" title={embedded ? undefined : state.source}>{state.source}</div>
              </div>
              <div className="vrc-import-actions">
                <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => perform(root => importer.reveal(root))}>
                  <FolderOpen size={14} />{t('vrcImport.reveal')}
                </Button>
                <Button size="sm" variant="secondary" isDisabled={busy} onPress={setup}>{t('vrcImport.change')}</Button>
              </div>
            </div>
            <SettingRow label={t('vrcImport.frequency')}>
              {frequencyControl(state.frequency, frequency => {
                void perform(root => importer.configure(root, { enabled: state.enabled, frequency }));
              })}
            </SettingRow>
            <SettingRow label={t(state.progress ? 'vrcImport.running' : 'vrcImport.syncTitle')}
              description={state.last && !state.progress
                ? t('vrcImport.last', { time: new Date(state.last.at).toLocaleString(LOCALE_TAG[getLocale()]) })
                : undefined}>
              <Button size="sm" variant="secondary" isDisabled={!state.enabled || Boolean(state.progress) || busy}
                onPress={() => perform(root => importer.sync(root))}><RefreshCw size={14} />{t('vrcImport.sync')}</Button>
            </SettingRow>
            {state.progress && <ProgressBar isIndeterminate size="sm" aria-label={t('vrcImport.running')} className="vrc-import-progress">
              <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
            </ProgressBar>}
            {report && <div className="vrc-import-summary" role="status">
              {t('vrcImport.summary', { added: report.added, skipped: report.skipped, failed: report.failed, deferred: report.deferred })}
            </div>}
          </>
        )}
        {(error || (!stage && report?.error)) && (
          embedded && (error ?? report?.error) === 'overlap' && overlapNotice
            ? <p className="vrc-import-notice" role="status">{overlapNotice}</p>
            : <p className="vrc-import-error" role="alert">{t(`vrcImport.error.${error ?? report?.error}` as `vrcImport.error.${VrcImportError}`)}</p>
        )}
      </div>
    </>
  );
}
