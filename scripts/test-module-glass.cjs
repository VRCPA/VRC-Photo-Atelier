const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/module-glass-profile-' + process.pid));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server;
  const timer = setTimeout(() => app.exit(1), 60000);
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**'] } } });
    await server.listen();
    const win = new BrowserWindow({ show: false, frame: false, width: 1500, height: 500, webPreferences: {
      contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false,
    } });
    const run = code => win.webContents.executeJavaScript(code);
    const errors = [], results = [];
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const check = async (condition, label) => { assert.ok(await run(condition), label); results.push(label); };
    const point = key => run(`(()=>{const r=document.querySelector('[data-module="${key}"]').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
    const mouse = async (type, p) => {
      win.webContents.sendInputEvent({ type, ...p, ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) });
      await pause(40);
    };
    const key = async keyCode => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode }); await pause(60);
    };
    const reset = async () => { await run("window.glassTest.setMode('library')"); await pause(300); };
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-module-glass.html`);
    for (let i = 0; i < 150 && !await run('!!document.querySelector("[data-module=more]")'); i++) await pause(40);
    await pause(500); win.webContents.focus();
    let library = await point('library'), develop = await point('develop'), more = await point('more');
    await mouse('mouseMove', develop); await mouse('mouseDown', develop);
    await check("glassTest.mode === 'library'", 'Pointer down does not switch modules');
    await mouse('mouseUp', develop);
    await check("glassTest.mode === 'develop'", 'Short click still selects');
    // Every selected option, including indicator padding, must be a valid pickup target.
    for (const mode of ['library', 'develop', 'livecam', 'more']) {
      await run(`glassTest.setMode('${mode}')`); await pause(300);
      for (const part of ['text', 'icon', 'padding']) {
        const p = await run(`(()=>{const tab=document.querySelector('[data-module="${mode}"]');
          const r=(('${part}'==='icon' && tab.querySelector('svg')) || tab).getBoundingClientRect();
          return {x:Math.round('${part}'==='padding'?r.right-7:r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
        await mouse('mouseMove', p); await mouse('mouseDown', p); await pause(310);
        await check(`glassTest.mode === '${mode}' && document.querySelector('.module-tabs').dataset.glassPhase === 'dragging'`, `Selected ${mode} picks up from ${part}`);
        await mouse('mouseUp', p); await pause(260);
      }
    }
    await reset();
    await mouse('mouseDown', develop); await pause(350);
    await check("glassTest.mode === 'library' && !document.querySelector('.module-tabs').dataset.glassPhase", 'Inactive tab never lifts or selects during a long hold');
    await mouse('mouseMove', more); await mouse('mouseUp', more);
    await check("glassTest.mode === 'library'", 'Dragging from an inactive tab does not start a glass gesture');
    await mouse('mouseDown', develop); await pause(350); await mouse('mouseUp', develop);
    await check("glassTest.mode === 'develop'", 'Holding and releasing an inactive tab still performs a normal click');
    await reset();
    await mouse('mouseDown', library); await pause(310);
    await check(`(()=>{const root=document.querySelector('.module-tabs'), r=root.getBoundingClientRect(),
      rail=root.querySelector('.tabs__list-container').getBoundingClientRect(), s=getComputedStyle(root,'::before');
      const top=r.top+parseFloat(s.top), bottom=top+parseFloat(s.height);
      return rail.top-top>2 && bottom-rail.bottom>2 && Math.abs((rail.top-top)-(bottom-rail.bottom))<.5})()`,
      'Glass extends equally above and below the rail');
    await check(`([...document.querySelectorAll('.module-tabs, .module-tabs *')]).every(el => getComputedStyle(el).getPropertyValue('app-region') === 'no-drag')`,
      'All tab hit surfaces exclude native window dragging');
    // Check the rendered optical centre: DOM geometry cannot detect filter displacement.
    const refraction = await run(`(()=>{const root=document.querySelector('.module-tabs'), marker=document.createElement('span');
      marker.id='glass-centre-marker'; marker.style.cssText='position:absolute;left:50%;top:50%;width:4px;height:4px;transform:translate(-50%,-50%);background:#ff00ff;pointer-events:none';
      root.querySelector('[aria-selected=true]').append(marker);
      const filter=root.style.getPropertyValue('--module-glass-refraction');
      root.style.setProperty('--module-glass-refraction','blur(0px)');return filter})()`);
    await pause(200);
    const markerCentre = picture => {
      const bitmap = picture.toBitmap(), width = picture.getSize().width;
      let x = 0, y = 0, count = 0;
      for (let i = 0; i < bitmap.length; i += 4) {
        if (bitmap[i] > 200 && bitmap[i+1] < 90 && bitmap[i+2] > 200) {
          x += (i / 4) % width; y += Math.floor(i / 4 / width); count++;
        }
      }
      assert.ok(count > 0, 'Optical centre marker is visible');
      return { x: x/count, y: y/count };
    };
    const flatCentre = markerCentre(await win.webContents.capturePage());
    await run(`document.querySelector('.module-tabs').style.setProperty('--module-glass-refraction',${JSON.stringify(refraction)})`);
    await pause(80);
    const glassCentre = markerCentre(await win.webContents.capturePage());
    await run("document.getElementById('glass-centre-marker').remove()");
    assert.ok(Math.hypot(glassCentre.x-flatCentre.x, glassCentre.y-flatCentre.y) < .5,
      `Glass must preserve label centre: ${JSON.stringify({flatCentre,glassCentre})}`);
    results.push('Refraction preserves the rendered label centre');
    await mouse('mouseMove', develop); await mouse('mouseMove', { x: more.x - 15, y: more.y });
    await check("glassTest.mode === 'library' && document.querySelector('.module-tabs').dataset.glassPhase === 'dragging'", 'Long hold and multi-tab drag only preview');
    const capture = path.resolve('tmp/screenshots/module-glass'); fs.mkdirSync(capture, { recursive: true });
    const crop = await run(`(()=>{const r=document.querySelector('.module-tabs').getBoundingClientRect();return {x:Math.floor(r.left-16),y:0,width:Math.ceil(r.width+32),height:60}})()`);
    fs.writeFileSync(path.join(capture, 'dragging.png'), (await win.webContents.capturePage(crop)).toPNG());
    // Pixel evidence, not just CSS presence: the backdrop must actually be displaced.
    await run("document.querySelector('.module-tabs .tabs__list-container').style.background = 'repeating-linear-gradient(90deg, #465f74 0 3px, #a3b0b9 3px 6px)'");
    await pause(80);
    const refracted = await win.webContents.capturePage(crop);
    fs.writeFileSync(path.join(capture, 'refraction-on.png'), refracted.toPNG());
    await run("document.querySelector('.module-tabs').style.setProperty('--module-glass-refraction', 'blur(0px)')");
    await pause(80);
    const flat = await win.webContents.capturePage(crop);
    fs.writeFileSync(path.join(capture, 'refraction-off.png'), flat.toPNG());
    const a = refracted.toBitmap(), b = flat.toBitmap();
    let changedPixels = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]) > 30) changedPixels++;
    assert.ok(changedPixels > 80, `Rim must refract background pixels (${changedPixels} changed)`);
    results.push(`Backdrop refraction changes ${changedPixels} diagnostic pixels`);
    await run("document.querySelector('.module-tabs .tabs__list-container').style.background=''");
    await mouse('mouseUp', more);
    await check("glassTest.mode === 'more'", 'Release commits the drop target');
    await pause(620);
    await check("!document.querySelector('.module-tabs').dataset.glassPhase", 'Snap finishes and restores the standard indicator');
    await reset();
    await mouse('mouseDown', library); await pause(310); await mouse('mouseMove', more); await key('Escape'); await mouse('mouseUp', more);
    await check("glassTest.mode === 'library'", 'Escape cancels a selected-tab drag');
    await mouse('mouseDown', library); await pause(310); await mouse('mouseMove', { x: more.x, y: more.y + 130 });
    await mouse('mouseUp', { x: more.x, y: more.y + 130 });
    await check("glassTest.mode === 'library'", 'Release well outside the track cancels');
    await mouse('mouseDown', library); await pause(310); await mouse('mouseMove', more);
    await run("window.dispatchEvent(new Event('blur'))"); await mouse('mouseUp', more);
    await check("glassTest.mode === 'library'", 'Window blur cancels');
    await mouse('mouseDown', library); await mouse('mouseMove', more); await pause(310); await mouse('mouseUp', more);
    await check("glassTest.mode === 'library'", 'Movement before long-press threshold does not accidentally select');
    await run("document.querySelector('[data-module=library]').focus()"); await key('Right');
    await check("glassTest.mode === 'develop'", 'HeroUI arrow-key navigation still works');
    await reset();
    await run('glassTest.setEnabled(false)'); await pause(120);
    more = await point('more'); library = await point('library');
    await mouse('mouseDown', library); await pause(310); await mouse('mouseMove', more); await mouse('mouseUp', more);
    await check("glassTest.mode === 'more' && !document.querySelector('[data-module=livecam]')", 'Three-tab layout targets visible options correctly');
    await pause(300);
    fs.writeFileSync(path.join(capture, 'settled.png'), (await win.webContents.capturePage()).toPNG());
    await run("document.documentElement.dataset.theme='light'"); await reset();
    library = await point('library'); more = await point('more');
    await mouse('mouseDown', library); await pause(460); await mouse('mouseMove', more);
    const lightCrop = await run(`(()=>{const r=document.querySelector('.module-tabs').getBoundingClientRect();return {x:Math.floor(r.left-16),y:0,width:Math.ceil(r.width+32),height:60}})()`);
    fs.writeFileSync(path.join(capture, 'dragging-light.png'), (await win.webContents.capturePage(lightCrop)).toPNG());
    await mouse('mouseUp', more);
    // Exercise the real application too: the previous fixture did not reproduce the reported pickup failure.
    await run("import('/src/settings/settings.ts').then(m=>m.updateSettings({language:'ja',theme:'dark'}))");
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/`);
    for (let i = 0; i < 250 && !await run('!!document.querySelector("[data-module=more]")'); i++) await pause(40);
    await pause(500);
    for (const mode of ['library', 'develop', 'more']) {
      const p = await point(mode);
      await mouse('mouseMove', p); await mouse('mouseDown', p); await mouse('mouseUp', p); await pause(300);
      await mouse('mouseDown', p); await pause(460);
      await check(`document.querySelector('[data-module="${mode}"]').getAttribute('aria-selected') === 'true' && document.querySelector('.module-tabs').dataset.glassPhase === 'dragging'`,
        `Actual App: selected ${mode} lifts after ordinary click selection`);
      await mouse('mouseUp', p); await pause(260);
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, results }, null, 2));
    win.destroy(); await server.close(); clearTimeout(timer); app.exit(0);
  } catch (error) { console.error(error); if (server) await server.close(); clearTimeout(timer); app.exit(1); }
});
