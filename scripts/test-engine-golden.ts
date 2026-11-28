import { WebGLPhotoEngine } from '../src/engine/WebGLEngine';
import { BUILTIN_PRESETS, createDefaultParams, createMask, createMaskComponent, sanitizeParams } from '../src/constants/defaults';
import type { DevelopParams } from '../src/types/editor';
import { runLightRegressions } from './test-engine-light-checks';

const result = document.querySelector('#result')!;

async function sha256(data: BufferSource) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function run() {
  const width = 96, height = 64;
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const ctx = source.getContext('2d')!;
  const pixels = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.data.set([(5 * x + 3 * y) % 256, (2 * x + 7 * y) % 256, (11 * x + y) % 256, 255], (y * width + x) * 4);
    }
  }
  ctx.putImageData(pixels, 0, 0);

  const canvas = document.createElement('canvas');
  const engine = new WebGLPhotoEngine(canvas);
  try {
    engine.setImage(source);
    const gl = canvas.getContext('webgl2')!;
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    const base = createDefaultParams();
    const face = new Uint8Array(width * height);
    for (let y = 12; y < 52; y++) face.fill(255, y * width + 20, y * width + 68);
    engine.setAiMask('faceSkin', { data: face, width, height });

    const stroke = { points: [{ x: 0.1, y: 0.2 }, { x: 0.7, y: 0.6 }], radius: 0.12, feather: 0.4, flow: 0.8 };
    const erase = { ...stroke, points: [{ x: 0.4, y: 0.45 }, { x: 0.42, y: 0.54 }], erase: true };
    const brush = createMaskComponent('brush', { strokes: [stroke, erase] });
    const components = [
      brush,
      createMaskComponent('radial', { angle: 23 }),
      createMaskComponent('linear', { x1: 0.1, y1: 0.2, x2: 0.5, y2: 0.8 }),
      createMaskComponent('colorRange', { samples: [{ r: 0.4, g: 0.5, b: 0.2 }] }),
      createMaskComponent('ai', { aiKind: 'faceSkin' }),
    ];
    const local = (component: typeof brush) => {
      const mask = createMask(component, 1, component.type);
      return { ...base, masks: [{ ...mask, adjustments: { ...mask.adjustments, exposure: 0.8 } }] };
    };
    const fx = { ...base, glowSoft: 50, glowBloom: 50, noiseLuminance: 50, noiseColor: 50, sharpenAmount: 50 };
    const bokeh = createMask(components[1], 1, 'Bokeh');
    // Newer light/quality presets are smoke-tested separately so the baseline pixel fingerprint stays locked.
    const lightPresetIds = new Set(['vrc-dreamy-backlight', 'vrc-stage-starburst', 'vrc-night-clean']);
    const cases: [string, DevelopParams][] = [
      ['default', base],
      ...BUILTIN_PRESETS.filter(preset => !lightPresetIds.has(preset.id)).map((preset): [string, DevelopParams] => [preset.id, sanitizeParams({ ...base, ...preset.params })]),
      ...components.map((component): [string, DevelopParams] => [component.type, local(component)]),
      ['brush-extend', local({ ...brush, strokes: [stroke, { ...erase, points: [...erase.points, { x: 0.6, y: 0.6 }] }] })],
      ['brush-replace-prefix', local({ ...brush, strokes: [{ ...stroke, flow: 0.4 }, erase] })],
      ['detail-and-glow', fx],
      ['local-bokeh', { ...fx, masks: [{ ...bokeh, adjustments: { ...bokeh.adjustments, blur: 50 } }] }],
    ];
    const hashes = [];
    for (const [name, params] of cases) {
      const { data, width, height } = engine.renderFull(params);
      hashes.push([name, width, height, await sha256(data)]);
    }
    for (const preset of BUILTIN_PRESETS.filter(p => lightPresetIds.has(p.id))) {
      const out = engine.renderFull(sanitizeParams({ ...base, ...preset.params }));
      if (out.width !== width || out.height !== height || out.data.length !== width * height * 4) {
        throw new Error(`Unexpected render output for preset ${preset.id}`);
      }
    }

    const samples = [];
    for (let trial = 0; trial < 10; trial++) {
      const start = performance.now();
      for (let frame = 0; frame < 200; frame++) {
        engine.render({ ...fx, exposure: (frame % 30) / 30 }, { view: { x: 0, y: 0, w: 1, h: 1, canvasW: width * 4, canvasH: height * 4 } });
        gl.finish();
      }
      if (trial) samples.push(+(performance.now() - start).toFixed(1));
    }
    // Live preview uses a GPU canvas for a VideoFrame and a fenced histogram read.
    const liveSource = document.createElement('canvas');
    liveSource.width = 512;
    liveSource.height = 256;
    const liveCtx = liveSource.getContext('2d')!;
    liveCtx.fillStyle = 'rgb(64, 128, 192)';
    liveCtx.fillRect(0, 0, 512, 128);
    liveCtx.fillStyle = 'rgb(220, 20, 32)';
    liveCtx.fillRect(0, 128, 512, 128);
    engine.setMaxWorkDim(256);
    const frame = new VideoFrame(liveSource, { timestamp: 0 });
    try { engine.setFrame(frame, 512, 256); } finally { frame.close(); }
    engine.render(base, { view: { x: 0, y: 0, w: 1, h: 1, canvasW: 128, canvasH: 64 } });
    engine.requestLiveHistogram();
    let histogram = engine.pollLiveHistogram();
    for (let i = 0; !histogram && i < 30; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      histogram = engine.pollLiveHistogram();
    }
    const rgb = engine.samplePixel(0.5, 0.25);
    for (const [channel, expected] of Object.entries({ r: 64, g: 128, b: 192 }) as [keyof typeof rgb, number][]) {
      if (Math.abs(rgb[channel] - expected) > 3 ||
        !histogram || histogram[channel].slice(expected - 3, expected + 4).reduce((sum, n) => sum + n, 0) !== 128 * 32) {
        throw new Error(`Unexpected live preview or histogram for ${channel}: ${JSON.stringify(rgb)}`);
      }
    }
    if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error in the live preview path');
    const lightRegressions = runLightRegressions();
    return { renderer, hashes, samples, lightRegressions, fingerprint: await sha256(new TextEncoder().encode(JSON.stringify(hashes))) };
  } finally {
    engine.dispose();
  }
}

run().then(value => { result.textContent = JSON.stringify(value); })
  .catch(error => { result.textContent = JSON.stringify({ error: String(error) }); });
