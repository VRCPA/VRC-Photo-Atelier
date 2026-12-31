'use strict';
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  createEventSubscriber,
  createTauriBridge,
  detectDesktopPlatform,
  isTauriRuntime,
  mediaOriginsForTauri,
  packBinaryFrame,
  unpackOrtResponseFrame,
} = require('../src/platform/tauriBridge.ts');
const { supportsSvgBackdropFilter } = require('../src/app/useModuleTabGlass.ts');

test('detectDesktopPlatform and mediaOriginsForTauri map Windows WebView2 and macOS WKWebView', () => {
  assert.equal(detectDesktopPlatform({ platform: 'Win32', userAgent: 'Windows NT 10.0' }), 'win32');
  assert.equal(detectDesktopPlatform({ platform: 'MacIntel', userAgent: 'Macintosh' }), 'darwin');
  assert.equal(detectDesktopPlatform({ platform: 'Linux x86_64', userAgent: 'X11; Linux' }), 'linux');

  assert.deepEqual(mediaOriginsForTauri('win32', 'http://tauri.localhost'), {
    ws: 'http://vrcpa.localhost/ws',
    thumb: 'http://vrcpa.localhost/thumb',
    app: 'http://tauri.localhost',
  });
  assert.deepEqual(mediaOriginsForTauri('darwin', 'tauri://localhost'), {
    ws: 'vrcpa://localhost/ws',
    thumb: 'vrcpa://localhost/thumb',
    app: 'tauri://localhost',
  });
  assert.equal(isTauriRuntime({}), false);
  assert.equal(isTauriRuntime({ __TAURI_INTERNALS__: {} }), true);
});

test('packBinaryFrame and unpackOrtResponseFrame round-trip raw binary headers and Float32 tensors', () => {
  const f32 = new Float32Array([0.25, -1.5, 42.0, 0.0]);
  const bytes = new Uint8Array(f32.buffer);
  const packed = packBinaryFrame({ dims: [1, 1, 2, 2], loadMs: 14.5, runMs: 8.2 }, bytes);
  const unpacked = unpackOrtResponseFrame(packed);
  assert.deepEqual(unpacked.dims, [1, 1, 2, 2]);
  assert.deepEqual(unpacked.ms, { load: 14.5, run: 8.2 });
  assert.deepEqual([...unpacked.data], [0.25, -1.5, 42.0, 0.0]);

  assert.throws(() => unpackOrtResponseFrame(new Uint8Array([1, 2])), /Truncated/);
  assert.throws(() => unpackOrtResponseFrame(new Uint8Array([0, 0, 0, 0])), /Invalid/);
});

test('createEventSubscriber cleans up safely even when unsubscribed before async listen resolves', async () => {
  let resolveListen;
  let unlistenCalled = 0;
  let emittedHandler = null;
  const subscribe = createEventSubscriber((_ev, handler) => {
    emittedHandler = handler;
    return new Promise((resolve) => {
      resolveListen = () => resolve(() => { unlistenCalled += 1; });
    });
  });

  const received = [];
  const off = subscribe('demo:event', (payload) => received.push(payload));
  // Unsubscribe synchronously BEFORE listen() resolves
  off();
  emittedHandler({ payload: 'ignored' });
  resolveListen();
  await new Promise((r) => setImmediate(r));

  assert.deepEqual(received, []);
  assert.equal(unlistenCalled, 1);
});

test('createTauriBridge routes commands, binary payloads, MCP replies, and LiveCam extension APIs', async () => {
  const calls = [];
  const listeners = new Map();

  const invoke = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === 'ai_ort_run') {
      const outF32 = new Float32Array([0.9, 0.1]);
      return packBinaryFrame(
        { dims: [1, 2], loadMs: 5, runMs: 2.5 },
        new Uint8Array(outF32.buffer),
      ).buffer;
    }
    if (cmd === 'export_write') {
      return { status: 'written', path: 'C:\\out\\a.jpg', name: 'a.jpg' };
    }
    if (cmd === 'clipboard_write_image') return true;
    if (cmd === 'ws_delete_photo') return { ok: true };
    if (cmd === 'ext_livecam_status') {
      return { supported: true, protocolVersion: 1, installed: true, version: '1.0.4', installDir: 'C:\\ext', downloading: false, downloaded: 0, totalBytes: 0, error: null, latest: null };
    }
    return null;
  };

  const listen = async (event, handler) => {
    listeners.set(event, handler);
    return () => { listeners.delete(event); };
  };

  const bridge = createTauriBridge({
    invoke,
    listen,
    platform: 'win32',
    locationOrigin: 'http://tauri.localhost',
    applyHostStyles: false,
  });

  assert.equal(bridge.isDesktop, true);
  assert.equal(bridge.platform, 'win32');
  assert.equal(bridge.livecamExtension.supported, true);
  assert.equal(bridge.pathForFile({}), null);

  // Check snake_case/camelCase parameter alignment
  await bridge.deletePhoto('sub/photo.png');
  assert.deepEqual(calls.at(-1), { cmd: 'ws_delete_photo', args: { rel: 'sub/photo.png' } });

  await bridge.scanStream('req-42');
  assert.deepEqual(calls.at(-1), { cmd: 'ws_scan_stream', args: { requestId: 'req-42' } });

  // Binary export framing
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const expRes = await bridge.writeExport({
    name: 'shot.jpg',
    data: jpg.buffer,
    location: 'workspace',
    customDir: '',
    useSubfolder: true,
    subfolder: 'Export',
    conflict: 'rename',
    reveal: false,
  });
  assert.equal(expRes.status, 'written');
  const expCall = calls.at(-1);
  assert.equal(expCall.cmd, 'export_write');
  assert.ok(expCall.args instanceof Uint8Array);
  const expHdrLen = new DataView(expCall.args.buffer).getUint32(0, true);
  const expMeta = JSON.parse(new TextDecoder().decode(expCall.args.subarray(4, 4 + expHdrLen)));
  assert.equal(expMeta.name, 'shot.jpg');
  assert.deepEqual([...expCall.args.subarray(4 + expHdrLen)], [0xff, 0xd8, 0xff, 0xd9]);

  // Binary clipboard image
  assert.equal(await bridge.copyImage(jpg.buffer), true);
  assert.equal(calls.at(-1).cmd, 'clipboard_write_image');
  assert.ok(calls.at(-1).args instanceof Uint8Array);

  // Binary native ORT round-trip
  const ortRes = await bridge.aiOrt.run({
    model: 'subject',
    input: new Float32Array([1, 2, 3, 4]),
    dims: [1, 1, 2, 2],
    preferGpu: true,
    threads: true,
  });
  assert.deepEqual(ortRes.dims, [1, 2]);
  assert.ok(Math.abs(ortRes.data[0] - 0.9) < 1e-6);

  // LiveCam extension API
  const extStatus = await bridge.livecamExtension.status();
  assert.equal(extStatus.installed, true);

  // MCP call -> auto mcp_reply
  const offMcp = bridge.onMcpCall(async (name, args) => ({
    content: [{ type: 'text', text: `${name}:${args.k}` }],
  }));
  await new Promise((r) => setImmediate(r));
  listeners.get('mcp:call')({ payload: { id: 7, name: 'list_photos', args: { k: 'ok' } } });
  await new Promise((r) => setImmediate(r));
  const replyCall = calls.find((c) => c.cmd === 'mcp_reply');
  assert.deepEqual(replyCall.args, {
    id: 7,
    result: { content: [{ type: 'text', text: 'list_photos:ok' }] },
    error: null,
  });
  offMcp();

  // macOS bridge marks livecamExtension.supported = false
  const macBridge = createTauriBridge({
    invoke,
    listen,
    platform: 'darwin',
    locationOrigin: 'tauri://localhost',
    applyHostStyles: false,
  });
  assert.equal(macBridge.livecamExtension.supported, false);
  assert.equal(macBridge.mediaOrigin.ws, 'vrcpa://localhost/ws');
});

test('supportsSvgBackdropFilter enables SVG refraction on Chromium/Edge and falls back to CSS on WebKit', () => {
  const yes = () => true;
  const no = () => false;
  assert.equal(
    supportsSvgBackdropFilter('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0', yes),
    true,
  );
  assert.equal(
    supportsSvgBackdropFilter('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)', yes),
    false,
  );
  assert.equal(
    supportsSvgBackdropFilter('Mozilla/5.0 (Windows NT 10.0) Chrome/134.0.0.0', no),
    false,
  );
});
