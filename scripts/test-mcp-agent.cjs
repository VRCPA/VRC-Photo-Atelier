// Agent behavior under concurrent calls, renderer state replacement and photo removal.
// No Electron window, model inference or VRChat client is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

let api, dir;
const control = {
  settings: { language: 'en', mcp: { disabledTools: [], privacy: {} }, livecam: { enabled: true } },
  comic: async () => ({ content: [] }),
  livecam: async () => ({ content: [] }),
};

test.before(async () => {
  dir = await fs.mkdtemp(path.resolve('tmp/mcp-agent-'));
  globalThis.__mcpAgentTest = control;
  const mocks = {
    '../ai/optionalModels': `
      export const modelCapabilities = async () => ({});
      export const componentsAvailable = () => true;
      export const requireMask = async () => {};
      export const ensureModels = async () => {};
      export const modelInstalled = () => true;
    `,
    '../settings/settings': `
      export const getSettings = () => globalThis.__mcpAgentTest.settings;
      export const subscribeSettings = () => () => {};
    `,
    './comicAgent': `
      export const createComicTools = () => ({
        comic_get_state: async () => ({ content: [{ type: 'text', text: '{"domain":"comic"}' }] }),
        comic_save: args => globalThis.__mcpAgentTest.comic(args),
      });
    `,
    './livecamAgent': `
      export const createLiveCamTools = () => ({
        livecam_get_state: async () => ({ content: [{ type: 'text', text: '{"domain":"livecam"}' }] }),
        livecam_set_session: args => globalThis.__mcpAgentTest.livecam(args),
      });
    `,
    './comicBridge': 'export const getComicController = () => null;',
    '../lut/lutStore': 'export const getLut = () => null;',
    '../workspace/workspace': "export { isPhotoDirty } from './src/workspace/photoDirty';",
    '../ai/aiPrivacy/redact': `
      export const aiViewContent = () => [];
      export const buildAiView = async () => ({});
      export const toJpeg = () => '';
    `,
    '../ai/aiPrivacy/pure': "export const resolveAiPrivacyMode = () => 'blocked';",
  };
  const root = path.resolve(__dirname, '..');
  const bundle = path.join(dir, 'agent.cjs');
  await require('esbuild').build({
    stdin: {
      contents: `export { createAgent } from './src/mcp/agent';
        export { createDefaultParams, createMask, createMaskComponent } from './src/constants/defaults';
        export { commitHistory } from './src/develop/history';
        export { mergePresetParams } from './src/develop/presets';`,
      resolveDir: root, loader: 'ts',
    },
    bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent',
    plugins: [{ name: 'controlled-agent-dependencies', setup(build) {
      build.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path)
        ? { path: args.path, namespace: 'agent-test' } : undefined);
      build.onLoad({ filter: /.*/, namespace: 'agent-test' }, args => ({
        contents: mocks[args.path], resolveDir: root, loader: 'js',
      }));
    } }],
  });
  api = require(bundle);
});

test.beforeEach(() => { control.settings.mcp.disabledTools = []; });
test.after(async () => {
  delete globalThis.__mcpAgentTest;
  if (dir) await fs.rm(dir, { recursive: true, force: true });
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function within(promise, label, ms = 1500) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

function photo(id, params = api.createDefaultParams()) {
  return {
    id, name: id + '.png', relPath: id + '.png', url: '', width: 8, height: 8,
    rating: 0, flag: 'none', tags: [], params,
    history: [{ id: 'h-' + id, label: 'import', timestamp: '', params }],
    historyIndex: 0, savedHistoryId: 'h-' + id, sidecarState: 'none',
  };
}

function harness() {
  const p = photo('current');
  const activity = [];
  const c = {
    workspace: 'workspace-a', photos: [p], currentPhoto: p, hasPhoto: true,
    params: p.params, moduleMode: 'develop', presets: [], tags: [], aiStatus: {},
    engine: {}, loadedPhotoId: p.id,
    selectPhoto() {}, setModuleMode(mode) { c.moduleMode = mode; },
    commit(_label, next) { c.params = next; p.params = next; },
    undo() {}, redo() {}, applyPreset() {}, async autoTone() {},
    async save() { return 1; },
    async ensureHydrated(id) { return c.photos.find(item => item.id === id); },
    updateMeta(id, patch) { Object.assign(c.photos.find(item => item.id === id), patch); },
    createTag() { return null; },
  };
  const agent = api.createAgent(() => c, name => activity.push(name));
  return { c, agent, activity, async text(name, args = {}) {
    return JSON.parse((await agent(name, args)).content[0].text);
  } };
}

test('set_photo_marks reports a business error when hydration loses its target', async t => {
  for (const scenario of ['photo deleted', 'workspace switched', 'new workspace reuses the photo id']) await t.test(scenario, async () => {
    const h = harness();
    const target = photo('target');
    target.sidecarState = 'summary';
    h.c.photos.push(target);
    const started = deferred(), release = deferred();
    h.c.ensureHydrated = async id => {
      if (id === target.id) { started.resolve(); await release.promise; }
      return h.c.photos.find(item => item.id === id);
    };
    let writes = 0;
    h.c.updateMeta = () => { writes++; };
    const pending = h.agent('set_photo_marks', { photo_id: target.relPath, rating: 4 });
    const rejected = assert.rejects(pending, /Photo is no longer available/i);
    try {
      await within(started.promise, 'target hydration starts');
      h.c.photos = [h.c.currentPhoto];
      if (scenario !== 'photo deleted') h.c.workspace = 'workspace-b';
      if (scenario === 'new workspace reuses the photo id') h.c.photos.push(photo(target.id));
    } finally { release.resolve(); }
    await within(rejected, 'missing target fails promptly');
    assert.equal(writes, 0);
  });
});

test('set_photo_marks reports a business error when its target disappears after updateMeta', async () => {
  const h = harness();
  h.c.updateMeta = () => { h.c.photos = []; };
  await assert.rejects(h.agent('set_photo_marks', { rating: 3 }), /Photo is no longer available/i);
});

test('global and mask summaries include local curves, HSL and grading without default nested noise', async () => {
  const h = harness();
  const defaults = api.createDefaultParams();
  const mask = api.createMask(api.createMaskComponent('radial'), 1);
  h.c.params.masks = [mask];
  const initial = (await h.text('get_editor_state')).current_photo;
  for (const key of ['toneCurve', 'hsl', 'colorGrading']) {
    assert.equal(Object.hasOwn(initial.adjustments, key), false, `default global ${key} omitted`);
    assert.equal(Object.hasOwn(initial.masks[0].adjustments, key), false, `absent mask ${key} omitted`);
    mask.adjustments[key] = structuredClone(defaults[key]);
  }
  const withDefaults = (await h.text('get_editor_state')).current_photo.masks[0].adjustments;
  for (const key of ['toneCurve', 'hsl', 'colorGrading']) assert.equal(Object.hasOwn(withDefaults, key), false);

  for (const adjustments of [h.c.params, mask.adjustments]) {
    adjustments.hsl.red = { hue: 12, sat: -8, lum: 4 };
    adjustments.toneCurve.parametricLights = 18;
    adjustments.toneCurve.rgb = [{ x: 0, y: 0 }, { x: 0.5, y: 0.6 }, { x: 1, y: 1 }];
    adjustments.colorGrading.shadows = { hue: 200, sat: 16, lum: -3 };
    adjustments.colorGrading.blending = 65;
    adjustments.colorGrading.balance = -12;
  }
  const before = structuredClone(h.c.params);
  const state = (await h.text('get_editor_state')).current_photo;
  for (const key of ['toneCurve', 'hsl', 'colorGrading']) {
    assert.deepEqual(state.adjustments[key], state.masks[0].adjustments[key], `same summary semantics for ${key}`);
  }
  assert.deepEqual(state.masks[0].adjustments.hsl, { red: { hue: 12, sat: -8, lum: 4 } });
  assert.deepEqual(state.masks[0].adjustments.toneCurve, { parametricLights: 18, rgb: before.toneCurve.rgb });
  assert.deepEqual(state.masks[0].adjustments.colorGrading, {
    shadows: { hue: 200, sat: 16, lum: -3 }, blending: 65, balance: -12,
  });
  assert.deepEqual(h.c.params, before, 'summaries do not mutate editor state');
});

test('edits settle after the renderer clones committed params', async () => {
  const h = harness();
  let submitted;
  h.c.commit = (_label, next) => {
    submitted = next;
    setImmediate(() => {
      h.c.params = structuredClone(next);
      h.c.currentPhoto.params = h.c.params;
    });
  };
  await within(h.agent('set_adjustments', { adjustments: { exposure: 0.6 }, return_preview: false }), 'cloned commit settles');
  assert.equal(h.c.params.exposure, 0.6);
  assert.notEqual(h.c.params, submitted);
  const added = await within(h.text('add_mask', { kind: 'radial', return_preview: false }), 'cloned mask insertion settles');
  await within(h.agent('update_mask', { mask_id: added.mask_id, amount: 75, return_preview: false }), 'cloned mask update settles');
  assert.equal(h.c.params.masks[0].amount, 75);
  await within(h.agent('delete_mask', { mask_id: added.mask_id }), 'cloned mask deletion settles');
  assert.equal(h.c.params.masks.length, 0);
});

test('empty and same-value patches settle when history deduplicates them', async () => {
  const h = harness();
  const mask = api.createMask(api.createMaskComponent('radial'), 1);
  h.c.params.masks = [mask];
  const before = h.c.params;
  let commits = 0;
  h.c.commit = () => { commits++; assert.fail('a no-op patch must not submit or wait for a commit'); };
  for (const adjustments of [{}, { exposure: 0 }, { hsl: { red: { sat: 0 } } }]) {
    const result = await within(h.text('set_adjustments', { adjustments, return_preview: false }), 'no-op adjustment does not wait for a commit');
    assert.equal(result.ok, true);
  }
  for (const patch of [{}, { adjustments: {} }, { enabled: mask.enabled, amount: mask.amount }]) {
    const result = await within(h.text('update_mask', { mask_id: mask.id, ...patch, return_preview: false }), 'no-op mask patch does not wait for a commit');
    assert.equal(result.ok, true);
  }
  assert.equal(h.c.params, before);
  assert.equal(commits, 0);
});

test('reapplying the same preset returns successfully with real history deduplication', async () => {
  const h = harness();
  const preset = { id: 'warm', name: 'Warm', category: 'custom', params: { exposure: 0.6, temp: 12 } };
  h.c.presets = [preset];
  let calls = 0;
  h.c.applyPreset = item => {
    const next = api.mergePresetParams(h.c.params, item);
    const p = api.commitHistory(h.c.currentPhoto, 'preset', next, { id: 'preset-' + ++calls, timestamp: '' });
    h.c.currentPhoto = p;
    h.c.photos = [p];
    h.c.params = p.params;
  };
  await within(h.text('apply_preset', { preset_id: preset.id, return_preview: false }), 'initial preset applies');
  assert.equal(h.c.params.exposure, 0.6);
  const before = h.c.params, history = h.c.currentPhoto.history;
  const result = await within(h.text('apply_preset', { preset_id: preset.id, return_preview: false }), 'duplicate preset does not wait for a new history step');
  assert.equal(result.ok, true);
  assert.equal(h.c.params, before);
  assert.equal(h.c.currentPhoto.history, history);
  assert.equal(calls, 1, 'duplicate preset does not submit another edit');
});

test('read snapshots bypass blocked writes and each write domain preserves its own order', async () => {
  const h = harness();
  const events = [], started = {}, release = {};
  for (const domain of ['photo', 'comic', 'livecam']) {
    started[domain] = deferred(); release[domain] = deferred();
  }
  const work = async (domain, id) => {
    events.push(`${domain}:start:${id}`);
    if (id === 1) { started[domain].resolve(); await release[domain].promise; }
    events.push(`${domain}:end:${id}`);
    return { content: [] };
  };
  let saves = 0, hydrations = 0;
  h.c.ensureHydrated = async () => { hydrations++; return h.c.currentPhoto; };
  h.c.save = async () => { await work('photo', ++saves); return 1; };
  control.comic = args => work('comic', args.id);
  control.livecam = args => work('livecam', args.id);
  const names = { photo: 'save_photo', comic: 'comic_save', livecam: 'livecam_set_session' };
  const first = Object.keys(names).map(domain => h.agent(names[domain], { id: 1 }));
  const second = Object.keys(names).map(domain => h.agent(names[domain], { id: 2 }));
  try {
    await within(Promise.all(Object.values(started).map(item => item.promise)), 'three independent domains start');
    assert.deepEqual([...events].sort(), ['comic:start:1', 'livecam:start:1', 'photo:start:1']);
    const beforeReads = hydrations;
    for (const name of ['get_editor_state', 'list_photos', 'list_presets', 'comic_get_state', 'livecam_get_state']) {
      await within(h.agent(name, {}), `${name} bypasses queues`);
    }
    assert.equal(hydrations, beforeReads, 'snapshot reads do not hydrate photos');
    release.comic.resolve();
    await within(Promise.all([first[1], second[1]]), 'comic queue advances independently');
    assert.equal(events.includes('photo:end:1'), false);
    assert.equal(events.includes('livecam:end:1'), false);
  } finally {
    Object.values(release).forEach(item => item.resolve());
    await Promise.allSettled([...first, ...second]);
  }
  for (const domain of Object.keys(names)) {
    assert.deepEqual(events.filter(event => event.startsWith(domain + ':')), [
      `${domain}:start:1`, `${domain}:end:1`, `${domain}:start:2`, `${domain}:end:2`,
    ]);
  }
});

test('each domain recovers from errors and rechecks permissions after queueing', async t => {
  for (const [domain, name] of [['photo', 'save_photo'], ['comic', 'comic_save'], ['livecam', 'livecam_set_session']]) {
    await t.test(domain, async () => {
      const h = harness();
      let count = 0;
      const started = deferred(), release = deferred();
      const work = async () => {
        count++;
        if (count === 1) throw new Error('expected operation failure');
        if (count === 3) { started.resolve(); await release.promise; }
        return { content: [] };
      };
      if (domain === 'photo') h.c.save = async () => { await work(); return 1; };
      else control[domain] = work;
      await assert.rejects(h.agent(name, {}), /expected operation failure/);
      await within(h.agent(name, {}), 'queue runs after rejection');
      const blocked = h.agent(name, {});
      const queued = h.agent(name, {});
      const denied = assert.rejects(queued, /disabled/i);
      try {
        await within(started.promise, 'blocking operation starts');
        control.settings.mcp.disabledTools = [name];
      } finally { release.resolve(); }
      await within(Promise.all([blocked, denied]), 'queued permission check');
      assert.equal(count, 3, 'disabled queued operation never starts');
      control.settings.mcp.disabledTools = [];
    });
  }
});
