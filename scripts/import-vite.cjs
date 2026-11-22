const path = require('node:path');

/**
 * Import vite from an Electron main process without popping a system "Error" dialog.
 *
 * On Windows, rollup's native loader (rollup/dist/native.js) runs
 * `spawnSync(process.execPath, ['-p', …])` when it loads, to probe the platform.
 * Inside Electron, execPath is electron.exe, so the child starts as an Electron app,
 * fails to find one and shows a hidden "Error" message box (with the system sound)
 * until rollup's 3 s timeout kills it.
 *
 * Loading that module once with ELECTRON_RUN_AS_NODE makes the probe run as plain
 * Node. vite's ESM import of '../../native.js' resolves to the same file and reuses
 * the cached module. The variable is restored immediately so no other child process
 * inherits it.
 */
module.exports = async function importVite() {
  if (process.versions.electron && process.platform === 'win32') {
    const previous = process.env.ELECTRON_RUN_AS_NODE;
    process.env.ELECTRON_RUN_AS_NODE = '1';
    try {
      require(path.join(path.dirname(require.resolve('rollup/package.json')), 'dist', 'native.js'));
    } finally {
      if (previous === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
      else process.env.ELECTRON_RUN_AS_NODE = previous;
    }
  }
  return import('vite');
};
