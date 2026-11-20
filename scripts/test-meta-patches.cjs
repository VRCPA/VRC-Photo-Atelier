require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { applyMetaPatches, indexPhotosByRel } = require('../src/workspace/metaPatches.ts');
const { photoFromDiscovery, hydratePhoto } = require('../src/workspace/workspace.ts');
const { filterPhotosByKeyword, queryPhotos, photoFilterOptions } = require('../src/workspace/photoQuery.ts');
const base = photoFromDiscovery({ rel: '0.png', name: '0.png', size: 1, mtime: 1, hasSidecar: true }, 'test');
const photos = Array.from({ length: 10000 }, (_, i) => ({ ...base, id: 'test|' + i, relPath: i + '.png', name: i + '.png' }));
const summary = { rating: 4, flag: 'picked', colorLabel: 'blue', tags: ['tag'], tagDefs: [], hasEdits: true };
const patches = Array.from({ length: 500 }, (_, i) => ({ rel: i + '.png', size: 1, mtime: 1, status: 'ready', width: 1920, height: 1080,
  vrc: { world: 'World', players: ['Friend'], sources: ['vrcx'] }, sidecar: summary }));
const indices = indexPhotosByRel(photos), start = performance.now();
const next = applyMetaPatches(photos, patches, indices);
const ms = performance.now() - start;
assert.ok(ms < 8, `500-patch merge took ${ms}ms`);
assert.notStrictEqual(next, photos); assert.strictEqual(next[500], photos[500]); assert.notStrictEqual(next[0], photos[0]);
assert.strictEqual(indexPhotosByRel(next), indices, 'metadata-only batches reuse their rel index');
assert.strictEqual(applyMetaPatches(next, patches, indices), next, 'unchanged patches must reuse array and objects');
assert.equal(next[0].savedEdits, true); assert.equal(next[0].rating, 4);
assert.strictEqual(applyMetaPatches(next, [{ ...patches[0], mtime: 0 }], indices), next);
assert.strictEqual(applyMetaPatches(next, [{ ...patches[0], size: 2 }], indices), next);
const updated = applyMetaPatches(next, [{ ...patches[0], mtime: 2, size: 2 }], indices);
assert.equal(updated[0].fileSize, 2); assert.ok(updated[0].thumbUrl.endsWith('v=2'));
const dirty = [{ ...photos[0], rating: 5, tags: ['dirty'], metaDirty: true }];
const protectedDirty = applyMetaPatches(dirty, patches.slice(0, 1), indexPhotosByRel(dirty));
assert.equal(protectedDirty[0].rating, 5); assert.deepEqual(protectedDirty[0].tags, ['dirty']);
const full = [hydratePhoto({ ...photos[0], sidecarState: 'none' }, null)];
const protectedFull = applyMetaPatches(full, patches.slice(0, 1), indexPhotosByRel(full));
assert.equal(protectedFull[0].rating, 0); assert.equal(protectedFull[0].savedEdits, undefined); assert.equal(protectedFull[0].sidecarState, 'full');
const collator = new Intl.Collator('en');
const mixed = [next[0], { ...next[1], metaStatus: 'pending' }, { ...next[2], metaStatus: 'error' }];
const search = { text: '', worlds: new Set(), friends: new Set(), sortBy: 'name', sortOrder: 'asc' };
assert.equal(photoFilterOptions(mixed, collator).worlds[0].count, 1);
assert.deepEqual(queryPhotos(mixed, { ...search, worlds: new Set(['World']) }, collator), [mixed[0]]);
assert.deepEqual(queryPhotos(mixed, { ...search, text: 'friend' }, collator), [mixed[0]]);
assert.deepEqual(queryPhotos(mixed, { ...search, text: ' .PN ' }, collator), mixed);
assert.deepEqual(queryPhotos(mixed, { ...search, text: '1.PNG', worlds: new Set(['World']) }, collator), []);
const tags = [{ id: 'tag', name: 'Night Shots', color: 'blue' }];
const gallery = [
  { ...mixed[0], relPath: 'Events/0.png', vrc: { ...mixed[0].vrc, author: 'Alice' } },
  ...mixed.slice(1),
];
assert.strictEqual(filterPhotosByKeyword(gallery, '   ', tags), gallery);
assert.deepEqual(filterPhotosByKeyword(gallery, 'ＥＶＥＮＴＳ alice friend NIGHT', tags), [gallery[0]]);
assert.deepEqual(filterPhotosByKeyword(gallery, '1.PNG', tags), [gallery[1]], 'names are available during metadata loading');
assert.deepEqual(filterPhotosByKeyword(gallery, 'world 1.png', tags), [], 'pending VRChat metadata is not searchable');
assert.deepEqual(filterPhotosByKeyword(gallery, '2.png', tags), [gallery[2]], 'metadata errors do not hide filename matches');
assert.deepEqual(filterPhotosByKeyword(gallery, 'tag', tags), [], 'search uses tag names');
console.log(JSON.stringify({ ok: true, photos: 10000, patches: 500, mergeMs: +ms.toFixed(3), checks: ['Reference reuse', 'Expired versions discarded', 'New versions update URLs', 'Dirty/full protection', 'Comic picker filters', 'Gallery keyword search'] }, null, 2));
