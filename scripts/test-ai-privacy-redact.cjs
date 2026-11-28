const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

let tmpDir;
let api;

before(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vrcpa-redact-test-'));
  const outfile = path.join(tmpDir, 'redact.cjs');
  await esbuild.build({
    stdin: {
      contents: [
        "export * from './src/ai/aiPrivacy/redact';",
        "export { createDefaultParams } from './src/constants/defaults';",
        "export { sourceToOutput } from './src/engine/geometry';",
        "export { decodeYolo, toRating } from './src/ai/aiPrivacy/pure';",
      ].join('\n'),
      resolveDir: path.resolve(__dirname, '..'),
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'silent',
  });
  global.window = {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
  };
  api = require(outfile);
});

after(async () => {
  delete global.window;
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
});

function makeImage(w, h, fillFn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fillFn(x, y);
      const off = (y * w + x) * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = a;
    }
  }
  return { data, width: w, height: h };
}

function pixelAt(img, x, y) {
  const off = (y * img.width + x) * 4;
  return [img.data[off], img.data[off + 1], img.data[off + 2], img.data[off + 3]];
}

function baseDeps(overrides = {}) {
  return {
    getPrivacySettings: () => ({ auto: false, strictness: 'standard' }),
    ensureModels: async () => {},
    isModelInstalled: () => true,
    detectCensors: async () => [],
    classifyRating: async () => ({ safe: 0.98, r15: 0.01, r18: 0.01 }),
    onWarn: () => {},
    ...overrides,
  };
}

test('auto off + no manual returns the exact original ImageData reference untouched', async () => {
  const img = makeImage(40, 30, () => [100, 120, 140]);
  const report = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 40, height: 30 }, crop: null },
    baseDeps(),
  );
  assert.equal(report.image, img);
  assert.equal(report.withheld, null);
  assert.equal(report.manualRegions, 0);
  assert.equal(report.autoRegions, 0);
  assert.deepEqual(report.regions, []);
});

test('all four withheld reasons trigger correctly and errors never leak the original image', async () => {
  const img = makeImage(40, 30, () => [180, 160, 150]);

  // 1. blocked_by_user
  const blocked = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 40, height: 30, aiPrivacy: { rects: [], block: true } }, crop: null },
    baseDeps({ getPrivacySettings: () => ({ auto: true, strictness: 'standard' }) }),
  );
  assert.equal(blocked.image, null);
  assert.equal(blocked.withheld, 'blocked_by_user');
  assert.deepEqual(blocked.stats.meanRgb, [180, 160, 150]);

  // 2. model_missing
  const missing = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 40, height: 30 }, crop: null },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
      isModelInstalled: () => false,
    }),
  );
  assert.equal(missing.image, null);
  assert.equal(missing.withheld, 'model_missing');

  // 3. still_sensitive (must run classifyRating even when detectCensors returns 0 boxes)
  let ratingCalled = 0;
  const sensitive = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 40, height: 30 }, crop: null },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
      detectCensors: async () => [],
      classifyRating: async () => {
        ratingCalled++;
        return { safe: 0.1, r15: 0.2, r18: 0.7 };
      },
    }),
  );
  assert.equal(ratingCalled, 1);
  assert.equal(sensitive.image, null);
  assert.equal(sensitive.withheld, 'still_sensitive');

  // Strict mode withholds at a lower threshold than standard.
  const strictSensitive = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 40, height: 30 }, crop: null },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'strict' }),
      classifyRating: async () => ({ safe: 0.5, r15: 0.15, r18: 0.35 }),
    }),
  );
  assert.equal(strictSensitive.image, null);
  assert.equal(strictSensitive.withheld, 'still_sensitive');

  // 4. check_failed on detector, classifier, ensureModels, or fullFrame error
  const warns = [];
  for (const broken of [
    { ensureModels: async () => { throw new Error('status boom'); } },
    { detectCensors: async () => { throw new Error('ort crash'); } },
    { classifyRating: async () => { throw new Error('rating crash'); } },
  ]) {
    const failed = await api.buildAiViewWithDeps(
      { image: img, photo: { width: 40, height: 30 }, crop: null },
      baseDeps({
        getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
        onWarn: (m) => warns.push(m),
        ...broken,
      }),
    );
    assert.equal(failed.image, null, 'must never return original image on failure');
    assert.equal(failed.withheld, 'check_failed');
  }
  assert.equal(warns.length, 3);
});

for (const { name, fullFrame, targetCall } of [
  { name: 'full-frame pre-redaction', fullFrame: true, targetCall: 1 },
  { name: 'full-frame post-redaction', fullFrame: true, targetCall: 2 },
  { name: 'local pre-redaction', fullFrame: false, targetCall: 1 },
  { name: 'local post-redaction', fullFrame: false, targetCall: 2 },
]) {
  test(`${name} fails closed on invalid ratings and classifier errors`, async () => {
    const image = makeImage(20, 20, () => [180, 160, 150]);
    const fullImage = makeImage(40, 40, () => [120, 100, 80]);
    const input = { image, photo: { width: 40, height: 40 }, crop: null };
    if (fullFrame) {
      input.region = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
      input.fullFrame = () => fullImage;
    }
    const snapshot = new Uint8ClampedArray(image.data);
    const fullSnapshot = new Uint8ClampedArray(fullImage.data);
    const safeRating = { safe: 0.98, r15: 0.01, r18: 0.01 };
    const failures = [
      ...[NaN, Infinity, -Infinity].map(r18 => ({
        name: `r18=${r18}`, run: () => ({ ...safeRating, r18 }),
      })),
      { name: 'classifier throws', run: () => { throw new Error('rating crash'); } },
      { name: 'non-finite model tensor', run: () => api.toRating(new Float32Array([NaN, 0, 0])) },
    ];
    for (const failure of failures) {
      let ratingCalls = 0;
      let detectorCalls = 0;
      const report = await api.buildAiViewWithDeps(input, baseDeps({
        getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
        detectCensors: async () => {
          detectorCalls++;
          return [{ x: 0.4, y: 0.4, w: 0.1, h: 0.1, label: 'nipple_f', score: 0.9 }];
        },
        classifyRating: async () => ++ratingCalls === targetCall ? failure.run() : safeRating,
      }));
      assert.equal(ratingCalls, targetCall, failure.name);
      assert.equal(detectorCalls, 1, failure.name);
      assert.equal(report.withheld, 'check_failed', failure.name);
      assert.equal(report.image, null, failure.name);
      assert.deepEqual(image.data, snapshot);
      assert.deepEqual(fullImage.data, fullSnapshot);
      const content = api.aiViewContent(report, 'image/jpeg');
      assert.deepEqual(content.map(item => item.type), ['text']);
      assert.equal(JSON.parse(content[0].text).ai_privacy.reason, 'check_failed');
    }
  });
}

test('non-finite YOLO outputs withhold both full-frame and local views', async () => {
  const image = makeImage(20, 20, () => [180, 160, 150]);
  for (const fullFrame of [false, true]) {
    for (const row of [0, 4]) {
      for (const invalid of [NaN, Infinity, -Infinity]) {
        const out = new Float32Array([10, 10, 4, 4, 0.1, 0.05, 0.02]);
        out[row] = invalid;
        const input = { image, photo: null, crop: null };
        if (fullFrame) {
          input.region = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
          input.fullFrame = () => image;
        }
        let ratingCalls = 0;
        const report = await api.buildAiViewWithDeps(input, baseDeps({
          getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
          detectCensors: async () => api.decodeYolo(out, [1, 7, 1], 20, 20, 0.238),
          classifyRating: async () => {
            ratingCalls++;
            return { safe: 0.98, r15: 0.01, r18: 0.01 };
          },
        }));
        assert.equal(report.withheld, 'check_failed');
        assert.equal(report.image, null);
        assert.equal(ratingCalls, 0);
      }
    }
  }
});

test('manual rect maps accurately through rotate90, flipH, and crop without mutating source ImageData', async () => {
  const crop = {
    ...api.createDefaultParams().crop,
    aspectRatio: 'free',
    rotate90: 90,
    flipH: true,
    flipV: false,
    straighten: 0,
    x: 0.1,
    y: 0.2,
    w: 0.8,
    h: 0.6,
  };
  const manualRect = { x: 0.3, y: 0.2, w: 0.2, h: 0.2 };
  const corners = [
    api.sourceToOutput({ x: manualRect.x, y: manualRect.y }, 200, 100, crop),
    api.sourceToOutput({ x: manualRect.x + manualRect.w, y: manualRect.y }, 200, 100, crop),
    api.sourceToOutput({ x: manualRect.x, y: manualRect.y + manualRect.h }, 200, 100, crop),
    api.sourceToOutput({ x: manualRect.x + manualRect.w, y: manualRect.y + manualRect.h }, 200, 100, crop),
  ];
  const outX1 = Math.min(...corners.map((c) => c.x));
  const outY1 = Math.min(...corners.map((c) => c.y));
  const outX2 = Math.max(...corners.map((c) => c.x));
  const outY2 = Math.max(...corners.map((c) => c.y));

  const img = makeImage(100, 100, (x, y) => {
    const u = (x + 0.5) / 100;
    const v = (y + 0.5) / 100;
    if (u >= outX1 && u <= outX2 && v >= outY1 && v <= outY2) {
      return (x + y) % 2 === 0 ? [200, 100, 0] : [100, 200, 0]; // mean ≈ [150, 150, 0]
    }
    return [0, 0, 200];
  });
  const origSnapshot = new Uint8ClampedArray(img.data);

  const report = await api.buildAiViewWithDeps(
    {
      image: img,
      photo: { width: 200, height: 100, aiPrivacy: { rects: [manualRect], block: false } },
      crop,
    },
    baseDeps(),
  );

  assert.deepEqual(img.data, origSnapshot);
  assert.notEqual(report.image, img);
  assert.equal(report.withheld, null);
  assert.equal(report.manualRegions, 1);
  assert.equal(report.autoRegions, 0);

  const cx = Math.floor(((outX1 + outX2) / 2) * 100);
  const cy = Math.floor(((outY1 + outY2) / 2) * 100);
  const coveredPx = pixelAt(report.image, cx, cy);
  assert.ok(Math.abs(coveredPx[0] - 150) <= 5 && Math.abs(coveredPx[1] - 150) <= 5 && coveredPx[2] <= 5, `got ${coveredPx}`);
  assert.deepEqual(pixelAt(report.image, 1, 1), [0, 0, 200, 255]);
});

test('region mode unions fullFrame detections mapped into region and drops out-of-region boxes', async () => {
  const region = { x: 0.4, y: 0.4, w: 0.4, h: 0.4 };
  const regionImg = makeImage(100, 100, (x, y) => (x >= 50 && y >= 50 ? [220, 100, 100] : [40, 40, 40]));
  const fullImg = makeImage(100, 100, () => [80, 80, 80]);

  let calls = 0;
  const report = await api.buildAiViewWithDeps(
    {
      image: regionImg,
      photo: { width: 100, height: 100 },
      crop: null,
      region,
      fullFrame: () => fullImg,
    },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
      detectCensors: async (im) => {
        calls++;
        if (im === regionImg) return [];
        return [
          { x: 0.6, y: 0.6, w: 0.1, h: 0.1, label: 'nipple_f', score: 0.9 },
          { x: 0.0, y: 0.0, w: 0.1, h: 0.1, label: 'pussy', score: 0.85 },
        ];
      },
      classifyRating: async () => ({ safe: 0.95, r15: 0.04, r18: 0.01 }),
    }),
  );

  assert.equal(calls, 2);
  assert.equal(report.withheld, null);
  assert.equal(report.autoRegions, 1);
  assert.equal(report.regions.length, 1);
  assert.equal(report.regions[0].source, 'auto');
  assert.ok(report.regions[0].x < 0.5 && report.regions[0].x + report.regions[0].w > 0.75);
  assert.deepEqual(report.regions[0].meanRgb, [220, 100, 100]);
  assert.deepEqual(pixelAt(report.image, 46, 46), [220, 100, 100, 255]);
});

test('aiViewContent emits snake_case JSON without any detection labels and omits image when withheld', async () => {
  const img = makeImage(20, 20, () => [200, 150, 100]);
  const report = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 20, height: 20 }, crop: null },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
      detectCensors: async () => [
        { x: 0.2, y: 0.3, w: 0.2, h: 0.2, label: 'nipple_f', score: 0.91 },
        { x: 0.5, y: 0.5, w: 0.1, h: 0.1, label: 'penis', score: 0.8 },
        { x: 0.7, y: 0.7, w: 0.1, h: 0.1, label: 'pussy', score: 0.7 },
      ],
      classifyRating: async () => ({ safe: 0.1, r15: 0.1, r18: 0.8 }),
    }),
  );

  assert.equal(report.image, null);
  assert.equal(report.withheld, 'still_sensitive');
  const content = api.aiViewContent(report, 'image/jpeg');
  assert.equal(content.length, 1);
  assert.equal(content[0].type, 'text');
  const rawText = content[0].text;
  assert.doesNotMatch(rawText, /nipple|penis|pussy/i);
  const parsed = JSON.parse(rawText);
  assert.equal(parsed.ai_privacy.image_withheld, true);
  assert.equal(parsed.ai_privacy.reason, 'still_sensitive');
  assert.equal(parsed.ai_privacy.hidden_regions.length, 3);
  for (const rg of parsed.ai_privacy.hidden_regions) {
    assert.deepEqual(Object.keys(rg).sort(), ['h', 'mean_luma', 'mean_rgb', 'source', 'w', 'x', 'y']);
    assert.equal(rg.source, 'auto');
  }
  assert.ok(Array.isArray(parsed.ai_privacy.image_stats.luma_histogram_16));
  assert.equal(parsed.ai_privacy.image_stats.luma_histogram_16.length, 16);
  assert.match(parsed.ai_privacy.note, /The image was not sent for privacy/);
});

test('applyManualToImage covers blocked or manually marked comic panel images', () => {
  const img = makeImage(20, 20, (x) => (x < 10 ? [100, 100, 100] : [200, 200, 200]));
  assert.equal(api.applyManualToImage(img, { width: 20, height: 20 }, null), null);

  const blocked = api.applyManualToImage(img, { width: 20, height: 20, aiPrivacy: { rects: [], block: true } }, null);
  assert.ok(blocked);
  assert.deepEqual(pixelAt(blocked, 0, 0), [150, 150, 150, 255]);
  assert.deepEqual(pixelAt(blocked, 19, 19), [150, 150, 150, 255]);
  assert.deepEqual(pixelAt(img, 0, 0), [100, 100, 100, 255]);

  const partial = api.applyManualToImage(
    img,
    { width: 20, height: 20, aiPrivacy: { rects: [{ x: 0.25, y: 0, w: 0.5, h: 1 }], block: false } },
    null,
  );
  assert.ok(partial);
  assert.deepEqual(pixelAt(partial, 9, 10), [145, 145, 145, 255]);
  assert.deepEqual(pixelAt(partial, 10, 10), [155, 155, 155, 255]);
  assert.deepEqual(pixelAt(partial, 0, 0), [100, 100, 100, 255]);
  assert.deepEqual(pixelAt(partial, 19, 19), [200, 200, 200, 255]);
});

test('light mode still covers detected areas but withholds fewer full images', async () => {
  const img = makeImage(40, 40, (x, y) => (x + y) % 2 ? [20, 40, 60] : [200, 160, 120]);
  const input = { image: img, photo: null, crop: null };
  const reportAt = (strictness, r18) => api.buildAiViewWithDeps(input, baseDeps({
    getPrivacySettings: () => ({ auto: true, strictness }),
    detectCensors: async () => [{ x: 0.25, y: 0.25, w: 0.5, h: 0.5, label: 'nipple_f', score: 0.9 }],
    classifyRating: async () => ({ safe: 1 - r18, r15: 0, r18 }),
  }));
  assert.equal((await reportAt('standard', 0.3)).withheld, 'still_sensitive');
  const lighter = await reportAt('light', 0.3);
  assert.equal(lighter.withheld, null);
  assert.equal(lighter.autoRegions, 1);
  assert.deepEqual(pixelAt(lighter.image, 20, 20), [110, 100, 90, 255]);
  assert.equal((await reportAt('light', 0.55)).withheld, 'still_sensitive');
});

test('photo mode overrides the global setting and manual regions stay blurred when zoomed', async () => {
  const full = makeImage(40, 40, (x) => x < 20 ? [60, 60, 60] : [220, 220, 220]);
  const image = makeImage(10, 10, () => [60, 60, 60]);
  const region = { x: 0.25, y: 0.25, w: 0.25, h: 0.25 };
  const rects = [{ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }];
  const photo = { width: 40, height: 40, aiPrivacy: { mode: 'manual', block: false, rects } };
  const strictDeps = baseDeps({
    getPrivacySettings: () => ({ auto: true, strictness: 'strict' }),
    ensureModels: async () => { throw new Error('manual mode must skip the models'); },
  });
  const fullReport = await api.buildAiViewWithDeps({ image: full, photo, crop: null }, strictDeps);
  const cropped = await api.buildAiViewWithDeps({ image, photo, crop: null, region, fullFrame: () => full }, strictDeps);
  assert.equal(cropped.withheld, null);
  assert.equal(cropped.manualRegions, 1);
  assert.deepEqual(pixelAt(cropped.image, 5, 5), pixelAt(fullReport.image, 15, 15));
  assert.equal(cropped.regions[0].meanRgb[0], 140);
  assert.deepEqual(pixelAt(image, 5, 5), [60, 60, 60, 255]);
});

test('automatic previews use the configured grade with either default sharing mode', async () => {
  const image = makeImage(40, 40, () => [60, 60, 60]);
  const photo = { width: 40, height: 40 };
  const explicitAuto = { ...photo, aiPrivacy: { mode: 'auto', block: false, rects: [] } };

  for (const [strictness, r18, expected] of [
    ['light', 0.3, null],
    ['standard', 0.3, 'still_sensitive'],
    ['standard', 0.18, null],
    ['strict', 0.18, 'still_sensitive'],
  ]) {
    for (const auto of [true, false]) {
      const report = await api.buildAiViewWithDeps({ image, photo: auto ? photo : explicitAuto, crop: null }, baseDeps({
        getPrivacySettings: () => ({ auto, strictness }),
        classifyRating: async () => ({ safe: 1 - r18, r15: 0, r18 }),
      }));
      assert.equal(report.withheld, expected);
    }
  }

  const missing = await api.buildAiViewWithDeps({ image, photo: explicitAuto, crop: null }, baseDeps({
    getPrivacySettings: () => ({ auto: false, strictness: 'strict' }),
    isModelInstalled: () => false,
  }));
  assert.equal(missing.withheld, 'model_missing');
});

test('region crop is withheld when fullFrame is still_sensitive (prevents region bypass)', async () => {
  const region = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  const regionImg = makeImage(60, 60, () => [120, 120, 120]);
  const fullImg = makeImage(120, 120, () => [140, 100, 100]);

  const report = await api.buildAiViewWithDeps(
    {
      image: regionImg,
      photo: { width: 120, height: 120 },
      crop: null,
      region,
      fullFrame: () => fullImg,
    },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
      detectCensors: async () => [],
      // Full frame is sensitive, cropped region alone looks benign
      classifyRating: async (im) => (im === fullImg ? { safe: 0.1, r15: 0.1, r18: 0.8 } : { safe: 0.95, r15: 0.03, r18: 0.02 }),
    }),
  );

  assert.equal(report.image, null);
  assert.equal(report.withheld, 'still_sensitive');
});

test('pre-redaction r18Pre withholds overwhelmingly explicit photos even if post-redaction rating drops', async () => {
  const img = makeImage(40, 40, () => [180, 140, 120]);
  let ratingCalls = 0;
  const report = await api.buildAiViewWithDeps(
    { image: img, photo: { width: 40, height: 40 }, crop: null },
    baseDeps({
      getPrivacySettings: () => ({ auto: true, strictness: 'standard' }),
      detectCensors: async () => [{ x: 0.4, y: 0.4, w: 0.1, h: 0.1, label: 'nipple_f', score: 0.7 }],
      classifyRating: async () => {
        ratingCalls++;
        return ratingCalls === 1 ? { safe: 0.05, r15: 0.08, r18: 0.87 } : { safe: 0.85, r15: 0.04, r18: 0.11 };
      },
    }),
  );

  assert.equal(ratingCalls, 1);
  assert.equal(report.image, null);
  assert.equal(report.withheld, 'still_sensitive');
  assert.equal(report.autoRegions, 1);
});
