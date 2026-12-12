const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createMcpServer, TOOL_NAMES } = require('../electron/mcp.cjs');
const catalog = require('../electron/mcp-tool-catalog.json');
const mcpProtocol = require('../electron/mcp-protocol.json');
const livecamTools = require('../electron/mcp-livecam-tools.cjs');

test('shared mcp-protocol.json constants stay valid and synchronized', () => {
  assert.ok(Number.isInteger(mcpProtocol.termsVersion) && mcpProtocol.termsVersion >= 1);
  assert.ok(Number.isInteger(mcpProtocol.defaultPort) && mcpProtocol.defaultPort >= 1024 && mcpProtocol.defaultPort <= 65535);
  assert.deepEqual(livecamTools.DEFAULT_OFF, mcpProtocol.livecamDefaultOff);
  const livecamCategory = catalog.find(category => category.id === 'livecam');
  assert.ok(livecamCategory, 'livecam category exists');
  for (const name of mcpProtocol.livecamDefaultOff) {
    assert.ok(livecamCategory.tools.includes(name), `default-off tool ${name} belongs to livecam category`);
  }
});

test('every advertised tool belongs to exactly one settings category', () => {
  const names = catalog.flatMap(category => category.tools);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual([...names].sort(), [...TOOL_NAMES].sort());
});

test('HTTP tool permissions apply immediately to lists, cached calls, batches and re-enabling', async t => {
  let disabled;
  const executed = [];
  const server = createMcpServer({ getToken: () => 'test-token', getDisabledTools: () => disabled,
    callTool: async name => { executed.push(name); return { content: [{ type: 'text', text: name }] }; }, version: 'test' });
  t.after(() => server.stop());
  const net = require('node:net');
  const port = await new Promise(resolve => {
    const socket = net.createServer();
    socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); });
  });
  assert.equal((await server.start(port)).running, true);
  let id = 0;
  const request = async body => {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const msg = (method, params = {}) => ({ jsonrpc: '2.0', id: ++id, method, params });
  const rpc = (method, params) => request(msg(method, params));
  const names = async () => (await rpc('tools/list')).result.tools.map(tool => tool.name);
  assert.deepEqual(await names(), TOOL_NAMES, 'legacy settings default to all enabled');
  for (const bad of ['undo', {}, null, true, 42]) {
    disabled = bad;
    assert.deepEqual(await names(), [], `invalid disabledTools (${JSON.stringify(bad)}) hides all tools`);
    const result = await rpc('tools/call', { name: 'set_adjustments' });
    assert.equal(result.result.isError, true);
    assert.match(result.result.content[0].text, /disabled/);
    assert.deepEqual(executed, [], 'invalid permissions block cached calls before the renderer');
  }
  disabled = undefined;
  assert.deepEqual(await names(), TOOL_NAMES, 'undefined remains compatible after invalid settings');
  disabled = ['set_adjustments', 'comic_export_png'];
  assert.equal((await names()).length, TOOL_NAMES.length - 2);
  const blocked = await rpc('tools/call', { name: 'set_adjustments' });
  assert.equal(blocked.result.isError, true);
  assert.match(blocked.result.content[0].text, /disabled/);
  assert.deepEqual(executed, [], 'blocked calls never reach the renderer');
  const batch = await request([msg('tools/call', { name: 'comic_export_png' }), msg('tools/call', { name: 'list_photos' })]);
  assert.equal(batch[0].result.isError, true);
  assert.deepEqual(executed, ['list_photos']);
  disabled = catalog.find(category => category.id === 'comic').tools;
  assert.ok((await names()).every(name => !name.startsWith('comic_')));
  assert.ok((await names()).includes('set_adjustments'), 'categories stay independent');
  disabled = [...TOOL_NAMES];
  assert.deepEqual(await names(), []);
  disabled = [];
  assert.deepEqual(await names(), TOOL_NAMES);
  assert.equal((await rpc('tools/call', { name: 'set_adjustments' })).result.isError, undefined);
  assert.equal((await rpc('tools/call', { name: 'not_a_tool' })).error.code, -32602);
});

test('settings migrate, persist and sanitize permissions; queued renderer calls recheck them', async t => {
  const dir = path.resolve('tmp/mcp-permissions-' + process.pid);
  await fs.mkdir(dir, { recursive: true });
  const bundle = path.join(dir, 'settings.cjs');
  await require('esbuild').build({ stdin: { contents: "export * from './src/settings/settings'; export { createAgent } from './src/mcp/agent';",
    resolveDir: path.resolve(__dirname, '..'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' });
  global.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
  let saved = null;
  global.localStorage = { setItem: (_key, value) => { saved = value; }, getItem: () => saved };
  t.after(async () => { delete global.window; delete global.localStorage; await fs.unlink(bundle); });
  const api = require(bundle);
  assert.deepEqual(api.sanitizeSettings({ mcp: { enabled: true, consentVersion: 2 } }).mcp.disabledTools, []);
  assert.deepEqual(api.sanitizeSettings({ mcp: { disabledTools: ['undo', 'undo', null, 'bogus', 12] } }).mcp.disabledTools, ['undo']);
  for (const bad of [null, {}, true, 'undo']) assert.deepEqual(api.sanitizeSettings({ mcp: { disabledTools: bad } }).mcp.disabledTools, []);
  api.updateSettings({ mcp: { ...api.getSettings().mcp, disabledTools: ['undo', 'comic_save'] } });
  await api.loadSettings();
  assert.deepEqual(api.getSettings().mcp.disabledTools, ['undo', 'comic_save']);
  const localeMeta = require('../locales/meta.json');
  for (const { code: language } of localeMeta.locales) {
    const dict = require(`../locales/${language}.json`).ui;
    for (const name of TOOL_NAMES) {
      assert.ok(dict['mcp.tool.' + name], `${language} label for ${name}`);
    }
  }
  let activity = 0;
  const agent = api.createAgent(() => { throw new Error('disabled tool must not read editor state'); }, () => { activity++; });
  await assert.rejects(agent('undo', {}), /disabled/);
  const queued = agent('comic_save', {});
  await assert.rejects(queued, /disabled/);
  assert.equal(activity, 0);
  api.updateSettings({ mcp: { ...api.getSettings().mcp, disabledTools: [] } });
  const calls = agent('undo', {});
  api.updateSettings({ mcp: { ...api.getSettings().mcp, disabledTools: ['undo'] } });
  await assert.rejects(calls, /disabled/, 'a call disabled while queued cannot execute');
  api.resetSettings();
  assert.deepEqual(api.getSettings().mcp.disabledTools, []);
});
