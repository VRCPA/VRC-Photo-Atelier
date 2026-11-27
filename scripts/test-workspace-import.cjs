const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const { filesEqual } = require('../electron/file-compare.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vrcpa-import-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'work');
  await fs.mkdir(workspace);
  let current = workspace;
  const indexed = [];
  const handlers = new Map();
  const filename = path.resolve('electron/ipc/workspace.cjs');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  let dialogReply = { canceled: true };
  vm.compileFunction(await fs.readFile(filename, 'utf8'), ['require', 'module'], { filename })(
    name => name === 'electron' ? {
      app: {}, BrowserWindow: { fromWebContents: () => null },
      dialog: { showOpenDialog: async () => dialogReply }, shell: {},
    } : localRequire(name), module);
  const api = module.exports.registerWorkspaceIpc({ handle: (key, fn) => handlers.set(key, fn), on() {} }, {
    getWorkspace: () => current, tr: key => key,
    resolveInWorkspace: rel => path.resolve(current, rel),
    isPhoto: file => file.endsWith('.png'), getSidecarExt: () => '.vrcpa', getPhotoExtensions: () => ['.png'],
    discoverEntry: async (file, root, names) => ({ rel: path.relative(root, file), hasSidecar: names.has(path.basename(file) + '.vrcpa') }),
    indexImported: (_root, entries) => indexed.push(...entries),
  });
  const source = async (dir, name, bytes) => {
    const folder = path.join(root, dir);
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, name);
    await fs.writeFile(file, bytes);
    return file;
  };
  return { root, workspace, indexed, api, source,
    import: paths => handlers.get('ws:importPaths')(null, paths),
    dialog: reply => { dialogReply = reply; return handlers.get('ws:importDialog')({ sender: {} }); },
    switchWorkspace: () => { current = null; },
  };
}

test('same-size collisions compare bytes, return accurate counts, and retain the capture array API', async t => {
  const f = await fixture(t);
  const a = await f.source('a', 'photo.png', 'abcd');
  const b = await f.source('b', 'photo.png', 'abce');
  const result = await f.import([a, b]);
  assert.deepEqual([result.added, result.duplicate, result.failed], [2, 0, 0]);
  assert.deepEqual(result.entries.map(e => e.rel), ['photo.png', 'photo (1).png']);
  assert.equal(await fs.readFile(path.join(f.workspace, 'photo (1).png'), 'utf8'), 'abce');
  const again = await f.import([b]);
  assert.deepEqual([again.added, again.duplicate, again.failed], [0, 1, 0]);
  assert.equal(f.indexed.length, 2, 'duplicates must not be indexed again');
  const capture = await f.api.importPaths([path.join(f.workspace, 'photo.png')]);
  assert.ok(Array.isArray(capture));
  assert.equal(capture[0].rel, 'photo.png');
  assert.equal(f.indexed.length, 2);
  assert.deepEqual(await f.dialog({ canceled: true }), { entries: [], added: 0, duplicate: 0, failed: 0 });
  assert.equal((await f.dialog({ canceled: false, filePaths: [a] })).duplicate, 1);
});

test('orphan sidecars and directories reserve names; folder imports accumulate failures and successes', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.workspace, 'photo.png.vrcpa'), 'old edits');
  await fs.mkdir(path.join(f.workspace, 'photo (1).png'));
  const a = await f.source('a', 'photo.png', 'abcd');
  const b = await f.source('b', 'other.png', 'other');
  const result = await f.import([path.dirname(a), path.join(f.root, 'missing.png'), b]);
  assert.deepEqual([result.added, result.duplicate, result.failed], [2, 0, 1]);
  assert.equal(result.entries[0].rel, 'photo (2).png');
  assert.equal(result.entries[0].hasSidecar, false);
  assert.equal(f.indexed.length, 2);
  const inside = await f.import([path.join(f.workspace, 'photo (2).png')]);
  assert.equal(inside.duplicate, 1);
  assert.equal(inside.entries.length, 1);
  f.switchWorkspace();
  await assert.rejects(f.import([a]), /noWs/);
});

test('comparison streams multiple blocks, supports empty files, identity and cancellation', async t => {
  const f = await fixture(t);
  const bytes = Buffer.alloc(150000, 42);
  const a = await f.source('a', 'photo.png', bytes);
  const b = await f.source('b', 'photo.png', bytes);
  assert.equal(await filesEqual(a, b), true);
  assert.equal(await filesEqual(a, a), true);
  bytes[140000] = 43;
  await fs.writeFile(b, bytes);
  assert.equal(await filesEqual(a, b), false);
  await fs.writeFile(a, ''); await fs.writeFile(b, '');
  assert.equal(await filesEqual(a, b), true);
  assert.equal(await filesEqual(a, f.workspace), false);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(filesEqual(a, b, controller.signal), { name: 'AbortError' });
  await assert.rejects(filesEqual(a, path.join(f.root, 'missing')), { code: 'ENOENT' });
});

test('read and copy errors count as failures and do not interrupt the remaining batch', async t => {
  const f = await fixture(t);
  const badRead = await f.source('a', 'read.png', 'abcd');
  await fs.writeFile(path.join(f.workspace, 'read.png'), 'abce');
  const badCopy = await f.source('a', 'copy.png', 'abcd');
  const good = await f.source('a', 'good.png', 'abcd');
  const originalOpen = fs.open, originalCopy = fs.copyFile;
  fs.open = async (file, ...args) => {
    if (file === badRead) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return originalOpen(file, ...args);
  };
  fs.copyFile = async (file, ...args) => {
    if (file === badCopy) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return originalCopy(file, ...args);
  };
  try {
    const result = await f.import([badRead, badCopy, good]);
    assert.deepEqual([result.added, result.duplicate, result.failed], [1, 0, 2]);
    assert.equal(result.entries[0].rel, 'good.png');
  } finally { fs.open = originalOpen; fs.copyFile = originalCopy; }
});

test('comparison closes both handles on cancellation during reading', async t => {
  const f = await fixture(t);
  const a = await f.source('a', 'photo.png', Buffer.alloc(100000, 1));
  const b = await f.source('b', 'photo.png', Buffer.alloc(100000, 1));
  const controller = new AbortController();
  const originalOpen = fs.open;
  let closed = 0;
  fs.open = async (...args) => {
    const handle = await originalOpen(...args);
    return {
      read: async (...readArgs) => {
        const result = await handle.read(...readArgs);
        controller.abort();
        return result;
      },
      close: async () => { await handle.close(); closed++; },
    };
  };
  try {
    await assert.rejects(filesEqual(a, b, controller.signal), { name: 'AbortError' });
    assert.equal(closed, 2);
  } finally { fs.open = originalOpen; }
});
