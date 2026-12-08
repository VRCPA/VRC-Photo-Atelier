import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Button, Card, Chip, Disclosure, Link, Spinner } from '@heroui/react';
import { ArrowUpRight, Check, Copy, ExternalLink, Lock, RefreshCw, Scale } from 'lucide-react';
import MIT_PACKAGES from 'virtual:mit-packages';
import { ABOUT_META, APP_INFO, runUpdateCheck, useUpdateCheckState } from '../about/aboutMeta';
import { vrcpa } from '../platform/bridge';
import { updateSettings, useSettings } from '../settings/settings';
import { useT } from '../i18n';
import { AppLogo } from './AppLogo';
import { IconButton, SettingRow, Tip, Toggle } from './ui';

const GitHubMark: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11.08 11.08 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.77.11 3.06.74.81 1.19 1.84 1.19 3.1 0 4.43-2.7 5.4-5.27 5.69.42.36.79 1.07.79 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
  </svg>
);

const DiscordMark: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04A19.74 19.74 0 0 0 3.66 4.37a.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 6 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.22-2a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.08.08 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.08.08 0 0 1 .08.01c.12.1.24.2.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.37 1.22 2a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
  </svg>
);

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '');
}

/** 设置 → 关于：应用信息、GitHub 检查更新（预留）、仓库与 Discord 群组、贡献者 */
export const AboutSettingsPanel: React.FC = () => {
  const t = useT();
  const s = useSettings();
  const { checking, result: updateResult } = useUpdateCheckState();
  const [copiedId, setCopiedId] = useState<'repo' | 'discord' | null>(null);
  const mounted = useRef(true);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const isDesktop = !!vrcpa;
  const isPrivateRepo = ABOUT_META.repository.visibility !== 'public';

  const handleCheckUpdate = () => {
    void runUpdateCheck();
  };

  const handleCopy = (id: 'repo' | 'discord', value: string) => {
    navigator.clipboard.writeText(value).then(() => {
      if (!mounted.current) return;
      setCopiedId(id);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => {
        if (mounted.current) setCopiedId(null);
      }, 1600);
    }).catch(() => {});
  };

  const updateBadge = (() => {
    if (updateResult?.status === 'update-available') {
      return <Chip size="sm" variant="soft" color="accent">{t('about.badgeNew')}</Chip>;
    }
    if (updateResult?.status === 'up-to-date') {
      return <Chip size="sm" variant="soft" color="success">{t('about.badgeLatest')}</Chip>;
    }
    if (isPrivateRepo || updateResult?.status === 'private-repo') {
      return (
        <Chip size="sm" variant="soft" color="warning" className="about-chip-icon">
          <Lock size={11} aria-hidden="true" />
          {t('about.badgePrivate')}
        </Chip>
      );
    }
    return null;
  })();

  const updateFeedback = (() => {
    if (!updateResult) return null;
    switch (updateResult.status) {
      case 'private-repo':
        return <p className="about-update-note">{t('about.updatePrivateHint')}</p>;
      case 'up-to-date':
        return <p className="about-update-note is-success">{t('about.updateUpToDate', { version: updateResult.latestVersion })}</p>;
      case 'update-available':
        return (
          <div className="about-update-available">
            <span className="about-update-note is-accent">
              {t('about.updateAvailable', { version: updateResult.latestVersion })}
            </span>
            <Link
              href={updateResult.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="button button--sm button--primary about-link-btn"
            >
              {t('about.viewRelease')} <ExternalLink size={12} aria-hidden="true" />
            </Link>
          </div>
        );
      case 'no-release':
        return <p className="about-update-note">{t('about.updateNoRelease')}</p>;
      case 'rate-limited':
        return <p className="about-update-note is-warning">{t('about.updateRateLimited')}</p>;
      case 'error':
        return (
          <p className="about-update-note is-danger">
            {t('about.updateError', { err: updateResult.message })}
          </p>
        );
    }
  })();

  return (
    <div className="about-panel">
      <Card className="about-hero">
        <Card.Header className="about-hero-header">
          <div className="about-hero-brand">
            <AppLogo className="about-hero-logo" />
            <Card.Title className="about-hero-title">{APP_INFO.name}</Card.Title>
          </div>
          <div className="about-hero-badges">
            <Chip size="sm" variant="soft" className="mono">
              v{APP_INFO.version}
            </Chip>
            <Chip size="sm" variant="soft">
              {APP_INFO.license}
            </Chip>
          </div>
        </Card.Header>
      </Card>

      <h4 className="settings-group-title">{t('about.groupUpdates')}</h4>
      <div className="settings-group">
        <SettingRow
          label={
            <span className="about-row-heading">
              <span>{t('about.updateTitle')}</span>
              {updateBadge}
            </span>
          }
          description={
            <>
              <span className="mono">{t('about.updateVersion', { version: APP_INFO.version })}</span>
              {isPrivateRepo && !updateResult && (
                <span className="about-inline-hint">{t('about.updatePrivateHint')}</span>
              )}
            </>
          }
        >
          <Button
            size="sm"
            variant="secondary"
            isDisabled={checking}
            onPress={handleCheckUpdate}
          >
            {checking ? <Spinner size="sm" /> : <RefreshCw size={13} aria-hidden="true" />}
            {checking ? t('about.checking') : t('about.checkUpdate')}
          </Button>
        </SettingRow>
        <div role="status" aria-live="polite" className={updateFeedback ? 'about-update-status' : 'about-update-status is-empty'}>
          {updateFeedback}
        </div>
        <SettingRow
          label={t('about.autoCheckUpdate')}
          description={isDesktop ? t('about.autoCheckUpdateDesc') : t('settings.desktopOnly')}
          disabled={!isDesktop}
        >
          <Toggle
            ariaLabel={t('about.autoCheckUpdate')}
            isSelected={s.autoCheckUpdate}
            isDisabled={!isDesktop}
            onChange={(autoCheckUpdate) => updateSettings({ autoCheckUpdate })}
          />
        </SettingRow>
      </div>

      <h4 className="settings-group-title">{t('about.groupLinks')}</h4>
      <div className="settings-group">
        <SettingRow
          label={
            <span className="about-row-heading">
              <span className="about-brand-icon" aria-hidden="true">
                <GitHubMark size={15} />
              </span>
              <span>{t('about.repo')}</span>
              {isPrivateRepo && (
                <Chip size="sm" variant="soft" className="about-chip-icon">
                  <Lock size={11} aria-hidden="true" />
                  {t('about.badgePrivate')}
                </Chip>
              )}
            </span>
          }
          description={<span className="about-url mono">{displayUrl(ABOUT_META.repository.url)}</span>}
        >
          <div className="about-row-actions">
            <IconButton
              icon={copiedId === 'repo' ? <Check size={13} /> : <Copy size={13} />}
              label={t('about.copyRepoUrl')}
              tip={copiedId === 'repo' ? t('about.copied') : t('about.copyRepoUrl')}
              onPress={() => handleCopy('repo', ABOUT_META.repository.url)}
            />
            <Link
              href={ABOUT_META.repository.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('about.openRepo')} ${t('about.repo')}`}
              className="button button--sm button--secondary about-link-btn"
            >
              {t('about.openRepo')} <ExternalLink size={12} aria-hidden="true" />
            </Link>
          </div>
        </SettingRow>

        <SettingRow
          label={
            <span className="about-row-heading">
              <span className="about-brand-icon is-discord" aria-hidden="true">
                <DiscordMark size={15} />
              </span>
              <span>{t('about.discord')}</span>
            </span>
          }
          description={
            <>
              <span>{t('about.discordDesc')}</span>
              <span className="about-url mono">{displayUrl(ABOUT_META.community.discordUrl)}</span>
            </>
          }
        >
          <div className="about-row-actions">
            <IconButton
              icon={copiedId === 'discord' ? <Check size={13} /> : <Copy size={13} />}
              label={t('about.copyDiscordUrl')}
              tip={copiedId === 'discord' ? t('about.copied') : t('about.copyDiscordUrl')}
              onPress={() => handleCopy('discord', ABOUT_META.community.discordUrl)}
            />
            <Link
              href={ABOUT_META.community.discordUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('about.joinDiscord')} ${t('about.discord')}`}
              className="button button--sm button--secondary about-link-btn"
            >
              {t('about.joinDiscord')} <ExternalLink size={12} aria-hidden="true" />
            </Link>
          </div>
        </SettingRow>
      </div>

      <div className="about-section-head">
        <h4 className="settings-group-title">{t('about.groupContributors')}</h4>
        <span className="about-section-hint">{t('about.contributorsHint')}</span>
      </div>
      <div className="settings-group about-contributors-group">
        <ul role="list" className="about-contributors-list">
          {ABOUT_META.contributors.map((contributor) => (
            <li key={contributor.login} className="about-contributor-item">
              <Tip tip={t('about.openGithubProfile', { login: contributor.login })} placement="top">
                <Link
                  href={contributor.profileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('about.openGithubProfile', { login: contributor.login })}
                  className="about-contributor-link"
                >
                  <Chip size="md" variant="secondary" className="about-contributor-chip">
                    <Avatar size="sm" className="about-contributor-avatar">
                      <Avatar.Image
                        src={contributor.avatarUrl}
                        alt={contributor.login}
                        crossOrigin="anonymous"
                        referrerPolicy="no-referrer"
                      />
                      <Avatar.Fallback>{initials(contributor.login)}</Avatar.Fallback>
                    </Avatar>
                    <Chip.Label className="about-contributor-login">{contributor.login}</Chip.Label>
                    <ArrowUpRight size={12} className="about-contributor-ext" aria-hidden="true" />
                  </Chip>
                </Link>
              </Tip>
            </li>
          ))}
        </ul>
      </div>

      <div className="settings-group about-mit-group">
        <Disclosure className="about-mit-disclosure">
          <Disclosure.Heading className="about-mit-heading">
            <Disclosure.Trigger className="about-mit-trigger">
              <span className="about-mit-trigger-main">
                <span className="about-brand-icon about-mit-icon" aria-hidden="true">
                  <Scale size={14} />
                </span>
                <span className="about-mit-title">{t('about.mitTitle')}</span>
                <Chip size="sm" variant="soft" className="about-mit-count mono">
                  {t('about.mitCount', { count: MIT_PACKAGES.length })}
                </Chip>
              </span>
              <Disclosure.Indicator className="about-mit-indicator" />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content className="about-mit-content">
            <Disclosure.Body className="about-mit-body">
              <p className="about-mit-desc">{t('about.mitDesc')}</p>
              <ul role="list" className="about-mit-list">
                {MIT_PACKAGES.map((pkg) => (
                  <li key={`${pkg.name}@${pkg.version}`} className="about-mit-item">
                    <div className="about-mit-item-summary">
                    <div className="about-mit-pkg">
                      {pkg.url ? (
                        <Link
                          href={pkg.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t('about.mitOpenRepo', { name: pkg.name })}
                          className="about-mit-link"
                        >
                          <span className="about-mit-name mono">{pkg.name}</span>
                          <ArrowUpRight size={11} className="about-mit-ext" aria-hidden="true" />
                        </Link>
                      ) : (
                        <span className="about-mit-name mono">{pkg.name}</span>
                      )}
                      {pkg.copyright && (
                        <span className="about-mit-copyright">{pkg.copyright}</span>
                      )}
                    </div>
                    <div className="about-mit-meta">
                      {pkg.version && <span className="about-mit-version mono">v{pkg.version}</span>}
                      <Chip size="sm" variant="soft" className="about-mit-license">
                        {pkg.license}
                      </Chip>
                    </div>
                    </div>
                    <details className="about-license-details">
                      <summary>{t('about.mitReadLicense', { name: pkg.name })}</summary>
                      <pre className="about-license-text" tabIndex={0}>{pkg.text}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      </div>
    </div>
  );
};
