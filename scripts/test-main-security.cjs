const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { isInsideDir, resolveWorkspacePath, resolveDistFile } = require('../electron/path-boundary.cjs');
const { shutdownLivecam } = require('../electron/livecam/shutdown.cjs');
const { MAX_SIDECAR_BYTES } = require('../electron/indexer/sidecar-file.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-security-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'work'), outside = path.join(root, 'work-other');
  fs.mkdirSync(workspace); fs.mkdirSync(outside);
  return { root, workspace, outside };
}

test('path boundaries reject siblings, traversal, directories and junction escapes', t => {
  const { root, workspace, outside } = fixture(t);
  fs.writeFileSync(path.join(workspace, 'photo.png'), 'photo');
  fs.writeFileSync(path.join(outside, 'photo.png'), 'outside');
  const real = fs.realpathSync(workspace);
  assert.ok(isInsideDir(workspace, workspace));
  assert.ok(!isInsideDir(workspace, outside));
  assert.ok(!isInsideDir(workspace, path.dirname(workspace)));
  if (process.platform === 'win32') assert.ok(isInsideDir(workspace.toUpperCase(), path.join(workspace, 'photo.png')));
  assert.equal(resolveWorkspacePath(workspace, real, 'photo.png'), path.join(workspace, 'photo.png'));
  assert.equal(resolveWorkspacePath(workspace, real, 'photo.png.vrcpa'), path.join(workspace, 'photo.png.vrcpa'));
  for (const rel of ['../work-other/photo.png', outside, '', '.', 'bad\0name', 'missing/new.vrcpa']) {
    assert.equal(resolveWorkspacePath(workspace, real, rel), null, rel);
  }
  fs.symlinkSync(outside, path.join(workspace, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(resolveWorkspacePath(workspace, real, 'escape/photo.png'), null);
  assert.equal(resolveWorkspacePath(workspace, real, 'escape/new.png.vrcpa'), null);
  // A workspace selected through a link remains usable, with its real root cached.
  const alias = path.join(root, 'alias');
  fs.symlinkSync(workspace, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(resolveWorkspacePath(alias, real, 'photo.png'), path.join(alias, 'photo.png'));
  assert.equal(resolveDistFile([workspace], '/photo.png'), path.join(workspace, 'photo.png'));
  for (const rel of ['../work-other/photo.png', 'escape/photo.png', '/', 'missing.js']) {
    assert.equal(resolveDistFile([workspace], rel), null, rel);
  }
  // Cached real root also rejects replacement of the workspace with an outside junction.
  fs.renameSync(workspace, path.join(root, 'original'));
  fs.symlinkSync(outside, workspace, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(resolveWorkspacePath(workspace, real, 'photo.png'), null);
});

function ipcFixture(t) {
  const f = fixture(t), handlers = new Map(), listeners = new Map(), sent = [], removed = [];
  const main = Object.assign(new EventEmitter(), { id: 1, mainFrame: {}, getURL: () => 'app://local/index.html' });
  let trash = async file => { fs.unlinkSync(file); };
  const filename = path.resolve('electron/ipc/workspace.cjs'), localRequire = createRequire(filename), mod = { exports: {} };
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', 'module'], { filename })(name => name === 'electron' ? {
    app: {}, dialog: {}, BrowserWindow: {}, shell: { trashItem: async file => { sent.push(file); await trash(file); } },
  } : localRequire(name), mod);
  const visible = [], indexed = [], real = fs.realpathSync(f.workspace);
  mod.exports.registerWorkspaceIpc({ handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => listeners.set(name, fn) }, {
    getWorkspace: () => f.workspace, getMainWebContents: () => main,
    resolveInWorkspace: rel => resolveWorkspacePath(f.workspace, real, rel),
    isPhoto: file => file.endsWith('.png'), getSidecarExt: () => '.vrcpa', tr: key => key,
    getIndexer: () => ({ remove: async (...args) => removed.push(args), setVisible: value => indexed.push(value), updateSidecar: async () => {} }),
    getThumbnails: () => ({ resetVisible() {}, setVisible: value => visible.push(value) }),
  });
  return { ...f, main, sent, removed, visible, indexed, handlers, listeners, setTrash: fn => { trash = fn; },
    call: (name, ...args) => handlers.get(name)({}, ...args) };
}

test('deletion preserves edits when the image is locked and tolerates sidecar trash failures', async t => {
  const f = ipcFixture(t), photo = path.join(f.workspace, 'photo.png'), side = photo + '.vrcpa';
  fs.writeFileSync(photo, 'image'); fs.writeFileSync(side, 'edits');
  f.setTrash(async () => { throw new Error('image locked'); });
  assert.equal((await f.call('ws:deletePhoto', 'photo.png')).ok, false);
  assert.deepEqual(f.sent, [photo]); assert.equal(fs.readFileSync(side, 'utf8'), 'edits'); assert.equal(f.removed.length, 0);
  f.sent.length = 0;
  f.setTrash(async file => { if (file === side) throw new Error('side locked'); fs.unlinkSync(file); });
  assert.equal((await f.call('ws:deletePhoto', 'photo.png')).ok, true);
  assert.deepEqual(f.sent, [photo, side]); assert.equal(f.removed.length, 1); assert.ok(fs.existsSync(side));
  fs.writeFileSync(photo, 'image');
  f.sent.length = 0;
  f.setTrash(async file => { fs.unlinkSync(file); });
  assert.equal((await f.call('ws:deletePhoto', 'photo.png')).ok, true);
  assert.deepEqual(f.sent, [photo, side]); assert.ok(!fs.existsSync(side));
});

test('sidecar IPC bounds reads and UTF-8 saves, and validates the sidecar target itself', async t => {
  const f = ipcFixture(t), photo = path.join(f.workspace, 'photo.png'), side = photo + '.vrcpa';
  fs.writeFileSync(photo, 'image');
  assert.equal(await f.call('ws:readSidecar', 'photo.png'), null);
  await f.call('ws:saveSidecar', 'photo.png', '{"tags":["中文"]}');
  assert.deepEqual(await f.call('ws:readSidecar', 'photo.png'), { tags: ['中文'] });
  fs.truncateSync(side, MAX_SIDECAR_BYTES + 1);
  await assert.rejects(f.call('ws:readSidecar', 'photo.png'), /Sidecar.*size limit/);
  // The input has fewer than MAX characters, but exceeds MAX UTF-8 bytes.
  await assert.rejects(f.call('ws:saveSidecar', 'photo.png', '中'.repeat(Math.floor(MAX_SIDECAR_BYTES / 3) + 1)), /badData/);
  fs.unlinkSync(side);
  // Junctions work on Windows without symlink privileges and must also be rejected as a leaf.
  fs.symlinkSync(f.outside, side, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(f.call('ws:readSidecar', 'photo.png'), /badPath/);
  await assert.rejects(f.call('ws:saveSidecar', 'photo.png', '{}'), /badPath/);
  assert.equal((await f.call('ws:deletePhoto', 'photo.png')).ok, true);
  assert.deepEqual(f.sent, [photo]); assert.ok(fs.existsSync(side));
});

test('gallery visibility accepts only the main window main frame and newer generations', t => {
  const f = ipcFixture(t);
  fs.writeFileSync(path.join(f.workspace, 'photo.png'), 'image');
  const send = (sender, frame, generation = 1) => f.listeners.get('gallery:visible')({ sender, senderFrame: frame },
    { generation, visible: ['photo.png'], prefetch: [] });
  const foreign = Object.assign(new EventEmitter(), { id: 2, mainFrame: {}, getURL: () => 'https://example.test/' });
  send(foreign, foreign.mainFrame); send(f.main, {});
  assert.equal(f.visible.length, 0);
  send(f.main, f.main.mainFrame); send(f.main, f.main.mainFrame); send(f.main, f.main.mainFrame, 0);
  assert.equal(f.visible.length, 1); assert.equal(f.indexed.length, 1);
  send(f.main, f.main.mainFrame, 2); assert.equal(f.visible.length, 2);
});

test('livecam shutdown disposes exactly once on success, rejection, synchronous throw and timeout', async () => {
  for (const mode of ['success', 'reject', 'throw', 'timeout']) {
    let disposed = 0, finish;
    const lc = { endSession: () => {
      if (mode === 'throw') throw new Error('sync failure');
      if (mode === 'reject') return Promise.reject(new Error('async failure'));
      if (mode === 'timeout') return new Promise(resolve => { finish = resolve; });
    }, dispose: () => { disposed++; } };
    const shutdown = shutdownLivecam(lc, 20);
    if (mode === 'throw' || mode === 'reject') await assert.rejects(shutdown, /failure/);
    else await shutdown;
    assert.equal(disposed, 1);
    finish?.(); await new Promise(resolve => setImmediate(resolve)); assert.equal(disposed, 1);
  }
});

test('main wires the cached real root, main renderer and packaged F12 gate', async t => {
  const f = fixture(t);
  for (const [packaged, dev, expected] of [[true, false, 0], [false, false, 1], [true, true, 1]]) {
    const app = Object.assign(new EventEmitter(), { isPackaged: packaged, setName() {}, getPath: () => f.root,
      commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }), quit() {} });
    const windows = [];
    class Window extends EventEmitter {
      static getAllWindows() { return windows; }
      constructor() { super(); windows.push(this); this.webContents = Object.assign(new EventEmitter(), {
        session: new EventEmitter(), setWindowOpenHandler() {}, toggleDevTools: () => { this.toggles++; },
      }); this.toggles = 0; }
      loadURL() {} setTitle() {}
    }
    const electron = { app, BrowserWindow: Window, nativeTheme: {}, screen: { getPrimaryDisplay: () => ({ workArea: {} }) },
      protocol: { registerSchemesAsPrivileged() {} }, ipcMain: {} };
    let workspaceCtx;
    const noopRegister = () => {};
    const mocks = {
      electron,
      './optional-models.cjs': { createModelStore: () => ({}) }, './updater.cjs': { createUpdateChecker: () => ({}) },
      './mcp.cjs': { createMcpServer: () => ({}) }, './vrc-import.cjs': { createVrcImport: () => ({}), TARGET: 'Imported' },
      './indexer/index.cjs': { createIndexer: () => ({}) },
      './thumbnails.cjs': { createThumbnailService: () => ({}) }, './permissions.cjs': { installAppPermissions() {} },
      './luts.cjs': { registerLutIpc: noopRegister }, './ipc/storage.cjs': { registerStorageIpc: noopRegister },
      './ipc/workspace.cjs': { registerWorkspaceIpc: (_ipc, ctx) => { workspaceCtx = ctx; return {}; } },
      './ipc/vrc-import.cjs': { registerVrcImportIpc: noopRegister }, './ipc/app.cjs': { registerAppIpc: noopRegister },
      './ipc/settings.cjs': { registerSettingsIpc: noopRegister }, './ipc/livecam.cjs': { registerLiveCamIpc: noopRegister },
    };
    const filename = path.resolve('electron/main.cjs'), localRequire = createRequire(filename);
    const context = vm.createContext({ require: name => mocks[name] ?? localRequire(name), __dirname: path.dirname(filename),
      process: { argv: dev ? ['--dev'] : [], env: {}, platform: process.platform }, console, setTimeout, clearTimeout });
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    context.createWindow(); context.registerIpc();
    assert.equal(workspaceCtx.getMainWebContents(), windows[0].webContents);
    let prevented = 0;
    windows[0].webContents.emit('before-input-event', { preventDefault: () => { prevented++; } }, { type: 'keyDown', key: 'F12' });
    assert.equal(windows[0].toggles, expected); assert.equal(prevented, expected);
    await context.setWorkspace(f.workspace);
    fs.writeFileSync(path.join(f.workspace, 'photo.png'), 'image');
    assert.equal(context.resolveInWorkspace('photo.png'), path.join(f.workspace, 'photo.png'));
    fs.symlinkSync(f.outside, path.join(f.workspace, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(context.resolveInWorkspace('escape/new.png.vrcpa'), null);
    fs.unlinkSync(path.join(f.workspace, 'escape'));
  }
});
