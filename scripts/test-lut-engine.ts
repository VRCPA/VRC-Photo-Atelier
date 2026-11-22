import { createDefaultParams, createMask, createMaskComponent } from '../src/constants/defaults';
import { WebGLPhotoEngine } from '../src/engine/WebGLEngine';
import { FS_DEVELOP, MAX_MASKS } from '../src/engine/shaders';
import { identityLut, sampleLut } from '../src/lut/codec';
import { parseCube } from '../src/lut/cube';
import { buildLutExport } from '../src/lut/exportLut';
import { getLutExclusions, hasApproximation } from '../src/lut/lutCoverage';
import type { LutData } from '../src/lut/types';
import type { DevelopParams } from '../src/types/editor';

function encodePixels(pixels: Uint8Array | Uint8ClampedArray): string {
  const chunks: string[] = [];
  for (let i = 0; i < pixels.length; i += 8192) {
    chunks.push(String.fromCharCode(...pixels.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(''));
}

function captureCurveCases(engine: WebGLPhotoEngine, gl: WebGL2RenderingContext): Record<string, string> {
  const src = document.createElement('canvas');
  const w = src.width = 192;
  const h = src.height = 128;
  const ctx = src.getContext('2d')!;
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      image.data.set([x * 255 / (w - 1), y * 255 / (h - 1), (x * 11 + y * 5) % 256, 255], (y * w + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  engine.setImage(src);

  const base = createDefaultParams();
  const curves = createDefaultParams();
  curves.toneCurve.rgb.splice(1, 0, { x: 0.4, y: 0.64 });
  curves.toneCurve.r.splice(1, 0, { x: 0.55, y: 0.38 });
  curves.toneCurve.g.splice(1, 0, { x: 0.67, y: 0.78 });
  curves.toneCurve.b.splice(1, 0, { x: 0.35, y: 0.29 });
  curves.toneCurve.parametricLights = 17;
  const hsl = createDefaultParams();
  hsl.hsl.red = { hue: 35, sat: -18, lum: 27 };
  hsl.hsl.blue = { hue: -27, sat: 24, lum: -12 };
  hsl.colorGrading = { ...hsl.colorGrading, shadows: { hue: 202, sat: 38, lum: 9 }, global: { hue: 36, sat: 20, lum: -5 } };

  const masks = [
    createMask(createMaskComponent('radial', { cx: 0.44, cy: 0.52, rx: 0.38, ry: 0.42, feather: 55 }), 1, 'Radial curve'),
    createMask(createMaskComponent('linear', { x1: 0.18, y1: 0.18, x2: 0.74, y2: 0.76 }), 2, 'Linear curve'),
  ];
  const localCurves = masks.map((mask, i) => {
    const toneCurve = createDefaultParams().toneCurve;
    toneCurve.rgb.splice(1, 0, { x: 0.5, y: i === 0 ? 0.24 : 0.76 });
    toneCurve.b.splice(1, 0, { x: 0.48, y: i === 0 ? 0.71 : 0.31 });
    return { ...mask, adjustments: { ...mask.adjustments, toneCurve } };
  });
  const withMasks = { ...curves, masks: localCurves };
  const updatedCurve = createDefaultParams().toneCurve;
  updatedCurve.b.splice(1, 0, { x: 0.45, y: 0.65 });
  const updatedMasks = localCurves.map((mask, i) => i === 0 ? { ...mask, adjustments: { ...mask.adjustments, toneCurve: updatedCurve } } : mask);
  const allMasks = Array.from({ length: MAX_MASKS }, (_, i) => {
    const mask = localCurves[i % localCurves.length];
    return { ...mask, id: `curve-row-${i}`, amount: 17 + i };
  });

  const mask = { width: w, height: h, data: new Uint8Array(w * h).fill(190) };
  engine.setAiMask('faceSkin', mask);
  engine.setFaces([{ landmarks: Array.from({ length: 468 }, (_, i) => ({ x: 0.3 + (i % 10) * 0.04, y: 0.4 + (i % 7) * 0.04 })) }]);
  const cases: Record<string, DevelopParams> = {
    defaults: base,
    curves,
    'HSL and grading': hsl,
    'global and two local curves': withMasks,
    'update a local row, keep the global row': { ...withMasks, masks: updatedMasks },
    'update the global row, keep local rows': { ...withMasks, toneCurve: updatedCurve, masks: updatedMasks },
    'all mask rows and the global row': { ...curves, masks: allMasks },
    portrait: { ...base, faceSlim: 23, skinSmooth: 28, skinUnify: 31, skinWhiten: 19, skinRuddy: 12, eyeBrighten: 24, teethWhiten: 14 },
    'vignette and grain': { ...base, vignetteAmount: -43, vignetteRoundness: 23, grainAmount: 38, grainSize: 41 },
  };
  const pixels: Record<string, string> = {};
  for (const [name, params] of Object.entries(cases)) {
    pixels[name] = encodePixels(engine.renderFull(params).data);
  }
  const viewport = { x: 0, y: 0, w: 1, h: 1, canvasW: w, canvasH: h };
  for (const [name, options] of Object.entries({ bypass: { bypass: true }, split: { splitPos: 0.48 } })) {
    // The comparison controls only affect the live viewport.
    engine.render(withMasks, { ...options, view: viewport });
    const display = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, display);
    pixels[name] = encodePixels(display);
  }
  if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error during curve rendering');
  if (pixels.curves === pixels.defaults || pixels['global and two local curves'] === pixels.curves || pixels.bypass === pixels.split) {
    throw new Error('Baseline fixtures did not exercise curves, masks or the comparison controls');
  }
  return pixels;
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function testLut(size: number, transform: (r: number, g: number, b: number) => number[]): LutData {
  const data = new Float32Array(size ** 3 * 3);
  let index = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        data.set(transform(r / (size - 1), g / (size - 1), b / (size - 1)), index);
        index += 3;
      }
    }
  }
  return { size, title: 'Test LUT', data };
}

function sampleBaked(data: Float32Array, size: number, rgb: number[]): number[] {
  return sampleLut({ title: '', size, data }, rgb[0], rgb[1], rgb[2]);
}

function runLutChecks(engine: WebGLPhotoEngine, gl: WebGL2RenderingContext) {
  const base = createDefaultParams();
  const reference = { id: 'lut-0123456789abcdef', name: 'Test LUT', size: 33 };
  const identity = identityLut(reference.size);
  const inverse = testLut(reference.size, (r, g, b) => [1 - r, 1 - g, 1 - b]);
  const before = engine.renderFull(base).data;
  const withLut: DevelopParams = { ...base, lut: reference };
  const compareBytes = (actual: Uint8ClampedArray, expected: Uint8ClampedArray, max: number, label: string) => {
    const error = actual.reduce((worst, value, i) => Math.max(worst, Math.abs(value - expected[i])), 0);
    assert(error <= max, `${label}: ${error}/255 > ${max}/255`);
    return error;
  };
  compareBytes(engine.renderFull(withLut).data, before, 0, 'Missing texture is ignored');
  engine.setLut(reference.id, identity);
  const identityMax = compareBytes(engine.renderFull(withLut).data, before, 1, 'Identity LUT');
  engine.setLut(reference.id, inverse);
  compareBytes(engine.renderFull({ ...withLut, presetIntensity: 0 }).data, before, 0, 'Zero intensity');
  const strengths = [50, 150].map(intensity => {
    const actual = engine.renderFull({ ...withLut, presetIntensity: intensity }).data;
    const expected = before.map((channel, i) => i % 4 === 3 ? channel : channel + (255 - 2 * channel) * intensity / 100);
    // Extrapolation also magnifies the quantization of the baseline bytes.
    return compareBytes(actual, expected, intensity === 150 ? 3 : 2, `${intensity}% inverse LUT`);
  });
  const extrapolated = engine.bakeLut({ ...withLut, presetIntensity: 150 }, 2);
  assert(extrapolated.every(channel => channel >= 0 && channel <= 1) && extrapolated[0] === 1 && extrapolated[21] === 0,
    '150% extrapolation is clamped in the 3D LUT stage');

  const flat = document.createElement('canvas');
  flat.width = flat.height = 256;
  const flatCtx = flat.getContext('2d')!;
  flatCtx.fillStyle = 'rgb(34 46 58)';
  flatCtx.fillRect(0, 0, flat.width, flat.height);
  engine.setImage(flat);
  const shadows = { ...base, shadows: 50 };
  const shadowImage = engine.renderFull(shadows);
  const shadowBake = engine.bakeLut(shadows, 33);
  const shadowPixel = (128 * flat.width + 128) * 4;
  const shadowMax = Math.max(...sampleBaked(shadowBake, 33, [34 / 255, 46 / 255, 58 / 255])
    .map((channel, i) => Math.abs(channel * 255 - shadowImage.data[shadowPixel + i])));
  assert(shadowMax <= 3, `Shadow approximation: ${shadowMax}/255 > 3/255`);

  const levels = [0, 36, 73, 109, 146, 182, 219, 255];
  const colors = levels.flatMap(b => levels.flatMap(g => levels.map(r => [r, g, b])));
  const chart = document.createElement('canvas');
  const block = 16, cols = 32;
  chart.width = cols * block;
  chart.height = colors.length / cols * block;
  const ctx = chart.getContext('2d')!;
  colors.forEach((rgb, i) => {
    ctx.fillStyle = `rgb(${rgb.join(' ')})`;
    ctx.fillRect(i % cols * block, Math.floor(i / cols) * block, block, block);
  });
  engine.setImage(chart);
  const grade = createDefaultParams();
  grade.temp = 8;
  grade.tint = -5;
  grade.exposure = 0.11;
  grade.contrast = 9;
  grade.whites = -5;
  grade.blacks = 7;
  grade.vibrance = 7;
  grade.saturation = -5;
  grade.toneCurve.rgb.splice(1, 0, { x: 0.5, y: 0.54 });
  grade.toneCurve.g.splice(1, 0, { x: 0.45, y: 0.44 });
  grade.hsl.red = { hue: 6, sat: -5, lum: 3 };
  grade.hsl.blue = { hue: -8, sat: 7, lum: -4 };
  grade.colorGrading.midtones = { hue: 202, sat: 11, lum: 2 };
  grade.lut = reference;
  engine.setLut(reference.id, testLut(33, (r, g, b) => [r * 0.93 + g * 0.04, g * 0.95 + b * 0.02, b * 0.9 + r * 0.06]));
  const full = engine.renderFull(grade).data;
  const baked = engine.bakeLut(grade, 33);
  let total = 0, maximum = 0;
  colors.forEach((rgb, i) => {
    const x = i % cols * block + block / 2;
    const y = Math.floor(i / cols) * block + block / 2;
    sampleBaked(baked, 33, rgb.map(channel => channel / 255)).forEach((channel, c) => {
      const error = Math.abs(channel * 255 - full[(y * chart.width + x) * 4 + c]);
      total += error;
      maximum = Math.max(maximum, error);
    });
  });
  const mean = total / (colors.length * 3);
  assert(mean <= 1 && maximum <= 3, `Bake/render mismatch: mean ${mean}/255, max ${maximum}/255`);

  const mask = createMask(createMaskComponent('radial'), 1, 'Excluded mask');
  mask.effect = 'mosaic';
  mask.adjustments.colorSat = 90;
  const withExcluded = {
    ...grade,
    dehaze: 30, clarity: 40, texture: 20,
    sharpenRadius: 2, noiseLumDetail: 15, noiseColor: 38,
    faceSlim: 30, skinSmooth: 40, skinWhiten: 30,
    bgBlur: 40, glowSoft: 20, glowBloom: 50,
    masks: [mask],
    chromaticAberration: 20, lensVignette: 32, grainAmount: 33,
    crop: { ...grade.crop, rotate90: 90 as const, w: 0.6 },
  };
  assert(engine.bakeLut(withExcluded, 33).every((v, i) => v === baked[i]), 'Excluded effects changed the baked LUT');
  assert(getLutExclusions(base).length === 0 && !hasApproximation(base), 'Default coverage');
  assert(hasApproximation(shadows) && hasApproximation({ ...base, highlights: -12 }), 'Highlights and shadows are approximated');
  const exclusions = ['dehaze', 'clarity', 'detail', 'portrait', 'glow', 'masks', 'optics'].map(key => `lutExport.ex.${key}`);
  assert(getLutExclusions(withExcluded).join() === exclusions.join(), 'All exclusion keys in order');
  [
    { dehaze: 10 }, { texture: -10 }, { sharpenMasking: 5 }, { teethWhiten: 5 },
    { glowSize: 35 }, { masks: [mask] }, { grainRoughness: 20 },
  ].forEach((params, i) => assert(getLutExclusions({ ...base, ...params }).join() === exclusions[i], `Individual exclusion: ${exclusions[i]}`));
  assert(getLutExclusions({ ...base, masks: [{ ...mask, enabled: false }] }).length === 0, 'Disabled mask is omitted');

  const preview = engine.renderPreview(grade, 192).data;
  const differentCurve = createDefaultParams().toneCurve;
  differentCurve.b.splice(1, 0, { x: 0.45, y: 0.7 });
  engine.bakeLut({ ...grade, toneCurve: differentCurve }, 17);
  compareBytes(engine.renderPreview(grade, 192).data, preview, 0, 'Baking preserves the active curve and preview');

  const bakeStart = performance.now();
  const largest = engine.bakeLut(grade, 65);
  const bake65ms = performance.now() - bakeStart;
  const bound = Math.ceil(Math.sqrt(65)) * 65;
  assert(largest.length === 65 ** 3 * 3 && largest.every(Number.isFinite) && bound <= 2048, '65³ bake and tile bounds');
  for (const size of [1, 66, 17.5]) {
    let rejected = false;
    try { engine.bakeLut(base, size); } catch (error) { rejected = error instanceof RangeError; }
    assert(rejected, `Invalid size ${size} must throw`);
  }

  for (let i = 0; i < 6; i++) engine.setLut(`cache-${i}`, identity);
  assert(!engine.hasLut('cache-0') && !engine.hasLut('cache-1') && [2, 3, 4, 5].every(i => engine.hasLut(`cache-${i}`)), 'LRU keeps four entries');
  engine.renderFull({ ...base, lut: { ...reference, id: 'cache-2' } });
  engine.setLut('cache-6', identity);
  assert(engine.hasLut('cache-2') && !engine.hasLut('cache-3'), 'Using a texture refreshes LRU order');
  assert(gl.getError() === gl.NO_ERROR, 'No WebGL errors');
  return { identityMax, inverse50Max: strengths[0], inverse150Max: strengths[1], bakeRenderMean: mean, bakeRenderMax: maximum, shadowMax, bake65ms, bake65Side: bound };
}

async function testLutExports(engine: WebGLPhotoEngine) {
  const base = createDefaultParams();
  const cube = await buildLutExport(engine, { ...base, dehaze: 20 }, { format: 'cube', size: 17, title: '\n /bad:grade?*\u007f ' });
  assert(cube.fileName === 'badgrade.cube' && cube.mime === 'text/plain', 'Cube file name and MIME');
  const text = new TextDecoder().decode(cube.bytes);
  assert(/^# VRCPA version \d/m.test(text) && /^# exported: \d{4}-\d\d-\d\dT/m.test(text) &&
    text.includes('# excluded: lutExport.ex.dehaze'), 'Cube version, date and coverage metadata');
  const parsed = parseCube(text);
  assert(parsed.ok && parsed.lut.size === 17 && parsed.lut.data.every(value => value >= 0 && value <= 1), 'Exported cube parses as normalized 17³ LUT');

  for (const size of [16, 32]) {
    const title = size === 16 ? ' /?* ' : 'z'.repeat(100);
    const stem = size === 16 ? 'VRCPA_LUT' : 'z'.repeat(80);
    const png = await buildLutExport(engine, base, { format: 'unity', size, title });
    assert(png.mime === 'image/png' && png.fileName === `${stem}_LUT${size}.png`, 'Unity file name and MIME');
    const image = await createImageBitmap(new Blob([png.bytes], { type: png.mime }));
    try {
      assert(image.width === size * size && image.height === size, 'Unity strip dimensions');
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      assert(ctx.getImageData(0, 0, 1, 1).data.join() === '0,255,0,255' &&
        ctx.getImageData(image.width - 1, image.height - 1, 1, 1).data.join() === '255,0,255,255', 'Encoded Unity strip orientation');
    } finally {
      image.close();
    }
  }
  for (const opts of [{ format: 'unity', size: 33 }, { format: 'cube', size: 32 }] as const) {
    let rejected = false;
    try { await buildLutExport(engine, base, { ...opts, title: 'Invalid' }); }
    catch (error) { rejected = error instanceof RangeError; }
    assert(rejected, `Invalid ${opts.format} export size must throw`);
  }
  return { cubeExport: '17³', unityExports: ['256×16', '1024×32'] };
}

async function run() {
  const canvas = document.createElement('canvas');
  const engine = new WebGLPhotoEngine(canvas);
  const gl = canvas.getContext('webgl2')!;
  const mode = new URLSearchParams(location.search);
  const full = !mode.has('record') && !mode.has('curves-only');
  try {
    if (full) {
      const cube = engine.bakeLut(createDefaultParams(), 2);
      const expected = identityLut(2).data;
      assert(cube.length === expected.length && cube.every((v, i) => Math.abs(v - expected[i]) < 1e-4),
        `Bake without an image uses red-fastest float input: ${Array.from(cube)}`);
    }
    const pixels = captureCurveCases(engine, gl);
    const maxTextureUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number;
    const samplers = FS_DEVELOP.match(/uniform\s+(?:(?:lowp|mediump|highp)\s+)?sampler\w*\s+\w+\s*;/g)?.length ?? 0;
    assert(samplers <= 16 && samplers <= maxTextureUnits, `Develop shader uses ${samplers} texture units`);
    const checks = full ? { ...runLutChecks(engine, gl), ...await testLutExports(engine) } : {};
    return { ok: true, pixels, checks: { maxTextureUnits, samplers, ...checks } };
  } finally {
    engine.dispose();
  }
}

const output = window as Window & { __testResult?: object };
void run().catch(error => ({ ok: false, error: (error as Error).stack ?? String(error) })).then(result => {
  output.__testResult = result;
  document.getElementById('result')!.textContent = JSON.stringify({ ...result, pixels: undefined }, null, 2);
});
