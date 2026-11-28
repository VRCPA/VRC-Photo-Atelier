const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { scanPhotos } = require('../electron/workspace-scan.cjs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run() {
  const root = await fs.mkdtemp(path.resolve('tmp/workspace-scan-'));
  for (let i = 0; i < 80; i++) await fs.writeFile(path.join(root, String(i).padStart(3, '0') + '.png'), 'fixture');
  await fs.writeFile(path.join(root, '000.png.vrcpa'), 'not read during discovery');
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
      return { rel: path.relative(capturedRoot, file), name, size: 7, mtime: 1, hasSidecar: names.has(name + '.vrcpa') };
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
    SIDECAR_EXT: '.vrcpa', isPhoto: options.isPhoto, exportSubfolder: () => 'Export',
    resolveInWorkspace: rel => path.resolve(root, rel), queued,
  };
  vm.createContext(discoveryContext);
  vm.runInContext(main.slice(main.indexOf('async function discoverEntry('), main.indexOf('/* ------------------------------ 缩略图')), discoveryContext);
  vm.runInContext('indexer.enqueue = (rels, priority) => queued.push({ rels, priority })', discoveryContext);
  vm.runInContext("metadataOwner = { scanId: 'import', root: workspace }", discoveryContext);
  const handlers = new Map();
  const saveDialogs = [];
  const app = { getPath: () => root };
  const electron = {
    app,
    BrowserWindow: { fromWebContents: () => null },
    dialog: { showSaveDialog: async (_window, options) => { saveDialogs.push(options); return { canceled: true }; } },
  };
  function loadIpc(file) {
    const filename = path.resolve('electron/ipc', file + '.cjs');
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const load = vm.compileFunction(require('node:fs').readFileSync(filename, 'utf8'), ['require', 'module'], { filename });
    load(name => name === 'electron' ? electron : localRequire(name), module);
    return module.exports;
  }
  let readEntry = discoveryContext.discoverEntry;
  const context = {
    app, workspace: root, ArrayBuffer, Buffer,
    registerLutIpc: require('../electron/luts.cjs').registerLutIpc,
    ...loadIpc('storage'), ...loadIpc('workspace'), ...loadIpc('vrc-import'), ...loadIpc('app'), ...loadIpc('settings'), ...loadIpc('livecam'),
    livecam: null,
    ipcMain: { handle: (name, callback) => handlers.set(name, callback), on: () => {} },
    config: {}, saveConfig() {}, tr: key => key, safeName: name => name, isDir: () => true, isDirAsync: async () => true,
    isPhoto: options.isPhoto, IMAGE_EXTS: new Set(['.png']), RAW_EXTS: new Set(), SIDECAR_EXT: '.vrcpa',
    exportSubfolder: discoveryContext.exportSubfolder, resolveInWorkspace: discoveryContext.resolveInWorkspace,
    indexImported: discoveryContext.indexImported, discoverEntry: (...args) => readEntry(...args),
    thumbnails: { resetVisible() {} }, applyWindowTheme() {}, mcpSettings() {}, mcpPort() {},
    mcpAllowed() {}, mcpToken() {}, mcpBridgePath() {}, syncMcp() {}, syncMemoryMode() {},
    vrcImport: { detach() {} }, vrcImportOwner: null, metadataOwner: null,
    indexer: { start() {}, cancel() {} }, cancelMetadata: () => { context.metadataOwner = null; },
    setWorkspace: dir => { context.workspace = dir; return dir; },
  };
  vm.createContext(context);
  vm.runInContext(main.slice(main.indexOf('function registerIpc()'), main.indexOf('/* ------------------------------ 窗口')), context);
  context.registerIpc();

  const oldOpen = fs.open, oldRead = fs.readFile;
  fs.open = () => { throw new Error('discovery must never open content'); };
  fs.readFile = () => { throw new Error('discovery must never read content'); };
  try {
    const entries = await handlers.get('ws:scan')();
    assert.equal(entries.length, 80);
    assert.equal(entries.filter(e => e.hasSidecar).length, 1);
    const imported = await handlers.get('ws:importPaths')(null, [path.join(root, '000.png')]);
    assert.equal(imported.entries[0].hasSidecar, true);
    assert.equal('sidecar' in imported.entries[0], false);
    assert.equal(imported.duplicate, 1);
    assert.equal(imported.added, 0);
    assert.equal(queued.length, 0, 'in-workspace duplicates do not need reindexing');
  } finally { fs.open = oldOpen; fs.readFile = oldRead; }
  // Delay discovery so the cancellation checks can interrupt a real scan in progress.
  readEntry = options.readEntry;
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
