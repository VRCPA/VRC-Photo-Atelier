// One-shot measurement for todo-16: cached current-screen thumbnails from the 10k library.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.setPath('userData', path.resolve('tmp/thumb-disk-bench-' + process.pid));
app.on('window-all-closed', () => {});
const { createThumbnailService } = require('../electron/thumbnails.cjs');
function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(file) : /\.png$/i.test(file) ? [file] : [];
  });
}
app.whenReady().then(async () => {
  const warm = createThumbnailService();
  const timeout = setTimeout(() => app.exit(1), 180000);
  try {
    const files = filesIn(process.argv[2] || 'tmp/test-library')
      .filter(file => fs.statSync(file).size < 200 * 1024)
      .slice(0, 24);
    if (files.length < 8) throw new Error('not enough small photos');
    await Promise.all(files.map(file => warm.get(file, 360)));
    await warm.flushDisk();
    const decoded = warm.getStats().decodeCount;
    warm.dispose();
    const again = createThumbnailService();
    const started = performance.now();
    const results = await Promise.all(files.map(file => {
      const stat = fs.statSync(file);
      return again.get(file, 360, undefined, { version: stat.mtimeMs, fileSize: stat.size });
    }));
    const cachedMs = performance.now() - started;
    if (results.some(buf => buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8)) throw new Error('disk hit was not a jpeg');
    const summary = { ok: true, screen: files.length, warmDecodes: decoded, cachedDecodes: again.getStats().decodeCount, cachedMs };
    fs.writeFileSync(path.resolve('tmp/thumb-disk-bench.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary));
    if (summary.cachedDecodes !== 0 || summary.cachedMs >= 150) process.exitCode = 1;
    again.dispose();
    clearTimeout(timeout);
    app.exit(process.exitCode || 0);
  } catch (error) {
    fs.writeFileSync(path.resolve('tmp/thumb-disk-bench.json'), JSON.stringify({ ok: false, message: String(error && error.stack || error) }, null, 2));
    console.error(error);
    clearTimeout(timeout);
    app.exit(1);
  }
});
