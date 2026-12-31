import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Pure Node tests, in alphabetical order. */
const NODE_TESTS = [
  'ai-mask-cache',
  'ai-ort-bridge',
  'ai-privacy-data',
  'ai-privacy-pure',
  'ai-privacy-redact',
  'border-pure',
  'brand-names',
  'canvas-interaction',
  'compare-timelapse',
  'develop-ai',
  'develop-pure',
  'discovery',
  'export-actions',
  'export-encode',
  'export-render',
  'export-task',
  'face-geometry-masks',
  'guide-catalog',
  'guide-text',
  'hardware-advisor',
  'history-controls',
  'i18n',
  'indexer-parsers',
  'indexer-queue',
  'indexer-read',
  'ipc-channels',
  'last-photo',
  'licenses',
  'light-params',
  'light-plan',
  'livecam-caps',
  'livecam-capture',
  'livecam-debug',
  'livecam-debug-confirm',
  'livecam-debug-file',
  'livecam-frames',
  'livecam-osc',
  'livecam-path-guides',
  'livecam-pose',
  'livecam-timeline',
  'livecam-vcam',
  'livecam-vcam-renderer',
  'low-memory-runtime',
  'lut-codec',
  'lut-store',
  'main-security',
  'mcp-agent',
  'mcp-tool-settings',
  'mcp-tools-sync',
  'media-url',
  'memory-profile',
  'meta-cache-unit',
  'meta-patches',
  'onboarding-flow',
  'optional-models',
  'pack-indexer',
  'photo-actions',
  'photo-store',
  'shadowban',
  'shortcuts',
  'sidecar-summary',
  'tauri-bridge',
  'thumbnail-scheduler',
  'ts-loader',
  'updater',
  'vrc-import',
  'workspace-import',
  'workspace-scan',
];

const DESKTOP_TESTS = [
  { name: 'comic', needs: [] },
  { name: 'comic-features', needs: [] },
  { name: 'comic-inspector', needs: [] },
  { name: 'comic-layout', needs: [] },
  { name: 'comic-mcp', needs: [] },
  { name: 'comic-picker', needs: [] },
  { name: 'compare-timelapse-desktop', needs: [] },
  { name: 'engine-golden', needs: [] },
  { name: 'export-render-desktop', needs: [] },
  { name: 'extra-features-ui', needs: ['dist'] },
  { name: 'hydration-desktop', needs: ['dist'] },
  { name: 'indexer', needs: [] },
  { name: 'large-library', needs: ['vite5174'] },
  { name: 'library-scheduling', needs: [] },
  { name: 'livecam-curve-timeline', needs: ['dist'] },
  { name: 'livecam-desktop', needs: ['dist'] },
  { name: 'livecam-debug-desktop', needs: ['dist'] },
  { name: 'livecam-output', needs: [] },
  { name: 'livecam-output-desktop', needs: ['dist'] },
  { name: 'livecam-output-pipeline', needs: [] },
  { name: 'livecam-keyboard', needs: ['dist'], script: 'livecam-desktop', args: ['--keyboard-only'] },
  { name: 'lut-engine', needs: [] },
  { name: 'mask-blur', needs: ['vite5174'] },
  { name: 'mcp-lut', needs: [] },
  { name: 'mcp-settings-ui', needs: [] },
  { name: 'meta-cache', needs: [] },
  { name: 'meta-cache-desktop', needs: ['dist'] },
  { name: 'meta-gallery', needs: [] },
  { name: 'module-glass', needs: [] },
  { name: 'overlays', needs: ['vite5174'] },
  { name: 'personal-card', needs: ['vite5174'] },
  { name: 'thumbnails', needs: [] },
  { name: 'viewport', needs: [] },
  { name: 'workspace-desktop', needs: ['dist'] },
  { name: 'workspace-loading', needs: [] },
  { name: 'workspace-onboarding', needs: ['dist'] },
];

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const windows = process.platform === 'win32';
const [first, ...rest] = process.argv.slice(2);
const desktop = first === '--desktop';
const names = (desktop ? rest : [first, ...rest]).filter(name => name !== undefined);
const catalog = desktop ? DESKTOP_TESTS : NODE_TESTS.map(name => ({ name, needs: [] }));
const unknown = names.find(name => !catalog.some(test => test.name === name));

function run(command, args, timeout) {
  return new Promise(resolve => {
    // GUI Electron (including pack-indexer launched by a Node test) must not inherit
    // the host editor's Node-only mode. This affects test children only.
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(command, args, { cwd: root, env, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] });
    const output = [];
    let failure = '';
    child.stdout.on('data', chunk => output.push(chunk));
    child.stderr.on('data', chunk => output.push(chunk));
    child.on('error', error => {
      failure ||= 'spawn failed';
      output.push(Buffer.from(String(error) + '\n'));
    });
    const timer = setTimeout(() => {
      failure = 'timeout';
      if (windows) {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        killer.on('error', () => child.kill('SIGKILL'));
        killer.on('exit', code => { if (code !== 0) child.kill('SIGKILL'); });
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }, timeout);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ failure: failure || (code === 0 ? '' : `exit ${code ?? signal}`), output: Buffer.concat(output).toString() });
    });
  });
}

async function main() {
  if (unknown !== undefined) {
    console.error(`Unknown test: ${unknown}\nAvailable tests: ${catalog.map(test => test.name).join(', ')}`);
    return 2;
  }

  const tests = names.length ? names.map(name => catalog.find(test => test.name === name)) : [...catalog];
  const sharedVite = tests.findIndex(test => test.needs.includes('vite5174'));
  const ownVite = tests.findIndex(test => test.name === 'lut-engine');
  // lut-engine binds the same fixed port itself. Run it before opening the shared server.
  if (sharedVite >= 0 && ownVite > sharedVite) tests.splice(sharedVite, 0, ...tests.splice(ownVite, 1));

  // Resolve the local Electron binary directly so Windows does not need a shell wrapper.
  const executable = desktop ? require('electron') : process.execPath;
  let build, server, serverError;
  let passed = 0, failed = 0;
  try {
    for (const { name, needs, script = name, args = [] } of tests) {
      // CI: skipped because pack-indexer launches a packaged Windows build that CI does not produce.
      if (name === 'pack-indexer' && process.env.CI === 'true') {
        console.log(`- ${name}  skipped (CI)`);
        continue;
      }
      const start = performance.now();
      let result;
      if (needs.includes('dist')) {
        const viteCli = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
        build ??= await run(process.execPath, [viteCli, 'build'], 300_000);
        if (build.failure) result = { failure: 'build failed', output: build.output };
      }
      if (needs.includes('vite5174')) {
        if (!server && !serverError) {
          try {
            const { createServer } = await import('vite');
            server = await createServer({
              root,
              server: { host: '127.0.0.1', port: 5174, strictPort: true, watch: { ignored: ['**/tmp/**'] } },
            });
            await server.listen();
          } catch (error) {
            serverError = error;
          }
        }
        if (serverError) result = { failure: 'vite failed', output: String(serverError) };
      }
      const testPath = `scripts/test-${script}`;
      const extension = existsSync(join(root, testPath + '.cjs')) ? '.cjs' : '.mjs';
      result ??= await run(executable, [testPath + extension, ...args], desktop ? 300_000 : 120_000);
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      if (result.failure) {
        failed++;
        if (result.output) console.log(result.output.trimEnd());
        console.log(`✗ ${name}  ${seconds}s  (${result.failure})`);
      } else {
        passed++;
        console.log(`✓ ${name}  ${seconds}s`);
      }
    }
  } finally {
    await server?.close();
  }
  console.log(`${passed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

process.exitCode = await main();
