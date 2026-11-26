import { Button } from '@heroui/react';
import { Check, ExternalLink, Loader2 } from 'lucide-react';
import cameraMenuImage from '../../../hint_img/menu_camera.jpg';
import oscMenuImage from '../../../hint_img/quickmenu_OSC.jpg';
import { useT, type DictKey } from '../../i18n';
import { VL2_BOOTH_URL, VRCPA_VL2_PLUGIN_URL } from '../../livecam/links';
import { currentStep, readySteps, remainingSteps, type ReadyStepKey } from '../../livecam/readiness';
import type { LiveCamStatus } from '../../livecam/types';

const STEP_TITLE: Record<ReadyStepKey, DictKey> = {
  vrchat: 'livecam.ready.vrchat',
  osc: 'livecam.ready.osc',
  camera: 'livecam.ready.camera',
  vl2: 'livecam.ready.vl2',
  rig: 'livecam.ready.rig',
};
const STEP_DESC: Record<ReadyStepKey, DictKey> = {
  vrchat: 'livecam.hint.vrchat',
  osc: 'livecam.hint.osc',
  camera: 'livecam.ready.cameraDesc',
  vl2: 'livecam.hint.vl2',
  rig: 'livecam.hint.rig',
};
const STEP_IMAGE: Partial<Record<ReadyStepKey, { src: string; alt: DictKey; width: number; height: number }>> = {
  osc: { src: oscMenuImage, alt: 'livecam.stage.oscMenuAlt', width: 457, height: 483 },
  camera: { src: cameraMenuImage, alt: 'livecam.stage.cameraMenuAlt', width: 526, height: 582 },
};
const STEP_LINK: Partial<Record<ReadyStepKey, { href: string; label: DictKey }>> = {
  vl2: { href: VL2_BOOTH_URL, label: 'livecam.onb.req1Btn' },
  rig: { href: VRCPA_VL2_PLUGIN_URL, label: 'livecam.onb.req2Btn' },
};

/**
 * 开始前清单。variant=stage：画布中央，第一个没完成的步骤展开说明与截图；
 * variant=compact：「会话」块「详情」里的完整清单，全部收起。
 */
export function LiveCamChecklist({ status, variant, onEnableCamera, onOpenHelp }: {
  status: LiveCamStatus;
  variant: 'stage' | 'compact';
  onEnableCamera: () => void;
  onOpenHelp: () => void;
}) {
  const t = useT();
  const steps = readySteps(status);
  const remaining = remainingSteps(steps);
  const open = variant === 'stage' ? currentStep(steps) : null;
  return (
    <div className={`livecam-ck livecam-ck-${variant}`} role="status">
      <h3 className="livecam-ck-title">
        {remaining === 0 ? t('livecam.ready.allSet') : t('livecam.ready.remaining', { n: remaining })}
      </h3>
      <ol className="livecam-ck-list">
        {steps.map((step, index) => {
          const expanded = step.key === open;
          const spoutDirect = step.key === 'camera' && status.vrcCamera === 'fail' && status.spoutAvailable;
          const image = expanded && !spoutDirect ? STEP_IMAGE[step.key] : undefined;
          const link = step.state === 'fail' ? STEP_LINK[step.key] : undefined;
          const desc = spoutDirect
            ? 'livecam.ready.spoutDirectDesc'
            : step.key === 'camera' && status.vrcCamera === 'fail' ? 'livecam.hint.vrcCamera' : STEP_DESC[step.key];
          return (
            <li key={step.key} className="livecam-ck-step" data-step={step.key} data-state={step.state} data-open={expanded || undefined}>
              <span className="livecam-ck-num" aria-hidden>
                {step.state === 'ok' ? <Check size={11} strokeWidth={3} />
                  : step.state === 'checking' && !expanded ? <Loader2 size={11} className="spin" /> : index + 1}
              </span>
              <span className="livecam-ck-name">{t(STEP_TITLE[step.key])}</span>
              <span className="livecam-ck-state">{t(`livecam.ready.state.${step.state}` as DictKey)}</span>
              {expanded && (
                <div className="livecam-ck-body">
                  <p className="livecam-ck-desc">{t(desc)}</p>
                  {image && (
                    <img className="livecam-ck-image" src={image.src} alt={t(image.alt)} width={image.width} height={image.height} draggable={false} />
                  )}
                  <div className="livecam-ck-actions">
                    {step.key === 'camera' && (
                      <Button size="sm" variant="primary" isDisabled={status.osc !== 'ok' || status.camera === 'opening'} onPress={onEnableCamera}>
                        {t(spoutDirect ? 'livecam.stage.connectSpout' : 'livecam.stage.enableCamera')}
                      </Button>
                    )}
                    {link && (
                      <a className="button button--sm button--secondary livecam-ck-link" href={link.href} target="_blank" rel="noreferrer">
                        {t(link.label)} <ExternalLink size={12} />
                      </a>
                    )}
                    {(step.key === 'vrchat' || step.key === 'osc') && (
                      <Button size="sm" variant="ghost" onPress={onOpenHelp}>{t('livecam.help')}</Button>
                    )}
                  </div>
                </div>
              )}
              {!expanded && link && (
                <a className="livecam-ck-inline-link" href={link.href} target="_blank" rel="noreferrer">
                  {t(link.label)} <ExternalLink size={11} />
                </a>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
