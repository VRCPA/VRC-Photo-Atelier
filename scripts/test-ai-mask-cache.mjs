import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('./test-ts-loader.cjs');
delete globalThis.window;
const { aiCacheKey, createAiMaskCache, DEFAULT_AI_CACHE_MAX_BYTES } = require('../src/ai/maskCache.ts');
const mask = size => ({ data: new Uint8Array(size), width: size, height: 1 });
const scene = size => ({ sky: mask(size), water: mask(size) });
const people = size => ({ masks: { person: mask(size), hair: mask(size), teeth: null } });
const makeCache = (maxBytes = 30) => createAiMaskCache({
  maxBytes,
  measureSubject: value => value.data.byteLength,
  measureScene: value => Object.values(value).reduce((sum, m) => sum + m.data.byteLength, 0),
  measurePeople: value => Object.values(value.masks).reduce((sum, m) => sum + (m?.data.byteLength ?? 0), 0),
});
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('keys use file versions when supplied and URLs for temporary photos', async () => {
  assert.equal(DEFAULT_AI_CACHE_MAX_BYTES, 256 * 1024 * 1024);
  assert.equal(aiCacheKey({ id: 'p', mtime: 0, fileSize: 0, url: 'ignored' }), 'p@0:0');
  assert.equal(aiCacheKey({ id: 'p', mtime: 3 }), 'p@3:0');
  assert.equal(aiCacheKey({ id: 'p', fileSize: 4 }), 'p@0:4');
  assert.equal(aiCacheKey({ id: 'p', url: 'blob:old' }), 'p@blob:old');
  assert.equal(aiCacheKey({ id: 'p' }), 'p@');
  const cache = makeCache();
  const oldKey = aiCacheKey({ id: 'p', mtime: 1, fileSize: 4 });
  await cache.getOrCompute(oldKey, 'subject', () => mask(4));
  for (const ref of [{ id: 'p', mtime: 2, fileSize: 4 }, { id: 'p', mtime: 1, fileSize: 5 }]) {
    assert.equal(cache.has(aiCacheKey(ref), 'subject'), false);
  }
  assert.notEqual(aiCacheKey({ id: 'p', url: 'blob:old' }), aiCacheKey({ id: 'p', url: 'blob:new' }));
});

test('actual bytes from all groups stay bounded across 60 photos and evict oldest first', async () => {
  const cache = makeCache(50);
  for (let i = 0; i < 60; i++) {
    const key = `${i}@1:1`;
    await cache.getOrCompute(key, 'subject', () => mask(2));
    await cache.getOrCompute(key, 'scene', () => scene(2));
    await cache.getOrCompute(key, 'people', () => people(2));
    assert.ok(cache.stats().totalBytes <= 50);
  }
  assert.deepEqual(cache.stats(), { entries: 5, totalBytes: 50, pinnedKeys: 0 });
  assert.equal(cache.has('0@1:1', 'subject'), false);
  assert.equal(cache.has('54@1:1', 'subject'), false);
  assert.equal(cache.has('55@1:1', 'subject'), true);
  assert.equal(cache.has('59@1:1', 'people'), true);
});

test('cache hits deduplicate the same promise and refresh LRU order', async () => {
  const cache = makeCache(20);
  let produced = 0;
  const original = cache.getOrCompute('a', 'subject', () => { produced++; return mask(10); });
  assert.equal(cache.getOrCompute('a', 'subject', () => { throw new Error('must deduplicate'); }), original);
  await original;
  await cache.getOrCompute('b', 'subject', () => mask(10));
  assert.equal(cache.getOrCompute('a', 'subject', () => mask(1)), original);
  await cache.getOrCompute('c', 'subject', () => mask(10));
  assert.equal(produced, 1);
  assert.equal(cache.has('b', 'subject'), false);
  assert.equal(cache.has('a', 'subject'), true);
  assert.equal(cache.has('c', 'subject'), true);
});

test('reference-counted pins survive result clearing and releases are idempotent', async () => {
  const cache = makeCache(5);
  const oldRelease = cache.pin('a');
  await cache.getOrCompute('a', 'subject', () => mask(10));
  assert.equal(cache.stats().totalBytes, 10);
  cache.clear();
  const newRelease = cache.pin('a');
  await cache.getOrCompute('a', 'subject', () => mask(10));
  oldRelease();
  oldRelease();
  assert.equal(cache.has('a', 'subject'), true);
  assert.equal(cache.stats().pinnedKeys, 1);
  newRelease();
  newRelease();
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
});

test('eviction skips pins while removing other photos and evicts released over-budget results', async () => {
  const cache = makeCache(15);
  const unpin = cache.pin('a');
  await cache.getOrCompute('a', 'subject', () => mask(20));
  await cache.getOrCompute('b', 'subject', () => mask(10));
  assert.equal(cache.has('b', 'subject'), false);
  assert.equal(cache.has('a', 'subject'), true);
  unpin();
  assert.equal(cache.has('a', 'subject'), false);
});

test('pending groups protect completed groups in the same entry until completion', async () => {
  const cache = makeCache(10);
  await cache.getOrCompute('a', 'subject', () => mask(10));
  const pending = deferred();
  const computation = cache.getOrCompute('a', 'scene', () => pending.promise);
  await cache.getOrCompute('b', 'subject', () => mask(10));
  assert.equal(cache.has('a', 'subject'), true);
  assert.equal(cache.has('b', 'subject'), false);
  pending.resolve(scene(2));
  await computation;
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
});

test('nested producers register their in-flight protection before computing', async () => {
  const cache = makeCache(1);
  const promise = cache.getOrCompute('p', 'people', async () => {
    await cache.getOrCompute('p', 'subject', () => mask(10));
    assert.equal(cache.has('p', 'subject'), true);
    return people(2);
  });
  await promise;
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
});

test('clear matches an exact version or every historical version of a bare photo ID', async () => {
  const cache = makeCache(100);
  for (const key of ['p', 'p@1:10', 'p@2:10', 'prefix@1:1', 'q@1:1']) {
    await cache.getOrCompute(key, 'subject', () => mask(10));
  }
  cache.clear('p@1:10');
  assert.equal(cache.stats().totalBytes, 40);
  assert.equal(cache.has('p@2:10', 'subject'), true);
  cache.clear('p');
  assert.deepEqual(cache.stats(), { entries: 2, totalBytes: 20, pinnedKeys: 0 });
  assert.equal(cache.has('prefix@1:1', 'subject'), true);
  assert.equal(cache.has('q@1:1', 'subject'), true);
  cache.clear();
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
});

test('clearGroup and model invalidation keep unrelated groups and remove empty entries', async () => {
  const cache = makeCache(100);
  await cache.getOrCompute('p', 'subject', () => mask(10));
  await cache.getOrCompute('p', 'scene', () => scene(3));
  await cache.getOrCompute('p', 'people', () => people(2));
  await cache.getOrCompute('q', 'people', () => people(2));
  cache.clearGroup('p', 'scene');
  assert.equal(cache.stats().totalBytes, 18);
  assert.equal(cache.has('p', 'subject'), true);
  assert.equal(cache.has('p', 'people'), true);
  cache.invalidateGroups({ people: true });
  assert.deepEqual(cache.stats(), { entries: 1, totalBytes: 10, pinnedKeys: 0 });
  cache.clearGroup('p', 'subject');
  cache.clearGroup('missing', 'subject');
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
});

test('failed and synchronously throwing producers are removed, retryable and do not leak bytes', async () => {
  const cache = makeCache();
  const error = new Error('inference failed');
  await assert.rejects(cache.getOrCompute('p', 'subject', () => Promise.reject(error)), error);
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
  await cache.getOrCompute('p', 'subject', () => mask(10));
  await assert.rejects(cache.getOrCompute('p', 'scene', () => { throw error; }), error);
  assert.deepEqual(cache.stats(), { entries: 1, totalBytes: 10, pinnedKeys: 0 });
  await cache.getOrCompute('p', 'scene', () => scene(2));
  assert.equal(cache.stats().totalBytes, 14);
});

test('late success after clear cannot reinsert results or change a replacement entry', async () => {
  const cache = makeCache();
  const pending = deferred();
  const stale = cache.getOrCompute('p', 'subject', () => pending.promise);
  cache.clear();
  await cache.getOrCompute('p', 'subject', () => mask(5));
  pending.resolve(mask(100));
  await stale;
  assert.deepEqual(cache.stats(), { entries: 1, totalBytes: 5, pinnedKeys: 0 });
  assert.equal((await cache.getOrCompute('p', 'subject', () => mask(1))).data.byteLength, 5);
});

test('late success and failure after group invalidation cannot affect newer computations', async () => {
  for (const reject of [false, true]) {
    const cache = makeCache();
    const pending = deferred();
    await cache.getOrCompute('p', 'subject', () => mask(5));
    const stale = cache.getOrCompute('p', 'scene', () => pending.promise);
    const settled = reject ? assert.rejects(stale, /stale/) : stale;
    cache.clearGroup('p', 'scene');
    const fresh = cache.getOrCompute('p', 'scene', () => scene(2));
    if (reject) pending.reject(new Error('stale'));
    else pending.resolve(scene(100));
    await Promise.all([settled, fresh]);
    assert.deepEqual(cache.stats(), { entries: 1, totalBytes: 9, pinnedKeys: 0 });
    assert.equal(cache.getOrCompute('p', 'scene', () => scene(1)), fresh);
  }
});

test('invalidating a pending group releases in-flight protection for retained results', async () => {
  const cache = makeCache(5);
  const release = cache.pin('p');
  await cache.getOrCompute('p', 'subject', () => mask(10));
  const pending = deferred();
  const stale = cache.getOrCompute('p', 'scene', () => pending.promise);
  release();
  assert.equal(cache.has('p', 'subject'), true);
  cache.invalidateGroups({ scene: true });
  assert.equal(cache.has('p', 'subject'), false);
  pending.resolve(scene(1));
  await stale;
  assert.deepEqual(cache.stats(), { entries: 0, totalBytes: 0, pinnedKeys: 0 });
});

test('late rejection after full clear leaves the new entry and byte count intact', async () => {
  const cache = makeCache();
  const pending = deferred();
  const stale = cache.getOrCompute('p', 'subject', () => pending.promise);
  const rejected = assert.rejects(stale, /stale/);
  cache.clear('p');
  await cache.getOrCompute('p', 'subject', () => mask(5));
  pending.reject(new Error('stale'));
  await rejected;
  assert.deepEqual(cache.stats(), { entries: 1, totalBytes: 5, pinnedKeys: 0 });
});

test('runtime budgets evict LRU immediately, preserve pins and pending work, and validate input', async () => {
  const cache = makeCache(100);
  const unpin = cache.pin('pinned');
  for (const key of ['oldest', 'pinned', 'newest']) await cache.getOrCompute(key, 'subject', () => mask(20));
  cache.setMaxBytes(40);
  assert.equal(cache.has('oldest', 'subject'), false);
  assert.equal(cache.has('pinned', 'subject'), true);
  assert.equal(cache.has('newest', 'subject'), true);
  cache.setMaxBytes(0);
  assert.equal(cache.has('newest', 'subject'), false);
  assert.equal(cache.stats().totalBytes, 20);
  for (const value of [-1, NaN, Infinity, -Infinity, '10', undefined]) {
    assert.throws(() => cache.setMaxBytes(value), RangeError);
  }
  assert.equal(cache.stats().totalBytes, 20);
  unpin();
  assert.equal(cache.stats().totalBytes, 0);
  cache.setMaxBytes(100);
  await cache.getOrCompute('pending', 'subject', () => mask(20));
  const gate = deferred();
  const request = cache.getOrCompute('pending', 'people', () => gate.promise);
  cache.setMaxBytes(0);
  assert.equal(cache.has('pending', 'subject'), true);
  gate.resolve(people(2));
  await request;
  assert.equal(cache.stats().totalBytes, 0, 'pending entry is evicted once it finishes');
  cache.setMaxBytes(100);
  await cache.getOrCompute('restored', 'subject', () => mask(30));
  assert.equal(cache.stats().totalBytes, 30);
});
