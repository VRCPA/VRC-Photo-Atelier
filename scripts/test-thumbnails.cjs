// electron scripts/test-thumbnails.cjs [folder]
const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/thumbnail-test-profile'));
const { createThumbnailService } = require('../electron/thumbnails.cjs');
function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const file = path.join(dir, e.name);
    return e.isDirectory() ? filesIn(file) : /\.png$/i.test(file) ? [file] : [];
  });
}
app.whenReady().then(async () => {
  const service = createThumbnailService();
  const timeout = setTimeout(() => app.exit(1), 120000);
  let timer;
  try {
    const files = filesIn(process.argv[2] || 'I:/Coding/testfolder/VRChat').slice(0, process.argv.includes('--all') ? undefined : 12);
    assert.ok(files.length);
    const gaps = []; let previous = performance.now();
    timer = setInterval(() => { const now = performance.now(); gaps.push(now - previous); previous = now; }, 10);
    const start = performance.now();
    const results = await Promise.all(files.map(file => service.get(file, 360)));
    for (const data of results) {
      const image = nativeImage.createFromBuffer(data);
      const { width, height } = image.getSize();
      assert.ok(width > 0 && height > 0 && Math.max(width, height) <= 360);
    }
    const coldMs = performance.now() - start;
    const warmStart = performance.now();
    const cached = await service.get(files[0], 360);
    assert.deepEqual(cached, results[0]);
    const warmMs = performance.now() - warmStart;
    const [a, b] = await Promise.all([service.get(files[0], 128), service.get(files[0], 128)]);
    assert.strictEqual(a, b, 'duplicate requests must share a result');
    const controller = new AbortController(); controller.abort();
    await assert.rejects(service.get(files[0], 64, controller.signal), /cancelled/);
    await assert.rejects(service.get(__filename, 360));
    assert.ok((await service.get(files[0], 64)).length, 'queue must recover after failure');
    clearInterval(timer);
    console.log(JSON.stringify({ ok: true, images: files.length, coldMs, warmMs, maxMainThreadIntervalMs: Math.max(...gaps) }, null, 2));
    service.dispose(); clearTimeout(timeout); app.exit(0);
  } catch (e) { console.error(e); clearInterval(timer); service.dispose(); clearTimeout(timeout); app.exit(1); }
});
