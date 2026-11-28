const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
app.setPath('userData', require('node:path').resolve('tmp/large-library-test-profile'));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { backgroundThrottling: false, offscreen: true } });
  const timeout = setTimeout(() => app.exit(1), 60000);
  try {
    await win.loadURL('http://127.0.0.1:5174/scripts/test-large-library.html');
    let result;
    for (let i = 0; i < 200; i++) {
      result = await win.webContents.executeJavaScript('window.__testResult');
      if (result) break;
      await new Promise(r => setTimeout(r, 200));
    }
    assert.equal(result?.ok, true, JSON.stringify(result));
    const run = code => win.webContents.executeJavaScript(code);
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const point = await run(`(() => {
      const el = document.querySelector('.filmstrip-scroll');
      el.scrollLeft = 2440;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 20) };
    })()`);
    win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    await pause(150);
    const wheelChecks = [];
    for (const [label, deltaX, deltaY, modifiers, direction] of [
      ['mouse wheel moves right', 0, -120, [], 1],
      ['reverse mouse wheel moves left', 0, 120, [], -1],
      ['horizontal trackpad keeps native scrolling', -120, 0, [], 1],
      ['shift-wheel moves right', 0, -120, ['shift'], 1],
    ]) {
      const before = await run('document.querySelector(".filmstrip-scroll").scrollLeft');
      win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX, deltaY, modifiers, canScroll: true });
      let after = before;
      // Native scrolling is applied by the compositor; wait for that single input
      // to land instead of assuming a fixed renderer/compositor scheduling delay.
      for (let i = 0; i < 20; i++) {
        await pause(50);
        after = await run('document.querySelector(".filmstrip-scroll").scrollLeft');
        if ((after - before) * direction > 0) break;
      }
      assert.ok((after - before) * direction > 0, `${label}: ${before} -> ${after}`);
      await pause(100);
      wheelChecks.push(label);
    }
    console.log(JSON.stringify({ ...result, wheelChecks }, null, 2)); clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
});
