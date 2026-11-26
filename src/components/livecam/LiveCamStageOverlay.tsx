import { Button } from '@heroui/react';
import { Eye, EyeOff, Gauge, Loader2, Sparkles, TriangleAlert, Video } from 'lucide-react';
import { useT } from '../../i18n';
import type { LiveCamStatus } from '../../livecam/types';
import type { LiveGuideSettings } from '../../settings/settings';
import { IconButton, Tip, TipTrigger } from '../ui';
import { LiveCamChecklist } from './LiveCamChecklist';
import { LiveCamGuideMenu } from './LiveCamGuideMenu';
import '../../styles/livecam-stage.css';

export interface LiveCamStageOverlayProps {
  status: LiveCamStatus;
  preview: boolean;
  hasFrame: boolean;
  pointerLocked: boolean;
  atEdge: boolean;
  flashKey: number;
  bypass: boolean;
  onBypassChange: (v: boolean) => void;
  onEnableCamera: () => void;
  onEnablePreview: () => void;
  onOpenHelp: () => void;
  guide: LiveGuideSettings;
  onGuideChange: (patch: Partial<LiveGuideSettings>) => void;
  rollSupported: boolean;
  touchFocus: boolean;
  countdown: number | null;
  /** AI 正在操控相机时的说明；null 表示没有 */
  aiBanner: string | null;
  onStopAi: () => void;
  /** 上一张照片与 VL2 内部分辨率不一致时的提醒 */
  resolutionWarning: string | null;
  vcamEnabled?: boolean;
  vcamBusy?: boolean;
  onVcamToggle?: () => void;
}

export type StageCardKind = 'checklist' | 'preview' | 'waiting' | null;

export function stageCard(s: LiveCamStatus, preview: boolean, hasFrame: boolean): StageCardKind {
  if (!hasFrame && (s.vrchat !== 'ok' || s.osc !== 'ok' || s.camera !== 'on')) return 'checklist';
  if (!preview) return 'preview';
  return hasFrame ? null : 'waiting';
}

export function LiveCamStageOverlay(p: LiveCamStageOverlayProps) {
  const t = useT();
  const s = p.status;
  const kind = stageCard(s, p.preview, p.hasFrame);
  const noRig = s.rig !== 'ok';
  const hint = noRig ? 'livecam.stage.noRig' : p.atEdge ? 'livecam.stage.edge'
    : p.pointerLocked ? 'livecam.stage.locked' : p.touchFocus ? 'livecam.stage.lockHintFocus' : 'livecam.stage.lockHint';
  const { sender, width, height, fps } = s.spout;
  const showTools = p.preview && p.hasFrame;
  const vcamEnabled = p.vcamEnabled || s.vcam.state === 'running' || s.vcam.state === 'starting';
  const vcamLive = s.vcam.state === 'running' && p.hasFrame;

  return (
    <div className="livecam-overlay">
      {kind === 'checklist' && (
        <div className="livecam-stage-card livecam-stage-ck">
          <LiveCamChecklist status={s} variant="stage" onEnableCamera={p.onEnableCamera} onOpenHelp={p.onOpenHelp} />
        </div>
      )}
      {(kind === 'preview' || kind === 'waiting') && (
        <div className="livecam-stage-card" data-kind={kind} role="status">
          <span className="livecam-stage-card-icon">
            {kind === 'preview' ? <EyeOff size={20} /> : <Loader2 size={20} className="spin" />}
          </span>
          <h3 className="livecam-stage-card-title">{t(kind === 'preview' ? 'livecam.stage.previewOff' : 'livecam.stage.waiting')}</h3>
          <p className="livecam-stage-card-desc">{t(kind === 'preview' ? 'livecam.stage.previewOffDesc' : 'livecam.hint.spout')}</p>
          {kind === 'preview' && (
            <div className="livecam-stage-card-actions">
              <Button size="sm" variant="primary" onPress={p.onEnablePreview}>{t('livecam.stage.enablePreview')}</Button>
            </div>
          )}
        </div>
      )}
      {(showTools || vcamEnabled) && (
        <div className="livecam-hud-left">
          {showTools && (
            <span className="livecam-hud-pill livecam-hud-info">
              {[sender, `${width}×${height}`, `${Math.round(fps)} fps`].filter(Boolean).join(' · ')}
            </span>
          )}
          {vcamEnabled && (
            <span
              className="livecam-hud-pill livecam-hud-vcam"
              data-connected={s.vcam.connected || undefined}
              data-live={vcamLive || undefined}
            >
              <span className="livecam-hud-vcam-dot" aria-hidden />
              {vcamLive
                ? t(s.vcam.connected ? 'livecam.vcam.hudConnected' : 'livecam.vcam.hud', {
                    h: s.vcam.height,
                    fps: Math.round(s.vcam.fps),
                  })
                : t('livecam.vcam.hudWaiting')}
            </span>
          )}
          {showTools && p.resolutionWarning && (
            <Tip tip={t('livecam.out.mismatchTip')} placement="bottom">
              <TipTrigger as="div" className="livecam-hud-pill livecam-hud-warn" tabIndex={-1}>
                <TriangleAlert size={12} />
                {p.resolutionWarning}
              </TipTrigger>
            </Tip>
          )}
        </div>
      )}
      {p.aiBanner && (
        <div className="livecam-ai-banner" role="status">
          <Sparkles size={13} />
          <span>{p.aiBanner}</span>
          <Button size="sm" variant="ghost" className="livecam-ai-stop" onPress={p.onStopAi}>{t('livecam.ai.stop')}</Button>
        </div>
      )}
      {showTools && (
        <div className="livecam-hud-tools">
          <LiveCamGuideMenu guide={p.guide} onChange={p.onGuideChange} />
          <IconButton
            icon={<Gauge size={14} />}
            label={t('livecam.level.title')}
            tip={t(p.rollSupported ? 'livecam.level.tip' : 'livecam.level.noRoll')}
            isActive={p.guide.level && p.rollSupported}
            isDisabled={!p.rollSupported}
            className="livecam-tb-icon"
            onPress={() => p.onGuideChange({ level: !p.guide.level })}
          />
          <IconButton
            icon={<span className="livecam-peak-icon" aria-hidden />}
            label={t('livecam.peaking.title')}
            tip={t('livecam.peaking.tip')}
            isActive={p.guide.peaking}
            className="livecam-tb-icon"
            onPress={() => p.onGuideChange({ peaking: !p.guide.peaking })}
          />
          <IconButton
            icon={<Video size={14} />}
            label={t('livecam.vcam.title')}
            tip={t('livecam.vcam.quickTip')}
            isActive={vcamEnabled}
            isDisabled={p.vcamBusy || !p.onVcamToggle}
            className="livecam-tb-icon"
            onPress={p.onVcamToggle}
          />
          <Tip tip={t('livecam.stage.originalTip')} placement="bottom">
            <TipTrigger
              as="button"
              type="button"
              aria-label={t('livecam.stage.originalTip')}
              className={`button button--sm button--ghost livecam-tb-icon vrcpa-toggle-btn ${p.bypass ? 'is-active' : ''}`}
              onPointerDown={(event) => { if (event.button === 0) p.onBypassChange(true); }}
              onPointerUp={() => p.onBypassChange(false)}
              onPointerLeave={() => p.onBypassChange(false)}
              onPointerCancel={() => p.onBypassChange(false)}
              onKeyDown={(event) => {
                if (event.key !== ' ' && event.key !== 'Enter') return;
                event.preventDefault();
                event.stopPropagation();
                p.onBypassChange(true);
              }}
              onKeyUp={() => p.onBypassChange(false)}
              onBlur={() => p.onBypassChange(false)}
            >
              {p.bypass ? <EyeOff size={14} /> : <Eye size={14} />}
            </TipTrigger>
          </Tip>
        </div>
      )}
      {p.countdown !== null && <div key={p.countdown} className="livecam-countdown" aria-live="assertive">{p.countdown}</div>}
      {kind !== 'checklist' && (
        <span className="livecam-hud-pill livecam-hud-hint" data-tone={noRig || p.atEdge ? 'warn' : p.pointerLocked ? 'active' : undefined}>
          {t(hint)}
        </span>
      )}
      {p.flashKey > 0 && <div key={p.flashKey} className="livecam-flash" aria-hidden />}
    </div>
  );
}
