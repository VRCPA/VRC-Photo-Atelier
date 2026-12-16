const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

/** Bump when the thumbnail bytes or dimensions change, then delete older trees. */
const CACHE_VERSION = process.platform === 'darwin' ? 'v2' : 'v1';
const DISK_CACHE_LIMIT_BYTES = 1024 * 1024 * 1024;
const MIN_JPEG_BYTES = 100;
const SWEEP_BATCH = 200;
const SWEEP_DELAY_MS = 30_000;

function cacheKey(abs, fileSize, mtimeMs, thumbSize) {
  return crypto.createHash('sha1')
    .update(`${String(abs).toLowerCase()}|${fileSize}|${mtimeMs}|${thumbSize}`)
    .digest('hex');
}

function cacheFilePath(directory, abs, fileSize, mtimeMs, thumbSize) {
  const hash = cacheKey(abs, fileSize, mtimeMs, thumbSize);
  return path.join(directory, hash.slice(0, 2), `${hash}.jpg`);
}

function isJpeg(data) {
  return !!data && data.length >= MIN_JPEG_BYTES && data[0] === 0xff && data[1] === 0xd8;
}

function defaultDirectory(version) {
  const { app } = require('electron');
  return path.join(app.getPath('userData'), 'thumb-cache', version);
}

function contains(root, source) {
  const rel = path.relative(root.toLowerCase(), source.toLowerCase());
  return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function createThumbDiskCache(options = {}) {
  const version = options.version || CACHE_VERSION;
  const directory = options.directory || defaultDirectory(version);
  const limitBytes = options.limitBytes ?? DISK_CACHE_LIMIT_BYTES;
  const writing = new Map();
  const tracking = new Map();
  let sourceIndex, disposed = false;
  let writes = 0;
  const timer = setTimeout(() => {
    void sweep().catch(error => console.warn('[thumb-cache] sweep failed', error));
  }, options.sweepDelayMs ?? SWEEP_DELAY_MS);
  timer.unref?.();

  const ready = purgeOldVersions(directory);

  function sources() {
    if (!sourceIndex) sourceIndex = fs.mkdir(directory, { recursive: true }).then(() => {
      const db = new DatabaseSync(path.join(directory, 'sources.sqlite'));
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; CREATE TABLE IF NOT EXISTS sources (key TEXT PRIMARY KEY, source TEXT NOT NULL, real TEXT NOT NULL)');
      return {
        db, lookup: db.prepare('SELECT source, real FROM sources WHERE key = ?'),
        add: db.prepare('INSERT OR IGNORE INTO sources (key, source, real) VALUES (?, ?, ?)'),
        remove: db.prepare('DELETE FROM sources WHERE key = ?'),
      };
    }).catch(error => { sourceIndex = undefined; throw error; });
    return sourceIndex;
  }

  function remember(hash, abs) {
    if (disposed) return Promise.resolve();
    if (tracking.has(hash)) return tracking.get(hash);
    const task = (async () => {
      const index = await sources();
      if (index.lookup.get(hash)) return;
      const real = await fs.realpath(abs).catch(() => null);
      if (real) index.add.run(hash, path.resolve(abs), real);
    })().catch(error => console.warn('[thumb-cache] source index failed', error))
      .finally(() => tracking.delete(hash));
    tracking.set(hash, task);
    return task;
  }

  async function read(abs, fileSize, mtimeMs, thumbSize) {
    const file = cacheFilePath(directory, abs, fileSize, mtimeMs, thumbSize);
    let data;
    try {
      data = await fs.readFile(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      console.warn('[thumb-cache] read failed', error);
      return null;
    }
    if (!isJpeg(data)) {
      await fs.unlink(file).catch(() => {});
      return null;
    }
    void remember(path.basename(file, '.jpg'), abs);
    return data;
  }

  function put(abs, fileSize, mtimeMs, thumbSize, data) {
    if (!isJpeg(data)) return Promise.resolve();
    const hash = cacheKey(abs, fileSize, mtimeMs, thumbSize);
    const pending = writing.get(hash);
    if (pending) return pending;
    const task = writeOnce(cacheFilePath(directory, abs, fileSize, mtimeMs, thumbSize), data)
      .then(valid => { if (valid) return remember(hash, abs); })
      .finally(() => { if (writing.get(hash) === task) writing.delete(hash); });
    writing.set(hash, task);
    return task;
  }

  async function writeOnce(file, data) {
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const stat = await handle.stat();
      const head = Buffer.alloc(2);
      await handle.read(head, 0, 2, 0);
      await handle.close();
      handle = null;
      if (stat.size >= MIN_JPEG_BYTES && head[0] === 0xff && head[1] === 0xd8) return true;
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      if (error.code !== 'ENOENT') console.warn('[thumb-cache] stat failed', error);
    }
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(tmp, data);
      try {
        await fs.rename(tmp, file);
      } catch (error) {
        if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error;
        await fs.unlink(file).catch(() => {});
        await fs.rename(tmp, file);
      }
      writes += 1;
      return true;
    } catch (error) {
      await fs.unlink(tmp).catch(() => {});
      console.warn('[thumb-cache] write failed', error);
      return false;
    }
  }

  async function sweep() {
    const files = [];
    await collect(directory, files);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    if (total <= limitBytes) return { total, deleted: 0, limitBytes };
    const target = Math.floor(limitBytes * 0.8);
    files.sort((a, b) => a.time - b.time || (a.path < b.path ? -1 : 1));
    let deleted = 0;
    for (let index = 0; index < files.length && total > target; index += SWEEP_BATCH) {
      if (index > 0) await new Promise(resolve => setImmediate(resolve));
      for (const file of files.slice(index, index + SWEEP_BATCH)) {
        if (total <= target) break;
        try {
          await fs.unlink(file.path);
          await forget(file.path);
          total -= file.size;
          deleted += 1;
        } catch (error) {
          if (error.code === 'ENOENT') total -= file.size;
          else console.warn('[thumb-cache] sweep unlink failed', error);
        }
      }
    }
    return { total, deleted, limitBytes };
  }

  function idle() {
    return Promise.all([...writing.values(), ...tracking.values()]).then(() => {});
  }

  async function forget(file) {
    if (!sourceIndex) return;
    try { (await sourceIndex).remove.run(path.basename(file, '.jpg')); }
    catch (error) { console.warn('[thumb-cache] source index cleanup failed', error); }
  }

  async function inspect(workspace) {
    await ready;
    await idle();
    const realRoot = workspace ? await fs.realpath(workspace).catch(() => null) : null;
    const files = [];
    await collect(directory, files);
    const index = files.length ? await sources().catch(() => null) : null;
    for (const file of files) {
      const source = index?.lookup.get(path.basename(file.path, '.jpg'));
      file.group = !source ? 'unknown' : workspace && (contains(workspace, source.source)
        || (realRoot && contains(realRoot, source.real))) ? 'current' : 'outside';
    }
    return { files, canClear: !!realRoot };
  }

  async function storageUsage(workspace) {
    const { files, canClear } = await inspect(workspace);
    const usage = { canClear, current: { count: 0, bytes: 0 }, outside: { count: 0, bytes: 0 }, unknown: { count: 0, bytes: 0 } };
    for (const file of files) {
      usage[file.group].count++;
      usage[file.group].bytes += file.size;
    }
    return usage;
  }

  async function clearOutside(workspace) {
    const { files, canClear } = await inspect(workspace);
    if (!canClear) throw new Error('Workspace unavailable');
    const result = { count: 0, bytes: 0, failed: 0 };
    for (const file of files) {
      if (file.group !== 'outside') continue;
      try {
        await fs.unlink(file.path);
        await forget(file.path);
        result.count++;
        result.bytes += file.size;
      } catch (error) {
        if (error.code !== 'ENOENT') result.failed++;
      }
    }
    return result;
  }

  return {
    directory,
    read,
    put,
    sweep,
    idle,
    storageUsage,
    clearOutside,
    ready,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      void idle().then(async () => (await sourceIndex)?.db.close()).catch(() => {});
    },
    stats: () => ({ writes }),
    fileFor: (abs, fileSize, mtimeMs, thumbSize) => cacheFilePath(directory, abs, fileSize, mtimeMs, thumbSize),
  };
}

async function purgeOldVersions(directory) {
  const current = path.basename(directory);
  if (!/^v\d+$/.test(current)) return;
  const parent = path.dirname(directory);
  let entries;
  try {
    entries = await fs.readdir(parent, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[thumb-cache] version scan failed', error);
    return;
  }
  await Promise.all(entries.map(async entry => {
    if (!entry.isDirectory() || entry.name === current || !/^v\d+$/.test(entry.name)) return;
    await fs.rm(path.join(parent, entry.name), { recursive: true, force: true });
  }));
}

async function collect(dir, out) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(full, out);
    else if (entry.isFile() && entry.name.endsWith('.jpg')) {
      const stat = await fs.lstat(full).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (!stat?.isFile()) continue;
      const time = Number.isFinite(stat.atimeMs) && stat.atimeMs > 0 ? stat.atimeMs : stat.mtimeMs;
      out.push({ path: full, size: stat.size, time });
    }
  }
}

module.exports = {
  CACHE_VERSION,
  DISK_CACHE_LIMIT_BYTES,
  SWEEP_BATCH,
  cacheFilePath,
  createThumbDiskCache,
};
