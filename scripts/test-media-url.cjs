const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./test-ts-loader.cjs');
const {
  DEFAULT_APP_ORIGIN,
  DEFAULT_THUMB_ORIGIN,
  DEFAULT_WS_ORIGIN,
  canonicalWorkspaceMediaUrl,
  getMediaOrigins,
  isWorkspaceMediaUrl,
  parseWorkspaceMediaRel,
  resolveAppAssetUrl,
  wsFileUrl,
  wsThumbUrl,
} = require('../src/platform/mediaUrl.ts');
const { comicFileReferenceName } = require('../src/comic/photoReferences.ts');

function withHostMediaOrigin(t, mediaOrigin) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'vrcpa');
  const prev = globalThis.vrcpa;
  globalThis.vrcpa = mediaOrigin === undefined ? undefined : { mediaOrigin };
  t.after(() => {
    if (had) globalThis.vrcpa = prev;
    else delete globalThis.vrcpa;
  });
}

test('default Electron workspace and thumbnail URLs preserve exact format', t => {
  withHostMediaOrigin(t, undefined);
  assert.deepEqual(getMediaOrigins(), { ws: DEFAULT_WS_ORIGIN, thumb: DEFAULT_THUMB_ORIGIN });
  assert.equal(wsFileUrl('album/测试 #1.png', 123), 'vrcpa://ws/album/%E6%B5%8B%E8%AF%95%20%231.png?v=123');
  assert.equal(wsThumbUrl('album/a.png', 99, 4096), 'vrcpa://thumb/album/a.png?s=360&fs=4096&v=99');
  assert.equal(wsThumbUrl('album/a.png', 99), 'vrcpa://thumb/album/a.png?s=360&v=99');
  assert.equal(canonicalWorkspaceMediaUrl('album/a b.png'), 'vrcpa://ws/album/a%20b.png');
});

test('supports host-injected Windows and macOS Tauri media origins and round-trips safely', t => {
  withHostMediaOrigin(t, { ws: 'http://vrcpa.localhost/ws/', thumb: 'http://vrcpa.localhost/thumb/', app: 'http://tauri.localhost/' });
  const winUrl = wsFileUrl('sub/2026 #1.png', 456);
  assert.equal(winUrl, 'http://vrcpa.localhost/ws/sub/2026%20%231.png?v=456');
  assert.equal(wsThumbUrl('sub/2026.png', 456, 128), 'http://vrcpa.localhost/thumb/sub/2026.png?s=360&fs=128&v=456');
  assert.equal(isWorkspaceMediaUrl(winUrl), true);
  assert.equal(parseWorkspaceMediaRel(winUrl), 'sub/2026 #1.png');
  assert.equal(resolveAppAssetUrl('/models/rmbg-1.4-fp32.onnx', true), 'http://tauri.localhost/models/rmbg-1.4-fp32.onnx');

  withHostMediaOrigin(t, { ws: 'vrcpa://localhost/ws', thumb: 'vrcpa://localhost/thumb' });
  const macUrl = wsFileUrl('中文/photo.png', 789);
  assert.equal(macUrl, 'vrcpa://localhost/ws/%E4%B8%AD%E6%96%87/photo.png?v=789');
  assert.equal(isWorkspaceMediaUrl(macUrl), true);
  assert.equal(parseWorkspaceMediaRel(macUrl), '中文/photo.png');
  assert.equal(resolveAppAssetUrl('models/x.onnx', true), `${DEFAULT_APP_ORIGIN}/models/x.onnx`);
  assert.equal(resolveAppAssetUrl('models/x.onnx', false), '/models/x.onnx');
});

test('rejects traversal, malformed encodings and non-workspace URLs', t => {
  withHostMediaOrigin(t, undefined);
  for (const bad of [
    '',
    'vrcpa://ws/',
    'vrcpa://ws/../secret.png',
    'vrcpa://ws/%2e%2e/secret.png',
    'vrcpa://ws/a%2Fb.png',
    'vrcpa://ws/a%5Cb.png',
    'vrcpa://ws/a%00.png',
    'vrcpa://ws/%E0%A4%A.png',
    'https://example.com/ws/photo.png',
    'blob:http://localhost/abc',
    'data:image/png;base64,AAAA',
  ]) {
    assert.equal(parseWorkspaceMediaRel(bad), null, `parseWorkspaceMediaRel(${bad})`);
    assert.equal(isWorkspaceMediaUrl(bad), false, `isWorkspaceMediaUrl(${bad})`);
  }
  assert.equal(isWorkspaceMediaUrl('vrcpa://thumb/a/b.png?s=360&v=1'), true);
  assert.equal(parseWorkspaceMediaRel('vrcpa://thumb/a/b.png?s=360&v=1'), null);
});

test('comicFileReferenceName recognizes Electron and Tauri workspace URLs', t => {
  withHostMediaOrigin(t, undefined);
  for (const src of [
    'vrcpa://ws/folder/shot%2001.png?v=10',
    'http://vrcpa.localhost/ws/folder/shot%2001.png?v=10',
    'vrcpa://localhost/ws/folder/shot%2001.png?v=10',
  ]) {
    assert.equal(comicFileReferenceName({ photoId: null, src }), 'shot 01.png');
  }
  assert.equal(comicFileReferenceName({ photoId: null, src: 'vrcpa://ws/%2e%2e/bad.png' }), undefined);
});
