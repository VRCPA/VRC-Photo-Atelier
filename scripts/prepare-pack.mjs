// Move a still-loaded legacy release/win-unpacked/resources/vcam/vrcpa-vcam.dll aside
// before electron-builder cleans release/win-unpacked, and reap unlocked leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = path.join(root, 'release');
const trashDir = path.join(releaseDir, '.locked-vcam');
const dllPath = path.join(releaseDir, 'win-unpacked', 'resources', 'vcam', 'vrcpa-vcam.dll');

if (fs.existsSync(trashDir)) {
  for (const name of fs.readdirSync(trashDir)) {
    try {
      fs.unlinkSync(path.join(trashDir, name));
    } catch {
      // Still mapped by an external process; retry on a future pack.
    }
  }
  try {
    if (fs.readdirSync(trashDir).length === 0) fs.rmdirSync(trashDir);
  } catch {
    // Ignore cleanup race.
  }
}

if (fs.existsSync(dllPath)) {
  try {
    fs.unlinkSync(dllPath);
  } catch (err) {
    if (!/^(?:EBUSY|EPERM|EACCES)$/.test(err?.code || '')) throw err;
    fs.mkdirSync(trashDir, { recursive: true });
    const parked = path.join(trashDir, `vrcpa-vcam.${Date.now()}.dll`);
    fs.renameSync(dllPath, parked);
    console.log(`[prepare-pack] Moved locked vcam DLL aside to ${path.relative(root, parked)}`);
  }
}
