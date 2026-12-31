const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { createMcpServer } = require('../electron/mcp.cjs');

test('src-tauri/mcp-tools.json stays strictly synchronized with electron/mcp.cjs', async (t) => {
  const srv = createMcpServer({
    getToken: () => 'sync-check-token',
    callTool: async () => ({ content: [] }),
    version: '0.0.0',
    getDisabledTools: () => [],
    isToolAvailable: () => true,
  });
  t.after(() => srv.stop());

  const port = await new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
  await srv.start(port);

  const post = async (method, params = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sync-check-token',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  const init = await post('initialize', { protocolVersion: '2025-11-25' });
  const list = await post('tools/list');
  const snapshot = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../src-tauri/mcp-tools.json'), 'utf8'),
  );

  assert.equal(snapshot.instructions, init.result.instructions);
  assert.deepEqual(snapshot.tools, list.result.tools);
  assert.equal(snapshot.tools.length, 50);
});
