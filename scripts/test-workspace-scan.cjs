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
  await fs.writeFile(path.join(root, '000.png.rps'), 'not read during discovery');
  for (const dir of ['Export', '.hidden']) {
    await fs.mkdir(path.join(root, dir));
    await fs.writeFile(path.join(root, dir, 'excluded.png'), 'fixture');
  }
  let active = 0, peak = 0, firstArrivedBeforeFinish = false, complete = false;
  const emitted = [];
  const options = { root, isPhoto: name => name.endsWith('.png'), excludedRootDirs: ['Export'],
    readEntry: async (file, capturedRoot, names) => {
      active++; peak = Math.max(peak, active);
      await pause(path.basename(file) === '000.png' ? 100 : 2);
      active--;
      assert.equal(capturedRoot, root);
      assert.ok(names instanceof Set);
      const name = path.basename(file);
      return { rel: path.relative(capturedRoot, file), name, size: 7, mtime: 1, hasSidecar: names.has(name + '.rps') };
    },
    onProgress: event => {
      if (event.entries.length && !emitted.length) firstArrivedBeforeFinish = !complete;
      emitted.push(...event.entries);
    },
  };
  const result = await scanPhotos(options); complete = true;
  assert.equal(result.loaded, 80);
  assert.equal(peak, 8);
  assert.ok(firstArrivedBeforeFinish);
  assert.equal(emitted.length, 80);
  assert.equal(new Set(emitted.map(e => e.rel)).size, 80);
  assert.deepEqual(emitted.filter(e => e.hasSidecar).map(e => e.name), ['000.png']);
  assert.ok(emitted.every(e => !('sidecar' in e) && !('pngText' in e)));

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
  const main = await fs.readFile(path.resolve('electron/main.cjs'), 'utf8');
  // Exercise the production discovery, non-streaming scan and in-workspace import.
  const queued = [];
  const discoveryContext = { fs: require('node:fs'), path, scanPhotos, workspace: root, app: { getPath: () => root },
    require: () => ({ createIndexer: () => ({ start() {}, enqueue() {}, cancel() {} }) }),
    SIDECAR_EXT: '.rps', isPhoto: options.isPhoto, LEGACY_EXPORT_DIR: 'Export', VRC_IMPORT_DIR: 'VRC_Photos', exportSubfolder: () => 'Export',
    toRel: abs => path.relative(root, abs).split(path.sep).join('/'),
    resolveInWorkspace: rel => path.resolve(root, rel), queued,
  };
  vm.createContext(discoveryContext);
  vm.runInContext(main.slice(main.indexOf('async function discoverEntry('), main.indexOf('/* ------------------------------ 缩略图')), discoveryContext);
  vm.runInContext('indexer.enqueue = (rels, priority) => queued.push({ rels, priority })', discoveryContext);
  vm.runInContext("metadataOwner = { scanId: 'import', root: workspace }", discoveryContext);
  const oldOpen = fs.open, oldRead = fs.readFile;
  fs.open = () => { throw new Error('discovery must never open content'); };
  fs.readFile = () => { throw new Error('discovery must never read content'); };
  try {
    const entries = await discoveryContext.scanWorkspace();
    assert.equal(entries.length, 80);
    assert.equal(entries.filter(e => e.hasSidecar).length, 1);
    const imported = await discoveryContext.importPaths([path.join(root, '000.png')]);
    assert.equal(imported[0].hasSidecar, true);
    assert.equal('sidecar' in imported[0], false);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].priority, 'visible');
    assert.equal(queued[0].rels.join(), '000.png');
  } finally { fs.open = oldOpen; fs.readFile = oldRead; }
  // Exercise the actual IPC handlers without launching the user's application.
  const handlers = new Map();
  const saveDialogs = [];
  const context = {
    scanPhotos, AbortController, workspace: root,
    registerLutIpc: require('../electron/luts.cjs').registerLutIpc,
    ArrayBuffer, Buffer, path,
    app: { getPath: () => root },
    BrowserWindow: { fromWebContents: () => null },
    dialog: { showSaveDialog: async (_window, options) => { saveDialogs.push(options); return { canceled: true }; } },
    tr: key => key,
    safeName: name => name,
    isDir: () => true,
    ipcMain: { handle: (name, callback) => handlers.set(name, callback), on: () => {} },
    isPhoto: options.isPhoto, LEGACY_EXPORT_DIR: 'Export', VRC_IMPORT_DIR: 'VRC_Photos', exportSubfolder: () => 'Export',
    discoverEntry: options.readEntry, workspacePick: dir => ({ dir }),
    thumbnails: { resetVisible() {} },
    metadataOwner: null, indexer: { start() {}, cancel() {} },
    cancelMetadata: () => { context.metadataOwner = null; },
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
  const cube = { name: 'Grade.CUBE', data: new ArrayBuffer(0) };
  for (const location of ['workspace', 'custom']) {
    await assert.rejects(handlers.get('export:write')(event, { ...cube, location }), /badData/);
  }
  assert.equal(saveDialogs.length, 0);
  assert.equal((await handlers.get('export:write')(event, { ...cube, location: 'ask' })).status, 'canceled');
  assert.equal(saveDialogs.length, 1);
  assert.equal(saveDialogs[0].filters[0].extensions[0], 'cube');
  console.log(JSON.stringify({ ok: true, streamedPhotos: emitted.length, peakConcurrentReads: peak,
    checks: ['early batches', 'sidecar presence from directory names', 'lightweight entries', 'excluded folders', 'read failures', 'scan limit', 'cancellation', 'missing root', 'restart', 'IPC sender isolation', 'workspace change cancellation', 'renderer destruction', 'IPC input validation', 'LUT export requires the native save dialog'] }));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
