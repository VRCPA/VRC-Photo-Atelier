// Launch the actual packaged executable with a hidden window and an isolated profile.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run() {
  const root = path.resolve(process.argv[3] || 'tmp/test-library');
  const exe = path.resolve(process.argv[2] || 'release/win-unpacked/VRCPA.exe');
  const profile = fs.mkdtempSync(path.resolve('tmp/pack-indexer-profile-'));
  fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({ lastWorkspace: root, recent: [root], vrcWarned: [root.toLowerCase()],
    settings: { language: 'zh', theme: 'dark', openLastWorkspace: true, libraryMode: 'standard', ambientBackground: false, autoSaveEnabled: false, saveOnSwitch: false } }));
  const port = await new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
  const child = spawn(exe, ['--remote-debugging-port=' + port], { windowsHide: true, env: { ...process.env, VRCPA_USER_DATA: profile, VRCPA_TEST_HIDDEN: '1' }, stdio: 'pipe' });
  let output = '', ws;
  child.stdout.on('data', data => output = (output + data).slice(-8000)); child.stderr.on('data', data => output = (output + data).slice(-8000));
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    let target;
    for (let i = 0; i < 300; i++) {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => []);
      target = pages.find(page => page.type === 'page' && page.url.startsWith('app://'));
      if (target) break;
      if (child.exitCode !== null) throw new Error('Packaged app exited: ' + output);
      await pause(50);
    }
    assert.ok(target, 'packaged page did not start: ' + output);
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    let serial = 0; const pending = new Map();
    ws.addEventListener('message', event => { const result = JSON.parse(event.data); if (result.id && pending.has(result.id)) { pending.get(result.id)(result); pending.delete(result.id); } });
    const evaluate = expression => new Promise(resolve => { const id = ++serial; pending.set(id, resolve); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })); }).then(result => result.result?.result?.value);
    let state;
    const start = performance.now();
    for (let i = 0; i < 600; i++) {
      const value = await evaluate('JSON.stringify(window.__vrcpaBench?.state)');
      if (value) state = JSON.parse(value);
      if (state?.total === 10000 && state.done === 10000) break;
      await pause(50);
    }
    assert.equal(state?.total, 10000, output); assert.equal(state.done, 10000, output);
    const worlds = await evaluate('window.__vrcpa.photoList.filter(p=>p.vrc?.world).length');
    const summaries = await evaluate('window.__vrcpa.photoList.filter(p=>p.sidecarState==="summary").length');
    assert.ok(worlds > 0); assert.ok(summaries > 0);
    console.log(JSON.stringify({ ok: true, exe, metadata: state, worldPhotos: worlds, deferredSidecars: summaries,
      observedMetadataMs: +(performance.now() - start).toFixed(1), asarWorker: true }, null, 2));
    void evaluate('window.vrcpa.confirmClose()');
    await Promise.race([exited, pause(5000)]);
  } finally { ws?.close(); if (child.exitCode === null) child.kill(); }
}
const timeout = setTimeout(() => { console.error('Packaged indexer timeout'); process.exit(1); }, 60000);
run().then(() => clearTimeout(timeout)).catch(error => { console.error(error); clearTimeout(timeout); process.exitCode = 1; });
