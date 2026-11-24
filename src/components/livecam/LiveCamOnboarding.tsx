import { Button, Chip, Modal } from '@heroui/react';
import { Camera, Check, ChevronRight, ExternalLink, Info, SlidersHorizontal, Video, Wand2 } from 'lucide-react';
import { VL2_BOOTH_URL, VRCPA_VL2_PLUGIN_URL } from '../../livecam/links';
import { useT } from '../../i18n';
import type { LiveCamStatus } from '../../livecam/types';
import '../../styles/livecam-stage.css';

export interface LiveCamOnboardingProps {
  open: boolean;
  status: LiveCamStatus;
  onClose: () => void;        // 「我已准备好」/ 关闭按钮 / Esc / 点遮罩都走这里，由调用方记录 onboardingSeen
  onOpenManual: () => void;
}

const FLOW = [
  { key: 'livecam.onb.flow1', Icon: Video },
  { key: 'livecam.onb.flow2', Icon: SlidersHorizontal },
  { key: 'livecam.onb.flow3', Icon: Camera },
  { key: 'livecam.onb.flow4', Icon: Wand2 },
] as const;

export function LiveCamOnboarding({ open, status, onClose, onOpenManual }: LiveCamOnboardingProps) {
  const t = useT();
  const reqs = [
    { key: 'vl2', title: t('livecam.onb.req1Title'), desc: t('livecam.onb.req1Desc'),
      href: VL2_BOOTH_URL, btn: t('livecam.onb.req1Btn') },
    { key: 'rig', title: t('livecam.onb.req2Title'), desc: t('livecam.onb.req2Desc'),
      href: VRCPA_VL2_PLUGIN_URL, btn: t('livecam.onb.req2Btn') },
    { key: 'osc', title: t('livecam.onb.req3Title'), desc: t('livecam.onb.req3Desc') },
  ].map((req) => {
    const check = status[req.key as 'vl2' | 'rig' | 'osc'];
    const state = check === 'ok' ? 'ok' : check === 'fail' ? 'missing' : 'unknown';
    const connection = req.key === 'osc';
    const chip = status.vrchat === 'ok' && t(
      check === 'ok' ? (connection ? 'livecam.state.connected' : 'livecam.state.found')
        : check === 'fail' ? (connection ? 'livecam.state.notConnected' : 'livecam.state.notFound')
          : 'livecam.state.checking',
    );
    return { ...req, state, chip };
  });
  return (
    <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog className="vrcpa-modal livecam-onb">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="modal-icon livecam-onb-icon"><Video size={18} /></Modal.Icon>
            <Modal.Heading>{t('livecam.onb.title')}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="livecam-onb-body">
            <section className="livecam-onb-hero">
              <h3 className="livecam-onb-heading">{t('livecam.onb.heading')}</h3>
              <p className="livecam-onb-lead">{t('livecam.onb.lead')}</p>
            </section>
            <ol className="livecam-onb-reqs">
              {reqs.map((r, i) => (
                <li key={r.key} className="livecam-onb-req" data-state={r.state}>
                  <span className="livecam-onb-num" aria-hidden>{r.state === 'ok' ? <Check size={13} /> : i + 1}</span>
                  <div className="livecam-onb-req-text">
                    <div className="livecam-onb-req-title">
                      <strong>{r.title}</strong>
                      {r.chip && (
                        <Chip size="sm" variant="soft" color={r.state === 'ok' ? 'success' : 'default'} className="livecam-onb-chip">
                          {r.chip}
                        </Chip>
                      )}
                    </div>
                    <p>{r.desc}</p>
                  </div>
                  {r.href ? (
                    <a className="button button--sm button--secondary livecam-onb-link" href={r.href} target="_blank" rel="noreferrer">
                      {r.btn} <ExternalLink size={12} />
                    </a>
                  ) : <span />}
                </li>
              ))}
            </ol>
            <section className="livecam-onb-flow" aria-label={t('livecam.onb.flowTitle')}>
              <h4 className="livecam-onb-subtitle">{t('livecam.onb.flowTitle')}</h4>
              <ol className="livecam-onb-steps">
                {FLOW.map(({ key, Icon }, i) => (
                  <li key={key} className="livecam-onb-step">
                    <span className="livecam-onb-step-icon"><Icon size={16} /></span>
                    <span className="livecam-onb-step-label">{t(key)}</span>
                    {i < FLOW.length - 1 && <ChevronRight size={14} className="livecam-onb-step-arrow" aria-hidden />}
                  </li>
                ))}
              </ol>
            </section>
            <p className="livecam-onb-note"><Info size={13} />{t('livecam.onb.winOnly')}</p>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="ghost" onPress={onOpenManual}>{t('livecam.onb.manual')}</Button>
            <Button variant="primary" onPress={onClose}>{t('livecam.onb.start')}</Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
