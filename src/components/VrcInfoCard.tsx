import React, { useState } from 'react';
import { ChevronDown, Clock, ExternalLink, Globe2, Info, MapPin, User, Users } from 'lucide-react';
import type { VrcMeta } from '../types/editor';
import { vrchatWorldUrl } from '../vrchat/metadata';
import { IconButton } from './ui';
import { LOCALE_TAG, getLocale, useT } from '../i18n';

interface Props {
  meta: VrcMeta;
  collapsed: boolean;
  onToggle: () => void;
  onCopy: (text: string) => void;
}

const fmtDate = (iso?: string) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(LOCALE_TAG[getLocale()], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/** 画布右上角：VRChat 截图的世界 / 拍摄者 / 时间 / 同房玩家（可折叠） */
export const VrcInfoCard: React.FC<Props> = ({ meta, collapsed, onToggle, onCopy }) => {
  const t = useT();
  const [showPlayers, setShowPlayers] = useState(false);
  const worldUrl = meta.worldId ? vrchatWorldUrl(meta.worldId) : null;
  const taken = fmtDate(meta.takenAt);
  const players = meta.players ?? [];

  const Copyable: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => (
    <button type="button" className={`vrc-copy ${className}`} title={t('vrc.copy')} onClick={() => onCopy(text)}>
      {text}
    </button>
  );

  return (
    <div
      className={`vrc-card ${collapsed ? 'is-collapsed' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="vrc-card-head"
        aria-expanded={!collapsed}
        onClick={onToggle}
        title={collapsed ? t('vrc.expand') : t('vrc.collapse')}
      >
        <Info size={14} className="vrc-head-icon" />
        <span className="vrc-head-title">{t('vrc.cardTitle')}</span>
        <ChevronDown size={14} className="vrc-chevron" />
      </button>

      {!collapsed && (
        <div className="vrc-card-body">
          <dl className="vrc-rows">
            <div>
              <dt>
                <Globe2 size={12} /> {t('vrc.world')}
              </dt>
              <dd>
                {meta.world ? (
                  <>
                    <Copyable text={meta.world} className="is-strong" />
                    {worldUrl && (
                      <IconButton
                        icon={<ExternalLink size={12} />}
                        label={t('vrc.openWorld')}
                        onPress={() => window.open(worldUrl, '_blank', 'noopener')}
                        className="vrc-link-btn"
                      />
                    )}
                  </>
                ) : (
                  <span className="vrc-muted">{t('vrc.noWorld')}</span>
                )}
              </dd>
            </div>
            {meta.author && (
              <div>
                <dt>
                  <User size={12} /> {t('vrc.author')}
                </dt>
                <dd>
                  <Copyable text={meta.author} />
                </dd>
              </div>
            )}
            {taken && (
              <div>
                <dt>
                  <Clock size={12} /> {t('vrc.taken')}
                </dt>
                <dd className="vrc-num">{taken}</dd>
              </div>
            )}
            {meta.region && (
              <div>
                <dt>
                  <MapPin size={12} /> {t('vrc.region')}
                </dt>
                <dd className="vrc-num">{meta.region.toUpperCase()}</dd>
              </div>
            )}
          </dl>

          {players.length > 0 && (
            <div className="vrc-players">
              <button type="button" className="vrc-players-toggle" aria-expanded={showPlayers} onClick={() => setShowPlayers((v) => !v)}>
                <Users size={12} />
                {t('vrc.players', { n: players.length })}
                <ChevronDown size={12} className={`vrc-chevron ${showPlayers ? 'is-open' : ''}`} />
              </button>
              {showPlayers && (
                <div className="vrc-player-list">
                  {players.map((name, i) => (
                    <Copyable key={`${name}-${i}`} text={name} className="vrc-player" />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
