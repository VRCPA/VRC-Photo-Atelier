// Native mouse/keyboard events exercise React portals and pointer capture.
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/comic-picker-profile-' + process.pid));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server;
  const results = [], errors = [];
  const timer = setTimeout(() => app.exit(1), 90000);
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/screenshots/**'] } } }); await server.listen();
    const win = new BrowserWindow({ show: false, width: 1280, height: 900, useContentSize: true, webPreferences: { contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => { for (let i = 0; i < 180; i++) { if (await run(`!!(${code})`)) return; await pause(30); } throw new Error('Timeout: ' + label + '\n' + errors.join('\n') + '\n' + JSON.stringify(await run(`({focus:document.activeElement?.outerHTML,menus:[...document.querySelectorAll('[role=menu]')].map(m=>m.outerHTML)})`))); };
    const check = async (code, label) => { assert.ok(await run(code), label); results.push(label); };
    const point = async selector => run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
    const clickAt = async p => {
      win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
      win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 }); await pause(90);
    };
    const click = async selector => { await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`); await clickAt(await point(selector)); };
    const key = async (keyCode, modifiers = []) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await pause(70); };
    const type = async text => { await win.webContents.insertText(text); await pause(100); };
    const read = () => run('window.__pickerTest.readProject()');
    const canvasPixel = p => `(()=>{const c=document.querySelector('.comic-page-canvas'), r=c.getBoundingClientRect();
      return [...c.getContext('2d').getImageData(Math.round((${p.x}-r.left)*c.width/r.width),Math.round((${p.y}-r.top)*c.height/r.height),1,1).data];})()`;
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-comic-picker.html`);
    await until('window.__pickerTest && document.querySelector(".comic-page-canvas")', 'real editor'); win.webContents.focus(); await pause(180);
    // Select the top panel, then use the button rendered inside ComicCanvas.
    const pane = await run(`(()=>{const r=document.querySelector('.comic-canvas').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height*.25)}})()`);
    await clickAt(pane); await until('document.querySelector(".comic-panel-actions button")', 'canvas panel action');
    await click('.comic-panel-actions button'); await until('document.querySelector(".comic-picker-search")', 'canvas-owned picker');
    const original = await read();
    await click('.comic-picker-search');
    await check('document.activeElement === document.querySelector(".comic-picker-search")', 'Native click focuses the search input instead of the canvas');
    await type('Sakura');
    await check('document.querySelector(".comic-picker-search").value === "Sakura" && document.querySelectorAll(".comic-picker-photo").length === 1', 'Username text input filters the picker');
    await key('A', ['control']); await type('Garden World');
    await check('document.querySelector(".comic-picker-search").value === "Garden World" && document.querySelectorAll(".comic-picker-photo").length === 2', 'World-name search accepts typing and edits');
    const captureDir = path.resolve('task/screenshots/comic-picker'); fs.mkdirSync(captureDir, { recursive: true });
    fs.writeFileSync(path.join(captureDir, 'search-world.png'), (await win.webContents.capturePage()).toPNG());
    // Mouse drag inside the input must never drag/select a panel behind it.
    const inputPoint = await point('.comic-picker-search');
    win.webContents.sendInputEvent({ type: 'mouseDown', ...inputPoint, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseMove', x: inputPoint.x + 25, y: inputPoint.y });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: inputPoint.x + 25, y: inputPoint.y, button: 'left', clickCount: 1 }); await pause(80);
    assert.deepEqual(await read(), original); results.push('Dragging/searching in the modal leaves the background document unchanged');
    await click('.comic-picker-search'); await key('A', ['control']); await type('SAMPLE-1.PN');
    await check('document.querySelectorAll(".comic-picker-photo").length === 1 && document.querySelector(".comic-picker-photo").getAttribute("aria-label").startsWith("sample-1.png")',
      'Filename search matches case-insensitive substrings');
    await key('A', ['control']); await key('Backspace');
    await click('.comic-picker .lib-filter-trigger'); await until('document.querySelector(".lib-filter-popover [role=menu]")', 'filters');
    await click('.lib-filter-popover [role=menuitem]'); await pause(150);
    await until('document.querySelector(".lib-filter-submenu-popover [role=menu]")', 'world submenu');
    await click('.lib-filter-submenu-popover [role=menuitemcheckbox]');
    await key('Down'); await key('Space');
    await until('document.querySelector(".comic-picker-filters")', 'selected world filter');
    assert.deepEqual(await read(), original); results.push('Filter menu keyboard navigation does not nudge the selected canvas image');
    await key('Escape'); await key('Escape'); await pause(120);
    // Clear and select an image by a real mouse click.
    await click('.comic-picker .library-filter-clear-btn');
    await click('.comic-picker-photo[aria-label*="Ren"]'); await until('!document.querySelector(".comic-picker")', 'photo selection');
    await until(`${canvasPixel(pane)}.slice(0,3).every(value=>value<60)`, 'canvas picker shows reduced exposure');
    assert.equal((await read()).panels.p1.image.naturalWidth, 320);
    results.push('Canvas picker uses the developed exposure and crop');
    await pause(150);
    await check('document.activeElement?.closest(".comic-canvas") !== null', 'Closing the canvas picker restores canvas focus');
    results.push('Thumbnail selection closes the picker normally');
    // Exercise the second picker, rendered directly by ComicEditor/inspector.
    await click('.comic-inspector .comic-action-row button'); await until('document.querySelector(".comic-picker")', 'inspector-owned picker');
    await click('.comic-picker-search'); await type('Hana');
    await check('document.querySelector(".comic-picker-search").value === "Hana"', 'Inspector-owned picker also accepts text');
    await click('.comic-picker-photo'); await until('!document.querySelector(".comic-picker")', 'inspector photo selection');
    await until(`${canvasPixel(pane)}[0]>185`, 'inspector picker shows increased exposure').catch(async error => {
      throw new Error(`${error.message}\nCanvas pixel: ${await run(canvasPixel(pane))}\nDocument: ${JSON.stringify((await read()).panels.p1.image?.photoId)}`);
    });
    assert.equal((await read()).panels.p1.image.naturalWidth, 320);
    results.push('Inspector picker uses the same developed photo pipeline');
    const afterClose = await read();
    await clickAt(pane); await key('Down');
    assert.notDeepEqual(await read(), afterClose); results.push('Canvas keyboard editing resumes after the picker closes');
    // The real App must also leave modal keys alone, including module-switch shortcuts.
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await until('window.__vrcpa', 'actual App'); await run("window.__vrcpa.setMode('more')");
    await until('document.querySelector(".comic-toolbar")', 'restored comic editor');
    await click('.comic-toolbar button'); await until('document.querySelector(".modal__backdrop [role=dialog]")', 'template dialog');
    await click('.modal__dialog .comic-gallery .toggle-button');
    await key('G'); await key(',', ['control']);
    await check('document.querySelector(".is-more") && document.querySelectorAll(".modal__backdrop [role=dialog]").length===1', 'App module/settings shortcuts stay suspended while a modal is open');
    await key('Escape'); await until('!document.querySelector(".modal__backdrop [role=dialog]")', 'template dialog closed'); await pause(120);
    await key('G'); await until('document.querySelector(".is-library")', 'module shortcut restored');
    results.push('App module shortcuts resume after the modal closes');
    await run(`(async()=>{const c=document.createElement('canvas');c.width=640;c.height=480;
      const ctx=c.getContext('2d'), data=new DataTransfer();
      for (const [name,color] of [['panel-photo.png','#677b94'],['other-photo.png','#af7293']]) {
        ctx.fillStyle=color;ctx.fillRect(0,0,640,480);
        const blob=await new Promise(resolve=>c.toBlob(resolve));
        data.items.add(new File([blob],name,{type:'image/png'}));
      }
      const input=document.querySelector('input[type=file][multiple]');
      input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until('window.__vrcpa.photos.length===2 && document.querySelector(".is-develop")', 'two library photos imported');
    await run("window.__vrcpa.setMode('more')");
    await until('document.querySelector(".comic-page-canvas")', 'return to comic');
    await clickAt(pane);
    await click('.comic-panel-actions button');
    await until('document.querySelector(".comic-picker-photo[aria-label=\'panel-photo.png\']")', 'library picker opened');
    await click(".comic-picker-photo[aria-label='panel-photo.png']");
    await until('!document.querySelector(".comic-picker") && document.querySelector(".comic-panel-edit-photo")', 'edit shortcut available');
    await check(`(()=>{const button=document.querySelector('.comic-panel-edit-photo');
      return button.getBoundingClientRect().bottom< button.nextElementSibling.getBoundingClientRect().top;})()`, 'Edit photo sits above Replace image');
    const replacePoint = await point('.comic-panel-edit-photo + button');
    await until(`${canvasPixel(replacePoint)}[0]===103`, 'image actions are inside the slanted panel');
    fs.writeFileSync(path.join(captureDir, 'edit-photo.png'), (await win.webContents.capturePage()).toPNG());
    await click('.comic-panel-edit-photo');
    await until(`document.querySelector('.is-develop') && (()=>{const source=window.__vrcpa.engine?.getSourceCanvas();
      return source?.getContext('2d').getImageData(0,0,1,1).data[0]===103;})()`, 'shortcut opens linked photo');
    await run("window.__vrcpa.setParams({exposure:-4,crop:{w:.5}})");
    await until('window.__vrcpa.params.exposure === -4', 'photo now has unsaved adjustments');
    await run("window.__vrcpa.setMode('more')");
    await until(`document.querySelector('.is-more') && ${canvasPixel(pane)}.slice(0,3).every(value=>value<60)`, 'comic refreshes the developed photo');
    results.push('Edit photo opens the linked source and returning refreshes unsaved adjustments');
    await run("document.querySelector('.comic-panel-edit-photo').focus()");
    await key('Space'); await until('document.querySelector(".is-develop")', 'keyboard activates edit photo');
    results.push('Edit photo is keyboard accessible');
    assert.deepEqual(errors, []); results.push('No renderer errors');
    fs.writeFileSync(path.join(captureDir, 'results.json'), JSON.stringify({ ok: true, results }, null, 2));
    console.log(JSON.stringify({ ok: true, results }, null, 2));
    win.destroy(); await server.close(); clearTimeout(timer); app.exit(0);
  } catch (error) { console.error(error); if (server) await server.close(); clearTimeout(timer); app.exit(1); }
});
