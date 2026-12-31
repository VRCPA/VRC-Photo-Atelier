import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Accordion, Button, Checkbox, toast } from '@heroui/react';
import { Bot, Check, Copy, Download, Eye, EyeOff, KeyRound, Plug, RefreshCw, ScanEye, ShieldAlert, ShieldCheck, SlidersHorizontal, Wrench } from 'lucide-react';
import { AI_PRIVACY_LEVELS, AI_PROVIDERS, AiProvider, type AiPrivacyStrictness, MCP_DEFAULT_PORT, MCP_TERMS_VERSION, updateSettings, useSettings } from '../settings/settings';
import { vrcpa, type AiKeyStatus, type McpInfo } from '../platform/bridge';
import { ConfirmButton, ConfirmIconButton, Segmented, SelectField, SettingRow, Toggle } from './ui';
import { useModels } from '../ai/optionalModels';
import { DictKey, useT } from '../i18n';
import { MCP_TOOL_NAMES } from '../mcp/toolCatalog';
import { McpToolSettings } from './McpToolSettings';
import { APP_SHORT_NAME, MCP_SERVER_ID } from '../constants/brand';

const McpSection: React.FC<{
  id: string; title: string; description?: string; icon: React.ReactNode;
  badge?: React.ReactNode; children: React.ReactNode;
}> = ({ id, title, description, icon, badge, children }) => (
  <Accordion.Item id={id} className="mcp-section">
    <Accordion.Heading>
      <Accordion.Trigger className="mcp-section-trigger">
        <span className="mcp-section-icon" aria-hidden="true">{icon}</span>
        <span className="mcp-section-text">
          <span className="mcp-section-title">{title}</span>
          {description && <span className="mcp-section-description">{description}</span>}
        </span>
        {badge}
        <Accordion.Indicator />
      </Accordion.Trigger>
    </Accordion.Heading>
    <Accordion.Panel><Accordion.Body className="mcp-section-body">{children}</Accordion.Body></Accordion.Panel>
  </Accordion.Item>
);

const TERMS: DictKey[] = [
  'mcp.terms.1',
  'mcp.terms.2',
  'mcp.terms.3',
  'mcp.terms.4',
  'mcp.terms.5',
  'mcp.terms.6',
  'mcp.terms.7',
  'mcp.terms.8',
  'mcp.terms.9',
];

const PROVIDER_LABEL: Record<AiProvider, DictKey> = {
  anthropic: 'sb.provider.anthropic',
  openai: 'sb.provider.openai',
  gemini: 'sb.provider.gemini',
  compat: 'sb.provider.compat',
};

/** Shadowban 检测：服务商、模型与 API Key（Key 由主进程加密保存，页面只知道“是否已保存”） */
const ShadowbanSettingsGroup: React.FC = () => {
  const t = useT();
  const s = useSettings();
  const sb = s.shadowban;
  const [status, setStatus] = useState<AiKeyStatus | null>(null);
  const [keyText, setKeyText] = useState('');
  const [modelText, setModelText] = useState(sb.model);
  const [urlText, setUrlText] = useState(sb.baseUrl);
  const refresh = useCallback(() => {
    vrcpa?.aiKeyStatus?.().then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => setModelText(sb.model), [sb.model, sb.provider]);
  useEffect(() => setUrlText(sb.baseUrl), [sb.baseUrl]);

  const set = (patch: Partial<typeof sb>) => updateSettings({ shadowban: { ...sb, ...patch } });
  const hasKey = !!status?.keys[sb.provider];
  const needsKey = sb.provider !== 'compat';
  const legacyProviders = status?.legacyKeysNeedReentry ?? [];
  const legacyNames = legacyProviders.map((p) => t(PROVIDER_LABEL[p])).join(', ');
  const [keyBusy, setKeyBusy] = useState(false);
  const saveKey = async (value: string | null) => {
    if (!vrcpa?.aiSetKey || keyBusy) return;
    setKeyBusy(true);
    try {
      await vrcpa.aiSetKey(sb.provider, value);
      setKeyText('');
      refresh();
    } catch (err) {
      toast(t('toast.actionFailed', { err: (err as Error)?.message ?? String(err) }));
    } finally {
      setKeyBusy(false);
    }
  };

  return (
    <>
      <p className="settings-group-hint">{t('sb.desc')}</p>
      {legacyProviders.length > 0 && (
        <div className="sb-legacy-banner" role="alert">
          <ShieldAlert size={15} />
          <span>{t('sb.legacyReentryBanner', { providers: legacyNames })}</span>
        </div>
      )}
      <div className="settings-group">
        <SettingRow label={t('sb.enable')} description={t('sb.enableDesc')}>
          <Toggle ariaLabel={t('sb.enable')} isSelected={sb.enabled} onChange={(enabled) => set({ enabled })} />
        </SettingRow>
        <SettingRow label={t('sb.provider')} description={t('sb.providerDesc')}>
          <SelectField<AiProvider>
            ariaLabel={t('sb.provider')}
            value={sb.provider}
            onChange={(provider) => set({ provider, model: '' })}
            options={AI_PROVIDERS.map((p) => ({ id: p, label: t(PROVIDER_LABEL[p]) }))}
            className="setting-select"
          />
        </SettingRow>
        <SettingRow label={t('sb.model')} description={t('sb.modelDesc', { model: status?.defaults[sb.provider] ?? '' })}>
          <input
            className="vrcpa-input sb-text"
            value={modelText}
            placeholder={status?.defaults[sb.provider] ?? ''}
            aria-label={t('sb.model')}
            spellCheck={false}
            onChange={(e) => setModelText(e.target.value)}
            onBlur={() => modelText.trim() !== sb.model && set({ model: modelText.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        </SettingRow>
        {sb.provider === 'compat' && (
          <SettingRow label={t('sb.baseUrl')} description={t('sb.baseUrlDesc')}>
            <input
              className="vrcpa-input sb-text"
              value={urlText}
              placeholder={status?.compatUrl ?? ''}
              aria-label={t('sb.baseUrl')}
              spellCheck={false}
              onChange={(e) => setUrlText(e.target.value)}
              onBlur={() => urlText.trim() !== sb.baseUrl && set({ baseUrl: urlText.trim() })}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </SettingRow>
        )}
        <SettingRow
          label={t('sb.apiKey')}
          description={
            hasKey
              ? t(status?.encrypted ? 'sb.keySavedEnc' : 'sb.keySaved')
              : needsKey
                ? t('sb.keyMissing')
                : t('sb.keyOptional')
          }
        >
          <form
            className="sb-key"
            onSubmit={(e) => {
              e.preventDefault();
              if (keyText.trim()) saveKey(keyText.trim());
            }}
          >
            <input
              className="vrcpa-input sb-text"
              type="password"
              autoComplete="off"
              value={keyText}
              placeholder={hasKey ? '••••••••••••' : t('sb.keyPlaceholder')}
              aria-label={t('sb.apiKey')}
              onChange={(e) => setKeyText(e.target.value)}
            />
            <Button size="sm" variant="secondary" type="submit" isDisabled={!keyText.trim() || keyBusy}>
              <KeyRound size={12} /> {t('common.save')}
            </Button>
            {hasKey && (
              <ConfirmButton
                size="sm"
                variant="ghost"
                className="danger-hover"
                isDisabled={keyBusy}
                confirmLabel={t('common.confirmAgain')}
                onConfirm={() => void saveKey(null)}
              >
                {t('sb.keyClear')}
              </ConfirmButton>
            )}
          </form>
        </SettingRow>
      </div>
    </>
  );
};

/** 隐私遮挡：发给 AI 的图片先在本机遮挡敏感区域 */
const PrivacySettingsGroup: React.FC<{ onOpenExtra?: () => void }> = ({ onOpenExtra }) => {
  const t = useT();
  const s = useSettings();
  const privacy = s.mcp.privacy;
  const installed = useModels().some((m) => m.id === 'aicheck' && m.installed);
  const setPrivacy = (patch: Partial<typeof privacy>) =>
    updateSettings({ mcp: { ...s.mcp, privacy: { ...privacy, ...patch } } });

  return (
    <>
      <p className="settings-group-hint">{t('aip.desc')}</p>
      <div className="settings-group">
        <SettingRow label={t('aip.defaultManual')} description={t(privacy.auto ? 'aip.defaultAutoDesc' : 'aip.manualDesc')}>
          <Toggle ariaLabel={t('aip.defaultManual')} isSelected={!privacy.auto} onChange={(manual) => setPrivacy({ auto: !manual })} />
        </SettingRow>
        <SettingRow label={t('aip.strictness')} description={t(`aip.${privacy.strictness}Desc`)}>
          <Segmented<AiPrivacyStrictness>
            ariaLabel={t('aip.strictness')}
            value={privacy.strictness}
            onChange={(strictness) => setPrivacy({ strictness })}
            options={AI_PRIVACY_LEVELS.map(id => ({ id, label: t(`aip.${id}`) }))}
            fullWidth={false}
            className="aip-strictness"
          />
        </SettingRow>
        <SettingRow
          label={t('aip.model')}
          description={
            <span className={installed ? 'aip-model-status is-ready' : 'aip-model-status'}>
              {t(installed ? 'aip.modelReady' : 'aip.modelMissing')}
            </span>
          }
        >
          {!installed && onOpenExtra && (
            <Button size="sm" variant="secondary" onPress={onOpenExtra}>
              <Download size={12} /> {t('aip.openExtra')}
            </Button>
          )}
        </SettingRow>
      </div>
      <p className="form-hint aip-manual-hint">{t('aip.manualHint')}</p>
    </>
  );
};

const PrivacyBadge: React.FC = () => {
  const t = useT();
  const s = useSettings();
  const installed = useModels().some((m) => m.id === 'aicheck' && m.installed);
  const { auto, strictness } = s.mcp.privacy;
  const kind = auto ? (installed ? 'on' : 'error') : 'off';
  const key = !auto ? 'aip.manual' : installed ? `aip.${strictness}` as const : 'aip.badgeMissing';
  return <span className={`mcp-section-status is-${kind}`}>{t(key)}</span>;
};

/** 显示时可隐藏令牌（截图分享设置页时不泄露），复制时始终是完整内容 */
const CopyBlock: React.FC<{ title: string; hint?: string; code: string; secret?: string; reveal?: boolean }> = ({
  title,
  hint,
  code,
  secret,
  reveal,
}) => {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), []);
  return (
    <div className="mcp-code">
      <div className="mcp-code-head">
        <span className="mcp-code-title">{title}</span>
        <Button
          size="sm"
          variant="ghost"
          onPress={() => {
            navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              window.clearTimeout(copyTimerRef.current);
              copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
            }).catch((err) => {
              toast(t('toast.actionFailed', { err: (err as Error)?.message ?? String(err) }));
            });
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? t('mcp.copied') : t('mcp.copy')}
        </Button>
      </div>
      {hint && <p className="mcp-code-hint">{hint}</p>}
      <pre className="mcp-code-body">{secret && !reveal ? code.split(secret).join('•'.repeat(18)) : code}</pre>
    </div>
  );
};

/** 设置 → AI 接入（MCP）：用户协议、开关、端口、令牌与客户端配置 */
export const McpSettingsPanel: React.FC<{ isDesktop: boolean; onOpenExtra?: () => void }> = ({ isDesktop, onOpenExtra }) => {
  const t = useT();
  const s = useSettings();
  const consented = s.mcp.consentVersion >= MCP_TERMS_VERSION;
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [agreeRights, setAgreeRights] = useState(false);
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [portText, setPortText] = useState(String(s.mcp.port));
  const [portError, setPortError] = useState(false);

  const refresh = useCallback(() => {
    vrcpa?.mcpInfo?.().then(setInfo).catch(() => setInfo(null));
  }, []);

  useEffect(() => {
    refresh();
    const t1 = window.setTimeout(refresh, 400);
    return () => window.clearTimeout(t1);
  }, [refresh, s.mcp.enabled, s.mcp.port, s.mcp.consentVersion]);
  useEffect(() => vrcpa?.onMcpStatus?.(() => refresh()), [refresh]);
  useEffect(() => setPortText(String(s.mcp.port)), [s.mcp.port]);

  if (!isDesktop) return <p className="form-hint">{t('settings.desktopOnly')}</p>;

  if (!consented) {
    return (
      <div className="mcp-consent">
        <div className="mcp-consent-head">
          <ShieldAlert size={18} />
          <div>
            <h4>{t('mcp.termsTitle')}</h4>
            <p>{t('mcp.termsIntro')}</p>
          </div>
        </div>
        <ol className="mcp-terms" tabIndex={0} aria-label={t('mcp.termsTitle')}>
          {TERMS.map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ol>
        <div className="mcp-consent-checks">
          <Checkbox isSelected={agreeTerms} onChange={setAgreeTerms} className="vrcpa-checkbox">
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              {t('mcp.agreeTerms')}
            </Checkbox.Content>
          </Checkbox>
          <Checkbox isSelected={agreeRights} onChange={setAgreeRights} className="vrcpa-checkbox">
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              {t('mcp.agreeRights')}
            </Checkbox.Content>
          </Checkbox>
        </div>
        <div className="mcp-consent-actions">
          <Button
            variant="primary"
            size="sm"
            isDisabled={!agreeTerms || !agreeRights}
            onPress={() =>
              updateSettings({
                mcp: { ...s.mcp, enabled: true, consentVersion: MCP_TERMS_VERSION, consentAt: new Date().toISOString() },
              })
            }
          >
            <Bot size={14} /> {t('mcp.acceptEnable')}
          </Button>
        </div>
      </div>
    );
  }

  const port = info?.port ?? s.mcp.port;
  const url = `http://127.0.0.1:${port}/mcp`;
  const token = info?.token ?? '';
  const status = !s.mcp.enabled
    ? t('mcp.statusOff')
    : info?.error === 'port_in_use'
      ? t('mcp.statusPortInUse', { port })
      : info?.error
        ? t('mcp.statusError', { err: info.error })
        : info?.running
          ? t('mcp.statusRunning', { url })
          : t('mcp.statusStarting');
  const statusKind = !s.mcp.enabled ? 'off' : info?.error ? 'error' : info?.running ? 'on' : 'off';

  const claudeCode = `claude mcp add --transport http ${MCP_SERVER_ID} ${url} --header "Authorization: Bearer ${token}"`;
  const httpJson = JSON.stringify(
    { mcpServers: { [MCP_SERVER_ID]: { url, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2
  );
  const isNativeStdio = info?.bridgePath === '--mcp-stdio';
  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_ID]: isNativeStdio
          ? {
              command: info?.exePath ?? `${APP_SHORT_NAME}.exe`,
              args: ['--mcp-stdio'],
              env: { VRCPA_MCP_PORT: String(port), VRCPA_MCP_TOKEN: token },
            }
          : {
              command: info?.exePath ?? `${APP_SHORT_NAME}.exe`,
              args: [info?.bridgePath ?? 'mcp-stdio.cjs'],
              env: { ELECTRON_RUN_AS_NODE: '1', VRCPA_MCP_PORT: String(port), VRCPA_MCP_TOKEN: token },
            },
      },
    },
    null,
    2
  );

  const applyPort = () => {
    const n = Math.round(Number(portText));
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) {
      setPortError(false);
      updateSettings({ mcp: { ...s.mcp, port: n } });
    } else {
      setPortError(true);
      setPortText(String(s.mcp.port));
    }
  };

  return (
    <>
      <p className="settings-group-hint">{t('mcp.desc')}</p>
      <Accordion className="mcp-sections" allowsMultipleExpanded hideSeparator defaultExpandedKeys={['connection']}>
        <McpSection id="connection" title={t('mcp.connection')} description={t('mcp.connectionDesc')} icon={<Plug size={16} />}
          badge={<span className={`mcp-section-status is-${statusKind}`}>{t(!s.mcp.enabled ? 'mcp.statusOff' : info?.error ? 'mcp.connectionError' : info?.running ? 'mcp.connectionOn' : 'mcp.statusStarting')}</span>}>
          <div className="settings-group">
            <SettingRow label={t('mcp.enable')} description={<span className={`mcp-status is-${statusKind}`}>{status}</span>}>
              <Toggle ariaLabel={t('mcp.enable')} isSelected={s.mcp.enabled} onChange={(enabled) => updateSettings({ mcp: { ...s.mcp, enabled } })} />
            </SettingRow>
            <SettingRow
              label={t('mcp.port')}
              description={
                portError
                  ? <span className="form-hint is-error" role="alert">{t('mcp.portRange')}</span>
                  : t('mcp.portDesc', { port: MCP_DEFAULT_PORT })
              }
            >
              <input
                className="vrcpa-input mcp-port"
                inputMode="numeric"
                value={portText}
                aria-label={t('mcp.port')}
                aria-invalid={portError || undefined}
                onChange={(e) => {
                  setPortText(e.target.value.replace(/\D/g, '').slice(0, 5));
                  if (portError) setPortError(false);
                }}
                onBlur={applyPort}
                onKeyDown={(e) => e.key === 'Enter' && applyPort()}
              />
            </SettingRow>
            <SettingRow label={t('mcp.token')} description={t('mcp.tokenDesc')}>
              <div className="mcp-token">
                <code className="mcp-token-value">{token ? (showToken ? token : '•'.repeat(18)) : '—'}</code>
                <Button size="sm" variant="ghost" isIconOnly aria-label={showToken ? t('mcp.hide') : t('mcp.show')} onPress={() => setShowToken((v) => !v)}>
                  {showToken ? <EyeOff size={13} /> : <Eye size={13} />}
                </Button>
                <ConfirmIconButton
                  icon={<RefreshCw size={13} />}
                  label={t('mcp.regen')}
                  confirmLabel={t('common.confirmAgain')}
                  className="danger-hover"
                  onPress={() => {
                    void vrcpa?.mcpRegenToken?.().then(() => {
                      refresh();
                      toast(t('toast.tokenRegenerated'));
                    }).catch((err) => {
                      toast(t('toast.actionFailed', { err: (err as Error)?.message ?? String(err) }));
                    });
                  }}
                />
              </div>
            </SettingRow>
          </div>
        </McpSection>

        {s.mcp.enabled && token && (
          <McpSection id="clients" title={t('mcp.connect')} description={t('mcp.clientsSummary')} icon={<Bot size={16} />}>
            <div className="mcp-codes">
              <CopyBlock title="Claude Code" code={claudeCode} secret={token} reveal={showToken} />
              <CopyBlock title={t('mcp.httpClients')} hint={t('mcp.httpHint')} code={httpJson} secret={token} reveal={showToken} />
              <CopyBlock
                title={t('mcp.stdioClients')}
                hint={t(isNativeStdio ? 'mcp.stdioNativeHint' : 'mcp.stdioHint')}
                code={stdioJson}
                secret={token}
                reveal={showToken}
              />
            </div>
          </McpSection>
        )}

        <McpSection id="tools" title={t('mcp.tools.title')} description={t('mcp.tools.summary')} icon={<Wrench size={16} />}
          badge={<span className="mcp-tool-count">{t('mcp.tools.count', { enabled: MCP_TOOL_NAMES.length - s.mcp.disabledTools.length, total: MCP_TOOL_NAMES.length })}</span>}>
          <McpToolSettings />
        </McpSection>

        <McpSection id="privacy" title={t('aip.title')} description={t('aip.summary')} icon={<ScanEye size={16} />}
          badge={<PrivacyBadge />}>
          <PrivacySettingsGroup onOpenExtra={onOpenExtra} />
        </McpSection>

        <McpSection id="shadowban" title={t('sb.title')} description={t('mcp.shadowbanSummary')} icon={<SlidersHorizontal size={16} />}>
          <ShadowbanSettingsGroup />
        </McpSection>

        <McpSection id="agreement" title={t('mcp.agreement')} description={t('mcp.agreementSummary')} icon={<ShieldCheck size={16} />}>
          <div className="settings-group mcp-consented">
            <span>{t('mcp.consentedAt', { date: s.mcp.consentAt ? new Date(s.mcp.consentAt).toLocaleString() : '—' })}</span>
            <ConfirmButton
              size="sm"
              variant="ghost"
              className="danger-hover"
              confirmLabel={t('common.confirmAgain')}
              onConfirm={() => updateSettings({ mcp: { ...s.mcp, enabled: false, consentVersion: 0, consentAt: null } })}
            >
              {t('mcp.revoke')}
            </ConfirmButton>
          </div>
        </McpSection>
      </Accordion>
    </>
  );
};
