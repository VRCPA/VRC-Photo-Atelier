import { createDefaultParams } from '../src/constants/defaults';
import { WebGLPhotoEngine } from '../src/engine/WebGLEngine';
import {
  DEFAULT_COMPARE_OPTIONS,
  renderCompareFullCanvas,
  renderCompareFullCanvasAsync,
} from '../src/export/compareExport';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function maxDiff(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray): number {
  check(a.length === b.length, `Buffer lengths differ: ${a.length}/${b.length}`);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}

async function run() {
  // Both dimensions cross the 2048 boundary, exercising four tiles with narrow edge tiles.
  const width = 2051, height = 2053;
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const ctx = source.getContext('2d')!;
  const pixels = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      pixels.data[i] = (x * 7 + y * 3) % 256;
      pixels.data[i + 1] = (x + y * 5) % 256;
      pixels.data[i + 2] = (x * 11 + y) % 256;
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const canvas = document.createElement('canvas');
  const engine = new WebGLPhotoEngine(canvas);
  const gl = canvas.getContext('webgl2')!;
  const base = createDefaultParams();
  const edited = { ...base, exposure: 0.7, contrast: 22, saturation: 13, temperature: 15 };
  const preview = { ...base, exposure: -1.4, contrast: -35 };
  const view = { x: 0, y: 0, w: 1, h: 1, canvasW: 320, canvasH: 240 };
  let interleavedPreview = false;
  try {
    engine.setImage(source);
    engine.render(base, { view });
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    let pixelCases = 0;
    for (const [params, opts] of [[base, {}], [edited, {}], [edited, { splitPos: 0.43 }]] as const) {
      const expected = engine.renderFull(params, opts);
      const progress: number[][] = [];
      let timerResponded = false;
      const actual = await engine.renderFullAsync(params, opts, {
        onProgress(done, total) {
          progress.push([done, total]);
          if (done === 1) setTimeout(() => {
            timerResponded = true;
            // Simulate editor activity while export yields; the next tile must restore its own preparation.
            engine.render(preview, { view });
            interleavedPreview = true;
          }, 0);
          if (done === 2) check(timerResponded, 'No timer response between first and second tiles');
        },
      });
      check(actual.width === width && actual.height === height, 'Wrong asynchronous dimensions');
      check(JSON.stringify(progress) === '[[1,4],[2,4],[3,4],[4,4]]', `Wrong tile progress: ${JSON.stringify(progress)}`);
      check(maxDiff(expected.data, actual.data) === 0, `Sync/async pixels differ for case ${pixelCases}`);
      pixelCases++;
    }

    const readPreview = () => {
      const out = new Uint8Array(canvas.width * canvas.height * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return out;
    };
    engine.render(preview, { view });
    const beforeCancel = readPreview();
    const controller = new AbortController();
    let cancelProgressTicks = 0;
    let canceled = false;
    try {
      await engine.renderFullAsync(edited, {}, {
        signal: controller.signal,
        onProgress(done) {
          cancelProgressTicks++;
          if (done === 1) setTimeout(() => controller.abort(), 0);
        },
      });
    } catch (error) {
      canceled = error instanceof DOMException && error.name === 'AbortError';
    }
    check(canceled && controller.signal.aborted, 'Cancel must reject with AbortError');
    check(cancelProgressTicks === 1, 'Cancel must stop before the second tile');
    check(maxDiff(beforeCancel, readPreview()) === 0, 'Cancel did not restore the editor preview');

    let failed = false;
    try {
      await engine.renderFullAsync(edited, {}, { onProgress() { throw new Error('Injected progress failure'); } });
    } catch (error) {
      failed = error instanceof Error && error.message === 'Injected progress failure';
    }
    check(failed, 'Injected rendering failure was swallowed');
    check(maxDiff(beforeCancel, readPreview()) === 0, 'Failure did not restore the editor preview');
    const recovered = await engine.renderFullAsync(edited);
    const expectedRecovery = engine.renderFull(edited);
    check(maxDiff(recovered.data, expectedRecovery.data) === 0, 'Renderer unusable after cancellation/failure');

    const compareOpts = { ...DEFAULT_COMPARE_OPTIONS, splitPos: 0.43, badgeStyle: 'frosted-dark' as const };
    const texts = { before: 'Before', after: 'After' };
    const syncCompare = renderCompareFullCanvas(engine, edited, compareOpts, texts);
    const asyncCompare = await renderCompareFullCanvasAsync(engine, edited, compareOpts, texts);
    const compareMaxDiff = maxDiff(
      syncCompare.getContext('2d')!.getImageData(0, 0, width, height).data,
      asyncCompare.getContext('2d')!.getImageData(0, 0, width, height).data,
    );
    syncCompare.width = syncCompare.height = asyncCompare.width = asyncCompare.height = 0;
    check(compareMaxDiff === 0, 'Async compare chrome differs from synchronous output');
    check(gl.getError() === gl.NO_ERROR, 'WebGL reported an error after recovery');
    return { ok: true, renderer, dimensions: [width, height], totalTiles: 4, pixelCases, cancelProgressTicks, recovered: true, interleavedPreview, compareMaxDiff };
  } finally {
    engine.dispose();
    source.width = source.height = 0;
  }
}

(window as any).exportRenderResult = run().catch(error => ({ ok: false, error: error.stack || String(error) }));
(window as any).exportRenderResult.then(value => { document.querySelector('#result')!.textContent = JSON.stringify(value); });
