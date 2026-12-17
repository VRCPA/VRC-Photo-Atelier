import React from 'react';
import { Button, Card, Kbd } from '@heroui/react';
import { FolderOpen, FolderPlus, Loader2, Settings2, X } from 'lucide-react';
import { AppLogo } from './AppLogo';
import { IconButton } from './ui';
import { SIDECAR_EXT } from '../workspace/workspace';
import { vrcpa } from '../platform/bridge';
import { useT } from '../i18n';
import { APP_NAME } from '../constants/brand';

interface WelcomeScreenProps {
  recent: string[];
  busy: boolean;
  error: string | null;
  onChoose: () => void;
  onOpen: (dir: string) => void;
  onForget: (dir: string) => void;
  onOpenSettings: () => void;
  hasUpdate?: boolean;
}

/** 启动页：选择工作目录（照片与 .vrcpa 保存文件都放在这里） */
export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({ recent, busy, error, onChoose, onOpen, onForget, onOpenSettings, hasUpdate = false }) => {
  const t = useT();
  const isMac = vrcpa?.platform === 'darwin' || (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform));
  const [before, after] = t('welcome.desc2', { ext: '\u0000', keys: '\u0001' }).split('\u0001');
  const renderExt = (s: string) =>
    s.split('\u0000').flatMap((part, i) => (i === 0 ? [part] : [<code key={i}>{SIDECAR_EXT}</code>, part]));

  return (
    <div className="welcome-screen">
      <div className="window-drag-strip" />
      <div className="welcome-corner">
        <IconButton
          icon={<Settings2 size={16} />}
          label={t('settings.title')}
          tip={hasUpdate ? `${t('settings.title')} · ${t('about.badgeNew')}` : t('settings.title')}
          className={hasUpdate ? 'settings-btn has-update' : 'settings-btn'}
          onPress={onOpenSettings}
        />
      </div>
      <Card className="welcome-card">
        <Card.Header className="welcome-brand">
          <AppLogo className="welcome-logo" />
          <div>
            <Card.Title className="welcome-title">{APP_NAME}</Card.Title>
            <Card.Description>{t('welcome.subtitle')}</Card.Description>
          </div>
        </Card.Header>
        <Card.Content className="welcome-content">
          <p className="welcome-desc">{t('welcome.desc1')}</p>
          <p className="welcome-desc">
            {renderExt(before)}
            <Kbd className="vrcpa-kbd">{isMac ? '⌘' : 'Ctrl'}</Kbd>+<Kbd className="vrcpa-kbd">S</Kbd>
            {renderExt(after ?? '')}
          </p>

          <Button variant="primary" size="lg" fullWidth onPress={onChoose} isDisabled={busy} className="welcome-main-btn">
            {busy ? <Loader2 size={16} className="spin" /> : <FolderPlus size={16} />}
            {t('welcome.choose')}
          </Button>

          {error && (
            <div className="welcome-error" role="alert">
              {error}
            </div>
          )}

          {recent.length > 0 && (
            <div className="welcome-recent">
              <div className="welcome-recent-title">{t('welcome.recent')}</div>
              {recent.map((dir) => (
                <div key={dir} className="welcome-recent-item">
                  <button type="button" className="welcome-recent-open" onClick={() => onOpen(dir)} disabled={busy} title={dir}>
                    <FolderOpen size={15} />
                    <span className="welcome-recent-name">{dir.split(/[\\/]/).filter(Boolean).pop()}</span>
                    <span className="welcome-recent-path">{dir}</span>
                  </button>
                  <IconButton icon={<X size={13} />} label={t('welcome.forget')} onPress={() => onForget(dir)} />
                </div>
              ))}
            </div>
          )}
        </Card.Content>
      </Card>
    </div>
  );
};
