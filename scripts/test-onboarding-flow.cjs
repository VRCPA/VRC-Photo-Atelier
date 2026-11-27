const assert = require('node:assert/strict');
const { test } = require('node:test');
require('./test-ts-loader.cjs');
const { shouldTriggerWorkspaceOnboarding, shouldSkipAutoCopyStep, resolveIntentSelection, resolveAutoCopyFinish } = require('../src/guide/onboarding.ts');
const { sanitizeSettings, DEFAULT_SETTINGS, resetSettings, updateSettings, getSettings } = require('../src/settings/settings.ts');

test('only the first deliberate desktop workspace open triggers onboarding', () => {
  for (const isDesktop of [false, true]) for (const isAutoRestore of [false, true]) for (const alreadySeen of [false, true]) {
    assert.equal(shouldTriggerWorkspaceOnboarding({ isDesktop, isAutoRestore, alreadySeen }), isDesktop && !isAutoRestore && !alreadySeen);
  }
});

test('all intents resolve consistently across bridge, support and enabled states', () => {
  for (const hasVrcImportBridge of [false, true]) for (const vrcImportState of [null, { enabled: false }, { enabled: true }]) {
    const skip = !hasVrcImportBridge || vrcImportState?.enabled === true;
    assert.equal(shouldSkipAutoCopyStep({ hasVrcImportBridge, vrcImportState }), skip);
    for (const intent of ['self', 'enhance', 'vl2']) for (const liveCamSupported of [false, true]) for (const liveCamEnabled of [false, true]) {
      const result = resolveIntentSelection({ intent, liveCamSupported, liveCamEnabled, hasVrcImportBridge, vrcImportState });
      if (intent === 'self' || (intent === 'vl2' && !liveCamSupported)) assert.deepEqual(result, { nextStep: 'done', outcome: { kind: 'dismiss' } });
      else {
        const outcome = intent === 'enhance' ? { kind: 'startEnhanceTour', topicId: 'start-quickstart' } : { kind: 'enterLiveCam', shouldEnableLiveCam: !liveCamEnabled };
        assert.deepEqual(resolveAutoCopyFinish({ intent, liveCamEnabled }), outcome);
        assert.deepEqual(result, skip ? { nextStep: 'done', outcome } : { nextStep: 'autoCopy', intent });
      }
    }
  }
});

test('onboarding settings sanitize legacy and invalid data and reset preserves language only', () => {
  assert.equal(DEFAULT_SETTINGS.workspaceOnboardingSeen, false);
  for (const value of [undefined, null, 0, 1, 'true', {}, []]) assert.equal(sanitizeSettings({ workspaceOnboardingSeen: value }).workspaceOnboardingSeen, false);
  assert.equal(sanitizeSettings({}).workspaceOnboardingSeen, false);
  for (const value of [false, true]) assert.equal(sanitizeSettings({ workspaceOnboardingSeen: value }).workspaceOnboardingSeen, value);
  updateSettings({ language: 'ja', workspaceOnboardingSeen: true });
  resetSettings();
  assert.equal(getSettings().language, 'ja');
  assert.equal(getSettings().workspaceOnboardingSeen, false);
});
