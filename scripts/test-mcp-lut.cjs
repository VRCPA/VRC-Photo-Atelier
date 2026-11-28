// Node: node --test scripts/test-mcp-lut.cjs
// Electron (import + preview): npx electron scripts/test-mcp-lut.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', path.resolve('tmp/mcp-lut-profile-' + process.pid));
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  app.whenReady().then(async () => {
    let vite;
    const errors = [];
    const timer = setTimeout(() => { console.error('LUT MCP checks timed out'); app.exit(1); }, 180000);
    try {
      const { createServer } = await require('./import-vite.cjs')();
      vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/tmp/**'] } } });
      await vite.listen();
      const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
      const win = new BrowserWindow({
        show: false, width: 1280, height: 800, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      win.webContents.on('console-message', (details) => { if (details.level === 'error') errors.push(details.message); });
      const run = (code) => win.webContents.executeJavaScript(code);
      const until = async (code, label) => {
        for (let i = 0; i < 200; i++) {
          if (await run(`!!(${code})`)) return;
          await pause(50);
        }
        throw new Error(`Timeout: ${label}\n${errors.join('\n')}`);
      };
      await win.loadURL(base + '/');
      await until('document.getElementById("root")?.childElementCount > 0', 'settings initialization');
      await run("import('/src/settings/settings.ts').then(m=>m.updateSettings({language:'en',theme:'dark'}))");
      await until('window.__vrcpa', 'App');
      const report = await run("import('/scripts/test-mcp-lut.ts').then(m=>m.run())");
      assert.equal(report.ok, true, JSON.stringify(report));
      assert.equal(report.preset.category, 'lut');
      assert.equal(report.preset.name, 'Warm Sunset 33');
      assert.equal(report.preset.description, '3D LUT · 33³');
      assert.deepEqual(report.lut, { name: 'Warm Sunset 33', size: 33, available: true });
      assert.equal(report.adjustmentsHaveLut, false);
      assert.ok(report.note.includes('lut can only be changed with apply_preset'));
      assert.equal(report.lutUnchanged, true);
      assert.equal(report.unknownRejected, true);
      assert.equal(report.resetClearedLut, true);
      assert.equal(report.previewChanged, true);
      assert.equal(report.previewMatchesEngine, true);
      assert.equal(report.previewHasLut, true);
      assert.equal(report.applyPreviewMatchesEngine, true);
      console.log(JSON.stringify({ ok: true, preset: report.preset, lut: report.lut }, null, 2));
      clearTimeout(timer);
      await vite.close();
      app.exit(0);
    } catch (error) {
      console.error(error);
      if (errors.length) console.error(errors.join('\n'));
      clearTimeout(timer);
      await vite?.close();
      app.exit(1);
    }
  });
} else {
  const test = require('node:test');
  const { createMcpServer } = require('../electron/mcp.cjs');

  async function tools() {
    const net = require('node:net');
    const server = createMcpServer({ getToken: () => 'test-token', callTool: async () => ({ content: [] }), version: 'test' });
    const port = await new Promise((resolve) => {
      const socket = net.createServer();
      socket.listen(0, '127.0.0.1', () => { const found = socket.address().port; socket.close(() => resolve(found)); });
    });
    await server.start(port);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      const body = await response.json();
      return Object.fromEntries(body.result.tools.map((tool) => [tool.name, tool]));
    } finally {
      await server.stop();
    }
  }

  test('LUT tool descriptions tell an agent how presets and reset_first behave', async () => {
    const listed = await tools();
    assert.match(listed.list_presets.description, /category "lut" = imported 3D LUT; applying it resets other global adjustments like any preset; preset intensity scales the LUT/);
    assert.match(listed.get_editor_state.description, /current_photo\.lut is \{name, size, available\}/);
    assert.match(listed.set_adjustments.description, /lut cannot be set here and is ignored with a note/);
    assert.match(listed.set_adjustments.description, /reset_first clears the applied LUT/);
    assert.match(listed.set_adjustments.inputSchema.properties.reset_first.description, /also clears an applied LUT/);
    assert.match(listed.apply_preset.description, /preview includes the LUT/);
  });

  test('set_adjustments cannot write lut, reset_first clears it, and list/get expose it', async (t) => {
    const dir = path.resolve('tmp/mcp-lut-node-' + process.pid);
    await fs.mkdir(dir, { recursive: true });
    const bundle = path.join(dir, 'agent.cjs');
    await require('esbuild').build({
      stdin: {
        contents: "export { createAgent } from './src/mcp/agent'; export { createDefaultParams } from './src/constants/defaults';",
        resolveDir: path.resolve(__dirname, '..'),
        loader: 'ts',
      },
      bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent',
    });
    global.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
    let saved = null;
    global.localStorage = { setItem: (_key, value) => { saved = value; }, getItem: () => saved };
    t.after(async () => { delete global.window; delete global.localStorage; await fs.rm(dir, { recursive: true, force: true }); });
    const api = require(bundle);
    const lut = { id: 'lut-0123456789abcdef', name: 'Warm Sunset 33', size: 33 };
    let params = { ...api.createDefaultParams(), lut };
    const photo = () => ({
      id: 'p1', name: 'gray.png', url: '', width: 8, height: 8,
      meta: { camera: '-', lens: '-', iso: 0, shutter: '-', aperture: '-', focalLength: '-', format: 'png' },
      rating: 0, flag: 'none', colorLabel: 'none', tags: [], params, history: [{ id: 'h', label: 'import', timestamp: '', params }],
      historyIndex: 0, snapshots: [], metaStatus: 'ready', sidecarState: 'none',
    });
    const agent = api.createAgent(() => ({
      workspace: null, photos: [photo()], currentPhoto: photo(), hasPhoto: true, params, moduleMode: 'develop',
      presets: [{ id: lut.id, name: lut.name, category: 'lut', categoryLabel: 'LUT', description: '', params: { lut } }],
      tags: [], aiStatus: {}, engine: {}, loadedPhotoId: 'p1', selectPhoto() {}, setModuleMode() {},
      commit(_label, next) { params = next; }, undo() {}, redo() {}, applyPreset() {}, async autoTone() {},
      async save() { return 0; }, updateMeta() {}, createTag() { return null; },
    }), () => {});
    const text = async (name, args) => JSON.parse((await agent(name, args)).content[0].text);
    const state = await text('get_editor_state');
    assert.deepEqual(state.current_photo.lut, { name: lut.name, size: 33, available: false });
    assert.equal('lut' in state.current_photo.adjustments, false);
    const listed = await text('list_presets');
    assert.deepEqual(listed, [{ preset_id: lut.id, name: lut.name, category: 'lut', description: '3D LUT · 33³' }]);
    const ignored = await text('set_adjustments', { adjustments: { lut: { name: 'nope' }, exposure: 0.4 }, return_preview: false });
    assert.ok(ignored.notes.includes('lut can only be changed with apply_preset'));
    assert.equal(params.exposure, 0.4);
    assert.deepEqual(params.lut, lut);
    await assert.rejects(agent('set_adjustments', { adjustments: { notARealKey: 1 }, return_preview: false }), /Unknown adjustment keys: notARealKey/);
    assert.equal(params.exposure, 0.4);
    const beforeInvalid = params;
    for (const invalid of [NaN, Infinity, -Infinity, 'bad']) {
      for (const [adjustments, error] of [
        [{ exposure: invalid }, /exposure must be a number/],
        [{ hsl: { red: { sat: invalid } } }, /hsl\.red\.sat must be a number/],
        [{ colorGrading: { global: { hue: invalid } } }, /colorGrading\.global\.hue must be a number/],
        [{ colorGrading: { blending: invalid } }, /colorGrading\.blending must be a number/],
        [{ toneCurve: { parametricLights: invalid } }, /toneCurve\.parametricLights must be a number/],
      ]) {
        await assert.rejects(agent('set_adjustments', { adjustments, return_preview: false }), error);
        assert.equal(params, beforeInvalid, 'invalid patches must not commit');
      }
    }
    for (const adjustments of [
      { hsl: { red: { unknown: 1 } } },
      { colorGrading: { global: { unknown: 1 } } },
      { colorGrading: { unknown: 1 } },
      { toneCurve: { unknown: 1 } },
      { toneCurve: { splitMidtones: 0.5 } },
    ]) await assert.rejects(agent('set_adjustments', { adjustments, return_preview: false }), /Unknown adjustment keys/);
    for (const points of [[], [{ x: 0, y: 0 }], Array(17).fill({ x: 0, y: 0 })]) {
      await assert.rejects(agent('set_adjustments', { adjustments: { toneCurve: { rgb: points } }, return_preview: false }), /needs 2-16 points/);
    }
    await assert.rejects(agent('set_adjustments', {
      adjustments: { toneCurve: { rgb: [null, { x: NaN, y: NaN }] } }, return_preview: false,
    }), /has invalid points/);
    const clamped = await text('set_adjustments', { adjustments: {
      exposure: 99, sharpenRadius: 1.23456789, contrast: 12.6, lightY: 0.123456789,
      hsl: { red: { hue: -999, sat: 12.6 } },
      colorGrading: { shadows: { hue: 999, sat: 12.6, lum: -999 }, blending: 999, balance: -999 },
      toneCurve: { parametricLights: 999, rgb: [{ x: 2, y: 2 }, { x: -2, y: -2 }] },
    }, return_preview: false });
    assert.ok(clamped.notes.includes('exposure clamped to 5'));
    assert.equal(params.exposure, 5);
    assert.equal(params.sharpenRadius, 1.23);
    assert.equal(params.contrast, 13);
    assert.equal(params.lightY, 0.12);
    assert.deepEqual(params.hsl.red, { hue: -100, sat: 13, lum: 0 });
    assert.deepEqual(params.colorGrading.shadows, { hue: 360, sat: 13, lum: -100 });
    assert.equal(params.colorGrading.blending, 100);
    assert.equal(params.colorGrading.balance, -100);
    assert.equal(params.toneCurve.parametricLights, 100);
    assert.deepEqual(params.toneCurve.rgb, [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    // Keep the existing MCP numeric conversion contract; sidecar imports do not coerce strings.
    await text('set_adjustments', { adjustments: { exposure: '0.3456' }, return_preview: false });
    assert.equal(params.exposure, 0.35);
    const added = await text('add_mask', { kind: 'radial', adjustments: { exposure: 99, contrast: 12.6, vibrance: -999 }, return_preview: false });
    assert.equal(params.masks[0].adjustments.exposure, 4);
    assert.equal(params.masks[0].adjustments.contrast, 13);
    assert.equal(params.masks[0].adjustments.vibrance, -100);
    const beforeMaskInvalid = params;
    for (const invalid of [NaN, Infinity, -Infinity, 'bad']) {
      await assert.rejects(agent('update_mask', { mask_id: added.mask_id, adjustments: { exposure: invalid }, return_preview: false }), /exposure must be a number/);
      assert.equal(params, beforeMaskInvalid);
    }
    for (const adjustments of [{ unknown: 1 }, { toneCurve: {} }]) {
      await assert.rejects(agent('update_mask', { mask_id: added.mask_id, adjustments, return_preview: false }), /Unknown mask adjustment keys/);
      assert.equal(params, beforeMaskInvalid);
    }
    await text('set_adjustments', { adjustments: { exposure: 0.2 }, reset_first: true, return_preview: false });
    assert.equal(params.lut, null);
    assert.equal(params.exposure, 0.2);
  });
}
