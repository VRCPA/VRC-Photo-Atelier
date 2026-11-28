require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPhotoStore } = require('../src/state/photoStore.ts');
const { createPhotoActions } = require('../src/state/photoActions.ts');
const { createDefaultParams, cloneParams, DEFAULT_LIGHT_POS } = require('../src/constants/defaults.ts');
const { HISTORY_LIMIT, commitHistory, jumpHistory } = require('../src/develop/history.ts');
const { mergePresetParams } = require('../src/develop/presets.ts');
const { isPhotoDirty } = require('../src/workspace/workspace.ts');
const stamp = n => ({ id: `h-${n}`, timestamp: '12:00' });
function setup(extra = {}) {
  const params = createDefaultParams();
  const photo = { id: 'p', relPath: 'p.png', params, sidecarState: 'full',
    history: [{ ...stamp(0), label: 'initial', params: cloneParams(params) }], historyIndex: 0,
    savedHistoryId: 'h-0', snapshots: [], rating: 0, flag: 'none', colorLabel: 'none', ...extra };
  const store = createPhotoStore([photo]);
  return { store, actions: createPhotoActions(store, {
    cloneParams, createDefaultParams, defaultLightPosition: DEFAULT_LIGHT_POS,
    commitHistory, jumpHistory, mergePresetParams,
  }), get: () => store.find('p') };
}

test('the action module loads without React, DOM or platform globals', () => {
  const { execFileSync } = require('node:child_process');
  execFileSync(process.execPath, ['-e', `
    require('./scripts/test-ts-loader.cjs');
    delete global.window;
    delete global.document;
    const Module = require('node:module');
    const load = Module._load;
    Module._load = function(name, ...args) {
      if (name === 'react' || name === 'react-dom') throw new Error('React dependency');
      return load.call(this, name, ...args);
    };
    require('./src/state/photoActions.ts');
  `], { cwd: require('node:path').resolve(__dirname, '..') });
});

test('parameter updates read the latest store, preserve saved state and commit isolated history', () => {
  const { actions: a, get } = setup();
  assert.equal(isPhotoDirty(get()), false);
  a.updatePhotoParams('p', { exposure: 1 });
  a.updatePhotoParams('p', p => ({ exposure: p.exposure + 1 }));
  assert.equal(get().params.exposure, 2);
  assert.equal(get().pendingEdit, true);
  assert.equal(get().savedHistoryId, 'h-0');
  assert.equal(isPhotoDirty(get()), true);
  const unchanged = get();
  a.updatePhotoParams('p', () => null);
  assert.equal(get(), unchanged);
  const live = get().params;
  a.commitPhotoHistory('p', 'exposure', stamp(1));
  assert.equal(get().params, live);
  assert.notEqual(get().history[1].params, live);
  assert.notEqual(get().history[1].params.crop, live.crop);
  assert.equal(get().pendingEdit, false);
  assert.equal(get().savedHistoryId, 'h-0');
  assert.equal(a.undoPhoto('p'), 'exposure');
  assert.equal(get().params.exposure, 0);
  assert.equal(isPhotoDirty(get()), false);
  assert.equal(a.undoPhoto('p'), undefined);
  assert.equal(a.redoPhoto('p'), 'exposure');
  assert.equal(get().params.exposure, 2);
  assert.equal(a.redoPhoto('p'), undefined);
});

test('history branches truncate redo, honor explicit params and retain the history limit', () => {
  const { actions: a, get } = setup();
  a.commitPhotoHistory('p', 'one', stamp(1), { ...get().params, exposure: 1 });
  a.commitPhotoHistory('p', 'two', stamp(2), { ...get().params, exposure: 2 });
  a.jumpPhotoHistory('p', 1);
  a.commitPhotoHistory('p', 'branch', stamp(3), { ...get().params, exposure: 3 });
  assert.deepEqual(get().history.map(h => h.id), ['h-0', 'h-1', 'h-3']);
  for (let i = 4; i < HISTORY_LIMIT + 10; i++) {
    a.commitPhotoHistory('p', String(i), stamp(i), { ...get().params, exposure: i });
  }
  assert.equal(get().history.length, HISTORY_LIMIT);
  assert.equal(get().historyIndex, HISTORY_LIMIT - 1);
  assert.equal(get().savedHistoryId, 'h-0');
  a.jumpPhotoHistory('p', -100);
  assert.equal(get().historyIndex, 0);
  a.jumpPhotoHistory('p', 9999);
  assert.equal(get().historyIndex, HISTORY_LIMIT - 1);
});

test('unchanged action commits preserve saved state and redo without notifying subscribers', () => {
  const { actions: a, get, store } = setup();
  a.commitPhotoHistory('p', 'one', stamp(1), { ...get().params, exposure: 1 });
  a.undoPhoto('p');
  const original = get();
  const history = original.history;
  let notifications = 0;
  const unsubscribe = store.subscribe(() => { notifications++; });
  a.commitPhotoHistory('p', 'canvas click', stamp(2));
  a.commitPhotoHistory('p', 'equal copy', stamp(3), cloneParams(get().params));
  assert.equal(get(), original);
  assert.equal(get().history, history);
  assert.equal(get().historyIndex, 0);
  assert.equal(get().savedHistoryId, 'h-0');
  assert.equal(isPhotoDirty(get()), false);
  assert.equal(notifications, 0);
  a.updatePhotoParams('p', { exposure: 0 });
  const live = get().params;
  assert.equal(get().pendingEdit, true);
  a.commitPhotoHistory('p', 'no effective change', stamp(4));
  assert.equal(get().params, live);
  assert.equal(get().pendingEdit, false);
  assert.equal(get().history, history);
  assert.equal(isPhotoDirty(get()), false);
  assert.equal(a.redoPhoto('p'), 'one');
  assert.equal(get().params.exposure, 1);
  unsubscribe();
});

test('light detection is injected and only runs on a default-position zero-to-positive transition', () => {
  const { actions: a, get } = setup();
  let calls = 0;
  const locate = () => { calls++; return { x: 0.2, y: 0.3 }; };
  a.updatePhotoParams('p', { flareAmount: 20 }, locate);
  assert.equal(calls, 1);
  assert.equal(get().params.lightX, 0.2);
  a.updatePhotoParams('p', { flareAmount: 30 }, locate);
  assert.equal(calls, 1);
  a.updatePhotoParams('p', { flareAmount: 0, lightX: DEFAULT_LIGHT_POS.x, lightY: DEFAULT_LIGHT_POS.y });
  a.updatePhotoParams('p', { flareAmount: 10, lightX: 0.6 }, locate);
  assert.equal(calls, 1);
  assert.equal(get().params.lightX, 0.6);
});

test('presets preserve crop, masks and intensity; reset creates an undoable history entry', () => {
  const { actions: a, get } = setup();
  a.updatePhotoParams('p', { crop: { ...get().params.crop, x: 0.1 }, presetIntensity: 80 });
  const masks = get().params.masks;
  a.applyPhotoPreset('p', { id: 'preset', params: { exposure: 2 } }, 'preset', stamp(1));
  assert.equal(get().params.exposure, 2);
  assert.equal(get().params.activePresetId, 'preset');
  assert.equal(get().params.crop.x, 0.1);
  assert.equal(get().params.masks, masks);
  assert.equal(get().params.presetIntensity, 80);
  assert.equal(get().pendingEdit, false);
  a.resetPhotoParams('p', 'reset', stamp(2));
  assert.deepEqual(get().params, createDefaultParams());
  a.undoPhoto('p');
  assert.equal(get().params.exposure, 2);
});

test('snapshots isolate params, restore via history, and dirty metadata on creation/deletion', () => {
  const { actions: a, get, store } = setup();
  a.updatePhotoParams('p', { exposure: 2 });
  a.createPhotoSnapshot('p', { id: 's', name: 'snapshot', timestamp: 'now' });
  const snap = get().snapshots[0];
  assert.notEqual(snap.params, get().params);
  assert.notEqual(snap.params.crop, get().params.crop);
  assert.equal(get().metaDirty, true);
  assert.equal(get().pendingEdit, true);
  a.updatePhotoParams('p', { exposure: 4 });
  a.applyPhotoSnapshot('p', snap, 'restore', stamp(1));
  assert.equal(get().params.exposure, 2);
  assert.notEqual(get().params, snap.params);
  assert.equal(get().pendingEdit, false);
  store.update('p', p => ({ ...p, metaDirty: false }));
  a.deletePhotoSnapshot('p', 's');
  assert.deepEqual(get().snapshots, []);
  assert.equal(get().metaDirty, true);
});

test('metadata, tags and privacy preserve history and saved history identity', () => {
  const { actions: a, get, store } = setup();
  const history = get().history;
  a.updatePhotoMeta('p', { rating: 5, flag: 'picked', colorLabel: 'red', tags: ['a'] });
  assert.equal(get().rating, 5);
  assert.equal(get().flag, 'picked');
  assert.equal(get().colorLabel, 'red');
  a.togglePhotoTag('p', 'b');
  a.togglePhotoTag('p', 'a');
  assert.deepEqual(get().tags, ['b']);
  store.update('p', p => ({ ...p, tagDefs: [{ id: 'b', name: 'B' }] }));
  a.deletePhotoTag('b');
  assert.deepEqual(get().tags, []);
  assert.deepEqual(get().tagDefs, []);
  a.updatePhotoAiPrivacy('p', { rects: [], block: true });
  assert.equal(get().aiPrivacy.block, true);
  const unchanged = get();
  a.updatePhotoAiPrivacy('p', { rects: [], block: true });
  assert.equal(get(), unchanged);
  a.updatePhotoAiPrivacy('p', undefined);
  assert.equal(get().aiPrivacy, undefined);
  assert.equal(get().history, history);
  assert.equal(get().savedHistoryId, 'h-0');
  assert.equal(get().metaDirty, true);
});

test('summary photos reject destructive domain edits; metadata patches remain available for hydration', () => {
  const { actions: a, get } = setup({ sidecarState: 'summary', tags: ['tag'] });
  const original = get();
  const snapshot = { id: 's', name: 'S', timestamp: '', params: createDefaultParams() };
  a.updatePhotoParams('p', () => assert.fail('must not run patch on summary'));
  a.commitPhotoHistory('p', 'edit', stamp(1));
  a.jumpPhotoHistory('p', 0);
  a.undoPhoto('p'); a.redoPhoto('p');
  a.applyPhotoPreset('p', { id: 'x', params: {} }, 'preset', stamp(2));
  a.resetPhotoParams('p', 'reset', stamp(3));
  a.createPhotoSnapshot('p', snapshot);
  a.applyPhotoSnapshot('p', snapshot, 'restore', stamp(4));
  a.deletePhotoSnapshot('p', 's');
  a.togglePhotoTag('p', 'tag');
  a.deletePhotoTag('tag');
  a.updatePhotoAiPrivacy('p', { block: true, rects: [] });
  assert.equal(get(), original);
  a.updatePhotoMeta('p', { rating: 3 });
  assert.equal(get().rating, 3);
  assert.equal(get().sidecarState, 'summary');
  assert.equal(get().history, original.history);
  assert.equal(get().metaDirty, true);
});

test('missing photos are safe no-ops', () => {
  const { actions: a, store } = setup();
  const original = store.get();
  a.updatePhotoParams('missing', () => assert.fail());
  a.commitPhotoHistory('missing', 'edit', stamp(1));
  a.applyPhotoPreset('missing', { params: {} }, 'preset', stamp(2));
  a.updatePhotoMeta('missing', { rating: 5 });
  assert.equal(a.undoPhoto('missing'), undefined);
  assert.equal(a.redoPhoto('missing'), undefined);
  assert.equal(store.get(), original);
});
