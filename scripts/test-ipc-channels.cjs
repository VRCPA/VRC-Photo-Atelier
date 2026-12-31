const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const UNUSED_ALLOWED = [];

const EXPECTED_HANDLED = [
  'ai:keyStatus',
  'ai:setKey',
  'ai:shadowban',
  'app:cancelClose',
  'app:checkUpdate',
  'app:confirmClose',
  'app:hardwareInfo',
  'app:openXCompose',
  'clipboard:writeImage',
  'dialog:chooseDir',
  'export:write',
  'fonts:list',
  'livecam:awaitShot',
  'livecam:capture',
  'livecam:endSession',
  'livecam:getDebug',
  'livecam:getStatus',
  'livecam:previewStart',
  'livecam:previewStop',
  'livecam:revealDebugLog',
  'livecam:setActive',
  'livecam:setCamera',
  'livecam:setDebugReadback',
  'livecam:setDebugRecording',
  'livecam:setMarkerVisible',
  'livecam:setPrintMode',
  'livecam:setTakeover',
  'livecam:setVl2',
  'livecam:setWorldLock',
  'livecam:touchFocus',
  'livecam:vcamInstallDriver',
  'livecam:vcamRefreshDriver',
  'livecam:vcamStart',
  'livecam:vcamStop',
  'livecam:vcamUninstallDriver',
  'luts:list',
  'luts:read',
  'luts:remove',
  'luts:save',
  'mcp:info',
  'mcp:regenToken',
  'mcp:reply',
  'models:download',
  'models:license',
  'models:remove',
  'models:status',
  'models:verify',
  'settings:get',
  'settings:set',
  'storage:clear',
  'storage:usage',
  'ui:unsaved',
  'vrcImport:activate',
  'vrcImport:choose',
  'vrcImport:configure',
  'vrcImport:detect',
  'vrcImport:reveal',
  'vrcImport:sync',
  'win:setTheme',
  'ws:cancelScan',
  'ws:choose',
  'ws:commit',
  'ws:deletePhoto',
  'ws:forget',
  'ws:getState',
  'ws:importDialog',
  'ws:importPaths',
  'ws:open',
  'ws:readSidecar',
  'ws:reveal',
  'ws:saveSidecar',
  'ws:scan',
  'ws:scanStream',
];

const EXPECTED_ON = [
  'gallery:visible',
  'livecam:frameAck',
  'livecam:lens',
  'livecam:pose',
  'meta:retry',
  'thumbnail:done',
];

const EXPECTED_LISTENED = [
  'app:requestClose',
  'livecam:framePort',
  'livecam:status',
  'livecam:vcamPort',
  'mcp:call',
  'mcp:status',
  'meta:patches',
  'thumbnail:run',
  'vrcImport:entries',
  'vrcImport:status',
  'ws:cachedEntries',
  'ws:scanProgress',
];

const root = path.join(__dirname, '..', 'electron');
const preloads = ['preload.cjs', 'thumbnail-preload.cjs'];
const helperFiles = ['livecam-helper-main.cjs', 'livecam-helper-preload.cjs'];

function mainFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return mainFiles(file);
    return entry.name.endsWith('.cjs')
      && !preloads.some(preload => file === path.join(root, preload))
      && !helperFiles.some(helper => file === path.join(root, helper))
      ? [file]
      : [];
  });
}

const read = files => files.map(file => fs.readFileSync(file, 'utf8')).join('\n');
const renderer = read(preloads.map(file => path.join(root, file)));
const main = read(mainFiles(root));
const matches = (source, pattern) => [...source.matchAll(pattern)].map(match => match[1]);
const invoked = new Set(matches(renderer, /ipcRenderer\.invoke\(\s*'([^']+)'/g));
const sent = new Set(matches(renderer, /ipcRenderer\.send\(\s*'([^']+)'/g));
// Only match literal calls. The helper's dynamic ipcRenderer.on(channel, handler) is excluded.
const listened = new Set(matches(renderer, /(?:ipcRenderer\.on|\bsubscribe)\(\s*'([^']+)'/g));
const registrations = matches(main, /ipcMain\.handle\(\s*'([^']+)'/g);
const handled = new Set(registrations);
const onMain = new Set(matches(main, /ipcMain\.on\(\s*'([^']+)'/g));
const mainLiterals = new Set(matches(main, /'([a-zA-Z]+:[a-zA-Z]+)'/g));


const missing = (expected, actual) => [...expected].filter(channel => !actual.has(channel)).sort();

test('every renderer invoke has a main handler', () => {
  const channels = missing(invoked, handled);
  assert.ok(!channels.length, 'Missing ipcMain.handle: ' + channels.join(', '));
});

test('every renderer send has a main listener', () => {
  const channels = missing(sent, onMain);
  assert.ok(!channels.length, 'Missing ipcMain.on: ' + channels.join(', '));
});

test('every renderer listener has a matching main channel literal', () => {
  const channels = missing(listened, mainLiterals);
  assert.ok(!channels.length, 'Missing main channel literal: ' + channels.join(', '));
});

test('all main handlers and listeners are used by the renderer', () => {
  const channels = [...missing(handled, invoked), ...missing(onMain, sent)].filter(channel => !UNUSED_ALLOWED.includes(channel));
  assert.ok(!channels.length, 'Unused main registrations: ' + channels.join(', '));
});

test('main handles each channel at most once', () => {
  const duplicates = registrations.filter((channel, index) => registrations.indexOf(channel) !== index);
  assert.ok(!duplicates.length, 'Duplicate ipcMain.handle registrations: ' + duplicates.join(', '));
});

for (const [name, expected, actual] of [
  ['EXPECTED_HANDLED', EXPECTED_HANDLED, handled],
  ['EXPECTED_ON', EXPECTED_ON, onMain],
  ['EXPECTED_LISTENED', EXPECTED_LISTENED, listened],
]) {
  test(name + ' matches the IPC channel snapshot', () => {
    const removed = missing(expected, actual);
    const added = missing(actual, new Set(expected));
    assert.deepEqual([...actual].sort(), expected,
      'IPC channels changed. Missing: ' + (removed.join(', ') || 'none') + '. Added: ' + (added.join(', ') || 'none') +
      '.\nIf this change is intentional, update ' + name + ' in scripts/test-ipc-channels.cjs.');
  });
}

test('LiveCam helper preload and main IPC channels stay strictly in sync', () => {
  const helperRenderer = read([path.join(root, 'livecam-helper-preload.cjs')]);
  const helperMain = read([
    path.join(root, 'livecam-helper-main.cjs'),
    path.join(root, 'ipc', 'livecam.cjs'),
  ]);
  const hInvoked = new Set(matches(helperRenderer, /ipcRenderer\.invoke\(\s*'([^']+)'/g));
  const hSent = new Set(matches(helperRenderer, /ipcRenderer\.send\(\s*'([^']+)'/g));
  const hListened = new Set(matches(helperRenderer, /(?:ipcRenderer\.on|\bsubscribe)\(\s*'([^']+)'/g));
  const hRegs = matches(helperMain, /ipcMain\.handle\(\s*'([^']+)'/g);
  const hHandled = new Set(hRegs);
  const hOn = new Set(matches(helperMain, /ipcMain\.on\(\s*'([^']+)'/g));
  const hLiterals = new Set([
    ...matches(helperMain, /'([a-zA-Z]+:[a-zA-Z]+)'/g),
    ...matches(read([
      path.join(root, 'livecam', 'index.cjs'),
      path.join(root, 'livecam', 'spout.cjs'),
      path.join(root, 'livecam', 'vcam.cjs'),
    ]), /'([a-zA-Z]+:[a-zA-Z]+)'/g),
  ]);

  assert.deepEqual(missing(hInvoked, hHandled), [], 'Missing helper ipcMain.handle');
  assert.deepEqual(missing(hSent, hOn), [], 'Missing helper ipcMain.on');
  assert.deepEqual(missing(hListened, hLiterals), [], 'Missing helper main channel literal');
  assert.deepEqual([...missing(hHandled, hInvoked), ...missing(hOn, hSent)], [], 'Unused helper main registrations');
  const hDupes = hRegs.filter((c, i) => hRegs.indexOf(c) !== i);
  assert.deepEqual(hDupes, [], 'Duplicate helper ipcMain.handle registrations');
});
