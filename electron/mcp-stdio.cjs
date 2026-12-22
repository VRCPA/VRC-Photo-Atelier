/**
 * MCP stdio 桥：给只支持 stdio 的 AI 客户端用（例如 Claude Desktop）。
 * 从 stdin 逐行读 JSON-RPC，转发到正在运行的 VRC Photo Atelier（本机 HTTP），把响应写回 stdout。
 *
 * 由客户端以 Electron 自带的 Node 运行，不需要另装 Node.js：
 *   command: <VRCPA.exe>   args: [<本文件>]
 *   env: { ELECTRON_RUN_AS_NODE: "1", VRCPA_MCP_PORT: "<端口>", VRCPA_MCP_TOKEN: "<令牌>" }
 */
const readline = require('node:readline');
const BRAND = require('./brand.json');
const MCP_PROTOCOL = require('./mcp-protocol.json');

const port = Number(process.env.VRCPA_MCP_PORT) || MCP_PROTOCOL.defaultPort;
const token = process.env.VRCPA_MCP_TOKEN || '';
const endpoint = `http://127.0.0.1:${port}/mcp`;

const write = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const fail = (id, message) => write({ jsonrpc: '2.0', id, error: { code: -32000, message } });

// 按顺序转发，保证响应顺序与请求一致
let chain = Promise.resolve();

async function forward(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const ids = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.id !== undefined && m.id !== null).map((m) => m.id);
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: line,
    });
  } catch {
    ids.forEach((id) =>
      fail(id, `${BRAND.name} is not running, or AI Access (MCP) is turned off. Open the app and enable it in Settings → AI Access.`)
    );
    return;
  }
  if (res.status === 202) return;
  if (res.status === 401) {
    return ids.forEach((id) =>
      fail(id, `${BRAND.name} rejected the request (HTTP 401). Make sure AI Access is enabled and copy the latest token from Settings → AI Access.`)
    );
  }
  let text;
  try {
    text = await res.text();
  } catch {
    return ids.forEach((id) => fail(id, `${BRAND.name} closed the connection while reading the response.`));
  }
  if (!res.ok) return ids.forEach((id) => fail(id, `${BRAND.name} returned HTTP ${res.status}`));
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return ids.forEach((id) => fail(id, `${BRAND.name} returned an invalid JSON response.`));
  }
  (Array.isArray(body) ? body : [body]).forEach(write);
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  chain = chain.then(() => forward(line));
});
process.stdin.on('end', () => {
  chain.finally(() => {
    process.stdout.write('', () => process.exit(0));
  });
});
