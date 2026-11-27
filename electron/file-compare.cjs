const fs = require('node:fs/promises');
const path = require('node:path');

const pathKey = (p) => {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

async function filesEqual(pathA, pathB, signal) {
  const checkAbort = () => {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  };
  checkAbort();
  const [a, b] = await Promise.all([fs.stat(pathA, { bigint: true }), fs.stat(pathB, { bigint: true })]);
  if (!a.isFile() || !b.isFile() || a.size !== b.size) return false;
  if (pathKey(pathA) === pathKey(pathB) || (a.ino !== 0n && a.ino === b.ino && a.dev === b.dev)) return true;
  if (a.size === 0n) return true;
  let handleA, handleB;
  try {
    handleA = await fs.open(pathA, 'r');
    handleB = await fs.open(pathB, 'r');
    const bufferA = Buffer.allocUnsafe(64 * 1024);
    const bufferB = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    while (true) {
      checkAbort();
      const [readA, readB] = await Promise.all([
        handleA.read(bufferA, 0, bufferA.length, position),
        handleB.read(bufferB, 0, bufferB.length, position),
      ]);
      if (readA.bytesRead !== readB.bytesRead) return false;
      if (!readA.bytesRead) return BigInt(position) === a.size;
      if (Buffer.compare(bufferA.subarray(0, readA.bytesRead), bufferB.subarray(0, readB.bytesRead))) return false;
      position += readA.bytesRead;
    }
  } finally {
    await Promise.allSettled([handleA?.close(), handleB?.close()]);
  }
}

module.exports = { filesEqual };
