#!/usr/bin/env node
/**
 * 用真实 VRChat / VRCX 截图验证 electron/indexer/vrc-summary.cjs 与前端 parseVrcMeta 完全一致。
 *
 * 用法（Electron 作为运行时，因为前端函数需要 DOMParser）：
 *   node_modules/electron/dist/electron scripts/verify-vrc-real.cjs <照片目录>
 *   或者：npx electron scripts/verify-vrc-real.cjs "I:/Coding/testfolder"
 *
 * 做两件事：
 *  1. Node 侧：parsePngHead + summarizeVrc 读取每个 PNG。
 *  2. 渲染进程侧：把同一份 pngText 交给 src/vrchat/metadata.ts 的 parseVrcMeta。
 * 逐字段比较，输出文件数和不一致数；全部一致时退出码为 0。
 */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { parsePngHead } = require('../electron/indexer/png-head.cjs');
const { summarizeVrc } = require('../electron/indexer/vrc-summary.cjs');

const ROOT = path.resolve(__dirname, '..');
const targetDir = path.resolve(process.argv[2] || path.join(ROOT, 'task', 'assets'));
app.setPath('userData', path.join(ROOT, 'tmp', 'vrc-real-profile'));
app.commandLine.appendSwitch('disable-gpu');

/** 排序键后的稳定序列化，便于比较“字段完全相同”。 */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function scanPngs(dir, out = []) {
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of items) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) scanPngs(abs, out);
    else if (entry.name.toLowerCase().endsWith('.png')) out.push(abs);
  }
  return out;
}

/** 只读文件开头；文本块按设计总在第一个 IDAT 之前。 */
function readHead(abs) {
  const fd = fs.openSync(abs, 'r');
  const size = fs.fstatSync(fd).size;
  const first = Buffer.alloc(Math.min(256 * 1024, size));
  const bytesRead = fs.readSync(fd, first, 0, first.length, 0);
  fs.closeSync(fd);
  let head = parsePngHead(first.subarray(0, bytesRead), size);
  if (head.needMore) {
    const full = fs.readFileSync(abs);
    head = parsePngHead(full, size);
  }
  return head;
}

app.whenReady().then(async () => {
  let server;
  let win;
  try {
    if (!fs.existsSync(targetDir)) throw new Error(`目录不存在：${targetDir}`);
    const files = scanPngs(targetDir);
    const cases = files.map((abs) => {
      const name = path.basename(abs);
      const head = readHead(abs);
      return { abs, name, text: head.text, ours: summarizeVrc(head.text, name) };
    });

    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({
      root: ROOT,
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/screenshots/**'] } },
    });
    await server.listen();
    const port = server.httpServer.address().port;
    win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${port}/scripts/verify-vrc-real.html`);
    const payload = cases.map(({ name, text }) => ({ name, text }));
    const theirs = await win.webContents.executeJavaScript(`window.__vrcpaParseVrcCases(${JSON.stringify(payload)})`, true);

    let mismatch = 0;
    let bothNull = 0;
    for (let i = 0; i < cases.length; i++) {
      const a = cases[i].ours;
      const b = theirs[i];
      if (!a && !b) { bothNull++; continue; }
      if (stable(a) !== stable(b)) {
        mismatch++;
        if (mismatch <= 5) {
          console.log('MISMATCH', cases[i].abs);
          console.log('  indexer:', stable(a));
          console.log('  frontend:', stable(b));
        }
      }
    }
    const withXmp = cases.filter((c) => c.text['XML:com.adobe.xmp']).length;
    const withDescription = cases.filter((c) => c.text.Description).length;
    console.log(JSON.stringify({ dir: targetDir, files: files.length, withXmp, withDescription, bothNull, mismatch }));
    win.destroy();
    await server.close();
    app.exit(mismatch ? 1 : 0);
  } catch (error) {
    console.error(error);
    if (win && !win.isDestroyed()) win.destroy();
    if (server) await server.close();
    app.exit(1);
  }
});
