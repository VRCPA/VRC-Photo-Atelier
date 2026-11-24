/**
 * VRChat.exe 进程检测（todo-91 §3）
 */
'use strict';

const { execFile } = require('node:child_process');

/**
 * 检测 VRChat.exe 是否在运行。
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, exec?: typeof execFile }} [opts]
 * @returns {Promise<'ok' | 'fail' | 'unknown'>}
 */
function checkVrchatRunning(opts = {}) {
  const env = opts.env ?? process.env;
  if (typeof env.VRCPA_LIVECAM_OSCQUERY === 'string' && env.VRCPA_LIVECAM_OSCQUERY.trim()) {
    return Promise.resolve('ok');
  }
  const platform = opts.platform ?? process.platform;
  if (platform !== 'win32') return Promise.resolve('unknown');
  const runExec = opts.exec ?? execFile;

  return new Promise((resolve) => {
    runExec(
      'tasklist',
      ['/FI', 'IMAGENAME eq VRChat.exe', '/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 3000 },
      (err, stdout) => {
        if (err) {
          resolve('unknown');
          return;
        }
        const text = String(stdout || '').toLowerCase();
        resolve(text.includes('"vrchat.exe"') ? 'ok' : 'fail');
      }
    );
  });
}

module.exports = { checkVrchatRunning };
