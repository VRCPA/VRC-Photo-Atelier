require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path');
const { summarizeSidecar } = require('../electron/indexer/sidecar-summary.cjs');
const { photoFromEntry, photoFromDiscovery, buildSidecar, hydratePhoto, createPhotoHydrator, savePhotoSidecar } = require('../src/workspace/workspace.ts');
const { createDefaultParams } = require('../src/constants/defaults.ts');
async function run() {
  const params = createDefaultParams(); params.exposure = 1.5;
  const original = photoFromEntry({ rel: 'saved.png', name: 'saved.png', mtime: 1, size: 100, hasSidecar: true,
    sidecar: { rating: 4, flag: 'picked', colorLabel: 'blue', tags: ['tag', 42], tagDefs: [{ id: 'tag', name: 'Photo', color: 'blue' }, null],
      params, width: 1920, height: 1080,
      history: [{ id: 'a', params: createDefaultParams() }, { id: 'b', params }], historyIndex: 1,
      snapshots: [{ id: 'snapshot', name: 'Saved', params }] } }, 'fixture');
  const sc = buildSidecar(original), json = JSON.stringify(sc);
  const restored = photoFromEntry({ rel: 'saved.png', name: 'saved.png', mtime: 1, size: 100, hasSidecar: true, sidecar: sc }, 'fixture');
  assert.deepEqual(summarizeSidecar(json), { rating: restored.rating, flag: restored.flag, colorLabel: restored.colorLabel,
    tags: restored.tags, tagDefs: restored.tagDefs, width: restored.width, height: restored.height,
    hasEdits: restored.history.length > 1 || restored.snapshots.length > 0 });
  for (const invalid of ['{broken', 'null', '[]', '5']) assert.equal(summarizeSidecar(invalid), null);
  assert.equal(summarizeSidecar(JSON.stringify({ rating: -3 })).rating, 0);
  assert.equal(summarizeSidecar(JSON.stringify({ rating: 99 })).rating, 5);
  const corruptRestored = photoFromEntry({ rel: 'corrupt.png', name: 'corrupt.png', mtime: 1, size: 100, hasSidecar: true,
    sidecar: { rating: -5, historyIndex: NaN, snapshots: [null, 'bad', { id: 'ok', name: 'ok', params }] } }, 'fixture');
  assert.equal(corruptRestored.rating, 0);
  assert.equal(corruptRestored.snapshots.length, 1);
  const huge = { ...sc, overlayAssets: { large: 'x'.repeat(1024 * 1024) } };
  assert.ok(JSON.stringify(summarizeSidecar(JSON.stringify(huge))).length < 1000);
  const discovered = photoFromDiscovery({ rel: 'saved.png', name: 'saved.png', mtime: 1, size: 100, hasSidecar: true }, 'fixture');
  const ratingOnly = hydratePhoto({ ...discovered, rating: 5, metaDirty: true }, sc, { rating: 5 });
  assert.equal(ratingOnly.rating, 5); assert.deepEqual(ratingOnly.tags, ['tag']); assert.equal(ratingOnly.flag, 'picked');
  let photo = { ...discovered, rating: 1, tags: ['in-memory'], metaDirty: true };
  let reads = 0, notices = 0, writes = 0, release;
  const hydration = createPhotoHydrator({ getPhoto: id => id === photo.id ? photo : undefined,
    readSidecar: () => { reads++; return new Promise(resolve => release = resolve); },
    commit: (_id, sidecar) => photo = hydratePhoto(photo, sidecar), onError: () => notices++ });
  const first = hydration.ensureHydrated(photo.id), second = hydration.ensureHydrated(photo.id);
  photo = { ...photo, rating: 5, flag: 'rejected', colorLabel: 'red' }; release(sc);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(reads, 1); assert.strictEqual(a, b); assert.equal(a.rating, 5); assert.equal(a.flag, 'rejected');
  assert.deepEqual(a.tags, ['in-memory']); assert.equal(a.history.length, 2); assert.equal(a.snapshots.length, 1);
  let serialized;
  photo = { ...discovered, rating: 5, metaDirty: true };
  const saving = savePhotoSidecar(photo, { saveSidecar: async (_rel, text) => { writes++; serialized = JSON.parse(text); return 'saved'; } }, id => hydration.ensureHydrated(id));
  release(sc); await saving;
  assert.equal(writes, 1); assert.equal(serialized.history.length, sc.history.length);
  assert.equal(serialized.snapshots.length, sc.snapshots.length); assert.equal(serialized.rating, 5);
  const all = new Map(Array.from({ length: 20 }, (_, i) => [String(i), { ...discovered, id: String(i), relPath: i + '.png' }]));
  let rapidReads = 0;
  const rapid = createPhotoHydrator({ getPhoto: id => all.get(id), readSidecar: async () => { rapidReads++; await new Promise(r => setTimeout(r, 5)); return sc; },
    commit: (id, sidecar) => { const next = hydratePhoto(all.get(id), sidecar); all.set(id, next); return next; }, onError: () => notices++ });
  await Promise.all([...all.keys()].flatMap(id => [rapid.ensureHydrated(id), rapid.ensureHydrated(id)]));
  assert.equal(rapidReads, 20); assert.ok([...all.values()].every(p => p.sidecarState === 'full' && p.history.length === 2));
  const root = await fs.mkdtemp(path.resolve('tmp/sidecar-summary-'));
  const brokenPath = path.join(root, 'broken.png.vrcpa'); await fs.writeFile(brokenPath, '{broken');
  photo = discovered;
  const broken = createPhotoHydrator({ getPhoto: () => photo, readSidecar: async () => { try { return JSON.parse(await fs.readFile(brokenPath, 'utf8')); } catch { return null; } },
    commit: () => { throw new Error('must not commit'); }, onError: () => notices++ });
  for (let i = 0; i < 3; i++) await assert.rejects(savePhotoSidecar(photo, { saveSidecar: async () => { writes++; return ''; } }, id => broken.ensureHydrated(id)));
  assert.equal(notices, 1); assert.equal(writes, 1); assert.equal(photo.sidecarState, 'summary');
  assert.equal(await fs.readFile(brokenPath, 'utf8'), '{broken');
  await fs.writeFile(path.join(root, 'real-sample.vrcpa'), json);
  console.log(JSON.stringify({ ok: true, checks: ['Summary equals real save/restore', 'Malformed JSON and compact output', 'Concurrent read deduplication',
    'Metadata changed before/during restore wins', 'Save without opening preserves history and snapshots', '20 rapid switches have 20 reads', 'Corrupt sidecar stays unchanged; one notification'], fixture: root }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
