const fs = require('node:fs');
const path = require('node:path');

/** Includes the directory itself; compares Windows paths without case sensitivity. */
function isInsideDir(root, target) {
  if (process.platform === 'win32') { root = root.toLowerCase(); target = target.toLowerCase(); }
  const rel = path.relative(root, target);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/** Validate both the lexical path and its real target, including a new leaf's parent. */
function resolveWorkspacePath(root, rootReal, rel) {
  if (!root || !rootReal || typeof rel !== 'string' || !rel || rel.includes('\0')) return null;
  try {
    const abs = path.resolve(root, rel);
    if (!isInsideDir(root, abs) || path.relative(root, abs) === '') return null;
    let real;
    try {
      // lstat prevents a dangling symlink from being treated as a new file.
      fs.lstatSync(abs);
    } catch (error) {
      if (error.code !== 'ENOENT') return null;
      real = path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs));
    }
    real ??= fs.realpathSync(abs);
    return isInsideDir(rootReal, real) ? abs : null;
  } catch { return null; }
}

function resolveDistFile(roots, rel) {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  for (const root of roots) {
    const file = path.normalize(path.join(root, rel));
    if (!isInsideDir(root, file)) continue;
    try {
      if (isInsideDir(fs.realpathSync(root), fs.realpathSync(file)) && fs.statSync(file).isFile()) return file;
    } catch { /* missing or inaccessible file */ }
  }
  return null;
}

module.exports = { isInsideDir, resolveWorkspacePath, resolveDistFile };
