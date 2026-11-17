const fs = require('node:fs/promises');
const path = require('node:path');

/** Bounded I/O and small IPC batches keep the library usable during a large scan. */
async function scanPhotos({ root, readEntry, isPhoto, excludedRootDirs = [], signal, onProgress, concurrency = 4, limit = 10000 }) {
  let loaded = 0, discovered = 0, skipped = 0, limited = false, discoveryDone = false;
  let batch = [], batchBytes = 0, sentFirst = false;
  let lastSnapshot = '';
  const pending = new Set();
  const snapshot = () => ({ loaded, discovered, skipped, limited, discoveryDone });
  const publish = () => {
    if (signal?.aborted) return;
    const nextSnapshot = JSON.stringify(snapshot());
    if (!batch.length && nextSnapshot === lastSnapshot) return;
    lastSnapshot = nextSnapshot;
    const entries = batch;
    batch = []; batchBytes = 0;
    onProgress?.({ ...snapshot(), entries });
  };
  async function* walk(dir, depth) {
    if (signal?.aborted || depth > 6 || limited) return;
    let items;
    try { items = await fs.readdir(dir, { withFileTypes: true }); }
    catch (error) {
      if (depth === 0) throw error;
      skipped++;
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    for (const item of items) {
      if (signal?.aborted || limited) return;
      if (item.name.startsWith('.')) continue;
      const abs = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (depth === 0 && excludedRootDirs.includes(item.name)) continue;
        yield* walk(abs, depth + 1);
      } else if (item.isFile() && isPhoto(item.name)) {
        if (discovered >= limit) { limited = true; return; }
        discovered++;
        yield abs;
      }
    }
  }
  const timer = setInterval(publish, 120);
  try {
    for await (const abs of walk(root, 0)) {
      if (signal?.aborted) break;
      const task = (async () => {
        try {
          const entry = await readEntry(abs, root, signal);
          if (signal?.aborted) return;
          batch.push(entry); loaded++;
          // Sidecars can contain embedded artwork: bound bytes as well as item count.
          batchBytes += Buffer.byteLength(JSON.stringify(entry));
          if (!sentFirst || batch.length >= 32 || batchBytes >= 1024 * 1024) {
            sentFirst = true;
            publish();
          }
        } catch (error) {
          if (!signal?.aborted) skipped++;
        }
      })();
      pending.add(task);
      task.finally(() => pending.delete(task));
      if (pending.size >= concurrency) await Promise.race(pending);
    }
    discoveryDone = true;
    await Promise.all(pending);
    publish();
    return { ...snapshot(), cancelled: !!signal?.aborted };
  } finally {
    clearInterval(timer);
    // No work or progress events may outlive the scan's response.
    await Promise.allSettled(pending);
  }
}

module.exports = { scanPhotos };
