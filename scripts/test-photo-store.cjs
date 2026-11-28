require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPhotoStore } = require('../src/state/photoStore.ts');

test('ID index follows initial entries, replacement, removal, ordering and ID changes', () => {
  const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' };
  const store = createPhotoStore([a, b]);
  assert.equal(store.find('a'), a);
  assert.equal(store.find('b'), b);
  store.set([c, b]);
  assert.equal(store.find('a'), undefined);
  assert.equal(store.find('c'), c);
  store.set(previous => [previous[1], previous[0]]);
  store.update('b', photo => ({ ...photo, rating: 5 }));
  assert.equal(store.find('b'), store.get()[0]);
  assert.equal(store.find('b').rating, 5);
  store.update('c', photo => ({ ...photo, id: 'd' }));
  assert.equal(store.find('c'), undefined);
  assert.equal(store.find('d'), store.get()[1]);
  store.set([]);
  assert.equal(store.find('d'), undefined);
});

test('set publishes the new list synchronously and preserves update order', () => {
  const original = { id: 'a', rating: 0 };
  const store = createPhotoStore([original]);
  const observed = [];
  store.subscribe(() => observed.push(store.find('a').rating));
  store.update('a', photo => ({ ...photo, rating: 1 }));
  store.set(previous => [{ ...previous[0], rating: previous[0].rating + 1 }]);
  assert.deepEqual(observed, [1, 2]);
  assert.equal(store.find('a'), store.get()[0]);
  assert.equal(original.rating, 0);
});

test('same-list and same-photo results, and updates to missing photos, are no-ops', () => {
  const initial = [{ id: 'a' }];
  const store = createPhotoStore(initial);
  store.subscribe(() => assert.fail('no-op notified a listener'));
  store.set(initial);
  store.set(previous => previous);
  store.update('a', photo => photo);
  store.update('missing', () => assert.fail('updater called for missing photo'));
  assert.equal(store.find('missing'), undefined);
  assert.equal(store.get(), initial);
});

test('transition is opt-in and unsubscribe stops notifications', () => {
  const store = createPhotoStore();
  const flags = [];
  const unsubscribe = store.subscribe(({ transition }) => flags.push(transition));
  store.set([], { transition: true });
  store.set([]);
  unsubscribe();
  store.set([], { transition: true });
  assert.deepEqual(flags, [true, false]);
});

function photo(id, extra = {}) {
  return {
    id, name: `${id}.png`, relPath: `${id}.png`, url: `fixture:${id}`,
    thumbUrl: `fixture:thumb:${id}`, rating: 0, flag: 'none', colorLabel: 'none',
    tags: [], metaStatus: 'ready', params: { exposure: 0 },
    history: [{ id: `${id}-saved`, params: { exposure: 0 } }], historyIndex: 0,
    savedHistoryId: `${id}-saved`, snapshots: [], pendingEdit: false, metaDirty: false,
    ...extra,
  };
}

const counts = store => [store.getDirtyCount(), store.getPendingMetaCount()];

test('initial dirty and unsettled counts follow workspace dirty rules', () => {
  const store = createPhotoStore([
    photo('clean'), photo('pending-edit', { pendingEdit: true }),
    photo('metadata', { metaDirty: true }),
    photo('history', { savedHistoryId: 'another-history' }),
    photo('local', { relPath: undefined, pendingEdit: true, metaDirty: true }),
    photo('pending', { metaStatus: 'pending' }), photo('error', { metaStatus: 'error' }),
  ]);
  assert.deepEqual(counts(store), [3, 2]);
  assert.equal(createPhotoStore().getDirtyCount(), 0);
  assert.equal(createPhotoStore().getPendingMetaCount(), 0);
});

test('dirty count handles slider ticks, history commits, undo, save and workspace paths', () => {
  const store = createPhotoStore([photo('a')]);
  const patch = value => store.update('a', p => ({ ...p, ...value }));
  patch({ pendingEdit: true, params: { exposure: 1 } });
  assert.equal(store.getDirtyCount(), 1);
  patch({ params: { exposure: 2 } });
  assert.equal(store.getDirtyCount(), 1, 'subsequent slider ticks must not double count');
  patch({ pendingEdit: false, history: [...store.find('a').history, { id: 'edit', params: { exposure: 2 } }], historyIndex: 1 });
  assert.equal(store.getDirtyCount(), 1, 'committing a dirty edit keeps one dirty photo');
  patch({ historyIndex: 0 });
  assert.equal(store.getDirtyCount(), 0, 'undo to the saved history clears dirty state');
  patch({ historyIndex: 1 });
  assert.equal(store.getDirtyCount(), 1);
  patch({ savedHistoryId: 'edit' });
  assert.equal(store.getDirtyCount(), 0);
  patch({ metaDirty: true });
  assert.equal(store.getDirtyCount(), 1);
  patch({ relPath: undefined });
  assert.equal(store.getDirtyCount(), 0, 'local temporary imports do not need sidecar saving');
  patch({ relPath: 'renamed.png' });
  assert.equal(store.getDirtyCount(), 1);
  patch({ metaDirty: false });
  assert.equal(store.getDirtyCount(), 0);
});

test('pending and error both remain unsettled through updates, replacement and removal', () => {
  const store = createPhotoStore([photo('a', { metaStatus: 'pending' }), photo('b', { metaStatus: 'error' })]);
  const status = (id, metaStatus) => store.update(id, p => ({ ...p, metaStatus }));
  assert.equal(store.getPendingMetaCount(), 2);
  status('a', 'error');
  assert.equal(store.getPendingMetaCount(), 2);
  status('b', 'ready');
  assert.equal(store.getPendingMetaCount(), 1);
  status('b', 'pending');
  assert.equal(store.getPendingMetaCount(), 2);
  store.set(previous => previous.filter(p => p.id !== 'a'));
  assert.equal(store.getPendingMetaCount(), 1);
  store.set([photo('b')]);
  assert.equal(store.getPendingMetaCount(), 0);
  store.set([photo('b', { metaStatus: 'error' }), photo('c', { metaStatus: 'pending' })]);
  assert.equal(store.getPendingMetaCount(), 2);
  store.set([]);
  assert.deepEqual(counts(store), [0, 0]);
});

test('bulk set updates derived counts and publishes a complete synchronous snapshot', () => {
  const store = createPhotoStore([photo('a'), photo('b', { pendingEdit: true, metaStatus: 'pending' })]);
  const observed = [];
  store.subscribe(({ transition }) => observed.push({ counts: counts(store), version: store.getCatalogVersion(), transition }));
  const before = store.getCatalogVersion();
  store.set(previous => [
    { ...previous[0], metaDirty: true, metaStatus: 'error' },
    { ...previous[1], pendingEdit: false, metaStatus: 'ready' },
    photo('c', { pendingEdit: true, metaStatus: 'pending' }),
  ], { transition: true });
  assert.deepEqual(observed, [{ counts: [2, 2], version: before + 1, transition: true }]);
  store.set(previous => previous.slice().reverse());
  assert.deepEqual(counts(store), [2, 2]);
  assert.equal(store.getCatalogVersion(), before + 2);
  store.set(previous => previous.filter(p => p.id !== 'c'));
  assert.deepEqual(counts(store), [1, 1]);
  store.set([]);
  assert.deepEqual(counts(store), [0, 0]);
});

test('catalog version changes for each directory field and ignores equal replacements', () => {
  const fields = {
    rating: 5, flag: 'picked', colorLabel: 'red', tags: ['tag-a'],
    metaStatus: 'error', name: 'renamed.png', relPath: 'folder/renamed.png', thumbUrl: 'fixture:new-thumb',
  };
  for (const [field, value] of Object.entries(fields)) {
    const store = createPhotoStore([photo('a')]);
    const before = store.getCatalogVersion();
    store.update('a', p => ({ ...p, [field]: value }));
    assert.equal(store.getCatalogVersion(), before + 1, `update ${field}`);
    store.update('a', p => ({ ...p, [field]: Array.isArray(value) ? [...value] : value }));
    assert.equal(store.getCatalogVersion(), before + 1, `equal update ${field}`);
    store.set([photo('a')]);
    assert.equal(store.getCatalogVersion(), before + 2, `set restores ${field}`);
  }
});

test('catalog compares tag contents and observes order and ID or length changes', () => {
  const store = createPhotoStore([photo('a', { tags: ['one', 'two'] }), photo('b')]);
  let version = store.getCatalogVersion();
  store.set(previous => previous.map(p => ({ ...p, tags: [...p.tags] })));
  assert.equal(store.getCatalogVersion(), version, 'same tag contents are unchanged');
  store.update('a', p => ({ ...p, tags: ['two', 'one'] }));
  assert.equal(store.getCatalogVersion(), ++version);
  store.set(previous => [previous[1], previous[0]]);
  assert.equal(store.getCatalogVersion(), ++version);
  store.update('a', p => ({ ...p, id: 'renamed-id' }));
  assert.equal(store.getCatalogVersion(), ++version);
  assert.equal(store.find('a'), undefined);
  assert.equal(store.find('renamed-id'), store.get()[1]);
  store.set(previous => [...previous, photo('c')]);
  assert.equal(store.getCatalogVersion(), ++version);
  store.set(previous => previous.slice(1));
  assert.equal(store.getCatalogVersion(), ++version);
  store.set([]);
  assert.equal(store.getCatalogVersion(), ++version);
});

test('develop and save fields never invalidate the catalog through update or set', () => {
  const store = createPhotoStore([photo('a')]);
  const version = store.getCatalogVersion();
  const changes = [
    { params: { exposure: 2 } },
    { history: [{ id: 'a-saved' }, { id: 'edited' }] },
    { historyIndex: 1 }, { pendingEdit: true },
    { snapshots: [{ id: 'snapshot', params: { exposure: 2 } }] },
    { savedHistoryId: 'edited' }, { metaDirty: true },
  ];
  for (const change of changes) {
    store.update('a', p => ({ ...p, ...change }));
    assert.equal(store.getCatalogVersion(), version, `update ${Object.keys(change)[0]}`);
  }
  store.set(previous => previous.map(p => ({ ...p, params: { exposure: 3 }, pendingEdit: false, metaDirty: false })));
  assert.equal(store.getCatalogVersion(), version, 'bulk save and develop-only changes do not invalidate filters');
  assert.equal(store.getDirtyCount(), 0);
});

test('same-list, same-photo and missing-photo no-ops preserve all derived state', () => {
  const initial = [photo('a', { pendingEdit: true, metaStatus: 'error' })];
  const store = createPhotoStore(initial);
  const before = [...counts(store), store.getCatalogVersion()];
  store.subscribe(() => assert.fail('no-op published a notification'));
  store.set(initial);
  store.set(previous => previous);
  store.update('a', p => p);
  store.update('missing', () => assert.fail('missing photo updater was called'));
  assert.deepEqual([...counts(store), store.getCatalogVersion()], before);
});

test('duplicate IDs retain first-entry lookup while dirty IDs are reference counted', () => {
  const first = photo('a', { pendingEdit: true, metaStatus: 'pending' });
  const second = photo('a', { metaDirty: true, metaStatus: 'error' });
  const store = createPhotoStore([first, second]);
  assert.equal(store.find('a'), first);
  assert.deepEqual(counts(store), [1, 2], 'dirty count is distinct IDs while metadata count is entries');
  store.update('a', p => ({ ...p, pendingEdit: false, metaStatus: 'ready' }));
  assert.equal(store.get()[1], second, 'updating an ID changes only its first entry');
  assert.deepEqual(counts(store), [1, 1], 'another dirty entry keeps the ID dirty');
  store.set(previous => previous.slice(1));
  assert.equal(store.find('a'), second);
  assert.deepEqual(counts(store), [1, 1]);
  store.update('a', p => ({ ...p, id: 'b' }));
  assert.equal(store.find('a'), undefined);
  assert.equal(store.find('b').metaDirty, true);
  assert.deepEqual(counts(store), [1, 1]);
  store.set([photo('a', { metaDirty: true }), photo('b', { pendingEdit: true })]);
  store.update('a', p => ({ ...p, id: 'b' }));
  assert.deepEqual(counts(store), [1, 0], 'renaming onto an existing dirty ID merges distinct-ID count');
  store.update('b', p => ({ ...p, metaDirty: false }));
  assert.equal(store.getDirtyCount(), 1, 'cleaning the first duplicate must not clear the later one');
  store.set(previous => previous.slice(0, 1));
  assert.equal(store.getDirtyCount(), 0);
});

test('single-photo updates do not inspect unchanged catalog entries', () => {
  let reads = 0;
  const other = new Proxy(photo('other', { metaStatus: 'pending' }), {
    get(target, key, receiver) { reads++; return Reflect.get(target, key, receiver); },
  });
  const store = createPhotoStore([photo('target'), other]);
  reads = 0;
  const version = store.getCatalogVersion();
  for (let i = 0; i < 100; i++) store.update('target', p => ({ ...p, params: { exposure: i / 100 }, pendingEdit: true }));
  assert.equal(reads, 0, 'slider updates must not traverse or read other photo objects');
  assert.deepEqual(counts(store), [1, 1]);
  assert.equal(store.getCatalogVersion(), version);
});

test('bulk set reuses metadata of unchanged objects and returned counts stay read-only', () => {
  let metadataReads = 0;
  const other = new Proxy(photo('other', { metaStatus: 'error' }), {
    get(target, key, receiver) {
      if (['metaStatus', 'history', 'historyIndex', 'savedHistoryId', 'pendingEdit', 'metaDirty', 'rating', 'flag', 'colorLabel', 'tags'].includes(key)) metadataReads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const store = createPhotoStore([photo('target'), other]);
  metadataReads = 0;
  const version = store.getCatalogVersion();
  store.set(previous => [{ ...previous[0], pendingEdit: true }, previous[1]]);
  for (let i = 0; i < 100; i++) {
    assert.deepEqual(counts(store), [1, 1]);
    assert.equal(store.getCatalogVersion(), version);
    assert.equal(store.find('other'), other);
  }
  assert.equal(metadataReads, 0, 'unchanged entries and count getters must not recalculate metadata');
});
