import React, { useCallback, useEffect, useState } from 'react';
import { Button, Checkbox } from '@heroui/react';
import { Bot, Check, Copy, Eye, EyeOff, RefreshCw, ShieldAlert } from 'lucide-react';
import { MCP_DEFAULT_PORT, MCP_TERMS_VERSION, updateSettings, useSettings } from '../settings/settings';
import { rps, type McpInfo } from '../workspace/bridge';
import { SettingRow, Toggle } from './ui';
import { DictKey, useT } from '../i18n';

const TERMS: DictKey[] = [
  'mcp.terms.1',
  'mcp.terms.2',
  'mcp.terms.3',
  'mcp.terms.4',
  'mcp.terms.5',
  'mcp.terms.6',
  'mcp.terms.7',
  'mcp.terms.8',
];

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
              window.setTimeout(() => setCopied(false), 1500);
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
export const McpSettingsPanel: React.FC<{ isDesktop: boolean }> = ({ isDesktop }) => {
  const t = useT();
  const s = useSettings();
  const consented = s.mcp.consentVersion >= MCP_TERMS_VERSION;
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [agreeRights, setAgreeRights] = useState(false);
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [portText, setPortText] = useState(String(s.mcp.port));

  const refresh = useCallback(() => {
    rps?.mcpInfo?.().then(setInfo).catch(() => setInfo(null));
  }, []);

  useEffect(() => {
    refresh();
    const t1 = window.setTimeout(refresh, 400);
    return () => window.clearTimeout(t1);
  }, [refresh, s.mcp.enabled, s.mcp.port, s.mcp.consentVersion]);
  useEffect(() => rps?.onMcpStatus?.(() => refresh()), [refresh]);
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
          <Checkbox isSelected={agreeTerms} onChange={setAgreeTerms} className="rps-checkbox">
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              {t('mcp.agreeTerms')}
            </Checkbox.Content>
          </Checkbox>
          <Checkbox isSelected={agreeRights} onChange={setAgreeRights} className="rps-checkbox">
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

  const claudeCode = `claude mcp add --transport http rom-photo-studio ${url} --header "Authorization: Bearer ${token}"`;
  const httpJson = JSON.stringify(
    { mcpServers: { 'rom-photo-studio': { url, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2
  );
  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        'rom-photo-studio': {
          command: info?.exePath ?? 'RPS.exe',
          args: [info?.bridgePath ?? 'mcp-stdio.cjs'],
          env: { ELECTRON_RUN_AS_NODE: '1', RPS_MCP_PORT: String(port), RPS_MCP_TOKEN: token },
        },
      },
    },
    null,
    2
  );

  const applyPort = () => {
    const n = Math.round(Number(portText));
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) updateSettings({ mcp: { ...s.mcp, port: n } });
    else setPortText(String(s.mcp.port));
  };

  return (
    <>
      <p className="settings-group-hint">{t('mcp.desc')}</p>
      <div className="settings-group">
        <SettingRow label={t('mcp.enable')} description={<span className={`mcp-status is-${statusKind}`}>{status}</span>}>
          <Toggle ariaLabel={t('mcp.enable')} isSelected={s.mcp.enabled} onChange={(enabled) => updateSettings({ mcp: { ...s.mcp, enabled } })} />
        </SettingRow>
        <SettingRow label={t('mcp.port')} description={t('mcp.portDesc', { port: MCP_DEFAULT_PORT })}>
          <input
            className="rps-input mcp-port"
            inputMode="numeric"
            value={portText}
            aria-label={t('mcp.port')}
            onChange={(e) => setPortText(e.target.value.replace(/\D/g, '').slice(0, 5))}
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
            <Button
              size="sm"
              variant="ghost"
              isIconOnly
              aria-label={t('mcp.regen')}
              onPress={() => rps?.mcpRegenToken?.().then(refresh)}
            >
              <RefreshCw size={13} />
            </Button>
          </div>
        </SettingRow>
      </div>

      {s.mcp.enabled && token && (
        <>
          <h4 className="settings-group-title">{t('mcp.connect')}</h4>
          <div className="mcp-codes">
            <CopyBlock title="Claude Code" code={claudeCode} secret={token} reveal={showToken} />
            <CopyBlock title={t('mcp.httpClients')} hint={t('mcp.httpHint')} code={httpJson} secret={token} reveal={showToken} />
            <CopyBlock title={t('mcp.stdioClients')} hint={t('mcp.stdioHint')} code={stdioJson} secret={token} reveal={showToken} />
          </div>
        </>
      )}

      <h4 className="settings-group-title">{t('mcp.agreement')}</h4>
      <div className="settings-group mcp-consented">
        <span>{t('mcp.consentedAt', { date: s.mcp.consentAt ? new Date(s.mcp.consentAt).toLocaleString() : '—' })}</span>
        <Button
          size="sm"
          variant="ghost"
          className="danger-hover"
          onPress={() => updateSettings({ mcp: { ...s.mcp, enabled: false, consentVersion: 0, consentAt: null } })}
        >
          {t('mcp.revoke')}
        </Button>
      </div>
    </>
  );
};
