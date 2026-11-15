// Trusted local preload: no page scripts, navigation or remote content.
const { ipcRenderer, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const RAW_EXTS = new Set(['.arw', '.cr2', '.cr3', '.nef', '.dng', '.orf', '.rw2', '.pef', '.raf', '.srw']);
function extractLargestJpeg(buf) {
  let best = null;
  for (let i = 0; i < buf.length - 4; i++) {
    if (buf[i] !== 0xff || buf[i + 1] !== 0xd8 || buf[i + 2] !== 0xff) continue;
    const m = buf[i + 3];
    if (![0xe0, 0xe1, 0xdb, 0xc0, 0xfe].includes(m)) continue;
    let end = -1;
    const max = Math.min(buf.length - 1, i + 30 * 1024 * 1024);
    for (let j = i + 4; j < max; j++) {
      if (buf[j] === 0xff && buf[j + 1] === 0xd9) {
        end = j + 2;
        if (end - i > 150 * 1024) break;
      }
    }
    if (end > 0 && (!best || end - i > best[1] - best[0])) best = [i, end];
    i = end > 0 ? end : i + 4096;
  }
  return best ? buf.subarray(best[0], best[1]) : null;
}


ipcRenderer.on('thumbnail:run', async (_event, { id, abs, size }) => {
  try {
    let img;
    try { img = await nativeImage.createThumbnailFromPath(abs, { width: size, height: size }); } catch { /* Use decoder below. */ }
    if ((!img || img.isEmpty()) && RAW_EXTS.has(path.extname(abs).toLowerCase())) {
      const jpeg = extractLargestJpeg(await fs.promises.readFile(abs));
      if (jpeg) img = nativeImage.createFromBuffer(jpeg);
    } else if (!img || img.isEmpty()) {
      img = nativeImage.createFromPath(abs);
    }
    if (!img || img.isEmpty()) throw new Error('Unsupported thumbnail');
    const { width, height } = img.getSize();
    const scale = Math.min(1, size / Math.max(width, height));
    const small = img.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' });
    ipcRenderer.send('thumbnail:done', { id, data: small.toJPEG(85) });
  } catch (error) {
    ipcRenderer.send('thumbnail:done', { id, error: String(error) });
  }
});
