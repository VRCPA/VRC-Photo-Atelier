// npx electron scripts/test-comic-inspector.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { installAppPermissions } = require('../electron/permissions.cjs');
app.setPath('userData', path.resolve('tmp/comic-inspector-profile-' + process.pid));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function checkPermissions() {
  const callbacks = {}, contents = { session: {
    setPermissionCheckHandler: handler => { callbacks.check = handler; },
    setPermissionRequestHandler: handler => { callbacks.request = handler; },
  }};
  const request = (permission, url = 'app://local/index.html', main = true, sender = contents) => {
    let granted;
    callbacks.request(sender, permission, result => { granted = result; }, { requestingUrl: url, isMainFrame: main });
    assert.equal(callbacks.check(sender, permission, url, { requestingUrl: url, isMainFrame: main }), granted);
    return granted;
  };
  installAppPermissions(contents, null);
  assert.equal(request('local-fonts'), true);
  assert.equal(request('clipboard-sanitized-write'), true);
  assert.equal(request('pointerLock'), true);
  assert.equal(request('pointerLock', undefined, false), false);
  assert.equal(request('pointerLock', undefined, true, {}), false);
  assert.equal(request('pointerLock', 'https://example.com'), false);
  for (const permission of ['clipboard-read', 'media', 'geolocation', 'notifications']) assert.equal(request(permission), false);
  for (const url of ['https://example.com', 'app://foreign/index.html', 'app://local.evil/index.html', 'app://user@local/index.html', 'invalid']) assert.equal(request('local-fonts', url), false);
  assert.equal(request('local-fonts', undefined, false), false);
  assert.equal(request('local-fonts', undefined, true, {}), false);
  installAppPermissions(contents, 'http://localhost:5173/');
  assert.equal(request('local-fonts', 'http://localhost:5173/index.html'), true);
  assert.equal(request('local-fonts', 'http://localhost:5173.evil'), false);
  assert.equal(request('local-fonts', 'http://localhost:5174/'), false);
  assert.equal(request('local-fonts', 'https://localhost:5173/'), false);
}

app.whenReady().then(async () => {
  let server;
  const results = [], errors = [];
  const timeout = setTimeout(() => { console.error('Inspector checks timed out'); app.exit(1); }, 90000);
  try {
    checkPermissions(); results.push('Font access is limited to the trusted main window; clipboard reads and foreign frames are denied');
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/screenshots/**'] } } }); await server.listen();
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => {
      for (let i = 0; i < 150; i++) { if (await run(`!!(${code})`)) return; await pause(30); }
      const state = await run(`({input:document.querySelector('.comic-font-combo input')?.value,combo:document.querySelector('.comic-font-combo')?.outerHTML,options:[...document.querySelectorAll('[role=option]')].map(o=>o.textContent),shapes:[...document.querySelectorAll('.comic-shape-grid button')].map(b=>b.outerHTML)})`);
      throw new Error('Timeout: ' + label + '\n' + errors.join('\n') + '\n' + JSON.stringify(state));
    };
    const check = async (code, label) => { assert.ok(await run(code), label); results.push(label); };
    const key = async code => { const keyCode = code.replace('Arrow', ''); win.webContents.sendInputEvent({ type: 'keyDown', keyCode }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode }); await pause(65); };
    const click = async selector => { await run(`document.querySelector(${JSON.stringify(selector)}).click()`); await pause(90); };
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-comic-inspector.html`);
    await until('window.__inspectorTest && document.querySelector(".comic-font-combo input")', 'inspector mount');
    win.webContents.focus();
    await pause(150);
    const screenshotDir = path.resolve('task/screenshots/comic-inspector'); fs.mkdirSync(screenshotDir, { recursive: true });
    const capture = async name => { const shot = await win.webContents.capturePage(); fs.writeFileSync(path.join(screenshotDir, name + '.png'), shot.toPNG()); };
    await capture('ja-dark-1280x720');
    await check(`(()=>{const row=document.querySelector('.comic-font-row'), b=row.querySelector('button.comic-font-load'), input=row.querySelector('input');return Math.abs(input.getBoundingClientRect().top-b.getBoundingClientRect().top)<1 && b.getBoundingClientRect().width===32})()`, 'Font import is a 32px action aligned with the searchable field');
    await click('.comic-font-load');
    await until('!document.querySelector(".comic-font-load").disabled', 'font loading');
    await check('window.__fontFixture.desktopCalls===1 && window.__fontFixture.browserCalls===0', 'Desktop font loading reuses the bridge without browser permission');
    await check('window.__inspectorTest.commits===0', 'Reading available fonts does not modify the project or history');
    await check('document.querySelector(".comic-font-field [role=status]").textContent.length>0', 'Font loading announces completion');
    await click('.combo-box__trigger');
    await run(`(()=>{const input=document.querySelector('.comic-font-combo input');input.focus();input.select();})()`);
    await win.webContents.insertText('Fixture'); await pause(120);
    await until('document.querySelectorAll(".comic-font-popover [role=option]").length===2', 'font search');
    await check('document.querySelectorAll(".comic-font-popover [role=option]").length===2', 'Font search filters the loaded system families');
    await capture('ja-dark-font-search');
    await key('ArrowDown'); await key('Enter');
    await until('window.__inspectorTest.project.texts[0].style.family?.startsWith("Fixture")', 'font selection');
    await check('window.__inspectorTest.commits===1', 'Selecting a system family creates one undo step');
    await run('window.__inspectorTest.undo()'); await pause(70);
    await check('!window.__inspectorTest.project.texts[0].style.family', 'System family selection is undoable');
    await run('window.__inspectorTest.redo()'); await pause(70);
    await check('window.__inspectorTest.project.texts[0].style.family.startsWith("Fixture")', 'System family selection is redoable');
    await run(`window.__fontFixture.mode='browser';`);
    assert.deepEqual(await run('window.__inspectorTest.queryFonts()'), ['Browser Sans', 'Browser Serif']);
    await run(`window.__fontFixture.mode='desktop-error';`);
    assert.deepEqual(await run('window.__inspectorTest.queryFonts()'), ['Browser Sans', 'Browser Serif']);
    results.push('Empty desktop lists and IPC failures fall back to browser font access with the correct receiver');
    await run(`window.__fontFixture.mode='denied';`); await click('.comic-font-load');
    await until('document.querySelector(".comic-font-error[role=alert]")', 'font error');
    await check('!document.querySelector(".comic-font-load").disabled', 'Denied font permission shows an error and leaves retry available');
    await run(`window.__fontFixture.mode='desktop';`); await click('.comic-font-load');
    await until('!document.querySelector(".comic-font-load").disabled', 'font retry');
    await check('!document.querySelector(".comic-font-error")', 'Successful font retry clears the error');
    await run(`document.querySelector('.comic-font-combo input').focus();document.querySelector('.comic-font-combo input').select()`);
    await win.webContents.insertText('zzzz-no-font'); await pause(100);
    await until('document.querySelector(".comic-font-empty")', 'empty font search');
    await check('document.querySelector(".comic-font-empty").textContent.length>0', 'Unmatched font search has a localized empty state'); await key('Escape');
    await run(`document.querySelector('.comic-shape-grid button').focus()`); await key('ArrowRight'); await key('Space');
    await check('window.__inspectorTest.project.texts[0].shape === "shout"', 'Shape choices support keyboard navigation and selection');
    await check('document.querySelectorAll(".comic-shape-grid [aria-checked=true]").length===1', 'Exactly one shape stays selected');
    await run(`document.querySelector('.comic-swatches button').focus()`); await key('ArrowRight'); await key('Space');
    await check('window.__inspectorTest.project.texts[0].style.color === "#ffffff"', 'Color swatches support keyboard navigation and selection');
    await check('document.querySelectorAll(".comic-swatches")[0].querySelectorAll("[aria-checked=true]").length===1', 'Exactly one matching color stays selected');
    await run('window.__inspectorTest.undo()'); await pause(50);
    await check('window.__inspectorTest.project.texts[0].style.color !== "#ffffff"', 'Color changes are undoable');
    const fallback = await run('window.__inspectorTest.fontFamily(window.__inspectorTest.project.texts[0].style)');
    assert.ok(fallback.startsWith('"Fixture') && fallback.endsWith('sans-serif')); results.push('Custom font families preserve the preset fallback stack');
    assert.ok(await run('window.__inspectorTest.exportPng()') > 1000); results.push('Custom font project still exports a PNG through the shared text renderer');
    await run('window.__inspectorTest.reset()'); await pause(70);
    for (const language of ['zh', 'ja']) for (const theme of ['light', 'dark']) {
      await run(`window.__inspectorTest.appearance('${language}','${theme}');document.querySelector('.comic-inspector').scrollTop=0;document.activeElement?.blur();`); await pause(150);
      await check(`document.querySelector('.comic-font-combo input').value===${JSON.stringify(language === 'zh' ? '黑体' : 'ゴシック')}`, `${language}/${theme}: preset font label updates when the language changes`);
      await check(`(()=>{const panel=document.querySelector('.comic-inspector');return panel.scrollWidth<=panel.clientWidth && [...document.querySelectorAll('.comic-swatches')].every(group=>new Set([...group.querySelectorAll('button')].map(b=>Math.round(b.getBoundingClientRect().top))).size===1)})()`, `${language}/${theme}: inspector fits 288px and all eight colors stay on one row`);
      await check(`(()=>{const buttons=[...document.querySelectorAll('.comic-shape-grid button,.comic-swatch,.comic-font-load,.comic-color-custom')];return buttons.every(b=>b.getBoundingClientRect().width>=28 && b.getBoundingClientRect().height>=28)})()`, `${language}/${theme}: all updated buttons have at least 28px targets`);
      await capture(`${language}-${theme}-1280x720`);
    }
    win.setContentSize(1280, 1000); await pause(180);
    await run(`window.__inspectorTest.appearance('ja','dark')`); await pause(100);
    const bounds = await run(`(()=>{const r=document.querySelector('.comic-inspector').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`);
    fs.writeFileSync(path.join(screenshotDir, 'ja-dark-panel.png'), (await win.webContents.capturePage(bounds)).toPNG());
    installAppPermissions(win.webContents, `http://127.0.0.1:${server.httpServer.address().port}/`);
    const nativeCount = await win.webContents.executeJavaScript(`(async()=>{return (await window.__nativeFontQuery.call(window)).length;})()`, true);
    assert.ok(nativeCount > 0); results.push(`Native Chromium Local Font Access reads ${nativeCount} font faces under the restricted permission handlers`);
    assert.deepEqual(errors, []); results.push('No renderer errors');
    fs.writeFileSync(path.join(screenshotDir, 'results.json'), JSON.stringify({ ok: true, results }, null, 2));
    console.log(JSON.stringify({ ok: true, results }, null, 2));
    win.destroy(); await server.close(); clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error); if (server) await server.close(); clearTimeout(timeout); app.exit(1);
  }
});
