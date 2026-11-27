import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { markManualHintSeen } from '../../components/guide/ManualHint';
import { shouldTriggerWorkspaceOnboarding, type OnboardingOutcome } from '../../guide/onboarding';
import { startGuide, stopGuide } from '../../guide/store';
import { getSettings, updateSettings } from '../../settings/settings';
import type { ModuleMode } from '../../types/editor';

export interface UseWorkspaceOnboardingOptions {
  isDesktop: boolean;
  liveCamSupported: boolean;
  setModuleMode: Dispatch<SetStateAction<ModuleMode>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setManualOpen: Dispatch<SetStateAction<boolean>>;
  cancelGuideStart: () => void;
}

export function useWorkspaceOnboarding({ isDesktop, liveCamSupported, setModuleMode, setSettingsOpen, setManualOpen, cancelGuideStart }: UseWorkspaceOnboardingOptions) {
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const guideTimer = useRef<number | undefined>(undefined);
  const cancelPendingTour = useCallback(() => {
    window.clearTimeout(guideTimer.current);
    guideTimer.current = undefined;
  }, []);
  useEffect(() => cancelPendingTour, [cancelPendingTour]);

  const replayOnboarding = useCallback(() => {
    cancelPendingTour();
    cancelGuideStart();
    stopGuide();
    setSettingsOpen(false);
    setManualOpen(false);
    setOnboardingOpen(true);
  }, [cancelPendingTour, cancelGuideStart, setSettingsOpen, setManualOpen]);

  const handleWorkspaceOpened = useCallback(({ auto }: { dir: string; auto: boolean }) => {
    cancelPendingTour();
    setOnboardingOpen(false);
    if (shouldTriggerWorkspaceOnboarding({ isDesktop, isAutoRestore: auto, alreadySeen: getSettings().workspaceOnboardingSeen })) replayOnboarding();
  }, [cancelPendingTour, isDesktop, replayOnboarding]);

  const completeOnboarding = useCallback((outcome: OnboardingOutcome) => {
    cancelPendingTour();
    setOnboardingOpen(false);
    if (!getSettings().workspaceOnboardingSeen) updateSettings({ workspaceOnboardingSeen: true });
    markManualHintSeen();
    switch (outcome.kind) {
      case 'dismiss': break;
      case 'startEnhanceTour':
        guideTimer.current = window.setTimeout(() => {
          guideTimer.current = undefined;
          startGuide(outcome.topicId);
        }, 200);
        break;
      case 'enterLiveCam':
        if (!liveCamSupported) break;
        if (outcome.shouldEnableLiveCam) updateSettings({ livecam: { ...getSettings().livecam, enabled: true } });
        setModuleMode('livecam');
        break;
    }
  }, [cancelPendingTour, liveCamSupported, setModuleMode]);
  const dismissOnboarding = useCallback(() => completeOnboarding({ kind: 'dismiss' }), [completeOnboarding]);

  return { onboardingOpen, handleWorkspaceOpened, completeOnboarding, dismissOnboarding, replayOnboarding, cancelPendingTour };
}
