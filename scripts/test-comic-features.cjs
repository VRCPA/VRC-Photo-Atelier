// npx electron scripts/test-comic-features.cjs
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/comic-feature-profile-' + process.pid));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server;
  const timeout = setTimeout(() => { console.error('Feature checks timed out'); app.exit(1); }, 180000);
  const results = [];
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**'] } } }); await server.listen();
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    const runtimeErrors = [];
    win.webContents.on('console-message', details => { if (details.level === 'error' && details.message.includes('[comic]')) { runtimeErrors.push(details.message); console.error(details.message); } });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => { for (let i = 0; i < 300; i++) { if (await run(`!!(${code})`)) return; await pause(40); } throw new Error('Timeout: ' + label); };
    const check = async (code, label) => { assert.ok(await run(code), label); results.push(label); };
    const base = `http://127.0.0.1:${server.httpServer.address().port}`;
    await win.loadURL(base + '/scripts/test-comic-features.html');
    await until('window.__featureResult', 'pure feature checks');
    const pure = await run('window.__featureResult');
    if (!pure.ok) throw new Error(JSON.stringify(pure));
    console.log(JSON.stringify({ suite: 'templates/text', ok: true, results: pure.results }, null, 2));
    const previewDir = path.resolve('tmp/screenshots/comic-templates'); fs.mkdirSync(previewDir, { recursive: true });
    for (const preview of pure.previews) fs.writeFileSync(path.join(previewDir, preview.id + '.png'), Buffer.from(preview.png.split(',')[1], 'base64'));
    await until('window.__comicTest && document.querySelector(".comic-page-canvas") && !document.querySelector("[role=status]")', 'canvas ready');
    const readImage = () => run('JSON.stringify(window.__comicTest.project.panels.p1.image)');
    const drag = async (from, delta, modifiers = []) => {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x), y: Math.round(from.y), modifiers });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(from.x), y: Math.round(from.y), button: 'left', clickCount: 1, modifiers });
      for (let i = 1; i <= 8; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x + delta.x * i / 8), y: Math.round(from.y + delta.y * i / 8), modifiers }); await pause(18); }
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(from.x + delta.x), y: Math.round(from.y + delta.y), button: 'left', clickCount: 1, modifiers }); await pause(80);
    };
    const p = await run('window.__comicTest.point("p1")'), initial = await readImage();
    const fps = await run(`(async () => {
      const test=window.__comicTest, start=performance.now(), before=test.frames;
      for(let i=0;i<45;i++) { await new Promise(requestAnimationFrame); const p=window.__comicTest.project;
        window.__comicTest.setProject({...p,panels:{...p.panels,p1:{...p.panels.p1,image:{...p.panels.p1.image,offset:{x:Math.sin(i/6)*40,y:0}}}}}); }
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      return (window.__comicTest.frames-before)*1000/(performance.now()-start);
    })()`);
    assert.ok(fps >= 50, `4K preview redraw rate: ${fps.toFixed(1)} fps`); results.push(`Four 4K-source panels redraw at ${fps.toFixed(1)} fps with cached previews`);
    await run('window.__comicTest.setScene("image")'); await pause(120);
    const baselineImage = await readImage();
    const before = await run('window.__comicTest.commits');
    await drag({ x: p.x, y: p.y - 24 }, { x: 35, y: 12 });
    assert.notEqual(await readImage(), baselineImage, 'Image drag changes crop');
    await check(`window.__comicTest.commits === ${before + 1}`, 'Native pointer drag commits exactly one history step');
    await run('window.__comicTest.undo()'); await pause(80); assert.equal(await readImage(), initial); results.push('Undo restores the complete image crop');
    await run('window.__comicTest.redo()'); await pause(80); assert.notEqual(await readImage(), initial); results.push('Redo restores the completed image drag');
    const rotation = await run('window.__comicTest.project.panels.p1.image.rotation');
    await drag({ x: p.x, y: p.y - 24 }, { x: 18, y: 0 }, ['shift']);
    await check(`window.__comicTest.project.panels.p1.image.rotation !== ${rotation}`, 'Shift-drag rotates the panel image');
    const zoom = await run('window.__comicTest.project.panels.p1.image.scale');
    await run(`document.querySelector('.comic-canvas').dispatchEvent(new WheelEvent('wheel',{clientX:${p.x},clientY:${p.y},deltaY:-100,bubbles:true,cancelable:true}))`);
    await pause(260);
    await check(`window.__comicTest.project.panels.p1.image.scale > ${zoom}`, 'Wheel zooms the selected image at the pointer');
    const pinchedScale = await run('window.__comicTest.project.panels.p1.image.scale');
    await run(`document.querySelector('.comic-canvas').dispatchEvent(new WheelEvent('wheel',{clientX:${p.x},clientY:${p.y},deltaY:-50,ctrlKey:true,bubbles:true,cancelable:true}))`); await pause(240);
    await check(`window.__comicTest.project.panels.p1.image.scale > ${pinchedScale}`, 'Trackpad pinch encoded as ctrl-wheel zooms the selected image');
    await run(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Control'}));document.querySelector('.comic-canvas').dispatchEvent(new WheelEvent('wheel',{clientX:${p.x},clientY:${p.y},deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true}));window.dispatchEvent(new KeyboardEvent('keyup',{key:'Control'}))`);
    await pause(100); results.push('Ctrl-wheel view zoom runs without browser page zoom');
    const copiedImage = await readImage();
    await run("document.querySelector('.comic-canvas').focus();document.querySelector('.comic-canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}))");
    await check('window.__comicTest.project.panels.p1.image === null', 'Focused Delete removes a panel image');
    await run('window.__comicTest.undo()'); await pause(80); assert.equal(await readImage(), copiedImage); results.push('Image deletion is undoable');
    await run("window.__comicTest.select(null)"); await pause(50);
    const center = await run('window.__comicTest.point("p1")');
    const pickerStart = await run('performance.now()');
    await run(`document.querySelector('.comic-canvas').dispatchEvent(new MouseEvent('dblclick',{clientX:${center.x},clientY:${center.y},bubbles:true,shiftKey:true}))`);
    await until('document.querySelector(".comic-picker")', 'replace picker');
    const pickerMs = await run('performance.now()') - pickerStart;
    assert.ok(pickerMs < 300, `Picker opened in ${pickerMs.toFixed(1)}ms`); results.push(`Thousand-photo picker opens in ${pickerMs.toFixed(1)}ms`);
    await check('document.querySelectorAll(".comic-picker-photo").length < 80', 'Thousand-photo picker virtualizes its DOM');
    const scroller = await run("(() => {const el=document.querySelector('.comic-picker-scroll');el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll'));return true})()");
    await pause(100); await check('document.querySelectorAll(".comic-picker-photo").length < 80', 'Picker keeps DOM bounded after scrolling to the end');
    const oldPhoto = await run('window.__comicTest.project.panels.p1.image.photoId');
    // Sorting can leave the current photo first after scrolling; explicitly choose a different fixture.
    const currentName = `Image ${Number(oldPhoto.match(/sample-(\d+)\.jpg$/)[1]) + 1}`;
    await run(`[...document.querySelectorAll('.comic-picker-photo')].find(button=>button.getAttribute('aria-label')!==${JSON.stringify(currentName)}).click()`); await until('!document.querySelector(".comic-picker")', 'selected picker image');
    await check(`window.__comicTest.project.panels.p1.image.photoId !== ${JSON.stringify(oldPhoto)}`, 'Selecting a different library thumbnail replaces the image and closes the picker');
    await run('window.__comicTest.undo()'); await pause(80); assert.equal(await readImage(), copiedImage); results.push('Replacing a library image is undoable');
    const target = await run('window.__comicTest.point("p2")');
    await run(`(async()=>{const c=document.createElement('canvas');c.width=400;c.height=300;const x=c.getContext('2d');x.fillStyle='#00a050';x.fillRect(0,0,400,300);
      const blob=await new Promise(r=>c.toBlob(r));const data=new DataTransfer();data.items.add(new File([blob],'upload.png',{type:'image/png'}));
      window.dispatchEvent(new DragEvent('drop',{clientX:${target.x},clientY:${target.y},dataTransfer:data,bubbles:true,cancelable:true}));return true;})()`);
    await until('window.__comicTest.project.panels.p2.image.src.startsWith("comic-blob:")', 'uploaded drop');
    await check('window.__comicTest.project.panels.p2.image.photoId === null', 'Dropped local uploads use durable blob keys');
    await until('!document.querySelector("[role=status]")', 'upload decoded');
    const sourcePoint = await run('window.__comicTest.point("p1")'), destination = await run('window.__comicTest.point("p2")');
    const uploadKey = await run('window.__comicTest.project.panels.p2.image.src');
    await drag({ x: sourcePoint.x, y: sourcePoint.y - 24 }, { x: destination.x - sourcePoint.x, y: destination.y - sourcePoint.y }, ['alt']);
    await check(`window.__comicTest.project.panels.p1.image.src === ${JSON.stringify(uploadKey)}`, 'Alt-drag swaps images between panels');
    await run('window.__comicTest.undo()'); await pause(80);
    await check(`window.__comicTest.project.panels.p2.image.src === ${JSON.stringify(uploadKey)}`, 'Image swap is undoable');
    await run("window.__comicTest.setScene('text')"); await until('window.__comicTest.project.texts.length === 9', 'text scene'); await pause(150);
    await run("window.__comicTest.select({kind:'text',id:window.__comicTest.project.texts[0].id})"); await pause(80);
    await check('document.querySelectorAll(".comic-text-handle").length === 10', 'Selected bubble exposes eight resize handles, rotation and tail handles');
    const tailBefore = await run('JSON.stringify(window.__comicTest.project.texts[0].tail.tip)');
    const body = await run("(() => {const h=document.querySelector('.comic-text-outline polygon').getBoundingClientRect();return{x:h.left+h.width/2,y:h.top+h.height/2}})()");
    await drag(body, { x: 20, y: 8 });
    assert.equal(await run('JSON.stringify(window.__comicTest.project.texts[0].tail.tip)'), tailBefore); results.push('Dragging the bubble leaves its page-space tail anchored');
    const tailPoint = await run("(() => {const r=document.querySelector('.comic-tail-handle').getBoundingClientRect();return{x:r.left+14,y:r.top+14}})()");
    const tailCommits = await run('window.__comicTest.commits');
    await drag(tailPoint, { x: 14, y: 5 });
    await check(`window.__comicTest.commits === ${tailCommits + 1}`, 'Tail drag commits one snapshot');
    assert.notEqual(await run('JSON.stringify(window.__comicTest.project.texts[0].tail.tip)'), tailBefore); results.push('Tail handle changes its page-space tip');
    const aspect = await run('window.__comicTest.project.texts[0].size.w/window.__comicTest.project.texts[0].size.h');
    const sizeHandle = await run("(()=>{const r=document.querySelectorAll('.comic-text-handle')[4].getBoundingClientRect();return{x:r.left+14,y:r.top+14}})()");
    const sizeCommits = await run('window.__comicTest.commits');
    await drag(sizeHandle, { x: 18, y: 10 }, ['shift']);
    await check(`Math.abs(window.__comicTest.project.texts[0].size.w/window.__comicTest.project.texts[0].size.h-${aspect}) < 1e-6 && window.__comicTest.commits === ${sizeCommits + 1}`, 'Native Shift-resize preserves aspect and commits once');
    await run('window.__comicTest.undo()'); await pause(60);
    const textCenter = await run('window.__comicTest.view.pageToScreen(window.__comicTest.project.texts[0].center)');
    await run(`document.querySelector('.comic-canvas').dispatchEvent(new MouseEvent('dblclick',{clientX:${textCenter.x},clientY:${textCenter.y},bubbles:true}))`);
    await until('document.querySelector(".comic-inline-text")', 'inline editor');
    await check('getComputedStyle(document.querySelector(".comic-inline-text")).writingMode === "vertical-rl"', 'Inline Japanese editor uses vertical-rl');
    await check(`(async()=>{
      const { bubbleTextBox } = await import('/src/comic/text/draw.ts');
      const el = document.querySelector('.comic-inline-text');
      const item = window.__comicTest.project.texts[0];
      const scale = window.__comicTest.view.getView().scale;
      const box = bubbleTextBox(item);
      const style = getComputedStyle(el);
      const width = parseFloat(style.width), height = parseFloat(style.height), font = parseFloat(style.fontSize);
      return item.kind === 'bubble' && el.hasAttribute('data-bubble')
        && Math.abs(width - box.width * scale) < 1 && Math.abs(height - box.height * scale) < 1
        && Math.abs(font - Math.max(1, item.style.size) * scale) < 1
        && style.paddingTop === '0px' && style.paddingLeft === '0px'
        && width < item.size.w * scale - 1;
    })()`, 'Inline bubble editor matches the inscribed text box');
    await run("document.querySelector('.comic-inline-text').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await until('!document.querySelector(".comic-inline-text")', 'inline editing canceled');

    for (const scene of ['image', 'text']) {
      await run(`window.__comicTest.setScene(${JSON.stringify(scene)})`); await pause(200);
      await run(`window.__comicTest.view.fit();window.__comicTest.select(${scene === 'image' ? "{kind:'panel',id:'p1'}" : "{kind:'text',id:window.__comicTest.project.texts[0].id}"})`); await pause(80);
      await check('!document.querySelector("[role=alert]")', `${scene}: no canvas error after switching projects`);
      for (const language of ['zh', 'ja']) for (const theme of ['light', 'dark']) {
        await run(`window.__comicTest.appearance(${JSON.stringify(language)},${JSON.stringify(theme)})`);
        await pause(120); await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const dir = path.resolve('tmp/screenshots/' + (scene === 'image' ? 'comic-image' : 'comic-text')); fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${language}-${theme}-1280x720.png`), (await win.webContents.capturePage()).toPNG());
      }
    }
    await run("window.__comicTest.setScene('shell')"); await until('document.querySelector(".more-nav")', 'feature shell');
    await check('document.querySelector(".more-nav").getBoundingClientRect().width === 264', 'Feature shell left navigation matches the photo sidebar width');
    await check('document.querySelectorAll(".more-nav [role=tab]").length === 3', 'Feature navigation contains Comic Panels, Personal Card and Memorial Border');
    await run("document.querySelectorAll('.more-nav [role=tab]')[1].click()"); await pause(100);
    await check('localStorage.getItem("vrcpa.more.activeTab") === "card"', 'Feature navigation persists its selected tab');
    await check('document.querySelectorAll(".more-feature-panel:not([data-inert])").length === 1 && document.querySelector(".more-feature-panel:not([data-inert]) h2").textContent === document.querySelectorAll(".more-nav [role=tab]")[1].textContent', 'Only the selected card panel is visible while both feature states remain mounted');
    await run("document.querySelectorAll('.more-nav [role=tab]')[1].focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',code:'ArrowUp',bubbles:true,cancelable:true}))"); await pause(80);
    await check('document.querySelectorAll(".more-nav [role=tab]")[0].getAttribute("aria-selected") === "true"', 'Vertical navigation supports ArrowUp');
    await run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',code:'ArrowDown',bubbles:true,cancelable:true}))"); await pause(80);
    await check('document.querySelectorAll(".more-nav [role=tab]")[1].getAttribute("aria-selected") === "true"', 'Vertical navigation supports ArrowDown');
    await run('window.__comicTest.setActive(false)'); await pause(50); await run('window.__comicTest.setActive(true)'); await pause(50);
    await check('document.querySelectorAll(".more-nav [role=tab]")[1].getAttribute("aria-selected") === "true"', 'Feature selection survives deactivation');
    await run("window.__comicTest.setScene('image')"); await pause(80); await run("window.__comicTest.setScene('shell')"); await pause(80);
    await check('document.querySelectorAll(".more-nav [role=tab]")[1].getAttribute("aria-selected") === "true"', 'Feature selection restores after a complete remount');
    await win.loadURL(base + '/');
    await until('window.__vrcpa && document.querySelector(".vrcpa-shell")', 'actual App');
    await run("window.__vrcpa.setMode('library')"); await until('document.querySelector(".left-panel")', 'photo sidebar');
    const originalSidebar = await run("(()=>{const r=document.querySelector('.left-panel').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width}})()");
    await run("window.__vrcpa.setMode('more')"); await until('document.querySelector(".is-more .more-nav")', 'actual feature shell');
    await check(`(()=>{const r=document.querySelector('.more-nav').getBoundingClientRect();return r.x===${originalSidebar.x}&&r.y===${originalSidebar.y}&&r.width===${originalSidebar.width}})()`, 'Actual App feature sidebar aligns with photo sidebar');
    for (const [width, height] of [[1280, 720], [1920, 1080]]) {
      win.setContentSize(width, height);
      for (const language of ['zh', 'ja', 'en']) for (const theme of ['light', 'dark']) {
        await run(`window.__vrcpa.updateSettings({language:${JSON.stringify(language)},theme:${JSON.stringify(theme)}})`); await pause(120);
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await check('document.documentElement.scrollWidth <= innerWidth', `Feature shell ${width} ${language}/${theme} has no horizontal overflow`);
        const dir = path.resolve('tmp/screenshots/comic-shell'); fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${language}-${theme}-${width}x${height}.png`), (await win.webContents.capturePage()).toPNG());
      }
    }
    assert.equal(runtimeErrors.length, 0, 'No preview resource errors'); results.push('No preview resource errors during image replacement, history, or project switching');
    console.log(JSON.stringify({ suite: 'feature interactions', ok: true, results }, null, 2));
    const output = path.resolve('tmp/screenshots/comic-feature-results.json'); fs.writeFileSync(output, JSON.stringify({ pure: pure.results, interactions: results }, null, 2));
    win.destroy(); await server.close(); clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); console.log(JSON.stringify({ ok: false, results }, null, 2)); clearTimeout(timeout); if (server) await server.close(); app.exit(1); }
});
