import type { VrcImportState } from '../platform/bridge';

export type OnboardingIntent = 'enhance' | 'vl2' | 'self';
export type OnboardingModalStep = 'intent' | 'autoCopy';

export interface OnboardingTriggerInput {
  isDesktop: boolean;
  isAutoRestore: boolean;
  alreadySeen: boolean;
}

export function shouldTriggerWorkspaceOnboarding(input: OnboardingTriggerInput): boolean {
  return input.isDesktop && !input.isAutoRestore && !input.alreadySeen;
}

export function shouldSkipAutoCopyStep(input: {
  hasVrcImportBridge: boolean;
  vrcImportState: VrcImportState | null;
}): boolean {
  return !input.hasVrcImportBridge || input.vrcImportState?.enabled === true;
}

export type OnboardingOutcome =
  | { kind: 'dismiss' }
  | { kind: 'startEnhanceTour'; topicId: 'start-quickstart' }
  | { kind: 'enterLiveCam'; shouldEnableLiveCam: boolean };

export function resolveAutoCopyFinish(input: {
  intent: Exclude<OnboardingIntent, 'self'>;
  liveCamEnabled: boolean;
}): OnboardingOutcome {
  return input.intent === 'enhance'
    ? { kind: 'startEnhanceTour', topicId: 'start-quickstart' }
    : { kind: 'enterLiveCam', shouldEnableLiveCam: !input.liveCamEnabled };
}

export function resolveIntentSelection(input: {
  intent: OnboardingIntent;
  liveCamSupported: boolean;
  liveCamEnabled: boolean;
  hasVrcImportBridge: boolean;
  vrcImportState: VrcImportState | null;
}):
  | { nextStep: 'autoCopy'; intent: Exclude<OnboardingIntent, 'self'> }
  | { nextStep: 'done'; outcome: OnboardingOutcome } {
  if (input.intent === 'self' || (input.intent === 'vl2' && !input.liveCamSupported)) {
    return { nextStep: 'done', outcome: { kind: 'dismiss' } };
  }
  if (shouldSkipAutoCopyStep(input)) {
    return { nextStep: 'done', outcome: resolveAutoCopyFinish({ ...input, intent: input.intent }) };
  }
  return { nextStep: 'autoCopy', intent: input.intent };
}
