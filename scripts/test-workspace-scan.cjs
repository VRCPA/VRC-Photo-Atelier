const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { scanPhotos } = require('../electron/workspace-scan.cjs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run() {
  const root = await fs.mkdtemp(path.resolve('tmp/workspace-scan-'));
  for (let i = 0; i < 80; i++) await fs.writeFile(path.join(root, String(i).padStart(3, '0') + '.png'), 'fixture');
  for (const dir of ['Export', '.hidden']) {
    await fs.mkdir(path.join(root, dir));
    await fs.writeFile(path.join(root, dir, 'excluded.png'), 'fixture');
  }
  let active = 0, peak = 0, firstArrivedBeforeFinish = false, complete = false;
  const emitted = [];
  const options = { root, isPhoto: name => name.endsWith('.png'), excludedRootDirs: ['Export'],
    readEntry: async (file, capturedRoot) => {
      active++; peak = Math.max(peak, active);
      await pause(path.basename(file) === '000.png' ? 100 : 2);
      active--;
      assert.equal(capturedRoot, root);
      return { rel: path.relative(capturedRoot, file), sidecar: { rating: 5, history: ['restored'] } };
    },
    onProgress: event => {
      if (event.entries.length && !emitted.length) firstArrivedBeforeFinish = !complete;
      emitted.push(...event.entries);
    },
  };
  const result = await scanPhotos(options); complete = true;
  assert.equal(result.loaded, 80);
  assert.equal(peak, 4);
  assert.ok(firstArrivedBeforeFinish);
  assert.equal(emitted.length, 80);
  assert.equal(new Set(emitted.map(e => e.rel)).size, 80);
  assert.ok(emitted.every(e => e.sidecar.history[0] === 'restored'));

  const failed = await scanPhotos({ ...options, onProgress: undefined,
    readEntry: async file => { if (file.endsWith('002.png')) throw new Error('Denied'); return { rel: file }; },
  });
  assert.equal(failed.loaded, 79); assert.equal(failed.skipped, 1);
  const capped = await scanPhotos({ ...options, limit: 7, onProgress: undefined });
  assert.equal(capped.loaded, 7); assert.equal(capped.limited, true);

  const controller = new AbortController(); let afterCancel = 0, beforeCancel = 0;
  const cancelled = await scanPhotos({ ...options, signal: controller.signal, onProgress: event => {
    if (controller.signal.aborted) afterCancel++;
    beforeCancel += event.entries.length; controller.abort();
  } });
  assert.equal(cancelled.cancelled, true); assert.equal(beforeCancel, 1); assert.equal(afterCancel, 0);
  await assert.rejects(scanPhotos({ ...options, root: path.join(root, 'missing') }), /ENOENT/);
  // A fresh scan after cancellation must still produce the entire catalog.
  assert.equal((await scanPhotos({ ...options, onProgress: undefined })).loaded, 80);
  // Exercise the actual IPC handlers without launching the user's application.
  const main = await fs.readFile(path.resolve('electron/main.cjs'), 'utf8');
  const handlers = new Map();
  const context = {
    scanPhotos, AbortController, workspace: root,
    ipcMain: { handle: (name, callback) => handlers.set(name, callback) },
    isPhoto: options.isPhoto, LEGACY_EXPORT_DIR: 'Export', exportSubfolder: () => 'Export',
    entryFor: options.readEntry, workspacePick: dir => ({ dir }),
    setWorkspace: dir => { context.workspace = dir; return dir; },
  };
  vm.createContext(context);
  vm.runInContext(main.slice(main.indexOf('function registerIpc()'), main.indexOf('/* ------------------------------ 窗口')), context);
  context.registerIpc();
  const sender = new EventEmitter(); sender.id = 1; sender.isDestroyed = () => false;
  sender.send = (channel, event) => { assert.equal(channel, 'ws:scanProgress'); assert.ok(event.entries.every(e => !e.rel.includes('..'))); };
  const event = { sender };
  const foreign = { sender: { id: 2 } };
  const streamed = handlers.get('ws:scanStream')(event, 'own-request');
  handlers.get('ws:cancelScan')(foreign, 'own-request');
  assert.equal((await streamed).cancelled, false, 'other renderers cannot cancel a scan');
  const oldScan = handlers.get('ws:scanStream')(event, 'old-folder');
  await pause(5);
  handlers.get('ws:commit')(event, root);
  assert.equal((await oldScan).cancelled, true, 'committing a workspace cancels existing scans');
  const closing = handlers.get('ws:scanStream')(event, 'closing');
  sender.emit('destroyed');
  assert.equal((await closing).cancelled, true);
  assert.equal(sender.listenerCount('destroyed'), 0);
  assert.equal(sender.listenerCount('render-process-gone'), 0);
  await assert.rejects(handlers.get('ws:scanStream')(event, {}), /Invalid scan ID/);
  console.log(JSON.stringify({ ok: true, streamedPhotos: emitted.length, peakConcurrentReads: peak,
    checks: ['early batches', 'restored edits', 'excluded folders', 'read failures', 'scan limit', 'cancellation', 'missing root', 'restart', 'IPC sender isolation', 'workspace change cancellation', 'renderer destruction', 'IPC input validation'] }));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
