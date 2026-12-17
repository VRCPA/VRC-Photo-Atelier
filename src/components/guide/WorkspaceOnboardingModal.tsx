import { useEffect, useState } from 'react';
import { Button, Chip, Modal } from '@heroui/react';
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Compass, Video, WandSparkles } from 'lucide-react';
import { resolveAutoCopyFinish, resolveIntentSelection, type OnboardingIntent, type OnboardingModalStep, type OnboardingOutcome } from '../../guide/onboarding';
import { useT } from '../../i18n';
import { vrcpa, type VrcImportState } from '../../platform/bridge';
import { VrcImportSettings } from '../VrcImportSettings';

export interface WorkspaceOnboardingModalProps {
  open: boolean;
  workspace: string | null;
  vrcImportState: VrcImportState | null;
  liveCamSupported: boolean;
  liveCamEnabled: boolean;
  onClose: () => void;
  onComplete: (outcome: OnboardingOutcome) => void;
}

const CHOICES = [
  { intent: 'enhance', Icon: WandSparkles },
  { intent: 'vl2', Icon: Video },
  { intent: 'self', Icon: Compass },
] as const;

export function WorkspaceOnboardingModal({ open, workspace, vrcImportState, liveCamSupported, liveCamEnabled, onClose, onComplete }: WorkspaceOnboardingModalProps) {
  const t = useT();
  const [step, setStep] = useState<OnboardingModalStep>('intent');
  const [chosenIntent, setChosenIntent] = useState<Exclude<OnboardingIntent, 'self'> | null>(null);
  const [configuredInWizard, setConfiguredInWizard] = useState(false);
  useEffect(() => {
    if (!open) return;
    setStep('intent');
    setChosenIntent(null);
    setConfiguredInWizard(false);
  }, [open]);

  useEffect(() => {
    if (vrcImportState && !vrcImportState.enabled) setConfiguredInWizard(false);
  }, [vrcImportState?.enabled]);

  const choose = (intent: OnboardingIntent) => {
    const result = resolveIntentSelection({ intent, liveCamSupported, liveCamEnabled, hasVrcImportBridge: !!vrcpa?.vrcImport, vrcImportState });
    if (result.nextStep === 'done') onComplete(result.outcome);
    else {
      setChosenIntent(result.intent);
      setStep(result.nextStep);
    }
  };
  const finish = () => {
    if (chosenIntent) onComplete(resolveAutoCopyFinish({ intent: chosenIntent, liveCamEnabled }));
  };
  const autoCopyReady = configuredInWizard || vrcImportState?.enabled === true;
  const showStepIndicator = step === 'autoCopy' || (Boolean(vrcpa?.vrcImport) && !vrcImportState?.enabled);

  return (
    <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={value => { if (!value) onClose(); }}>
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog className="vrcpa-modal ws-onboarding-modal">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="modal-icon"><Compass size={18} /></Modal.Icon>
            <Modal.Heading>{t('onboarding.title')}</Modal.Heading>
            <p className="ws-onboarding-subtitle">{t('onboarding.subtitle')}</p>
            {showStepIndicator && (
              <span className="ws-onboarding-step mono">{t('onboarding.stepIndicator', { step: step === 'intent' ? 1 : 2, total: 2 })}</span>
            )}
          </Modal.Header>
          <Modal.Body className="ws-onboarding-body">
            {step === 'intent' ? (
              <div className="ws-onboarding-choices">
                {CHOICES.map(({ intent, Icon }) => (
                  <button type="button" key={intent} className="ws-onboarding-choice" data-intent={intent}
                    disabled={intent === 'vl2' && !liveCamSupported} onClick={() => choose(intent)}>
                    <span className="ws-onboarding-choice-icon"><Icon size={18} aria-hidden /></span>
                    <span className="ws-onboarding-choice-text">
                      <span className="ws-onboarding-choice-title">{t(`onboarding.${intent}.title`)}</span>
                      <span className="ws-onboarding-choice-desc">{t(`onboarding.${intent}.desc`)}</span>
                      {intent === 'vl2' && !liveCamSupported && <Chip size="sm" variant="soft">{t('onboarding.vl2.unavailable')}</Chip>}
                    </span>
                    <ChevronRight size={16} className="ws-onboarding-arrow" aria-hidden />
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="ws-onboarding-auto-copy">
                  <h3>{t('onboarding.autoCopy.title')}</h3>
                  <p>{t('onboarding.autoCopy.desc')}</p>
                </div>
                <VrcImportSettings key={workspace ?? ''} workspace={workspace} state={vrcImportState} embedded autoStartSetup
                  overlapNotice={t('onboarding.autoCopy.overlapHint')} onConfigured={() => setConfiguredInWizard(true)} />
                {autoCopyReady && <p className="ws-onboarding-ready" role="status"><CheckCircle2 size={16} aria-hidden />{t('onboarding.autoCopy.readyHint')}</p>}
              </>
            )}
          </Modal.Body>
          {step === 'autoCopy' && <Modal.Footer className="ws-onboarding-footer">
            <Button size="sm" variant="ghost" onPress={() => setStep('intent')}><ArrowLeft size={14} />{t('onboarding.autoCopy.back')}</Button>
            <Button size="sm" variant={autoCopyReady ? 'primary' : 'secondary'} onPress={finish}>
              {t(autoCopyReady ? 'onboarding.autoCopy.continue' : 'onboarding.autoCopy.skip')}{autoCopyReady && <ArrowRight size={14} />}
            </Button>
          </Modal.Footer>}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
