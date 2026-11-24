'use strict';

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createDefaultParams, cloneParams } = require('../src/constants/defaults.ts');
const {
  LIVE_HIDDEN_TOOLS,
  LIVE_HIDDEN_SECTIONS,
  LIVE_OPEN_KEYS,
  LIVE_LOCKED_KEYS,
  LIVE_HIDDEN_KEYS,
  isLiveLocked,
  restrictLiveParams,
} = require('../src/livecam/caps.ts');

test('every DevelopParams field in createDefaultParams() is classified into exactly one livecam bucket', () => {
  const defaultKeys = Object.keys(createDefaultParams()).sort();
  const seen = new Map();

  for (const [bucketName, set] of [
    ['open', LIVE_OPEN_KEYS],
    ['locked', LIVE_LOCKED_KEYS],
    ['hidden', LIVE_HIDDEN_KEYS],
  ]) {
    for (const k of set) {
      assert.ok(!seen.has(k), `Key "${k}" classified in both "${seen.get(k)}" and "${bucketName}"`);
      seen.set(k, bucketName);
    }
  }

  const missing = defaultKeys.filter((k) => !seen.has(k));
  const extra = [...seen.keys()].filter((k) => !defaultKeys.includes(k));
  assert.deepEqual(missing, [], `Unclassified DevelopParams keys: ${missing.join(', ')}`);
  assert.deepEqual(extra, [], `Unknown keys in caps.ts: ${extra.join(', ')}`);
  assert.deepEqual([...LIVE_HIDDEN_TOOLS], ['crop', 'mask', 'layers']);
  assert.deepEqual([...LIVE_HIDDEN_SECTIONS], ['portrait', 'light']);
  assert.equal(isLiveLocked('bgBlur'), true);
  assert.equal(isLiveLocked('noiseLuminance'), true);
  assert.equal(isLiveLocked('antialias'), true);
  assert.equal(isLiveLocked('exposure'), false);
  assert.equal(isLiveLocked('sharpenAmount'), false);
});

test('restrictLiveParams resets locked/hidden fields, preserves open fields, is idempotent, and does not mutate input', () => {
  const defaults = createDefaultParams();
  const maxed = cloneParams(defaults);

  // Fill open fields with non-default values
  maxed.temp = 25;
  maxed.tint = -15;
  maxed.exposure = 1.2;
  maxed.contrast = 35;
  maxed.highlights = -40;
  maxed.shadows = 45;
  maxed.whites = 20;
  maxed.blacks = -18;
  maxed.texture = 30;
  maxed.clarity = 28;
  maxed.dehaze = 22;
  maxed.vibrance = 18;
  maxed.saturation = 12;
  maxed.toneCurve.parametricHighlights = 25;
  maxed.hsl.orange.lum = 14;
  maxed.colorGrading.shadows = { hue: 210, sat: 30, lum: -5 };
  maxed.glowSoft = 35;
  maxed.glowBloom = 40;
  maxed.glowSize = 65;
  maxed.sharpenAmount = 60;
  maxed.sharpenRadius = 1.6;
  maxed.sharpenDetail = 50;
  maxed.sharpenMasking = 30;
  maxed.vignetteAmount = -25;
  maxed.vignetteMidpoint = 40;
  maxed.vignetteRoundness = 15;
  maxed.vignetteFeather = 60;
  maxed.vignetteHighlights = 20;
  maxed.grainAmount = 18;
  maxed.grainSize = 40;
  maxed.grainRoughness = 65;
  maxed.lensDistortion = 12;
  maxed.lensVignette = 15;
  maxed.chromaticAberration = 10;
  maxed.activePresetId = 'film-1';
  maxed.presetIntensity = 80;
  maxed.lut = { id: 'lut-0123456789abcdef', name: 'Test', size: 17 };

  // Fill locked fields with non-default values
  maxed.bgBlur = 70;
  maxed.bokehShape = 'heart';
  maxed.bokehHighlights = 50;
  maxed.noiseLuminance = 40;
  maxed.noiseLumDetail = 80;
  maxed.noiseColor = 30;
  maxed.antialias = 60;
  maxed.deband = 50;

  // Fill hidden fields with non-default values
  maxed.skinSmooth = 55;
  maxed.skinUnify = 40;
  maxed.skinWhiten = 30;
  maxed.skinRuddy = 15;
  maxed.faceSlim = 20;
  maxed.eyeBrighten = 35;
  maxed.teethWhiten = 35;
  maxed.lightX = 0.2;
  maxed.lightY = 0.8;
  maxed.flareAmount = 60;
  maxed.flareRainbow = 80;
  maxed.flareGhosts = 75;
  maxed.flareSize = 70;
  maxed.flareDust = 40;
  maxed.leakAmount = 50;
  maxed.leakHue = 120;
  maxed.raysAmount = 55;
  maxed.raysLength = 70;
  maxed.raysThreshold = 30;
  maxed.starAmount = 45;
  maxed.starPoints = 6;
  maxed.starLength = 80;
  maxed.starAngle = 45;
  maxed.starRainbow = 60;
  maxed.streakAmount = 40;
  maxed.streakLength = 75;
  maxed.streakHue = 180;
  maxed.glintThreshold = 40;
  maxed.rimAmount = 50;
  maxed.rimAngle = 180;
  maxed.rimWidth = 60;
  maxed.rimFeather = 70;
  maxed.rimHue = 200;
  maxed.rimSat = 80;
  maxed.crop = { aspectRatio: '16:9', rotate90: 90, straighten: 12, flipH: true, flipV: true, x: 0.1, y: 0.1, w: 0.7, h: 0.7 };
  maxed.masks = [{ id: 'm1', name: 'M', enabled: true, inverted: false, amount: 100, components: [], adjustments: {} }];
  maxed.overlays = [{ id: 'o1', name: 'O', kind: 'text', visible: true, locked: false, x: 0, y: 0, w: 0.2, h: 0.2, rotation: 0, opacity: 100, behindMaskId: null, text: 'x', fontFamily: 'Inter', fontSize: 5, bold: false, vertical: false, align: 'left', color: '#fff', fill: '#000', stroke: '#000', strokeWidth: 0 }];

  const snapshotBefore = cloneParams(maxed);
  const restricted = restrictLiveParams(maxed);

  // Input must NOT be mutated
  assert.deepEqual(maxed, snapshotBefore);

  // Locked and hidden fields equal defaults
  for (const key of LIVE_LOCKED_KEYS) {
    assert.deepEqual(restricted[key], defaults[key], `locked field "${key}" must be reset to default`);
  }
  for (const key of LIVE_HIDDEN_KEYS) {
    assert.deepEqual(restricted[key], defaults[key], `hidden field "${key}" must be reset to default`);
  }

  // Open fields preserved
  for (const key of LIVE_OPEN_KEYS) {
    assert.deepEqual(restricted[key], snapshotBefore[key], `open field "${key}" must be preserved`);
  }

  // Idempotent
  assert.deepEqual(restrictLiveParams(restricted), restricted);
});
