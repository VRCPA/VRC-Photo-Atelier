const fs = require('node:fs/promises');

const MAX_SIDECAR_BYTES = 200 * 1024 * 1024;
function checkSidecarSize(size) {
  if (size > MAX_SIDECAR_BYTES) throw new Error(`Sidecar exceeds the ${MAX_SIDECAR_BYTES / 1024 / 1024} MiB size limit`);
}

/** Read from one handle with a hard allocation limit, even if the file grows. */
async function readSidecarFile(file) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    checkSidecarSize(stat.size);
    if (!stat.isFile()) throw new Error('Sidecar is not a regular file');
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, Math.min(65536, buffer.length - offset), offset);
      if (!bytesRead) throw new Error('Sidecar changed during reading');
      offset += bytesRead;
    }
    const extra = await handle.read(Buffer.alloc(1), 0, 1, offset);
    const after = await handle.stat();
    if (extra.bytesRead || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('Sidecar changed during reading');
    return { text: buffer.toString('utf8'), stat };
  } finally { await handle.close(); }
}

module.exports = { MAX_SIDECAR_BYTES, checkSidecarSize, readSidecarFile };
