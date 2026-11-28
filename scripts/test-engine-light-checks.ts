import { WebGLPhotoEngine } from '../src/engine/WebGLEngine';
import { createDefaultParams, createMask, createMaskComponent } from '../src/constants/defaults';
import { applyLensDistortion, outputToSource } from '../src/engine/geometry';
import { GLSL_MAP_TO_SOURCE } from '../src/engine/shaders';

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

/** Offline GPU regressions supplement the locked golden hashes without rebasing them. */
export function runLightRegressions() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true })!;
  const textures = new Set<WebGLTexture>();
  const create = gl.createTexture.bind(gl), del = gl.deleteTexture.bind(gl);
  gl.createTexture = () => {
    const tex = create();
    if (tex) textures.add(tex);
    return tex;
  };
  gl.deleteTexture = tex => { if (tex) textures.delete(tex); del(tex); };
  const engine = new WebGLPhotoEngine(canvas);
  // Inspect cache identities and submit small diagnostic shaders through the real GPU kit.
  const gpu = engine as any;
  const w = 128, h = 64;
  const base = createDefaultParams();
  const frame = (swap: boolean) => {
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      data.set((x < w / 2) !== swap ? [255, 32, 16, 255] : [16, 32, 255, 255], (y * w + x) * 4);
    }
    return { kind: 'rgba8' as const, data };
  };
  try {
    const color = createMaskComponent('colorRange', { samples: [{ r: 1, g: 32 / 255, b: 16 / 255 }] });
    const lum = createMaskComponent('lumRange', { lumMin: 0.2, lumMax: 0.5, lumFeather: 0.03 });
    const group = createMaskComponent('group', { children: [createMaskComponent('group', { children: [color, lum] })] });
    for (const component of [color, lum, group]) {
      const mask = createMask(component, 1);
      const params = { ...base, masks: [{ ...mask, adjustments: { ...mask.adjustments, exposure: 1.2 } }] };
      engine.setFrame(frame(false), w, h);
      engine.renderFull(params);
      engine.setFrame(frame(true), w, h);
      const cached = engine.renderFull(params).data;
      const reference = new WebGLPhotoEngine(document.createElement('canvas'));
      try {
        reference.setFrame(frame(true), w, h);
        const fresh = reference.renderFull(params).data;
        check(cached.every((v, i) => v === fresh[i]), `Stale live ${component.type} mask pixels`);
      } finally { reference.dispose(); }
    }

    // Compare the production GLSL map with the CPU light position at pixel centers.
    const map = gpu.makeTex(16, 16, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST);
    try {
      const prog = gpu.kit().program('testLightMap', `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
${GLSL_MAP_TO_SOURCE}
void main() { o = vec4(mapToSource(v_uv), 0.0, 1.0); }
`);
      for (const lensDistortion of [-100, -0.01, 0, 0.01, 100]) for (const rotate90 of [0, 90, 180, 270]) {
        const params = { ...base, lensDistortion, crop: { ...base.crop, rotate90: rotate90 as 0 | 90 | 180 | 270,
          flipH: true, flipV: true, straighten: 13, x: 0.1, y: 0.08, w: 0.8, h: 0.7 } };
        for (const ignoreCrop of [false, true]) {
          const options = { ignoreCrop };
          gpu.pass(prog, [map], 16, 16, () => gpu.geometryUniforms(prog, { x: 0, y: 0, w: 1, h: 1 }, params,
            options, gpu.prepareGeometry(params, options), gpu.prepareLiquify(params, 1)));
          const xy = new Float32Array(16 * 16 * 4);
          gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.FLOAT, xy);
          for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
            const uv = { x: (x + 0.5) / 16, y: (y + 0.5) / 16 };
            const expected = applyLensDistortion(outputToSource(uv, w, h, params.crop, ignoreCrop), w, h, lensDistortion);
            const i = (y * 16 + x) * 4;
            check(Math.hypot(xy[i] - expected.x, xy[i + 1] - expected.y) < 2e-6, 'CPU / GLSL light mapping drift');
          }
        }
      }
    } finally { gpu.freeTex(map); }

    // A constant source must remain constant after all radial passes, even at the edge facing an off-frame light.
    engine.setFrame({ kind: 'rgba8', data: new Uint8Array(w * h * 4).fill(255) }, w, h);
    for (const [lightX, lightY] of [[-0.5, 0.5], [1.5, 0.5], [0.5, -0.5], [0.5, 1.5]]) {
      gpu.prepareLight({ ...base, raysAmount: 100, raysLength: 100, raysThreshold: 0, lightX, lightY }, {}, 1);
      const rays = gpu.light.modules[0].pong;
      gl.bindFramebuffer(gl.FRAMEBUFFER, gpu.fbo([rays]));
      const rgba = new Float32Array(rays.w * rays.h * 4);
      gl.readPixels(0, 0, rays.w, rays.h, gl.RGBA, gl.FLOAT, rgba);
      for (let i = 0; i < rgba.length; i += 4) {
        check(Math.abs(rgba[i] - 0.65) < 0.003, `Off-frame ray darkening at ${lightX},${lightY}: ${rgba[i]}`);
      }
    }

    const lit = { ...base, flareAmount: 30 };
    const view = { x: 0, y: 0, w: 1, h: 1, canvasW: 80, canvasH: 40 };
    const allocate = () => {
      engine.render(lit, { view });
      engine.computeHistogram();
      check(gpu.lightBaseTex && gpu.histLightBaseTex, 'Missing light base textures');
      check(gpu.lightBaseTex.tex !== gpu.histLightBaseTex.tex, 'Histogram aliases viewport light texture');
      return [gpu.lightBaseTex, gpu.histLightBaseTex];
    };
    const stable = allocate();
    const textureCount = textures.size;
    for (let i = 0; i < 4; i++) {
      const next = allocate();
      check(next.every((tex, j) => tex === stable[j]), 'View / histogram light texture reallocated');
      check(textures.size === textureCount, 'Steady-state texture count grew');
    }
    // Export/preview can reuse the view slot; the histogram slot survives both.
    engine.renderFull(lit);
    engine.renderPreview(lit, 48);
    check(gpu.histLightBaseTex === stable[1], 'Export displaced histogram light base');
    engine.render(base, { view });
    check(stable.every(tex => !gl.isTexture(tex.tex)), 'Disabled light base was not deleted');
    check(!gpu.lightBaseTex && !gpu.histLightBaseTex, 'Disabled light base slots retained');

    const forImage = allocate();
    const image = document.createElement('canvas'); image.width = w; image.height = h;
    engine.setImage(image);
    check(forImage.every(tex => !gl.isTexture(tex.tex)), 'setImage leaked light base textures');
    const forSize = allocate();
    engine.setFrame({ kind: 'rgba8', data: new Uint8Array(96 * 64 * 4) }, 96, 64);
    check(forSize.every(tex => !gl.isTexture(tex.tex)), 'Frame resize leaked light base textures');
    allocate();
    check(gl.getError() === gl.NO_ERROR, 'WebGL error in light regressions');
  } finally { engine.dispose(); }
  check(textures.size === 0, `${textures.size} WebGL textures leaked on dispose`);
  check(!gpu.histLightBaseTex && !gpu.lightBaseTex, 'Disposed light base slots retained');
  return { masks: 3, lensMaps: 40, rayEdges: 4, textureLifecycle: true };
}
