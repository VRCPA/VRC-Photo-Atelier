// 对比图与修图过程视频纯函数单元测试
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createDefaultParams, createMask, createMaskComponent } = require('../src/constants/defaults.ts');
const { buildExportName } = require('../src/export/exportUtils.ts');
const { computeCompareLabelLayout } = require('../src/export/liquidGlass.ts');
const { snapSplitPosition, hasVisualAdjustments } = require('../src/export/compareExport.ts');
const {
  buildTimelapsePlan,
  computeTimelapseSize,
  DEFAULT_TIMELAPSE_OPTIONS,
  interpolateDevelopParams,
  sampleTimelapseFrame,
} = require('../src/export/timelapsePlan.ts');

test('snapSplitPosition: clamps edges, snaps near center, bypasses snap with disableSnap', () => {
  assert.deepEqual(snapSplitPosition(-0.5), { pos: 0.02, snapped: false });
  assert.deepEqual(snapSplitPosition(1.5), { pos: 0.98, snapped: false });
  assert.deepEqual(snapSplitPosition(0.508), { pos: 0.5, snapped: true });
  assert.deepEqual(snapSplitPosition(0.491), { pos: 0.5, snapped: true });
  assert.deepEqual(snapSplitPosition(0.508, true), { pos: 0.508, snapped: false });
  assert.deepEqual(snapSplitPosition(0.32), { pos: 0.32, snapped: false });
});

test('computeCompareLabelLayout: hides narrow-side badge before touching divider', () => {
  const mid = computeCompareLabelLayout(1920, 1080, 0.5, 'top', 80, 80);
  assert.ok(mid.beforeRect && mid.afterRect, 'both badges visible near center');
  assert.ok(mid.beforeRect.x + mid.beforeRect.w < 1920 * 0.5);
  assert.ok(mid.afterRect.x > 1920 * 0.5);

  const farLeft = computeCompareLabelLayout(1920, 1080, 0.04, 'top', 80, 80);
  assert.equal(farLeft.beforeRect, null, 'left badge hides when divider is far left');
  assert.ok(farLeft.afterRect, 'right badge stays visible');

  const farRight = computeCompareLabelLayout(1920, 1080, 0.96, 'bottom', 80, 80);
  assert.ok(farRight.beforeRect, 'left badge stays visible');
  assert.equal(farRight.afterRect, null, 'right badge hides when divider is far right');
});

test('buildExportName: honours extOverride for video exports', () => {
  const settings = {
    location: 'workspace',
    customDir: '',
    useSubfolder: true,
    subfolder: 'Export',
    conflict: 'rename',
    naming: 'suffix',
    suffix: '_process',
    customText: 'VRCPA',
    startNumber: 1,
    format: 'jpeg',
    quality: 92,
    resizeEnabled: false,
    resizeMode: 'long',
    resizeValue: 2048,
    dontEnlarge: true,
    watermarkEnabled: false,
    watermarkText: '',
    watermarkPos: 'bottom-right',
    watermarkSize: 3,
    watermarkOpacity: 80,
    afterExport: 'none',
    maxFileMB: 0,
  };
  assert.equal(buildExportName(settings, 'VRChat_2026.png', new Date(2026, 10, 22), 'mp4'), 'VRChat_2026_process.mp4');
  assert.equal(buildExportName(settings, 'VRChat_2026.png', new Date(2026, 10, 22), '.webm'), 'VRChat_2026_process.webm');
});

test('computeTimelapseSize: preserves aspect, enforces even dimensions, never enlarges small photos', () => {
  assert.deepEqual(computeTimelapseSize(3840, 2160, '1080p'), { width: 1920, height: 1080 });
  assert.deepEqual(computeTimelapseSize(2160, 3840, '1080p'), { width: 1080, height: 1920 });
  assert.deepEqual(computeTimelapseSize(3840, 2160, '720p'), { width: 1280, height: 720 });
  assert.deepEqual(computeTimelapseSize(3840, 2160, '2k'), { width: 2560, height: 1440 });
  const ultraWide = computeTimelapseSize(5000, 1500, '1080p');
  assert.ok(ultraWide.width <= 2560 && ultraWide.width % 2 === 0 && ultraWide.height % 2 === 0);
  const small = computeTimelapseSize(801, 599, '1080p');
  assert.ok(small.width <= 801 && small.height <= 599 && small.width % 2 === 0 && small.height % 2 === 0);
});

test('buildTimelapsePlan: detects empty edits vs rich multi-stage edits', () => {
  const clean = createDefaultParams();
  clean.crop = { ...clean.crop, x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  assert.equal(hasVisualAdjustments(clean), false);
  const emptyPlan = buildTimelapsePlan(clean, DEFAULT_TIMELAPSE_OPTIONS);
  assert.equal(emptyPlan.hasEdits, false);
  assert.equal(emptyPlan.totalSteps, 0);
  assert.equal(emptyPlan.stages.length, 1);

  const edited = createDefaultParams();
  edited.crop = { ...edited.crop, x: 0.05, y: 0.05, w: 0.9, h: 0.9, rotate90: 90 };
  edited.antialias = 60;
  edited.exposure = 0.8;
  edited.shadows = 35;
  edited.toneCurve.rgb = [{ x: 0, y: 0 }, { x: 0.25, y: 0.18 }, { x: 0.75, y: 0.84 }, { x: 1, y: 1 }];
  edited.hsl.orange.lum = 15;
  edited.colorGrading.shadows = { hue: 215, sat: 28, lum: -5 };
  edited.lut = { id: 'lut-0123456789abcdef', name: 'Cinema Warm', size: 33 };
  edited.skinSmooth = 45;
  edited.sharpenAmount = 30;
  edited.flareAmount = 40;
  const m1 = createMask(createMaskComponent('ai', { aiKind: 'subject' }), 1, 'Subject');
  m1.adjustments.exposure = 0.4;
  const m2 = createMask(createMaskComponent('radial'), 2, 'Mosaic');
  m2.effect = 'mosaic';
  edited.masks = [m1, m2];

  assert.equal(hasVisualAdjustments(edited), true);
  const plan = buildTimelapsePlan(edited, DEFAULT_TIMELAPSE_OPTIONS);
  assert.equal(plan.hasEdits, true);
  const kinds = plan.stages.map((s) => s.kind);
  assert.deepEqual(kinds, [
    'original', 'optics', 'tone', 'curve', 'color', 'lut', 'portrait', 'detail', 'mask', 'mask', 'light', 'sweep', 'final',
  ]);
  // Verify mosaic mask flagged for crossfade
  const mosaicStage = plan.stages.find((s) => s.customName === 'Mosaic');
  assert.equal(mosaicStage?.crossfade, true);
  // Verify contiguous non-overlapping timeline
  for (let i = 1; i < plan.stages.length; i++) {
    assert.ok(Math.abs(plan.stages[i].startSec - plan.stages[i - 1].endSec) < 1e-9);
    assert.ok(plan.stages[i].endSec > plan.stages[i].startSec);
  }
  // Verify crop stays locked to final crop on every stage
  for (const st of plan.stages) {
    assert.deepEqual(st.fromParams.crop, edited.crop);
    assert.deepEqual(st.toParams.crop, edited.crop);
  }
});

test('buildTimelapsePlan: groups excess masks beyond 4 to keep pacing crisp', () => {
  const p = createDefaultParams();
  for (let i = 0; i < 6; i++) {
    const m = createMask(createMaskComponent('radial'), i + 1, `Mask ${i + 1}`);
    m.adjustments.exposure = 0.3;
    p.masks.push(m);
  }
  const plan = buildTimelapsePlan(p, { ...DEFAULT_TIMELAPSE_OPTIONS, endCompareSweep: false });
  const maskStages = plan.stages.filter((s) => s.kind === 'mask' || s.kind === 'masksGroup');
  assert.equal(maskStages.length, 4);
  assert.equal(maskStages[3].kind, 'masksGroup');
  assert.equal(maskStages[3].toParams.masks.length, 6);
});

test('sampleTimelapseFrame: smooth monotonic curve/wheel/lut/sweep interpolation', () => {
  const edited = createDefaultParams();
  edited.exposure = 1.2;
  edited.toneCurve.rgb = [{ x: 0, y: 0 }, { x: 0.5, y: 0.7 }, { x: 1, y: 1 }];
  edited.colorGrading.shadows = { hue: 225, sat: 40, lum: -10 };
  edited.lut = { id: 'lut-fedcba9876543210', name: 'Test LUT', size: 17 };

  const plan = buildTimelapsePlan(edited, DEFAULT_TIMELAPSE_OPTIONS);

  // Original frame uses bypass
  const f0 = sampleTimelapseFrame(plan, 0.05);
  assert.equal(f0.stageKind, 'original');
  assert.equal(f0.bypass, true);

  // Curve stage keeps target X and interpolates Y smoothly from x -> targetY
  const curveStage = plan.stages.find((s) => s.kind === 'curve');
  assert.ok(curveStage);
  const fCurveMid = sampleTimelapseFrame(plan, curveStage.startSec + curveStage.transitionSec * 0.5);
  assert.equal(fCurveMid.params.toneCurve.rgb[1].x, 0.5);
  assert.ok(fCurveMid.params.toneCurve.rgb[1].y > 0.5 && fCurveMid.params.toneCurve.rgb[1].y < 0.7);

  // Color grading preserves target hue while ramping sat/lum from 0
  const colorStage = plan.stages.find((s) => s.kind === 'color');
  assert.ok(colorStage);
  const fColorMid = sampleTimelapseFrame(plan, colorStage.startSec + colorStage.transitionSec * 0.5);
  assert.equal(fColorMid.params.colorGrading.shadows.hue, 225);
  assert.ok(fColorMid.params.colorGrading.shadows.sat > 0 && fColorMid.params.colorGrading.shadows.sat < 40);

  // LUT stage ramps lutWeight from 0 -> 1
  const lutStage = plan.stages.find((s) => s.kind === 'lut');
  assert.ok(lutStage);
  const fLutMid = sampleTimelapseFrame(plan, lutStage.startSec + lutStage.transitionSec * 0.5);
  assert.ok(fLutMid.lutWeight > 0 && fLutMid.lutWeight < 1);

  // End sweep reaches full original (splitPos = 1) and returns to full edit (splitPos = 0)
  const sweepStage = plan.stages.find((s) => s.kind === 'sweep');
  assert.ok(sweepStage);
  const fSweepPeak = sampleTimelapseFrame(plan, sweepStage.startSec + (sweepStage.endSec - sweepStage.startSec) * 0.48);
  assert.equal(fSweepPeak.splitPos, 1);
  const fSweepEnd = sampleTimelapseFrame(plan, sweepStage.endSec - 0.001);
  assert.ok(fSweepEnd.splitPos < 0.05);
});

test('interpolateDevelopParams: boundary endpoints match a and b', () => {
  const a = createDefaultParams();
  const b = createDefaultParams();
  b.exposure = 2;
  assert.equal(interpolateDevelopParams(a, b, 0), a);
  assert.equal(interpolateDevelopParams(a, b, 1), b);
  assert.equal(interpolateDevelopParams(a, b, 0.5).exposure, 1);
});
