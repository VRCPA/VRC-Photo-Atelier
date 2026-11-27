const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./test-ts-loader.cjs');

const {
  BROW_L,
  BROW_R,
  EYE_L,
  EYE_R,
  IRIS_SPECS,
  LIPS_INNER,
  LIPS_OUTER,
  applyHairOcclusion,
  buildFaceGeometryMasks,
  extractTeethMask,
  faceFeatherRadius,
} = require('../src/ai/faceGeometryMasks.ts');

/** 构造带标准 478 关键点槽位的合成人脸（规范化坐标 0..1） */
function makeSyntheticFace({ openMouth = true, scale = 1, offsetX = 0, offsetY = 0 } = {}) {
  const pts = Array.from({ length: 478 }, () => ({ x: 0.5 + offsetX, y: 0.5 + offsetY }));

  // 脸部外框锚点，确保 measureFaceBox 尺寸充足（约 0.5 * scale）
  pts[10] = { x: 0.5 + offsetX, y: 0.25 * scale + offsetY };
  pts[152] = { x: 0.5 + offsetX, y: 0.75 * scale + offsetY };
  pts[234] = { x: 0.25 * scale + offsetX, y: 0.5 + offsetY };
  pts[454] = { x: 0.75 * scale + offsetX, y: 0.5 + offsetY };

  const placeEllipse = (indices, cx, cy, rx, ry) => {
    const n = indices.length;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts[indices[i]] = {
        x: cx + Math.cos(a) * rx + offsetX,
        y: cy + Math.sin(a) * ry + offsetY,
      };
    }
  };

  placeEllipse(BROW_L, 0.62, 0.36, 0.08 * scale, 0.025 * scale);
  placeEllipse(BROW_R, 0.38, 0.36, 0.08 * scale, 0.025 * scale);
  placeEllipse(EYE_L, 0.62, 0.45, 0.07 * scale, 0.035 * scale);
  placeEllipse(EYE_R, 0.38, 0.45, 0.07 * scale, 0.035 * scale);

  // 虹膜中心与四向环点
  const [lCenter, lRing] = IRIS_SPECS[0];
  pts[lCenter] = { x: 0.62 + offsetX, y: 0.45 + offsetY };
  placeEllipse(lRing, 0.62, 0.45, 0.025 * scale, 0.025 * scale);
  const [rCenter, rRing] = IRIS_SPECS[1];
  pts[rCenter] = { x: 0.38 + offsetX, y: 0.45 + offsetY };
  placeEllipse(rRing, 0.38, 0.45, 0.025 * scale, 0.025 * scale);

  // 外唇与内唇
  placeEllipse(LIPS_OUTER, 0.5, 0.64, 0.10 * scale, 0.055 * scale);
  placeEllipse(LIPS_INNER, 0.5, 0.64, 0.06 * scale, (openMouth ? 0.028 : 0.001) * scale);

  return { landmarks: pts };
}

function sumMask(m) {
  let s = 0;
  for (let i = 0; i < m.length; i++) s += m[i];
  return s;
}

test('rasterizes eyebrows, eyes, iris, sclera, lips, and mouth with outer-minus-inner lip subtraction', () => {
  const w = 200;
  const h = 200;
  const face = makeSyntheticFace({ openMouth: true });
  // 口腔区域填亮白色像素用于测试牙齿筛查
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 240;
    rgba[i * 4 + 1] = 240;
    rgba[i * 4 + 2] = 238;
    rgba[i * 4 + 3] = 255;
  }

  const res = buildFaceGeometryMasks({ faces: [face], width: w, height: h, rgba });

  assert.ok(sumMask(res.eyebrows) > 50, 'eyebrows should be non-empty');
  assert.ok(sumMask(res.eyes) > 50, 'eyes should be non-empty');
  assert.ok(sumMask(res.iris) > 10, 'iris should be non-empty');
  assert.ok(sumMask(res.sclera) > 20, 'sclera should be non-empty');
  assert.ok(sumMask(res.lips) > 50, 'lips should be non-empty');
  assert.ok(sumMask(res.mouth) > 30, 'mouth cavity should be non-empty');
  assert.ok(sumMask(res.teeth) > 20, 'teeth should be detected inside bright mouth cavity');

  // 口腔中心点 (0.5, 0.64) -> (100, 128) 应属于 mouth，而 lips 被空洞扣减接近 0
  const mouthCenter = 128 * w + 100;
  assert.ok(res.mouth[mouthCenter] > 0.7, `mouth center expected > 0.7, got ${res.mouth[mouthCenter]}`);
  assert.ok(res.lips[mouthCenter] < 0.15, `lips at mouth center should be subtracted, got ${res.lips[mouthCenter]}`);

  // 上唇边界中点 (100, 120) 应属于 lips
  const upperLip = 120 * w + 100;
  assert.ok(res.lips[upperLip] > 0.4, `upper lip expected > 0.4, got ${res.lips[upperLip]}`);
});

test('closed mouth produces zero teeth mask', () => {
  const w = 200;
  const h = 200;
  const face = makeSyntheticFace({ openMouth: false });
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);

  const res = buildFaceGeometryMasks({ faces: [face], width: w, height: h, rgba });
  assert.ok(sumMask(res.lips) > 40, 'closed lips should still produce lip mask');
  assert.equal(sumMask(res.teeth), 0, 'closed mouth should not trigger teeth mask');
});

test('hair mask softens and suppresses occluded eyebrows while preserving unoccluded regions', () => {
  const w = 200;
  const h = 200;
  const face = makeSyntheticFace({ openMouth: false });
  // 右半边（x >= 100，覆盖 BROW_L）全部被刘海遮挡，左半边（覆盖 BROW_R）无遮挡
  const hair = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 100; x < w; x++) hair[y * w + x] = 1;
  }

  const noHair = buildFaceGeometryMasks({ faces: [face], width: w, height: h });
  const withHair = buildFaceGeometryMasks({ faces: [face], width: w, height: h, hairMask: hair });

  const leftBrowCenter = Math.round(0.36 * h) * w + Math.round(0.62 * w);
  const rightBrowCenter = Math.round(0.36 * h) * w + Math.round(0.38 * w);
  assert.ok(noHair.eyebrows[leftBrowCenter] > 0.5);
  assert.ok(withHair.eyebrows[leftBrowCenter] < noHair.eyebrows[leftBrowCenter] * 0.2, 'occluded brow should be suppressed');
  assert.equal(withHair.eyebrows[rightBrowCenter], noHair.eyebrows[rightBrowCenter], 'unoccluded brow should be unchanged');

  // 直接校验 applyHairOcclusion 纯函数
  const direct = applyHairOcclusion(new Float32Array([1, 1]), new Float32Array([0, 1]), 0.9);
  assert.equal(direct[0], 1);
  assert.ok(Math.abs(direct[1] - 0.1) < 1e-6);
});

test('extractTeethMask passes bright low-saturation pixels and rejects dark or saturated mouth pixels', () => {
  const mouth = new Float32Array([1, 1, 1, 0]);
  const rgba = new Uint8ClampedArray([
    245, 245, 240, 255, // 亮白低饱和 -> 牙齿
    180, 30, 30, 255,   // 高饱和红色 -> 舌头/口腔黏膜
    30, 30, 30, 255,    // 暗色阴影 -> 口腔暗部
    250, 250, 250, 255, // mouth=0 -> 口腔外
  ]);
  const teeth = extractTeethMask(mouth, rgba);
  assert.ok(teeth[0] > 0.95, `white pixel expected > 0.95, got ${teeth[0]}`);
  assert.equal(teeth[1], 0, 'saturated red pixel should be rejected');
  assert.equal(teeth[2], 0, 'dark pixel should be rejected');
  assert.equal(teeth[3], 0, 'outside mouth should be 0');
});

test('handles empty, tiny, out-of-bounds faces and feather clamping safely without throwing', () => {
  assert.equal(faceFeatherRadius(10), 0.8);
  assert.equal(faceFeatherRadius(1000), 4.0);
  assert.equal(faceFeatherRadius(NaN), 0.8);

  const emptyRes = buildFaceGeometryMasks({ faces: [], width: 64, height: 64 });
  assert.equal(sumMask(emptyRes.eyebrows), 0);

  // 极小脸（< 24px）自动跳过
  const tinyFace = makeSyntheticFace({ scale: 0.05 });
  const tinyRes = buildFaceGeometryMasks({ faces: [tinyFace], width: 100, height: 100 });
  assert.equal(sumMask(tinyRes.eyebrows), 0);
  assert.equal(sumMask(tinyRes.lips), 0);

  // 坐标越界与 NaN 不抛错
  const oobFace = makeSyntheticFace({ offsetX: 0.4, offsetY: -0.2 });
  oobFace.landmarks[0] = { x: NaN, y: Infinity };
  assert.doesNotThrow(() => {
    const res = buildFaceGeometryMasks({ faces: [oobFace], width: 120, height: 120 });
    assert.equal(res.lips.length, 120 * 120);
  });
});
