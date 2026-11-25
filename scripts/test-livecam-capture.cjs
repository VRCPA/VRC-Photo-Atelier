'use strict';

require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createCapture } = require('../electron/livecam/capture.cjs');
const { createShotSequencer, mergeLiveGrade } = require('../src/livecam/capture.ts');
const { createDefaultParams, sanitizeParams } = require('../src/constants/defaults.ts');

async function fixture(t, deps = {}) {
  await fs.mkdir('tmp', { recursive: true });
  const root = await fs.mkdtemp(path.resolve('tmp/livecam-capture-'));
  const album = path.join(root, 'album');
  const workspace = path.join(root, 'work');
  const imported = [];
  const previousAlbum = process.env.VRCPA_LIVECAM_ALBUM;
  process.env.VRCPA_LIVECAM_ALBUM = album;
  await fs.mkdir(album);
  await fs.mkdir(workspace);
  const camera = createCapture({
    getWorkspace: () => workspace,
    isPhoto: (name) => name.endsWith('.png'),
    sendCapture: async () => ({ ok: true }),
    importPaths: async ([file], target) => {
      assert.equal(target, workspace);
      imported.push(file);
      return [{ rel: path.basename(file) }];
    },
    ...deps,
  });
  t.after(async () => {
    camera.dispose();
    if (previousAlbum === undefined) delete process.env.VRCPA_LIVECAM_ALBUM;
    else process.env.VRCPA_LIVECAM_ALBUM = previousAlbum;
    await fs.rm(root, { recursive: true, force: true });
  });
  const tracked = async () => {
    const shot = await camera.capture({ track: true });
    assert.ok(shot.ok && shot.shotId);
    return shot.shotId;
  };
  return { camera, album, workspace, tracked, imported };
}

test('ignores old photos, waits for writing to finish, and takes the newest in a new month folder', async (t) => {
  const { camera, album, tracked, imported } = await fixture(t);
  await fs.writeFile(path.join(album, 'old.png'), 'old');
  const id = await tracked();
  const result = camera.awaitShot(id);
  const month = path.join(album, '2100-01');
  const first = path.join(month, 'first.png');
  const newest = path.join(month, 'newest.png');
  await delay(20);
  await fs.mkdir(month);
  await fs.writeFile(first, 'first');
  await delay(40);
  await fs.writeFile(newest, 'first part');
  await delay(120);
  await fs.appendFile(newest, ' second part');
  assert.deepEqual(imported, []);
  assert.equal((await result).rel, 'newest.png');
  assert.deepEqual(imported, [newest]);
  assert.equal(await camera.awaitShot(id), await result);
});

test('consecutive shots claim distinct files in shutter order', async (t) => {
  let shutterTime = 0;
  const { camera, album, tracked } = await fixture(t, { monotonicNow: () => shutterTime });
  const ids = [];
  for (let i = 0; i < 3; i++) {
    ids.push(await tracked());
    shutterTime += 1000;
  }
  const awaiting = ids.map((id) => camera.awaitShot(id));
  for (const i of [1, 2, 3]) {
    await fs.writeFile(path.join(album, `shot-${i}.png`), String(i));
    await delay(25);
  }
  assert.deepEqual((await Promise.all(awaiting)).map((result) => result.rel), ['shot-1.png', 'shot-2.png', 'shot-3.png']);
});

test('a shot abandoned before awaiting it cannot block a later tracked shot', async (t) => {
  let shutterTime = 0;
  const { camera, album, tracked } = await fixture(t, { monotonicNow: () => shutterTime });
  await tracked();
  shutterTime += 1000;
  const id = await tracked();
  await fs.writeFile(path.join(album, 'second.png'), 'second photo');
  assert.equal((await camera.awaitShot(id)).rel, 'second.png');
});

test('looks up a synchronized photo in the ledger and retries once', async (t) => {
  const calls = [];
  let profile;
  let resolved = false;
  const { camera, album, workspace, tracked, imported } = await fixture(t, {
    getVrcImport: () => ({
      state: () => profile,
      sync(root) { calls.push(['sync', root]); },
      async whenIdle(root) { calls.push(['idle', root]); },
      async resolveImported(root, file) {
        calls.push(['resolve', root, file]);
        if (resolved) return 'VRC_Photos/Month/Shot.png';
        resolved = true;
        return null;
      },
    }),
  });
  profile = { workspace, source: album, enabled: true };
  const id = await tracked();
  const file = path.join(album, 'Shot.png');
  await fs.writeFile(file, 'shot');
  assert.equal((await camera.awaitShot(id)).ok, true);
  assert.deepEqual(calls, [
    ['sync', workspace], ['idle', workspace], ['resolve', workspace, file],
    ['sync', workspace], ['idle', workspace], ['resolve', workspace, file],
  ]);
  assert.deepEqual(imported, [path.join(workspace, 'VRC_Photos/Month/Shot.png')]);
});

test('times out using the injected clock and cancels pending waits on disposal', async (t) => {
  let time = Date.now();
  const { camera, tracked } = await fixture(t, { now: () => time, monotonicNow: () => time });
  const id = await tracked();
  time += 20_001;
  assert.deepEqual(await camera.awaitShot(id), { ok: false, error: 'shotTimeout' });
  const pending = camera.awaitShot(await tracked());
  camera.dispose();
  assert.deepEqual(await pending, { ok: false, error: 'shotTimeout' });
});

test('an untracked shutter only sends OSC', async (t) => {
  let pulses = 0;
  const { camera } = await fixture(t, {
    getWorkspace() { assert.fail('untracked shot should not access the workspace'); },
    getVrcImport() { assert.fail('untracked shot should not look up the album'); },
    monotonicNow: () => 0,
    async sendCapture() { pulses++; return { ok: true }; },
  });
  assert.deepEqual(await camera.capture({ track: false }), { ok: true, cooldownMs: 1000 });
  assert.equal(pulses, 1);
});

test('drops overlapping requests and enforces the same one-second cooldown for both shutter modes', async (t) => {
  let time = 0;
  let pulses = 0;
  let albumReads = 0;
  let releasePulse;
  const firstPulse = new Promise((resolve) => { releasePulse = resolve; });
  const { camera } = await fixture(t, {
    monotonicNow: () => time,
    getVrcImport() { albumReads++; return null; },
    async sendCapture() {
      pulses++;
      if (pulses === 1) await firstPulse;
      return { ok: true };
    },
  });
  const first = camera.capture({ track: false });
  assert.deepEqual(await camera.capture({ track: true }), { ok: false, error: 'captureCooldown', cooldownMs: 0 });
  time = 100;
  releasePulse();
  assert.deepEqual(await first, { ok: true, cooldownMs: 900 });
  time = 999;
  assert.deepEqual(await camera.capture({ track: true }), { ok: false, error: 'captureCooldown', cooldownMs: 1 });
  assert.equal(pulses, 1);
  assert.equal(albumReads, 0);
  time = 1000;
  assert.ok((await camera.capture({ track: true })).shotId);
  assert.deepEqual(await camera.capture({ track: false }), { ok: false, error: 'captureCooldown', cooldownMs: 1000 });
  assert.equal(pulses, 2);
  assert.equal(albumReads, 1);
});

test('live grading keeps the photo crop, masks and overlays and restores the defaults of locked controls', () => {
  const photo = createDefaultParams();
  const live = createDefaultParams();
  photo.crop.rotateDeg = 18;
  live.exposure = 1.3;
  live.bgBlur = 80;
  live.crop.rotateDeg = -15;
  const actual = mergeLiveGrade(photo, live);
  const expected = sanitizeParams(photo);
  assert.equal(actual.exposure, 1.3);
  assert.equal(actual.bgBlur, expected.bgBlur);
  for (const field of ['crop', 'masks', 'overlays']) assert.deepEqual(actual[field], expected[field]);
  const sequencer = createShotSequencer();
  const first = sequencer.begin();
  const second = sequencer.begin();
  assert.equal(sequencer.isLatest(first), false);
  assert.equal(sequencer.isLatest(second), true);
});
