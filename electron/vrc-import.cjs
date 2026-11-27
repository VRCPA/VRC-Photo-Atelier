const { randomUUID } = require('node:crypto');
const { constants, createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pipeline } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { sidecarExt: SIDECAR_EXT } = require('./brand.json');

const { filesEqual } = require('./file-compare.cjs');

const TARGET = 'VRC_Photos';
const INTERVALS = new Map([['1', 60_000], ['5', 300_000], ['10', 600_000]]);
const key = value => process.platform === 'win32' ? value.toLowerCase() : value;
const samePath = (a, b) => key(a) === key(b);
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');

function contains(root, file) {
  const rel = path.relative(key(root), key(file));
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

function problem(code) {
  return Object.assign(new Error(code), { importCode: code });
}

async function lstat(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function realDirectory(dir) {
  const real = await fs.realpath(dir);
  if (!(await fs.stat(real)).isDirectory()) throw problem('sourceUnavailable');
  return real;
}

async function guessAlbum(home, pictures) {
  if (process.platform === 'win32') {
    const config = path.join(home, 'AppData', 'LocalLow', 'VRChat', 'VRChat', 'config.json');
    try {
      const json = JSON.parse((await fs.readFile(config, 'utf8')).replace(/^\uFEFF/, ''));
      const custom = json?.picture_output_folder;
      if (typeof custom === 'string' && path.isAbsolute(custom)) return path.resolve(custom);
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }
  return path.join(pictures, 'VRChat');
}

async function validateSource(root, candidate) {
  let source;
  try {
    source = await realDirectory(candidate);
    await fs.access(source, constants.R_OK);
  } catch {
    throw problem('sourceUnavailable');
  }
  if (contains(source, root) || contains(root, source)) throw problem('overlap');
  return source;
}

// Build each component separately. A junction or symlink inside the workspace
// must never redirect a copy, a temporary file, or its cleanup.
async function targetDirectory(root, albumRel, create) {
  const currentRoot = await realDirectory(root).catch(() => null);
  if (!currentRoot || !samePath(currentRoot, root)) throw problem('targetUnavailable');
  let dir = root;
  for (const name of [TARGET, ...albumRel.split('/').slice(0, -1)]) {
    dir = path.join(dir, name);
    if (create) {
      await fs.mkdir(dir).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
    const stat = await lstat(dir);
    if (!stat && !create) return null;
    if (!stat?.isDirectory()) throw problem('targetUnavailable');
    const real = await fs.realpath(dir);
    if (!samePath(real, dir)) throw problem('targetUnavailable');
    dir = real;
  }
  return dir;
}

async function* albumFiles(dir, isPhoto, signal, onError) {
  signal.throwIfAborted();
  const handle = await fs.opendir(dir);
  for await (const item of handle) {
    signal.throwIfAborted();
    if (item.name.startsWith('.')) continue;
    const file = path.join(dir, item.name);
    if (item.isFile() && isPhoto(item.name)) yield file;
    if (item.isDirectory()) {
      try {
        if (samePath(await fs.realpath(file), file)) yield* albumFiles(file, isPhoto, signal, onError);
      } catch (error) {
        if (signal.aborted) throw error;
        onError(error);
      }
    }
  }
}

async function chooseDestination(dir, original, size, reserved, srcFile, signal) {
  const ext = path.extname(original);
  const stem = path.basename(original, ext);
  for (let index = 0; ; index++) {
    const name = index ? `${stem} (${index})${ext}` : original;
    const dest = path.join(dir, name);
    if (reserved(dest)) continue;
    const stat = await lstat(dest);
    if (stat?.isFile() && stat.size === size && await filesEqual(srcFile, dest, signal)) return { dest, exists: true };
    if (!stat && !(await lstat(dest + SIDECAR_EXT))) return { dest, exists: false };
  }
}

function createVrcImport({ dbPath, detectSource, isPhoto, describeEntry, onEntries, onStatus, targetReserved,
  stableMs = 750, intervals = INTERVALS }) {
  let db;
  let sql;
  let current = null;
  let tail = Promise.resolve();
  let closed = false;
  const opened = new Set();

  function database() {
    if (sql) return sql;
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS profiles (
        workspace TEXT PRIMARY KEY, source TEXT NOT NULL, detected INTEGER NOT NULL,
        enabled INTEGER NOT NULL, frequency TEXT NOT NULL, report TEXT
      );
      CREATE TABLE IF NOT EXISTS transfers (
        workspace TEXT NOT NULL, source TEXT NOT NULL, rel TEXT NOT NULL, size INTEGER NOT NULL,
        dest TEXT NOT NULL, dest_key TEXT NOT NULL, temp TEXT, done INTEGER NOT NULL,
        PRIMARY KEY (workspace, source, rel, size)
      );
      CREATE INDEX IF NOT EXISTS pending_transfers
        ON transfers (workspace, source) WHERE done = 0;
      CREATE INDEX IF NOT EXISTS transfer_destination ON transfers (workspace, source, dest_key);
    `);
    sql = {
      profile: db.prepare('SELECT * FROM profiles WHERE workspace = ?'),
      saveProfile: db.prepare(`INSERT INTO profiles (workspace, source, detected, enabled, frequency)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace) DO UPDATE SET source=excluded.source,
        detected=excluded.detected, enabled=excluded.enabled, frequency=excluded.frequency,
        report=CASE WHEN ? = 0 THEN profiles.report ELSE NULL END`),
      report: db.prepare('UPDATE profiles SET report = ? WHERE workspace = ? AND source = ?'),
      handled: db.prepare('SELECT 1 FROM transfers WHERE workspace = ? AND source = ? AND rel = ? AND size = ? AND done = 1'),
      imported: db.prepare('SELECT dest FROM transfers WHERE workspace = ? AND source = ? AND rel = ? AND size = ? AND done = 1'),
      saveTransfer: db.prepare('INSERT OR REPLACE INTO transfers VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
      pending: db.prepare('SELECT rel, size, dest, dest_key, temp FROM transfers WHERE workspace = ? AND source = ? AND done = 0'),
      reserved: db.prepare('SELECT 1 FROM transfers WHERE workspace = ? AND source = ? AND dest_key = ? AND rel != ? AND done = 1 LIMIT 1'),
      clearPending: db.prepare('DELETE FROM transfers WHERE workspace = ? AND source = ? AND rel = ? AND size = ? AND done = 0'),
    };
    return sql;
  }

  function state(session = current) {
    const profile = session?.profile;
    return {
      workspace: session?.workspace ?? null,
      source: profile?.source ?? null,
      enabled: profile?.enabled === 1,
      frequency: profile?.frequency ?? 'manual',
      progress: session?.job?.progress ?? null,
      last: session?.report ?? null,
    };
  }

  function notify(session) {
    if (session === current) onStatus(state(session));
  }

  function required(workspace) {
    if (!current || workspace !== current.workspace || closed) throw problem('workspaceUnavailable');
    return current;
  }

  function stop(session) {
    if (!session) return;
    clearInterval(session.timer);
    session.timer = null;
    session.job?.controller.abort();
    session.job = null;
  }

  function schedule(session, startup = false) {
    clearInterval(session.timer);
    const profile = session.profile;
    if (!profile?.enabled) return;
    const interval = intervals.get(profile.frequency);
    if (interval) {
      session.timer = setInterval(() => launch(session), interval);
      session.timer.unref();
      launch(session);
    } else if (startup && profile.frequency === 'startup') {
      launch(session);
    }
  }

  async function run(session, job, profile) {
    const { root, workspace, id } = session;
    const { source } = profile;
    const { signal } = job.controller;
    const progress = job.progress;
    const entries = [];
    const sourceId = key(source);
    const statements = database();
    const queued = [];
    let lastNotify = 0;
    let fatal = null;
    const flush = (force = false) => {
      if (session !== current) return;
      if (!force && entries.length < 32 && Date.now() - lastNotify < 200) return;
      if (entries.length) onEntries(workspace, entries.splice(0));
      lastNotify = Date.now();
      if (!signal.aborted) notify(session);
    };
    const describe = async dest => {
      const names = new Set();
      const sidecar = path.basename(dest) + SIDECAR_EXT;
      if (await lstat(path.join(path.dirname(dest), sidecar))) names.add(sidecar);
      entries.push(await describeEntry(dest, root, names));
    };
    const failed = error => {
      progress.failed++;
      progress.error = error.importCode ?? 'io';
      flush();
    };
    try {
      const actualRoot = await realDirectory(workspace).catch(() => null);
      if (!actualRoot || !samePath(actualRoot, root) || targetReserved?.()) throw problem('targetUnavailable');
      const actual = await validateSource(root, source);
      if (!samePath(actual, source)) throw problem('sourceChanged');
      if (profile.detected) {
        const guess = await detectSource();
        const detected = await realDirectory(guess).catch(() => guess);
        if (!samePath(detected, source)) throw problem('sourceChanged');
      }
      signal.throwIfAborted();

      for (const pending of statements.pending.all(id, sourceId)) {
        signal.throwIfAborted();
        const transfer = [id, sourceId, pending.rel, pending.size];
        try {
          const dir = await targetDirectory(root, pending.rel, false);
          if (dir) {
            if (pending.temp) await fs.unlink(path.join(dir, pending.temp)).catch(error => {
              if (error.code !== 'ENOENT') throw error;
            });
            const dest = path.join(dir, pending.dest);
            const stat = await lstat(dest);
            if (stat?.isFile() && stat.size === pending.size) {
              statements.saveTransfer.run(...transfer, pending.dest, pending.dest_key, null, 1);
              progress.added++;
              await describe(dest);
              flush();
              continue;
            }
          }
          statements.clearPending.run(...transfer);
        } catch (error) {
          if (signal.aborted) throw error;
          failed(error);
        }
      }

      const sourceNames = new Set();
      for await (const file of albumFiles(source, isPhoto, signal, failed)) {
        const rel = relative(source, file);
        sourceNames.add(key(rel));
        try {
          const observed = Date.now();
          const stat = await lstat(file);
          if (!stat?.isFile() || !stat.size) {
            progress.deferred++;
            continue;
          }
          const transfer = [id, sourceId, key(rel), stat.size];
          if (statements.handled.get(...transfer)) {
            progress.skipped++;
          } else {
            queued.push({ file, rel, transfer, size: stat.size, observed });
          }
        } catch (error) {
          if (signal.aborted) throw error;
          failed(error);
        }
        flush();
      }

      for (const item of queued) {
        signal.throwIfAborted();
        const { file, rel, transfer, size, observed } = item;
        let temporary;
        try {
          const wait = stableMs - (Date.now() - observed);
          if (wait > 0) await delay(wait, undefined, { signal });
          const stat = await lstat(file);
          if (!stat?.isFile() || stat.size !== size || !samePath(await fs.realpath(file), file)) {
            progress.deferred++;
            continue;
          }
          const dir = await targetDirectory(root, rel, true);
          const { dest, exists } = await chooseDestination(dir, path.basename(file), size, candidate => {
            signal.throwIfAborted();
            const candidateRel = key(relative(path.join(root, TARGET), candidate));
            return candidateRel !== key(rel) && sourceNames.has(candidateRel)
              || statements.reserved.get(id, sourceId, candidateRel, key(rel));
          }, file, signal);
          const name = path.basename(dest);
          const destKey = key(relative(path.join(root, TARGET), dest));
          signal.throwIfAborted();
          if (exists) {
            statements.saveTransfer.run(...transfer, name, destKey, null, 1);
            progress.skipped++;
            continue;
          }
          const tempName = `.vrcpa-vrc-${randomUUID()}.part`;
          temporary = path.join(dir, tempName);
          statements.saveTransfer.run(...transfer, name, destKey, tempName, 0);
          await pipeline(createReadStream(file), createWriteStream(temporary, { flags: 'wx' }), { signal });
          const [after, staged] = await Promise.all([lstat(file), lstat(temporary)]);
          if (!after?.isFile() || after.size !== size || staged?.size !== size) {
            progress.deferred++;
            continue;
          }
          // Keep the capture file's filesystem dates for the gallery, never for comparison.
          await fs.utimes(temporary, stat.atime, stat.mtime);
          await targetDirectory(root, rel, false);
          signal.throwIfAborted();
          // Creating the final name via link is atomic and fails if it already exists.
          await fs.link(temporary, dest).catch(error => {
            if (['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) throw problem('unsupportedTarget');
            throw error;
          });
          // Leave the pending record intact if interrupted before cleanup.
          await fs.unlink(temporary);
          temporary = null;
          statements.saveTransfer.run(...transfer, name, destKey, null, 1);
          progress.added++;
          await describe(dest);
        } catch (error) {
          if (signal.aborted) throw error;
          if (error.importCode === 'unsupportedTarget') throw error;
          failed(error);
        } finally {
          if (temporary) await fs.unlink(temporary).catch(() => {});
          flush();
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        progress.failed++;
        fatal = error.importCode ?? 'io';
      }
    } finally {
      flush(true);
      if (!signal.aborted) {
        const report = { ...progress, error: fatal ?? progress.error, at: Date.now() };
        statements.report.run(JSON.stringify(report), id, source);
        session.report = report;
      }
    }
  }

  function launch(session) {
    if (session !== current || !session.profile?.enabled || session.job) return;
    const job = {
      controller: new AbortController(),
      progress: { added: 0, skipped: 0, deferred: 0, failed: 0, error: null },
    };
    session.job = job;
    const profile = session.profile;
    notify(session);
    tail = tail.then(async () => {
      if (!job.controller.signal.aborted) await run(session, job, profile);
    }).catch(error => {
      if (job.controller.signal.aborted) return;
      console.error('VRChat import failed', error);
      session.report = { ...job.progress, failed: job.progress.failed + 1, error: 'io', at: Date.now() };
    }).finally(() => {
      if (session.job === job) {
        session.job = null;
        notify(session);
      }
    });
    job.done = tail;
  }

  async function activate(workspace, isStillOpen) {
    if (current?.workspace === workspace || closed) return state();
    const root = await realDirectory(workspace);
    if (!isStillOpen() || closed || current?.workspace === workspace) return state();
    stop(current);
    const id = key(root);
    const profile = database().profile.get(id);
    const session = { workspace, root, id, profile, report: profile?.report ? JSON.parse(profile.report) : null };
    current = session;
    const startup = !opened.has(id);
    opened.add(id);
    schedule(session, startup);
    notify(session);
    return state();
  }

  async function offer(workspace, dir, detected) {
    const session = required(workspace);
    session.candidate = null;
    let offered;
    try {
      offered = dir ?? await detectSource();
      const source = await validateSource(session.root, offered);
      if (session !== current) throw problem('workspaceUnavailable');
      const candidate = { token: randomUUID(), path: source, detected };
      session.candidate = candidate;
      return { candidate };
    } catch (error) {
      return { error: error.importCode ?? 'sourceUnavailable', path: offered };
    }
  }

  async function configure(workspace, { token, frequency, enabled } = {}) {
    const session = required(workspace);
    if (!['manual', 'startup', ...intervals.keys()].includes(frequency) || typeof enabled !== 'boolean') throw problem('invalidSettings');
    const old = session.profile;
    let source = old?.source;
    let detected = old?.detected;
    if (token !== undefined) {
      const candidate = session.candidate;
      if (!candidate || candidate.token !== token) throw problem('sourceUnavailable');
      source = await validateSource(session.root, candidate.path);
      if (source !== candidate.path || session.candidate !== candidate) throw problem('sourceChanged');
      detected = Number(candidate.detected);
    }
    if (session !== current || !source) throw problem('workspaceUnavailable');
    const sourceError = ['sourceUnavailable', 'sourceChanged'].includes(session.report?.error);
    const resetReport = old?.source !== source || (token !== undefined && sourceError);
    database().saveProfile.run(session.id, source, detected, Number(enabled), frequency, Number(resetReport));
    session.profile = database().profile.get(session.id);
    if (resetReport) session.report = null;
    if (token !== undefined) session.candidate = null;
    if (old?.source !== source || old.detected !== detected) {
      stop(session);
    }
    if (!enabled) stop(session);
    else schedule(session);
    notify(session);
    return state(session);
  }

  return {
    state,
    activate,
    detach() { stop(current); current = null; },
    offer,
    configure,
    getSource(workspace, token) {
      const session = required(workspace);
      return token === undefined ? session.profile?.source : session.candidate?.token === token ? session.candidate.path : null;
    },
    sync(workspace) {
      const session = required(workspace);
      launch(session);
      return state(session);
    },
    whenIdle(workspace) {
      return (current?.workspace === workspace && current.job?.done) || Promise.resolve();
    },
    async resolveImported(workspace, sourceFile) {
      const session = current?.workspace === workspace ? current : null;
      const source = session?.profile?.source;
      if (!source || !contains(source, sourceFile) || samePath(source, sourceFile)) return null;
      const sourceRel = relative(source, sourceFile);
      const info = await lstat(sourceFile);
      if (!info?.isFile() || session !== current || session.profile?.source !== source) return null;
      const row = database().imported.get(session.id, key(source), key(sourceRel), info.size);
      if (!row) return null;
      const dir = await targetDirectory(session.root, sourceRel, false).catch(() => null);
      if (!dir || !(await lstat(path.join(dir, row.dest)))?.isFile()) return null;
      return relative(session.root, path.join(dir, row.dest));
    },
    resume() {
      if (current?.profile?.enabled && intervals.has(current.profile.frequency)) launch(current);
    },
    async close() {
      closed = true;
      stop(current);
      current = null;
      await tail;
      db?.close();
    },
  };
}

module.exports = { createVrcImport, guessAlbum, TARGET };
