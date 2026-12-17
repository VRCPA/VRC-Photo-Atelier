import React, { useState } from 'react';
import { Button, Tooltip } from '@heroui/react';
import { ChevronDown, ChevronRight, Clock, ExternalLink, EyeOff, Globe2, Info, Loader2, MapPin, RefreshCw, ScanEye, User, Users } from 'lucide-react';
import type { VrcMeta } from '../types/editor';
import type { ShadowbanResult } from '../platform/bridge';
import { vrchatWorldUrl } from '../vrchat/metadata';
import { IconButton } from './ui';
import { DictKey, LOCALE_TAG, getLocale, useT } from '../i18n';
import { guideAnchor } from '../guide/anchors';

export type ShadowbanState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; result: ShadowbanResult }
  | { status: 'error'; error: string; message?: string };

const SB_ERRORS = ['nokey', 'auth', 'rate', 'model', 'network', 'timeout', 'refusal', 'parse', 'baseUrl', 'consent', 'disabled'];
/** 这些错误需要用户去设置里处理 */
const SB_FIX_IN_SETTINGS = ['nokey', 'auth', 'model', 'baseUrl', 'consent', 'disabled'];

/** 普通元素（非 Button）上的悬停提示 */
const SbTip: React.FC<{ tip: React.ReactNode; className: string; onClick?: () => void; children: React.ReactNode }> = ({
  tip,
  className,
  onClick,
  children,
}) => (
  <Tooltip delay={300} closeDelay={0}>
    <Tooltip.Trigger className={className} onClick={onClick}>
      {children}
    </Tooltip.Trigger>
    <Tooltip.Content placement="bottom" className="vrcpa-tooltip">
      {tip}
    </Tooltip.Content>
  </Tooltip>
);

/** 照片详情里的一行：被 Shadowban 几率 + 重新检测 */
const ShadowbanRow: React.FC<{ state: ShadowbanState; onRecheck: () => void; onOpenSettings: () => void }> = ({
  state,
  onRecheck,
  onOpenSettings,
}) => {
  const t = useT();
  const loading = state.status === 'loading';
  let value: React.ReactNode;
  if (state.status === 'idle' || state.status === 'loading') {
    value = (
      <span className="sb-value is-loading">
        <Loader2 size={12} className="sb-spin" /> {t('sb.checking')}
      </span>
    );
  } else if (state.status === 'error') {
    const key = (SB_ERRORS.includes(state.error) ? `sb.err.${state.error}` : 'sb.err.unknown') as DictKey;
    const fix = SB_FIX_IN_SETTINGS.includes(state.error);
    value = fix ? (
      <Tooltip delay={300} closeDelay={0}>
        <Tooltip.Trigger>
          <button type="button" className="sb-value is-error is-link" onClick={onOpenSettings}>
            {t(key)}
          </button>
        </Tooltip.Trigger>
        <Tooltip.Content placement="bottom" className="vrcpa-tooltip">
          {state.message || t(key)}
        </Tooltip.Content>
      </Tooltip>
    ) : (
      <SbTip tip={state.message || t(key)} className="sb-value is-error">
        {t(key)}
      </SbTip>
    );
  } else {
    const r = state.result;
    const level = r.probability <= 20 ? 'low' : r.probability <= 45 ? 'medium' : 'high';
    value = (
      <SbTip
        className={`sb-value is-${level}`}
        tip={
          <div className="sb-tip">
            {r.reason && <p>{r.reason}</p>}
            <p className="sb-tip-foot">{t('sb.disclaimer', { model: r.model })}</p>
          </div>
        }
      >
        {r.probability}%
      </SbTip>
    );
  }
  return (
    <div className="sb-row">
      <span className="sb-label">
        <EyeOff size={12} /> {t('sb.label')}
      </span>
      {value}
      <Button size="sm" variant="ghost" className="sb-recheck" isDisabled={loading} onPress={onRecheck}>
        <RefreshCw size={12} /> {t('sb.recheck')}
      </Button>
    </div>
  );
};

interface Props {
  meta?: VrcMeta;
  /** 开启 Shadowban 检测时传入 */
  shadowban?: { state: ShadowbanState; onRecheck: () => void; onOpenSettings: () => void };
  onOpenAiVisibility?: () => void;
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

const Copyable: React.FC<{ text: string; title: string; className?: string; onCopy: (text: string) => void }> = ({
  text,
  title,
  className = '',
  onCopy,
}) => (
  <button type="button" className={`vrc-copy ${className}`} title={title} onClick={() => onCopy(text)}>
    {text}
  </button>
);

/** 画布右上角的可折叠图片信息卡 */
const VrcInfoCardImpl: React.FC<Props> = ({ meta, shadowban, onOpenAiVisibility, collapsed, onToggle, onCopy }) => {
  const t = useT();
  const [showPlayers, setShowPlayers] = useState(false);
  const worldUrl = meta?.worldId ? vrchatWorldUrl(meta.worldId) : null;
  const taken = fmtDate(meta?.takenAt);
  const players = meta?.players ?? [];
  const copyTitle = t('vrc.copy');

  return (
    <div
      className={`vrc-card ${collapsed ? 'is-collapsed' : ''}`}
      {...guideAnchor('vrc-card')}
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
          {shadowban && <ShadowbanRow {...shadowban} />}
          {meta && (
          <dl className="vrc-rows">
            <div>
              <dt>
                <Globe2 size={12} /> {t('vrc.world')}
              </dt>
              <dd>
                {meta.world ? (
                  <>
                    <Copyable text={meta.world} title={copyTitle} onCopy={onCopy} className="is-strong" />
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
                  <Copyable text={meta.author} title={copyTitle} onCopy={onCopy} />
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
          )}

          {players.length > 0 && (
            <div className="vrc-players">
              <Button size="sm" variant="ghost" className="vrc-card-row" aria-expanded={showPlayers} onPress={() => setShowPlayers((v) => !v)}>
                <Users size={12} aria-hidden="true" />
                <span className="vrc-card-row-label">{t('vrc.players', { n: players.length })}</span>
                <ChevronDown size={12} className={`vrc-chevron ${showPlayers ? 'is-open' : ''}`} aria-hidden="true" />
              </Button>
              {showPlayers && (
                <div className="vrc-player-list">
                  {players.map((name, i) => (
                    <Copyable key={`${name}-${i}`} text={name} title={copyTitle} onCopy={onCopy} className="vrc-player" />
                  ))}
                </div>
              )}
            </div>
          )}

          {onOpenAiVisibility && (
            <div className="vrc-card-actions">
              <Button size="sm" variant="ghost" className="vrc-card-row" aria-haspopup="dialog" onPress={onOpenAiVisibility}>
                <ScanEye size={12} aria-hidden="true" />
                <span className="vrc-card-row-label">{t('aiv.title')}</span>
                <ChevronRight size={12} className="vrc-chevron" aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const VrcInfoCard = React.memo(VrcInfoCardImpl);
