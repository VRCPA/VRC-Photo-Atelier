const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, readdir, writeFile, unlink, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createVrcImport, TARGET } = require('../electron/vrc-import.cjs');

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'vrcpa-vrc-import-'));
  const source = path.join(root, 'album');
  const workspace = path.join(root, 'work');
  const dest = path.join(workspace, TARGET);
  const dbPath = path.join(root, 'library.sqlite');
  const entries = [];
  const live = new Set();
  let detected = source;
  await mkdir(source);
  await mkdir(workspace);
  t.after(async () => {
    await Promise.all([...live].map(importer => importer.close()));
    await rm(root, { recursive: true, force: true });
  });

  async function open() {
    const importer = createVrcImport({
      dbPath,
      detectSource: async () => detected,
      stableMs: 10,
      isPhoto: name => name.endsWith('.png'),
      onEntries: (workspace, batch) => entries.push({ workspace, batch }),
      onStatus() {},
      async describeEntry(file, root, names) {
        return { rel: path.relative(root, file).split(path.sep).join('/'), hasSidecar: names.size > 0 };
      },
      ...options,
    });
    live.add(importer);
    await importer.activate(workspace, () => true);
    return importer;
  }

  async function close(importer) {
    await importer.close();
    live.delete(importer);
  }

  return { source, workspace, dest, dbPath, entries, open, close, detect: value => { detected = value; } };
}

async function until(predicate) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const result = await predicate();
    if (result) return result;
    await delay(10);
  }
  assert.fail('Timed out waiting for VRChat import');
}

async function savePhoto(dir, rel, data = 'camera-png') {
  const file = path.join(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return file;
}

async function configure(importer, workspace, frequency = 'manual') {
  const { candidate } = await importer.offer(workspace, undefined, true);
  assert.ok(candidate);
  await importer.configure(workspace, { token: candidate.token, enabled: true, frequency });
}

async function sync(importer, workspace) {
  assert.ok(importer.sync(workspace).progress);
  return until(() => !importer.state().progress && importer.state().last);
}

test('same-name same-size different bytes are copied under an incremented name', async t => {
  const { source, workspace, dest, open } = await fixture(t);
  await savePhoto(source, 'camera.png', 'abcd');
  await savePhoto(dest, 'camera.png', 'abce');
  const importer = await open();
  await configure(importer, workspace);
  const result = await sync(importer, workspace);
  assert.deepEqual([result.added, result.skipped, result.failed], [1, 0, 0]);
  assert.equal(await readFile(path.join(dest, 'camera.png'), 'utf8'), 'abce');
  assert.equal(await readFile(path.join(dest, 'camera (1).png'), 'utf8'), 'abcd');
});

test('looks up a completed transfer with original path casing and waits for the current sync', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { source, workspace, dest, open } = await fixture(t, {
    describeEntry: async file => { await gate; return { rel: path.basename(file) }; },
  });
  const file = await savePhoto(source, 'MiXeD/Camera.png', 'original camera bytes');
  await savePhoto(dest, 'MiXeD/Camera.png', 'another photo');
  const importer = await open();
  await configure(importer, workspace);
  await importer.whenIdle(workspace);
  assert.equal(await importer.resolveImported(workspace, file), null);
  let idle = false;
  try {
    assert.ok(importer.sync(workspace).progress);
    const completion = importer.whenIdle(workspace).then(() => { idle = true; });
    await delay(25);
    assert.equal(idle, false);
    release();
    await completion;
    assert.equal(idle, true);
    assert.equal(await importer.resolveImported(workspace, file), 'VRC_Photos/MiXeD/Camera (1).png');
    assert.equal(await importer.resolveImported(workspace, path.join(dest, 'MiXeD/Camera.png')), null);
  } finally {
    release();
  }
});

test('confirmed copies preserve paths, avoid overwrites, and honor target deletions after restart', async t => {
  const { source, workspace, dest, entries, open, close } = await fixture(t);
  const photo = await savePhoto(source, '2026-11/camera.png');
  await savePhoto(source, '2026-10/camera.png');
  await savePhoto(source, '2026-11/camera (1).png');
  await savePhoto(source, '2026-11/ignored.txt');
  await savePhoto(dest, '2026-11/camera.png', 'different size');
  await savePhoto(dest, '2026-10/camera.png');

  let importer = await open();
  assert.equal((await importer.offer(workspace, workspace, false)).error, 'overlap');
  const { candidate } = await importer.offer(workspace, undefined, true);
  assert.equal(importer.sync(workspace).progress, null);
  await assert.rejects(importer.configure(workspace, { token: 'wrong', enabled: true, frequency: 'manual' }));
  await importer.configure(workspace, { token: candidate.token, enabled: true, frequency: 'manual' });
  assert.equal(importer.state().progress, null);
  const first = await sync(importer, workspace);
  assert.deepEqual([first.added, first.skipped, first.failed], [2, 1, 0]);
  assert.equal(await readFile(path.join(dest, '2026-11/camera.png'), 'utf8'), 'different size');
  assert.equal(await readFile(path.join(dest, '2026-11/camera (2).png'), 'utf8'), 'camera-png');
  assert.equal(entries.flatMap(batch => batch.batch).length, 2);

  await unlink(path.join(dest, '2026-11/camera (2).png'));
  await unlink(path.join(source, '2026-10/camera.png'));
  // Same length and name is intentionally equal even when the bytes change.
  await writeFile(photo, 'camera-jpg');
  await close(importer);
  importer = await open();
  const next = await sync(importer, workspace);
  assert.deepEqual([next.added, next.skipped, next.failed], [0, 2, 0]);
  assert.equal(await readFile(path.join(dest, '2026-10/camera.png'), 'utf8'), 'camera-png');
  await assert.rejects(stat(path.join(dest, '2026-11/camera (2).png')), { code: 'ENOENT' });
  await writeFile(photo, 'different version');
  assert.equal((await sync(importer, workspace)).added, 1);
});

test('detecting a different source requires confirmation; startup runs only once per launch', async t => {
  const { source, workspace, dest, open, close, detect } = await fixture(t);
  let importer = await open();
  await savePhoto(source, 'start.png');
  await configure(importer, workspace, 'startup');
  assert.equal(importer.state().progress, null);
  await close(importer);
  importer = await open();
  await until(() => !importer.state().progress && importer.state().last?.added === 1);
  await savePhoto(source, 'later.png');
  importer.detach();
  await importer.activate(workspace, () => true);
  assert.equal(importer.state().progress, null);
  await assert.rejects(stat(path.join(dest, 'later.png')), { code: 'ENOENT' });

  const otherSource = path.join(path.dirname(source), 'new-album');
  await savePhoto(otherSource, 'new.png');
  detect(otherSource);
  assert.equal((await sync(importer, workspace)).error, 'sourceChanged');
  await assert.rejects(stat(path.join(dest, 'new.png')), { code: 'ENOENT' });
  await configure(importer, workspace);
  assert.equal((await sync(importer, workspace)).added, 1);
  assert.equal(await readFile(path.join(dest, 'new.png'), 'utf8'), 'camera-png');
});

test('intervals detect additions and detach stops the old workspace', async t => {
  const { source, workspace, dest, open } = await fixture(t, { intervals: new Map([['1', 60]]) });
  const importer = await open();
  await configure(importer, workspace, '1');
  await until(() => importer.state().last);
  await savePhoto(source, 'interval.png');
  await until(() => stat(path.join(dest, 'interval.png')).catch(() => false));
  importer.detach();
  await savePhoto(source, 'after-switch.png');
  await delay(130);
  await assert.rejects(stat(path.join(dest, 'after-switch.png')), { code: 'ENOENT' });
});

test('a partially completed publication is reconciled without producing a duplicate', async t => {
  const { source, workspace, dest, dbPath, open, close } = await fixture(t);
  const initial = await open();
  await configure(initial, workspace);
  await close(initial);
  await savePhoto(source, '2026-11/camera.png', 'data');
  await savePhoto(dest, '2026-11/camera.png', 'original conflict');
  await savePhoto(dest, '2026-11/camera (1).png', 'data');
  await savePhoto(dest, '2026-11/.vrcpa-vrc-test.part', 'data');
  const db = new DatabaseSync(dbPath);
  const profile = db.prepare('SELECT workspace, source FROM profiles').get();
  const sourceKey = process.platform === 'win32' ? profile.source.toLowerCase() : profile.source;
  db.prepare('INSERT INTO transfers VALUES (?, ?, ?, ?, ?, ?, ?, 0)').run(
    profile.workspace, sourceKey, '2026-11/camera.png', 4, 'camera (1).png', '2026-11/camera (1).png', '.vrcpa-vrc-test.part',
  );
  db.close();
  const restarted = await open();
  const report = await sync(restarted, workspace);
  assert.equal(report.failed, 0);
  assert.deepEqual((await readdir(path.join(dest, '2026-11'))).sort(), ['camera (1).png', 'camera.png']);
});
