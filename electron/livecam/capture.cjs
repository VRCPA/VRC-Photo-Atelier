'use strict';

const fs = require('node:fs');
const { promises: fsp } = fs;
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { guessAlbum } = require('../vrc-import.cjs');

const POLL_MS = 250;
const STABLE_MS = 750;
const COLLECT_MS = 300;
const TIMEOUT_MS = 20_000;
const MAX_SHOTS = 8;
const SHUTTER_INTERVAL_MS = 1000;

const failed = (error) => ({ ok: false, error });
const monthName = (time) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

async function list(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return [];
  }
}

/** 读 PNG 的 IHDR 宽高（只读前 24 字节）；不是 PNG 或读取失败时返回 null */
async function pngSize(file) {
  let handle;
  try {
    handle = await fsp.open(file, 'r');
    const buf = Buffer.alloc(24);
    const { bytesRead } = await handle.read(buf, 0, 24, 0);
    if (bytesRead < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function stat(file) {
  try {
    return await fsp.lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return null;
  }
}

function contains(root, file) {
  const rel = path.relative(root, file);
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

function createCapture({
  getWorkspace = () => null,
  getVrcImport = () => null,
  getPictures = () => path.join(os.homedir(), 'Pictures'),
  importPaths,
  isPhoto = () => false,
  sendCapture,
  now = Date.now,
  monotonicNow = () => performance.now(),
} = {}) {
  const shots = new Map();
  const claims = new Map();
  let captureBusy = false;
  let nextShutterAt = -Infinity;
  let generation = 0;
  let disposed = false;

  const cooldownMs = () => Math.max(0, Math.ceil(nextShutterAt - monotonicNow()));

  async function photoFiles(album, dirs, rootEntries) {
    const files = new Map();
    await Promise.all([...dirs].map(async (dir) => {
      const entries = dir ? await list(path.join(album, dir)) : rootEntries;
      await Promise.all(entries.filter((entry) => entry.isFile() && isPhoto(entry.name)).map(async (entry) => {
        const rel = path.join(dir, entry.name);
        const info = await stat(path.join(album, rel));
        if (info?.isFile()) files.set(rel, info);
      }));
    }));
    return files;
  }

  async function baseline(album) {
    const entries = await list(album);
    const month = monthName(now());
    const dirs = new Set(['']);
    const recent = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => ({
      name: entry.name, info: await stat(path.join(album, entry.name)),
    })));
    if (recent.some(({ name, info }) => name === month && info?.isDirectory())) dirs.add(month);
    for (const { name } of recent.filter(({ info }) => info?.isDirectory())
      .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs)) {
      if (dirs.size >= 3) break;
      dirs.add(name);
    }
    return { dirs, files: await photoFiles(album, dirs, entries), oldDirs: new Set(recent.map(({ name }) => name)) };
  }

  async function doCapture(track, workspace, requestGeneration) {
    let album = null;
    let base = null;
    if (track) {
      try {
        const profile = getVrcImport()?.state();
        album = process.env.VRCPA_LIVECAM_ALBUM ||
          (workspace && profile?.workspace === workspace && profile.enabled ? profile.source : null) ||
          await guessAlbum(os.homedir(), getPictures());
        if (album) base = await baseline(album);
      } catch (error) {
        base = { error: error.message };
      }
    }
    if (disposed || requestGeneration !== generation) return failed('busy');
    const t0 = now();
    const shutterAt = monotonicNow();
    const result = await sendCapture();
    if (!result.ok) return result;
    nextShutterAt = shutterAt + SHUTTER_INTERVAL_MS;
    const accepted = { ok: true, cooldownMs: cooldownMs() };
    if (!track) return accepted;
    if (disposed || requestGeneration !== generation) return failed('busy');
    const shotId = randomUUID();
    shots.set(shotId, { album, base, t0, workspace, controller: new AbortController() });
    while (shots.size > MAX_SHOTS) {
      const oldest = shots.keys().next().value;
      shots.get(oldest).controller.abort();
      shots.delete(oldest);
    }
    for (const [file, { expires }] of claims) {
      if (expires < t0) claims.delete(file);
    }
    return { ...accepted, shotId };
  }

  async function capture({ track }) {
    if (disposed) return failed('busy');
    const remaining = cooldownMs();
    if (captureBusy || remaining > 0) return { ...failed('captureCooldown'), cooldownMs: remaining };
    captureBusy = true;
    try {
      return await doCapture(track, track ? getWorkspace() : null, generation);
    } finally {
      captureBusy = false;
    }
  }

  async function scan(shot) {
    const { album, base, t0 } = shot;
    const entries = await list(album);
    const dirs = new Set(['']);
    await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      if (base.dirs.has(entry.name)) {
        dirs.add(entry.name);
        return;
      }
      if (base.oldDirs.has(entry.name)) return;
      const info = await stat(path.join(album, entry.name));
      if (info?.isDirectory() && info.birthtimeMs >= t0) dirs.add(entry.name);
    }));
    return photoFiles(album, dirs, entries);
  }

  async function importShot(shot, file) {
    const { workspace, controller: { signal } } = shot;
    const stillOpen = () => !signal.aborted && getWorkspace() === workspace;
    if (!workspace || !stillOpen()) return failed('noWorkspace');
    const vrcImport = getVrcImport();
    const profile = vrcImport?.state();
    let target = file;
    if (profile?.workspace === workspace && profile.enabled && profile.source && contains(profile.source, file)) {
      let rel = null;
      for (let attempt = 0; attempt < 2 && !rel; attempt++) {
        if (!stillOpen()) return failed('noWorkspace');
        vrcImport.sync(workspace);
        await vrcImport.whenIdle(workspace);
        if (!stillOpen()) return failed('noWorkspace');
        rel = await vrcImport.resolveImported(workspace, file);
      }
      if (!rel) return failed('importFailed');
      target = path.join(workspace, rel);
    }
    if (!stillOpen()) return failed('noWorkspace');
    const [entry] = await importPaths([target], workspace);
    if (!entry || !stillOpen()) return failed('importFailed');
    const size = await pngSize(target);
    return { ok: true, rel: entry.rel, entry, ...(size ? { size } : {}) };
  }

  async function findFile(shot) {
    const { album, base, t0, controller: { signal } } = shot;
    const observed = new Map();
    let firstStable = null;
    let wake;
    let timer;
    const notify = () => {
      if (!wake) return;
      clearTimeout(timer);
      const resume = wake;
      wake = null;
      resume();
    };
    const pause = (ms) => new Promise((resolve) => {
      wake = resolve;
      timer = setTimeout(notify, ms);
    });
    let watcher;
    try {
      watcher = fs.watch(album, { recursive: true, persistent: false }, notify);
      watcher.on('error', () => watcher.close());
    } catch {
      // Polling also covers systems without recursive watches.
    }
    signal.addEventListener('abort', notify, { once: true });
    try {
      while (!signal.aborted && getWorkspace() === shot.workspace && now() - t0 < TIMEOUT_MS) {
        const files = await scan(shot);
        if (signal.aborted || now() - t0 >= TIMEOUT_MS) break;
        const at = now();
        const stable = [];
        let pollIn = POLL_MS;
        for (const rel of observed.keys()) {
          if (!files.has(rel)) observed.delete(rel);
        }
        for (const [rel, info] of files) {
          const file = path.join(album, rel);
          const version = `${info.size}:${info.mtimeMs}`;
          if (info.size === 0 || base.files.get(rel)?.size === info.size || claims.get(file)?.version === version) {
            observed.delete(rel);
            continue;
          }
          const old = observed.get(rel);
          if (old?.size !== info.size) observed.set(rel, { size: info.size, since: at });
          else if (at - old.since >= STABLE_MS) stable.push({ file, version, mtime: info.mtimeMs });
          else pollIn = Math.min(pollIn, STABLE_MS - (at - old.since));
        }
        if (stable.length === 0) firstStable = null;
        else {
          firstStable ??= at;
          const awaiting = [...shots.values()].filter((candidate) =>
            candidate.result && candidate.workspace === shot.workspace && candidate.album === album &&
            !candidate.matched && !candidate.controller.signal.aborted &&
            at - candidate.t0 < TIMEOUT_MS);
          if (at - firstStable >= COLLECT_MS && awaiting[0] === shot) {
            // A burst claims files in order. An isolated shot keeps the newest candidate.
            stable.sort((a, b) => a.mtime - b.mtime || a.file.localeCompare(b.file));
            const selected = awaiting.length === 1 ? stable.at(-1) : stable[0];
            claims.set(selected.file, { version: selected.version, expires: at + TIMEOUT_MS });
            shot.matched = true;
            return selected.file;
          }
          const collectIn = COLLECT_MS - (at - firstStable);
          if (collectIn > 0) pollIn = Math.min(pollIn, collectIn);
        }
        await pause(pollIn);
      }
      return null;
    } finally {
      notify();
      signal.removeEventListener('abort', notify);
      watcher?.close();
    }
  }

  async function resolveShot(shot) {
    try {
      if (!shot.workspace || getWorkspace() !== shot.workspace) return failed('noWorkspace');
      if (!shot.base) return failed('shotTimeout');
      if (shot.base.error) return { ...failed('importFailed'), detail: shot.base.error };
      const file = await findFile(shot);
      return file ? await importShot(shot, file) : failed('shotTimeout');
    } catch (error) {
      return { ...failed('importFailed'), detail: error.message };
    } finally {
      shot.matched = true;
    }
  }

  function awaitShot(shotId) {
    const shot = shots.get(shotId);
    if (!shot) return Promise.resolve(failed('shotTimeout'));
    return shot.result ??= resolveShot(shot);
  }

  function cancelPending() {
    generation++;
    for (const shot of shots.values()) shot.controller.abort();
    shots.clear();
    claims.clear();
  }

  return {
    capture,
    awaitShot,
    cancelPending,
    dispose() {
      disposed = true;
      cancelPending();
    },
  };
}

module.exports = { pngSize, createCapture };
