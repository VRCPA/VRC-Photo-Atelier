import { Button } from '@heroui/react';
import { Eye, EyeOff, Loader2, Plug, TriangleAlert, VideoOff } from 'lucide-react';
import cameraMenuImage from '../../../hint_img/menu_camera.jpg';
import oscMenuImage from '../../../hint_img/quickmenu_OSC.jpg';
import { useT } from '../../i18n';
import type { LiveCamStatus } from '../../livecam/types';
import { Tip, TipTrigger } from '../ui';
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
}

export type StageCardKind = 'vrchat' | 'osc' | 'camera' | 'preview' | 'waiting' | null;

export function stageCard(s: LiveCamStatus, preview: boolean, hasFrame: boolean): StageCardKind {
  if (s.vrchat === 'fail') return 'vrchat';
  if (s.osc === 'fail') return 'osc';
  if (s.camera === 'off' && !hasFrame) return 'camera';
  if (!preview) return 'preview';
  return hasFrame ? null : 'waiting';
}

const CARDS = {
  vrchat: { Icon: TriangleAlert, tone: 'warn', title: 'livecam.err.vrchatNotRunning', desc: 'livecam.hint.vrchat' },
  osc: {
    Icon: Plug, tone: 'warn', title: 'livecam.err.oscUnavailable', desc: 'livecam.hint.osc',
    image: { src: oscMenuImage, alt: 'livecam.stage.oscMenuAlt', width: 457, height: 483 },
  },
  camera: {
    Icon: VideoOff, tone: 'neutral', title: 'livecam.stage.cameraOff', desc: 'livecam.stage.cameraOffDesc',
    image: { src: cameraMenuImage, alt: 'livecam.stage.cameraMenuAlt', width: 526, height: 582 },
  },
  preview: { Icon: EyeOff, tone: 'neutral', title: 'livecam.stage.previewOff', desc: 'livecam.stage.previewOffDesc' },
  waiting: { Icon: Loader2, tone: 'neutral', title: 'livecam.stage.waiting', desc: 'livecam.hint.spout' },
} as const;

export function LiveCamStageOverlay({
  status, preview, hasFrame, pointerLocked, atEdge, flashKey, bypass,
  onBypassChange, onEnableCamera, onEnablePreview, onOpenHelp,
}: LiveCamStageOverlayProps) {
  const t = useT();
  const kind = stageCard(status, preview, hasFrame);
  const card = kind && CARDS[kind];
  const image = card && 'image' in card ? card.image : undefined;
  const needsHelp = kind === 'vrchat' || kind === 'osc';
  const action = needsHelp ? { label: 'livecam.help', onPress: onOpenHelp } as const
    : kind === 'camera' ? { label: 'livecam.stage.enableCamera', onPress: onEnableCamera } as const
    : kind === 'preview' ? { label: 'livecam.stage.enablePreview', onPress: onEnablePreview } as const : null;
  const noRig = status.rig !== 'ok';
  const hint = noRig ? 'livecam.stage.noRig' : atEdge ? 'livecam.stage.edge'
    : pointerLocked ? 'livecam.stage.locked' : 'livecam.stage.lockHint';
  const { sender, width, height, fps } = status.spout;

  return (
    <div className="livecam-overlay">
      {card && (
        <div className="livecam-stage-card" data-kind={kind} role="status">
          <span className="livecam-stage-card-icon" data-tone={card.tone}>
            <card.Icon size={20} className={kind === 'waiting' ? 'spin' : undefined} />
          </span>
          <h3 className="livecam-stage-card-title">{t(card.title)}</h3>
          {image && (
            <img className="livecam-stage-card-image" src={image.src} alt={t(image.alt)}
              width={image.width} height={image.height} draggable={false} />
          )}
          <p className="livecam-stage-card-desc">
            {t(kind === 'camera' && status.vrcCamera === 'fail' ? 'livecam.hint.vrcCamera' : card.desc)}
          </p>
          {action && (
            <div className="livecam-stage-card-actions">
              <Button size="sm" variant={needsHelp ? 'ghost' : 'primary'}
                isDisabled={kind === 'camera' && status.osc !== 'ok'} onPress={action.onPress}>
                {t(action.label)}
              </Button>
            </div>
          )}
        </div>
      )}
      {preview && hasFrame && (
        <>
          <span className="livecam-hud-pill livecam-hud-info">
            {[sender, `${width}×${height}`, `${Math.round(fps)} fps`].filter(Boolean).join(' · ')}
          </span>
          <div className="livecam-hud-actions">
            <Tip tip={t('livecam.stage.originalTip')}>
              <TipTrigger as="button" type="button" className={`button button--sm button--secondary vrcpa-toggle-btn ${bypass ? 'is-active' : ''}`}
                onPointerDown={(event) => { if (event.button === 0) onBypassChange(true); }}
                onPointerUp={() => onBypassChange(false)}
                onPointerLeave={() => onBypassChange(false)}
                onPointerCancel={() => onBypassChange(false)}
                onKeyDown={(event) => {
                  if (event.key !== ' ' && event.key !== 'Enter') return;
                  event.preventDefault();
                  event.stopPropagation();
                  onBypassChange(true);
                }}
                onKeyUp={(event) => {
                  if (event.key === ' ' || event.key === 'Enter') onBypassChange(false);
                }}
                onBlur={() => onBypassChange(false)}>
                <Eye size={14} /> <span>{t('livecam.stage.original')}</span>
              </TipTrigger>
            </Tip>
          </div>
        </>
      )}
      {!needsHelp && (
        <span className="livecam-hud-pill livecam-hud-hint" data-tone={noRig || atEdge ? 'warn' : pointerLocked ? 'active' : undefined}>
          {t(hint)}
        </span>
      )}
      {flashKey > 0 && <div key={flashKey} className="livecam-flash" aria-hidden />}
    </div>
  );
}
