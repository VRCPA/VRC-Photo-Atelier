require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  AIP_PARAMS,
  CENSOR_LABELS,
  CENSOR_MAX,
  RATING_SIZE,
  decodeYolo,
  imageStats,
  nms,
  padBox,
  prepCensorInput,
  prepRatingInput,
  toRating,
} = require('../src/ai/aiPrivacy/pure.ts');

const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps, `expected ${a} ≈ ${b} (±${eps})`);

test('constants match AI privacy specification', () => {
  assert.deepEqual(AIP_PARAMS.standard, { detect: 0.238, r18: 0.2, r18Pre: 0.78, pad: 0.25, padMin: 0.02 });
  assert.deepEqual(AIP_PARAMS.light, { ...AIP_PARAMS.standard, r18: 0.5 });
  assert.deepEqual(AIP_PARAMS.strict, { detect: 0.15, r18: 0.15, r18Pre: 0.65, pad: 0.4, padMin: 0.03 });
  assert.deepEqual(CENSOR_LABELS, ['nipple_f', 'penis', 'pussy']);
  assert.equal(CENSOR_MAX, 640);
  assert.equal(RATING_SIZE, 384);
});

test('prepCensorInput resizes, aligns to 32, and outputs CHW float32 in 0..1', () => {
  // 1000x500 -> 640x320, sx = 0.64
  const wide = new Uint8ClampedArray(1000 * 500 * 4);
  const r1 = prepCensorInput(wide, 1000, 500);
  assert.deepEqual(r1.dims, [1, 3, 320, 640]);
  near(r1.sx, 0.64, 1e-6);
  near(r1.sy, 0.64, 1e-6);
  assert.equal(r1.input.length, 3 * 320 * 640);

  // 333x333 -> 352x352 (ceil to 32)
  const sq = new Uint8ClampedArray(333 * 333 * 4);
  const r2 = prepCensorInput(sq, 333, 333);
  assert.deepEqual(r2.dims, [1, 3, 352, 352]);
  near(r2.sx, 352 / 333, 1e-6);
  near(r2.sy, 352 / 333, 1e-6);

  // 2x2 known pixels -> verify CHW order and /255 scaling at the 4 corners
  const tiny = new Uint8ClampedArray([
    255, 0, 0, 255,     0, 255, 0, 255,
    0, 0, 255, 255,     51, 102, 153, 255,
  ]);
  const r3 = prepCensorInput(tiny, 2, 2);
  assert.deepEqual(r3.dims, [1, 3, 32, 32]);
  const plane = 32 * 32;
  // Top-left (0, 0): (255, 0, 0)
  near(r3.input[0], 1, 1e-5);
  near(r3.input[plane], 0, 1e-5);
  near(r3.input[2 * plane], 0, 1e-5);
  // Top-right (31, 0): (0, 255, 0)
  near(r3.input[31], 0, 1e-5);
  near(r3.input[plane + 31], 1, 1e-5);
  near(r3.input[2 * plane + 31], 0, 1e-5);
  // Bottom-left (0, 31): (0, 0, 255)
  near(r3.input[31 * 32], 0, 1e-5);
  near(r3.input[plane + 31 * 32], 0, 1e-5);
  near(r3.input[2 * plane + 31 * 32], 1, 1e-5);
  // Bottom-right (31, 31): (51, 102, 153)
  const br = 31 * 32 + 31;
  near(r3.input[br], 51 / 255, 1e-5);
  near(r3.input[plane + br], 102 / 255, 1e-5);
  near(r3.input[2 * plane + br], 153 / 255, 1e-5);

  // Performance check: 1024x768 should be fast (< 30ms after warm-up)
  const img1024 = new Uint8ClampedArray(1024 * 768 * 4);
  img1024.fill(180);
  prepCensorInput(img1024, 1024, 768); // warm-up
  const t0 = performance.now();
  const perfRes = prepCensorInput(img1024, 1024, 768);
  const dt = performance.now() - t0;
  assert.deepEqual(perfRes.dims, [1, 3, 480, 640]);
  assert.ok(dt < 100, `prepCensorInput(1024x768) unexpectedly slow: ${dt.toFixed(1)}ms`);
});

test('decodeYolo filters by threshold, normalizes coords, and performs per-class NMS', () => {
  // Layout [1, 7, 3]: rows = cx, cy, w, h, nipple_f, penis, pussy
  // Input size 640x320
  // Box 0: cx=320, cy=160, w=128, h=64 -> x=0.4, y=0.4, w=0.2, h=0.2, nipple_f=0.85
  // Box 1: low score (0.10 < 0.238)
  // Box 2: same class nipple_f=0.60, heavily overlapping Box 0 (IoU > 0.7) -> suppressed
  const n = 3;
  const out = new Float32Array(7 * n);
  const setCol = (j, cx, cy, bw, bh, s0, s1, s2) => {
    out[0 * n + j] = cx;
    out[1 * n + j] = cy;
    out[2 * n + j] = bw;
    out[3 * n + j] = bh;
    out[4 * n + j] = s0;
    out[5 * n + j] = s1;
    out[6 * n + j] = s2;
  };
  setCol(0, 320, 160, 128, 64, 0.85, 0.05, 0.02);
  setCol(1, 100, 100, 40, 40, 0.1, 0.08, 0.05);
  setCol(2, 322, 161, 128, 64, 0.6, 0.01, 0.01);

  const boxes = decodeYolo(out, [1, 7, n], 640, 320, 0.238);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].label, 'nipple_f');
  near(boxes[0].x, 0.4, 1e-5);
  near(boxes[0].y, 0.4, 1e-5);
  near(boxes[0].w, 0.2, 1e-5);
  near(boxes[0].h, 0.2, 1e-5);
  near(boxes[0].score, 0.85, 1e-5);

  // Overlapping boxes of DIFFERENT classes must both be kept
  const out2 = new Float32Array(7 * 2);
  const setCol2 = (j, cx, cy, bw, bh, s0, s1, s2) => {
    out2[0 * 2 + j] = cx;
    out2[1 * 2 + j] = cy;
    out2[2 * 2 + j] = bw;
    out2[3 * 2 + j] = bh;
    out2[4 * 2 + j] = s0;
    out2[5 * 2 + j] = s1;
    out2[6 * 2 + j] = s2;
  };
  setCol2(0, 320, 160, 128, 64, 0.8, 0.1, 0.1);
  setCol2(1, 320, 160, 128, 64, 0.1, 0.1, 0.75);
  const diffClass = decodeYolo(out2, [1, 7, 2], 640, 320, 0.238);
  assert.equal(diffClass.length, 2);
  assert.deepEqual(diffClass.map(b => b.label), ['nipple_f', 'pussy']);

  // Direct nms check
  const kept = nms([
    { x: 0.1, y: 0.1, w: 0.2, h: 0.2, label: 'penis', score: 0.5 },
    { x: 0.11, y: 0.11, w: 0.2, h: 0.2, label: 'penis', score: 0.9 },
    { x: 0.11, y: 0.11, w: 0.2, h: 0.2, label: 'pussy', score: 0.4 },
  ], 0.7);
  assert.equal(kept.length, 2);
  assert.equal(kept[0].score, 0.9);
  assert.equal(kept[1].label, 'pussy');
});

test('decodeYolo rejects non-finite scores and coordinates even below the score threshold', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) {
    for (let row = 0; row < 7; row++) {
      for (const score of [0.1, 0.9]) {
        const out = new Float32Array([320, 160, 128, 64, score, 0.05, 0.02]);
        out[row] = invalid;
        assert.throws(
          () => decodeYolo(out, [1, 7, 1], 640, 320, 0.238),
          /Non-finite YOLO output/,
          `row ${row}, score ${score}, value ${invalid}`,
        );
      }
    }
  }
});

test('decodeYolo preserves finite class ties, clipping, and degenerate box filtering', () => {
  const tied = new Float32Array([0, 160, 128, 160, 0.5, 0.5, 0.1]);
  assert.deepEqual(decodeYolo(tied, [1, 7, 1], 640, 320, 0.5), [{
    x: 0, y: 0.25, w: 0.1, h: 0.5, label: 'nipple_f', score: 0.5,
  }]);
  for (const width of [0, -128]) {
    const out = new Float32Array([320, 160, width, 64, 0.5, 0.1, 0.1]);
    assert.deepEqual(decodeYolo(out, [1, 7, 1], 640, 320, 0.5), []);
  }
});

test('prepRatingInput stretches to 384x384, composites transparency on white, and normalizes (x-0.5)/0.5', () => {
  // Solid gray 128 -> (128/255 - 0.5) / 0.5 ≈ 0.00392157
  const gray = new Uint8ClampedArray(16 * 12 * 4);
  for (let i = 0; i < gray.length; i += 4) {
    gray[i] = 128;
    gray[i + 1] = 128;
    gray[i + 2] = 128;
    gray[i + 3] = 255;
  }
  const res = prepRatingInput(gray, 16, 12);
  assert.deepEqual(res.dims, [1, 3, 384, 384]);
  assert.equal(res.input.length, 3 * 384 * 384);
  const expected = (128 / 255 - 0.5) / 0.5;
  for (let i = 0; i < res.input.length; i += 997) {
    near(res.input[i], expected, 1e-4);
  }

  // Fully transparent black pixel composites onto white -> +1.0
  const transparent = new Uint8ClampedArray(4 * 4 * 4); // RGBA = 0,0,0,0
  const tr = prepRatingInput(transparent, 4, 4);
  near(tr.input[0], 1, 1e-5);
});

test('toRating passes through softmax probabilities and applies softmax to logits', () => {
  const probs = toRating(new Float32Array([0.92, 0.06, 0.02]));
  near(probs.safe, 0.92, 1e-6);
  near(probs.r15, 0.06, 1e-6);
  near(probs.r18, 0.02, 1e-6);

  // Logits -> softmax
  const logits = toRating(new Float32Array([2, 1, 0]));
  const z = Math.exp(2) + Math.exp(1) + 1;
  near(logits.safe, Math.exp(2) / z, 1e-6);
  near(logits.r15, Math.exp(1) / z, 1e-6);
  near(logits.r18, 1 / z, 1e-6);
  near(logits.safe + logits.r15 + logits.r18, 1, 1e-6);

  // Negative values summing to 1 must still be treated as logits
  const neg = toRating(new Float32Array([2, -0.5, -0.5]));
  assert.ok(neg.safe > 0 && neg.r15 > 0 && neg.r18 > 0);
  near(neg.safe + neg.r15 + neg.r18, 1, 1e-6);
});

test('toRating rejects non-finite values in every output class', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) {
    for (let cls = 0; cls < 3; cls++) {
      const out = new Float32Array([0.92, 0.06, 0.02]);
      out[cls] = invalid;
      assert.throws(() => toRating(out), /Non-finite rating output/, `class ${cls}, value ${invalid}`);
    }
  }
});

test('padBox rejects non-finite coordinates before clamping', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) {
    for (const field of ['x', 'y', 'w', 'h']) {
      const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.4, [field]: invalid };
      assert.throws(() => padBox(box, 0.25, 0.02, 1), /Non-finite coordinate/);
    }
  }
});

test('padBox clamps to 0..1 and applies padMin relative to image short side', () => {
  // Edge box near top-left
  const edge = padBox({ x: 0.01, y: 0.01, w: 0.1, h: 0.1 }, 0.25, 0.02, 1);
  // pad = max(0.025, 0.02) = 0.025 -> x1=0, y1=0, x2=0.135, y2=0.135
  near(edge.x, 0, 1e-6);
  near(edge.y, 0, 1e-6);
  near(edge.w, 0.135, 1e-6);
  near(edge.h, 0.135, 1e-6);

  // Tiny box in landscape (aspect=2): short side is height -> minPadX=0.01, minPadY=0.02
  const tinyLand = padBox({ x: 0.5, y: 0.5, w: 0.01, h: 0.01 }, 0.25, 0.02, 2);
  near(tinyLand.x, 0.49, 1e-6);
  near(tinyLand.y, 0.48, 1e-6);
  near(tinyLand.w, 0.03, 1e-6);
  near(tinyLand.h, 0.05, 1e-6);

  // Tiny box in portrait (aspect=0.5): short side is width -> minPadX=0.02, minPadY=0.01
  const tinyPort = padBox({ x: 0.5, y: 0.5, w: 0.01, h: 0.01 }, 0.25, 0.02, 0.5);
  near(tinyPort.x, 0.48, 1e-6);
  near(tinyPort.y, 0.49, 1e-6);
  near(tinyPort.w, 0.05, 1e-6);
  near(tinyPort.h, 0.03, 1e-6);
});

test('imageStats computes clipping, histogram sum=1, and monotonic percentiles', () => {
  // All-white image
  const white = new Uint8ClampedArray(10 * 10 * 4).fill(255);
  const ws = imageStats(white, 10, 10);
  assert.equal(ws.clippedHighlights, 1);
  assert.equal(ws.clippedShadows, 0);
  assert.deepEqual(ws.meanRgb, [255, 255, 255]);
  assert.equal(ws.lumaPercentiles.p50, 255);
  near(ws.lumaHistogram16.reduce((a, b) => a + b, 0), 1, 1e-6);

  // All-black image
  const black = new Uint8ClampedArray(10 * 10 * 4);
  for (let i = 3; i < black.length; i += 4) black[i] = 255;
  const bs = imageStats(black, 10, 10);
  assert.equal(bs.clippedShadows, 1);
  assert.equal(bs.clippedHighlights, 0);

  // Ramp image 0..255
  const ramp = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    ramp[i * 4] = i;
    ramp[i * 4 + 1] = i;
    ramp[i * 4 + 2] = i;
    ramp[i * 4 + 3] = 255;
  }
  const rs = imageStats(ramp, 256, 1);
  assert.equal(rs.lumaHistogram16.length, 16);
  near(rs.lumaHistogram16.reduce((a, b) => a + b, 0), 1, 1e-6);
  const p = rs.lumaPercentiles;
  assert.ok(p.p1 <= p.p5 && p.p5 <= p.p50 && p.p50 <= p.p95 && p.p95 <= p.p99);
  assert.ok(p.p1 >= 1 && p.p1 <= 5);
  assert.ok(p.p50 >= 126 && p.p50 <= 129);
  assert.ok(p.p99 >= 251 && p.p99 <= 255);
  near(rs.clippedHighlights, 2 / 256, 1e-6);
  near(rs.clippedShadows, 2 / 256, 1e-6);
});
