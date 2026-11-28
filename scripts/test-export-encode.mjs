import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
require('./test-ts-loader.cjs');
const { encodeCanvas } = require('../src/export/canvasEncode.ts');
const opts = { format: 'png', quality: 92, maxFileMB: 0.001 };

function fixture(encode = (_canvas, callback, mime) => callback(new Blob([new Uint8Array(2000)], { type: mime }))) {
  const canvases = [];
  global.document = { createElement: () => canvas() };
  function canvas() {
    const c = {
      width: 100, height: 80,
      getContext: () => ({ drawImage() {} }),
      toBlob(callback, mime) { encode(c, callback, mime); },
    };
    canvases.push(c);
    return c;
  }
  const src = canvas();
  return { src, canvases };
}

test('size-limited encoding frees every intermediate canvas and keeps the caller source', async () => {
  const { src, canvases } = fixture();
  const result = await encodeCanvas(src, opts);
  assert.equal(result.w, 61);
  assert.equal(result.h, 49);
  assert.equal(canvases.length, 4);
  assert.ok(canvases.slice(1).every(c => c.width === 0 && c.height === 0));
  assert.equal(src.width, 100);
});

test('cancel before encoding allocates no temporary canvases', async () => {
  let calls = 0;
  const { src, canvases } = fixture(() => { calls++; });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(encodeCanvas(src, opts, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 0);
  assert.equal(canvases.length, 1);
});

test('cancel during an encode callback stops retries and releases intermediate storage', async () => {
  const controller = new AbortController();
  let calls = 0;
  const { src, canvases } = fixture((_c, callback, mime) => {
    if (++calls === 2) controller.abort();
    callback(new Blob([new Uint8Array(2000)], { type: mime }));
  });
  await assert.rejects(encodeCanvas(src, opts, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 2);
  assert.ok(canvases.slice(1).every(c => c.width === 0 && c.height === 0));
  assert.equal(src.width, 100);
});

test('encoding failure releases the last downscaled canvas', async () => {
  let calls = 0;
  const { src, canvases } = fixture((_c, callback, mime) => {
    callback(++calls === 2 ? null : new Blob([new Uint8Array(2000)], { type: mime }));
  });
  await assert.rejects(encodeCanvas(src, opts));
  assert.equal(canvases.length, 2);
  assert.equal(canvases[1].width, 0);
});

test('unexpected browser format fallback fails instead of writing the wrong extension', async () => {
  const { src } = fixture((_c, callback) => callback(new Blob(['fallback'], { type: 'image/png' })));
  await assert.rejects(encodeCanvas(src, { ...opts, format: 'webp' }));
});
