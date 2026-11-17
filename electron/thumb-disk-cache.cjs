const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

/** Bump when the thumbnail bytes or dimensions change, then delete older trees. */
const CACHE_VERSION = 'v1';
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

function createThumbDiskCache(options = {}) {
  const version = options.version || CACHE_VERSION;
  const directory = options.directory || defaultDirectory(version);
  const limitBytes = options.limitBytes ?? DISK_CACHE_LIMIT_BYTES;
  const writing = new Map();
  let writes = 0;
  const timer = setTimeout(() => {
    void sweep().catch(error => console.warn('[thumb-cache] sweep failed', error));
  }, options.sweepDelayMs ?? SWEEP_DELAY_MS);
  timer.unref?.();

  const ready = purgeOldVersions(directory);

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
    return data;
  }

  function put(abs, fileSize, mtimeMs, thumbSize, data) {
    if (!isJpeg(data)) return Promise.resolve();
    const hash = cacheKey(abs, fileSize, mtimeMs, thumbSize);
    const pending = writing.get(hash);
    if (pending) return pending;
    const task = writeOnce(cacheFilePath(directory, abs, fileSize, mtimeMs, thumbSize), data)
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
      if (stat.size >= MIN_JPEG_BYTES && head[0] === 0xff && head[1] === 0xd8) return;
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
    } catch (error) {
      await fs.unlink(tmp).catch(() => {});
      console.warn('[thumb-cache] write failed', error);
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
    return Promise.all([...writing.values()]).then(() => {});
  }

  return {
    directory,
    read,
    put,
    sweep,
    idle,
    ready,
    dispose() { clearTimeout(timer); },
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
      const stat = await fs.stat(full);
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
