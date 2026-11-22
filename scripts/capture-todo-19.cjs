const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.setPath('userData', path.resolve('tmp/todo-19-capture-' + process.pid));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let server, win;
  const timeout = setTimeout(() => app.exit(1), 180000);
  const out = path.resolve('task/screenshots/todo-19');
  fs.mkdirSync(out, { recursive: true });
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/tmp/**', '**/task/**'] } } });
    server.middlewares.stack.unshift({ route: '', handle(req, _res, next) { if ((req.url || '').startsWith('/hang.png')) return; next(); } });
    await server.listen();
    const port = server.httpServer.address().port;
    const preload = path.resolve('tmp/todo-19-preload.cjs');
    fs.writeFileSync(preload, 'window.vrcpa = { isDesktop: true, setSettings: async () => {}, retryMeta() {} };');
    win = new BrowserWindow({ show: false, width: 1280, height: 860, webPreferences: { preload, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async (code, label) => {
      for (let i = 0; i < 80; i++) { if (await run(`!!(${code})`)) return; await pause(40); }
      throw new Error('Timeout: ' + label + '\n' + errors.join('\n'));
    };
    await win.loadURL(`http://127.0.0.1:${port}/scripts/capture-todo-19.html`);
    await until('window.__todo19', 'capture page');
    let hangSerial = 0;
    const hangFor = () => `http://127.0.0.1:${port}/hang.png?n=${++hangSerial}`;
    const shot = async (name) => fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
    const checks = [];
    for (const width of [1280, 1920]) {
      await win.setContentSize(width, 860);
      await pause(80);
      for (const theme of ['dark', 'light']) {
        for (const language of ['zh', 'ja', 'en']) {
          await run(`window.__todo19.render(${JSON.stringify(theme)}, ${JSON.stringify(language)}, 'reading', ${JSON.stringify(hangFor())})`);
          await until('document.querySelector(".library-load-status[data-state=meta]") && document.querySelector(".library-card-placeholder")', language + ' reading');
          await pause(180);
          await shot(`${width}-${theme}-${language}-reading`);
          {
            const label = { zh: '筛选', ja: 'フィルター', en: 'Filter' }[language];
            const worldLabel = { zh: '世界', ja: 'ワールド', en: 'World' }[language];
            await run(`(() => { const button = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes(${JSON.stringify(label)})); button && button.click(); })()`);
            await pause(250);
            await run(`(() => { const item = [...document.querySelectorAll('[role="menuitem"]')].find(el => (el.textContent || '').includes(${JSON.stringify(worldLabel)})); item && item.click(); })()`);
            await pause(250);
            await run(`(() => { const item = [...document.querySelectorAll('[role="menuitemcheckbox"], [role="menuitem"], [role="option"]')].find(el => (el.textContent || '').includes('星光天文台')); item && item.click(); })()`);
            await pause(200);
            if (!(await run('!!document.querySelector(".library-meta-filter-pending")'))) {
              const roles = await run(`[...document.querySelectorAll('[role]')].slice(0, 30).map(el => el.getAttribute('role') + ':' + (el.textContent || '').trim().slice(0, 24)).join(' | ')`);
              throw new Error('filter hint missing ' + language + ' ' + roles);
            }
            await shot(`${width}-${theme}-${language}-filter`);
            await win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
            await win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
            await pause(200);
          }
          await run(`window.__todo19.render(${JSON.stringify(theme)}, ${JSON.stringify(language)}, 'errors', ${JSON.stringify(hangFor())})`);
          await until('document.querySelector(".library-load-status[data-state=meta-error]") && document.querySelector(".library-card-thumb-retry")', language + ' errors');
          await pause(120);
          const overflow = await run('window.__todo19.rects().some(card => card.buttonOverflow)');
          if (overflow) throw new Error('Retry button overflows a card at ' + width + ' ' + language);
          await shot(`${width}-${theme}-${language}-errors`);
        }
      }
    }
    await win.setContentSize(1280, 860);
    await run(`window.__todo19.render('dark', 'zh', 'overlay-before', ${JSON.stringify(hangFor())})`);
    await until('document.querySelectorAll(".library-card-world.is-pending").length === 8', 'pending bars');
    await pause(60);
    const before = await run('window.__todo19.rects()');
    await shot('overlay-before');
    await run(`window.__todo19.render('dark', 'zh', 'overlay-after', ${JSON.stringify(hangFor())})`);
    await until('document.querySelectorAll(".library-card-world.is-pending").length === 0 && document.querySelector(".library-card-world")', 'world names');
    await until('[...document.querySelectorAll(".library-card-img-wrap img")].every(img => img.complete && img.naturalWidth)', 'arrived images');
    await pause(200);
    const after = await run('window.__todo19.rects()');
    await shot('overlay-after');
    if (before.length !== after.length) throw new Error('card count changed');
    for (let i = 0; i < before.length; i++) {
      for (const key of ['top', 'left', 'width', 'height']) {
        if (Math.abs(before[i][key] - after[i][key]) > 1) throw new Error(`card ${i} ${key} moved ${before[i][key]} -> ${after[i][key]}`);
      }
    }
    checks.push('card frame stable across thumbnail and world-name arrival');
    await win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await run(`window.__todo19.render('dark', 'en', 'reading', ${JSON.stringify(hangFor())})`);
    await pause(80);
    const motion = await run(`(() => {
      const img = document.querySelector('.library-card-img-wrap img');
      const line = document.querySelector('.library-meta-filter-pending');
      const imgTransition = getComputedStyle(img).transitionDuration;
      return { imgTransition, line: line ? getComputedStyle(line).transitionDuration : 'absent' };
    })()`);
    if (motion.imgTransition !== '0s') throw new Error('reduced motion still transitions images: ' + motion.imgTransition);
    checks.push('reduced motion removes image transition');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    await run(`window.__todo19.render('light', 'ja', 'errors', ${JSON.stringify(hangFor())})`);
    await until('document.querySelector(".library-card-thumb-retry button, .library-card-thumb-retry .button")', 'retry control');
    win.show();
    win.focus();
    await win.webContents.focus();
    const tab = async () => {
      await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
      await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    };
    for (let i = 0; i < 40; i++) {
      const found = await run(`!!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.library-card-thumb-retry'))`);
      if (found) break;
      await tab();
      await pause(30);
    }
    const focus = await run(`(() => {
      const button = document.activeElement;
      const style = getComputedStyle(button);
      return {
        tag: button && button.tagName,
        className: button && button.className,
        attrs: button && button.getAttribute('data-focus-visible'),
        focusVisible: button && button.matches(':focus-visible'),
        outline: style.outlineStyle,
        outlineColor: style.outlineColor,
        outlineWidth: style.outlineWidth,
        shadow: style.boxShadow,
      };
    })()`);
    await pause(400);
    await shot('focus-retry-ja-light');
    const ring = focus.focusVisible || focus.attrs === 'true' || (focus.outline !== 'none' && focus.outlineWidth !== '0px');
    if (!ring) throw new Error('retry focus ring was not reached ' + JSON.stringify(focus));
    checks.push('retry button accepts keyboard focus');
    const frames = path.join(out, 'frames');
    fs.mkdirSync(frames, { recursive: true });
    const frame = async (index) => fs.writeFileSync(path.join(frames, `frame-${String(index).padStart(2, '0')}.png`), (await win.webContents.capturePage()).toPNG());
    await win.setContentSize(1280, 860);
    await run(`window.__todo19.render('dark', 'zh', 'overlay-before', ${JSON.stringify(hangFor())})`);
    await until('document.querySelectorAll(".library-card-world.is-pending").length === 8', 'clip placeholders');
    let frameIndex = 0;
    for (let i = 0; i < 6; i++) { await frame(frameIndex++); await pause(80); }
    await run(`window.__todo19.render('dark', 'zh', 'overlay-after', ${JSON.stringify(hangFor())})`);
    for (let i = 0; i < 10; i++) { await frame(frameIndex++); await pause(80); }
    fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify({ ok: true, checks, before, after, motion, focus, errors }, null, 2));
    win.destroy();
    await server.close();
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { fs.writeFileSync(path.join(out, 'error.txt'), String(error && error.stack || error)); } catch {}
    clearTimeout(timeout);
    app.exit(1);
  }
});
