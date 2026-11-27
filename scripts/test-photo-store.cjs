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
