require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDefaultParams } = require('../src/constants/defaults.ts');
const { applyLensDistortion, removeLensDistortion, outputToSource } = require('../src/engine/geometry.ts');
const { computeLightOrient, planLight, qualityPlan, rimColorLinear } = require('../src/engine/light/plan.ts');
const { findBrightest, locateLightSource } = require('../src/engine/light/locate.ts');
const { WebGLPhotoEngine } = require('../src/engine/WebGLEngine.ts');

test('prepareLight maps its source through the GLSL radial warp after crop geometry', () => {
  const engine = Object.create(WebGLPhotoEngine.prototype);
  let prepared;
  Object.assign(engine, {
    aiRefined: new Map(), kit: () => ({}),
    light: { prepare: (_kit, plan) => { prepared = plan; return true; } },
  });
  const base = createDefaultParams();
  for (const [w, h] of [[1600, 900], [900, 1600], [800, 800]]) {
    engine.imageWidth = w;
    engine.imageHeight = h;
    for (const rotate90 of [0, 90, 180, 270]) for (const flipH of [false, true]) {
      for (const ignoreCrop of [false, true]) for (const lensDistortion of [-100, -40, -0.01, 0, 0.01, 40, 100]) {
        for (const [lightX, lightY] of [[0.5, 0.5], [0.82, 0.17], [-0.5, 1.5]]) {
          const params = { ...base, raysAmount: 50, lightX, lightY, lensDistortion,
            crop: { ...base.crop, rotate90, flipH, flipV: true, straighten: 13, x: 0.12, y: 0.08, w: 0.7, h: 0.8 } };
          assert.equal(engine.prepareLight(params, { ignoreCrop }, 1), true);
          const p = outputToSource({ x: lightX, y: lightY }, w, h, params.crop, ignoreCrop);
          // Independent transcription of GLSL_SOURCE_WARP, including its dead zone.
          const k = lensDistortion / 100 * 0.3;
          const hd = 0.5 * Math.hypot(w, h);
          let nx = (p.x - 0.5) * w / hd, ny = (p.y - 0.5) * h / hd;
          if (Math.abs(k) > 1e-4) {
            const scale = (1 + k * (nx * nx + ny * ny)) / (1 + Math.max(k, 0));
            nx *= scale; ny *= scale;
          }
          assert.ok(Math.abs(prepared.lightSrc.x - (nx * hd / w + 0.5)) < 1e-12);
          assert.ok(Math.abs(prepared.lightSrc.y - (ny * hd / h + 0.5)) < 1e-12);
          assert.deepEqual(prepared.light, { x: lightX, y: lightY });
        }
      }
    }
  }
});

test('inverse lens mapping round-trips both signs and rejects unreachable source points', () => {
  for (const [w, h] of [[1600, 900], [900, 1600], [800, 800]]) {
    for (const lens of [-100, -40, -0.01, 0, 0.01, 40, 100]) {
      for (const x of [0, 0.17, 0.5, 0.82, 1]) for (const y of [0, 0.23, 0.5, 0.9, 1]) {
        const original = { x, y };
        const inverted = removeLensDistortion(applyLensDistortion(original, w, h, lens), w, h, lens);
        assert.ok(inverted);
        assert.ok(Math.hypot(inverted.x - x, inverted.y - y) < 1e-10);
      }
    }
  }
  const corner = applyLensDistortion({ x: 1, y: 1 }, 800, 800, -100);
  assert.ok(Math.abs(corner.x - 0.85) < 1e-12 && Math.abs(corner.y - 0.85) < 1e-12);
  assert.equal(removeLensDistortion({ x: 1, y: 1 }, 800, 800, -100), null);
});

test('auto-located source uses inverse lens mapping before crop/rotation mapping', () => {
  const w = 96, h = 54, ix = 65, iy = 16;
  const kit = {
    imageW: 1600, imageH: 900,
    gl: { NO_ERROR: 0, getError: () => 0, readPixels: (_x, _y, _w, _h, _fmt, _type, rgba) => { rgba[(iy * w + ix) * 4] = 1; } },
    downsampleSource: () => ({ w, h }), aiMask: () => null, program: () => ({}),
    makeTex: () => ({}), freeTex: () => {},
    pass: (_prog, _targets, _w, _h, setup) => setup({ tex() {}, i() {}, f() {} }),
  };
  const base = createDefaultParams();
  for (const lensDistortion of [-100, 0, 100]) for (const ignoreCrop of [false, true]) {
    for (const rotate90 of [0, 90, 180, 270]) {
      const params = { ...base, lensDistortion,
        crop: { ...base.crop, rotate90, flipH: true, straighten: 8, x: 0.1, y: 0.1, w: 0.8, h: 0.8 } };
      const located = locateLightSource(kit, params, ignoreCrop);
      assert.ok(located);
      const sampled = applyLensDistortion(outputToSource(located, kit.imageW, kit.imageH, params.crop, ignoreCrop), kit.imageW, kit.imageH, lensDistortion);
      assert.ok(Math.abs(sampled.x - (ix + 0.5) / w) < 1e-10);
      assert.ok(Math.abs(sampled.y - (iy + 0.5) / h) < 1e-10);
    }
  }
});

test('planLight disables all effects for defaults and when k = 0', () => {
  const defaults = createDefaultParams();
  const off = planLight(defaults, 1, { hasSubject: true });
  assert.equal(off.active, false);
  assert.equal(off.flare, null);
  assert.equal(off.leak, null);
  assert.equal(off.rays, null);
  assert.equal(off.star, null);
  assert.equal(off.streak, null);
  assert.equal(off.rim, null);
  assert.deepEqual(off.light, { x: 0.8, y: 0.15 });

  const everything = {
    ...defaults,
    flareAmount: 80,
    flareDust: 60,
    leakAmount: 70,
    raysAmount: 90,
    starAmount: 50,
    streakAmount: 40,
    rimAmount: 65,
  };
  const zeroK = planLight(everything, 0, { hasSubject: true });
  assert.equal(zeroK.active, false);
  assert.equal(zeroK.flare, null);
  assert.equal(zeroK.leak, null);
  assert.equal(zeroK.rays, null);
  assert.equal(zeroK.star, null);
  assert.equal(zeroK.streak, null);
  assert.equal(zeroK.rim, null);
});

test('planLight enforces subject gating for rim only and normalizes all parameters', () => {
  const defaults = createDefaultParams();

  const rimNoSub = planLight({ ...defaults, rimAmount: 50 }, 1, { hasSubject: false });
  assert.equal(rimNoSub.rim, null);
  assert.equal(rimNoSub.active, false);

  const rimWithSub = planLight(
    { ...defaults, rimAmount: 50, rimAngle: 90, rimWidth: 30, rimFeather: 40, rimHue: 200, rimSat: 80 },
    1,
    { hasSubject: true },
  );
  assert.equal(rimWithSub.active, true);
  assert.ok(rimWithSub.rim);
  assert.ok(Math.abs(rimWithSub.rim.amount - 0.5) < 1e-6);
  assert.ok(Math.abs(rimWithSub.rim.angle - Math.PI / 2) < 1e-6);
  assert.ok(Math.abs(rimWithSub.rim.width - 0.3) < 1e-6);
  assert.ok(Math.abs(rimWithSub.rim.feather - 0.4) < 1e-6);
  // Blue-ish hue 200 should have B > R in linear RGB
  assert.ok(rimWithSub.rim.color[2] > rimWithSub.rim.color[0], `expected B > R, got ${rimWithSub.rim.color}`);
  for (const ch of rimWithSub.rim.color) assert.ok(ch >= 0 && ch <= 1);

  // Neutral white when sat = 0
  const white = rimColorLinear(40, 0);
  assert.ok(Math.abs(white[0] - white[1]) < 1e-4 && Math.abs(white[1] - white[2]) < 1e-4);

  // Rays do NOT require subject mask
  const raysNoSub = planLight({ ...defaults, raysAmount: 40, raysLength: 80, raysThreshold: 30 }, 0.5, { hasSubject: false });
  assert.equal(raysNoSub.active, true);
  assert.ok(raysNoSub.rays);
  assert.ok(Math.abs(raysNoSub.rays.amount - 0.2) < 1e-6);
  assert.ok(Math.abs(raysNoSub.rays.length - 0.8) < 1e-6);
  assert.ok(Math.abs(raysNoSub.rays.threshold - 0.3) < 1e-6);

  // Dust sparkles work standalone even when flareAmount is 0
  const dustOnly = planLight({ ...defaults, flareAmount: 0, flareDust: 60 }, 1, { hasSubject: false });
  assert.equal(dustOnly.active, true);
  assert.ok(dustOnly.flare);
  assert.equal(dustOnly.flare.amount, 0);
  assert.ok(Math.abs(dustOnly.flare.dust - 0.6) < 1e-6);

  // Star and streak share glintThreshold; streak hue is normalized 0..1
  const glints = planLight(
    { ...defaults, starAmount: 50, starPoints: 6, starAngle: 90, streakAmount: 40, streakHue: 180, glintThreshold: 75 },
    1,
    { hasSubject: false },
  );
  assert.ok(glints.star && glints.streak);
  assert.equal(glints.star.points, 6);
  assert.ok(Math.abs(glints.star.angle - Math.PI / 2) < 1e-6);
  assert.ok(Math.abs(glints.star.threshold - 0.75) < 1e-6);
  assert.ok(Math.abs(glints.streak.threshold - 0.75) < 1e-6);
  assert.ok(Math.abs(glints.streak.hue - 0.5) < 1e-6);
});

test('qualityPlan normalizes antialias and deband independently of presetIntensity', () => {
  const defaults = createDefaultParams();
  assert.deepEqual(qualityPlan(defaults), { antialias: 0, deband: 0 });
  assert.deepEqual(qualityPlan({ ...defaults, antialias: 60, deband: 50, presetIntensity: 0 }), {
    antialias: 0.6,
    deband: 0.5,
  });
});

test('computeLightOrient matches outputToSource across all rotate90 x flipH x flipV combinations', () => {
  const srcW = 1600;
  const srcH = 900;
  const baseCrop = createDefaultParams().crop;
  const rotations = [0, 90, 180, 270];
  for (const rotate90 of rotations) {
    for (const flipH of [false, true]) {
      for (const flipV of [false, true]) {
        for (const straighten of [0, 15]) {
          const crop = { ...baseCrop, rotate90, flipH, flipV, straighten, x: 0.1, y: 0.15, w: 0.7, h: 0.65 };
          const { ax, ay } = computeLightOrient(srcW, srcH, crop, false);
          // Unit length & orthogonal in source pixel space
          assert.ok(Math.abs(Math.hypot(ax[0], ax[1]) - 1) < 1e-6, `ax unit for r=${rotate90} fh=${flipH} fv=${flipV}`);
          assert.ok(Math.abs(Math.hypot(ay[0], ay[1]) - 1) < 1e-6, `ay unit for r=${rotate90} fh=${flipH} fv=${flipV}`);
          assert.ok(Math.abs(ax[0] * ay[0] + ax[1] * ay[1]) < 1e-5, `orthogonal for r=${rotate90} fh=${flipH} fv=${flipV}`);

          // Verify direction matches finite difference of outputToSource in source pixel space
          const p0 = outputToSource({ x: 0.5, y: 0.5 }, srcW, srcH, crop, false);
          const px = outputToSource({ x: 0.6, y: 0.5 }, srcW, srcH, crop, false);
          const py = outputToSource({ x: 0.5, y: 0.6 }, srcW, srcH, crop, false);
          const dx = (px.x - p0.x) * srcW;
          const dy = (px.y - p0.y) * srcH;
          const dl = Math.hypot(dx, dy);
          assert.ok(Math.abs(dx / dl - ax[0]) < 1e-5 && Math.abs(dy / dl - ax[1]) < 1e-5);
          const ex = (py.x - p0.x) * srcW;
          const ey = (py.y - p0.y) * srcH;
          const el = Math.hypot(ex, ey);
          assert.ok(Math.abs(ex / el - ay[0]) < 1e-5 && Math.abs(ey / el - ay[1]) < 1e-5);
        }
      }
    }
  }
});

test('findBrightest locates point and area light sources and rejects dark or uniform frames', () => {
  const w = 96;
  const h = 54;
  const n = w * h;

  // 1. Dark night scene with a small bright streetlight near (0.25, 0.70)
  const lamp = new Float32Array(n).fill(0.05);
  const lx = Math.round(0.25 * w);
  const ly = Math.round(0.70 * h);
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      lamp[(ly + dy) * w + (lx + dx)] = 1.2 - 0.1 * Math.hypot(dx, dy);
    }
  }
  const found = findBrightest(lamp, w, h);
  assert.ok(found, 'should find streetlight');
  assert.ok(Math.abs(found.x - (lx + 0.5) / w) < 0.02, `expected x near 0.25, got ${found.x}`);
  assert.ok(Math.abs(found.y - (ly + 0.5) / h) < 0.02, `expected y near 0.70, got ${found.y}`);

  // 2. Uniform mid-gray (< 0.6 linear) -> null
  assert.equal(findBrightest(new Float32Array(n).fill(0.35), w, h), null);

  // 3. Uniform bright / overexposed (> 25% area) -> null
  assert.equal(findBrightest(new Float32Array(n).fill(0.95), w, h), null);

  // 4. Overexposed top half (50% area >= 0.9) -> null
  const halfBright = new Float32Array(n).fill(0.1);
  halfBright.fill(0.92, 0, Math.floor(n * 0.5));
  assert.equal(findBrightest(halfBright, w, h), null);

  // 5. Invalid dimensions -> null
  assert.equal(findBrightest(new Float32Array(0), 0, 0), null);
});
