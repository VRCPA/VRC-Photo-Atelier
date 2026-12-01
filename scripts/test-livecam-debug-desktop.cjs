'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');
const electron = require('electron');
const { app, BrowserWindow } = electron;
const { startFakeServer } = require('./fake-vrchat-osc.cjs');
const { OSC_ADDR } = require('../electron/livecam/session.cjs');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
const profile = fs.mkdtempSync(path.join(root, 'tmp', 'livecam-debug-desktop-'));
const workspace = path.join(profile, 'work');
fs.mkdirSync(workspace);
fs.writeFileSync(path.join(workspace, 'sample.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVR4nGP4z8DAwMDAwAABAwMBjJ9E3AAAAABJRU5ErkJggg==', 'base64'));
fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({
  lastWorkspace: workspace, recent: [workspace], vrcWarned: [workspace.toLowerCase()],
  settings: {
    language: 'ja', theme: 'dark', openLastWorkspace: true, ambientBackground: false,
    livecam: { enabled: true, autoEdit: false, onboardingSeen: true }, mcp: { enabled: false },
  },
}));

async function main() {
  let fake, win;
  const windows = [], errors = [];
  const timeout = setTimeout(() => { console.error('Debug desktop test timed out', profile); app.exit(1); }, 60000);
  try {
    fake = await startFakeServer({ oscPort: 0, httpPort: 0 });
    Object.assign(process.env, {
      VRCPA_USER_DATA: profile,
      VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
      VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
      VRCPA_LIVECAM_FAKE_SPOUT: '1', VRCPA_LIVECAM_FAKE_VCAM: '1',
    });
    app.setPath('userData', profile);
    class TestWindow extends BrowserWindow {
      constructor(options) {
        super({ ...options, width: 1200, height: 720, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
        windows.push(this);
      }
      show() {}
      maximize() {}
    }
    const load = Module._load;
    Module._load = function (request, ...args) {
      return request === 'electron' ? { ...electron, BrowserWindow: TestWindow } : load.call(this, request, ...args);
    };
    try { require('../electron/main.cjs'); } finally { Module._load = load; }
    await app.whenReady();
    win = windows[0];
    win.webContents.on('console-message', (details) => { if (details.level === 'error') errors.push(details.message); });
    const run = (code) => win.webContents.executeJavaScript(code, true);
    const until = async (code, label) => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        if (await run(`(async () => Boolean(await (${code})))()`).catch(() => false)) return;
        await delay(40);
      }
      assert.fail(`Timed out: ${label}\n${errors.join('\n')}`);
    };
    const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
    const debug = () => run('window.vrcpa.livecam.getDebug()');
    const open = async () => { await click('.livecam-debug-btn'); await until('document.querySelector(".livecam-debug-window")', 'debug window'); };
    const close = async () => { await click('.livecam-debug-window [data-slot=modal-close-trigger]'); await until('!document.querySelector(".livecam-debug-window")', 'debug closed'); };
    const shots = path.join(root, 'tmp', 'screenshots', 'livecam-debug');
    const screenshot = async (name) => {
      win.webContents.invalidate();
      await delay(200); // Let offscreen Chromium paint the current UI after transitions.
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG());
    };

    await until('window.__vrcpa?.photoList.length === 1 && document.querySelector("[data-guide=top-livecam]")', 'workspace');
    await run('localStorage.setItem("vrcpa.vl2.connectionTourSeen", "1"); true');
    await click('[data-guide=top-livecam]');
    await until('document.querySelector(".vrcpa-shell.is-livecam") && document.querySelector(".livecam-debug-btn") && (await window.vrcpa.livecam.getStatus()).osc === "ok"', 'camera controls');
    assert.equal((await debug()).enabled, false, 'recording starts off');
    assert.ok(await run(`(() => {
      const title = document.querySelector('.livecam-blk-move h3');
      const trigger = document.querySelector('.livecam-debug-btn');
      return title.textContent === 'カメラ位置' && trigger.getBoundingClientRect().left >= title.getBoundingClientRect().right;
    })()`), 'Debug is immediately to the right of the position title');
    await screenshot('position-button-ja-dark');
    await open();
    await until('document.querySelector(".livecam-debug-window input")?.disabled === false', 'debug loaded');
    assert.equal(await run('document.querySelectorAll(".livecam-debug-window pre, .livecam-debug-window textarea").length'), 0, 'no log text box');
    assert.equal((await debug()).readbackEnabled, false, 'extra confirmation starts off');
    assert.equal(await run('document.querySelectorAll(".livecam-debug-window input")[1].disabled'), true, 'confirmation disabled while stopped');
    await click('.livecam-debug-window input');
    await until('(await window.vrcpa.livecam.getDebug()).enabled === true && document.querySelector(".livecam-debug-dot")', 'recording enabled');
    const logPath = (await debug()).filePath;
    assert.ok(logPath.endsWith('.txt'));
    await close();
    assert.equal((await debug()).enabled, true, 'closing does not stop recording');
    await run('window.vrcpa.livecam.setVl2("distance", 0.375)');
    await until('(await window.vrcpa.livecam.getDebug()).count >= 1', 'TXT is written while dialog is closed');
    await open();
    await until('document.querySelector(".livecam-debug-window").textContent.includes(".txt")', 'log file path displayed');
    await until('document.querySelectorAll(".livecam-debug-window input")[1].disabled === false', 'confirmation toggle enabled');
    await run('document.querySelectorAll(".livecam-debug-window input")[1].click(); true');
    await until('(await window.vrcpa.livecam.getDebug()).readbackEnabled === true', 'optional confirmation enabled');
    await run('window.vrcpa.livecam.setVl2("afMode", 1)');
    await until('(await window.vrcpa.livecam.getDebug()).count >= 3', 'target parameter confirmation written');
    await run('document.querySelectorAll(".livecam-debug-window input")[1].click(); true');
    await until('(await window.vrcpa.livecam.getDebug()).readbackEnabled === false', 'optional confirmation disabled');
    await screenshot('recording-ja-dark');
    await click('.livecam-debug-window input');
    await until('(await window.vrcpa.livecam.getDebug()).enabled === false', 'recording stopped and flushed');
    const text = fs.readFileSync(logPath, 'utf8');
    assert.match(text, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}/, 'local date and time include milliseconds');
    assert.match(text, /SEND.*SENT/);
    assert.match(text, /CONFIRM MATCH/);
    assert.equal(text.split('\n').filter(line => line.includes('CONFIRM MATCH')).length, 1);
    assert.ok(text.includes(OSC_ADDR.vl2Distance) && text.includes('0.375'));
    assert.ok(!text.includes(OSC_ADDR.camX), 'full-tree reads do not appear in TXT');
    assert.equal(await run('document.querySelector(".livecam-debug-window").textContent.includes("/avatar/parameters/")'), false, 'log contents are not rendered');
    await run('window.vrcpa.livecam.setVl2("distance", 0.5)');
    await delay(600);
    assert.equal(fs.readFileSync(logPath, 'utf8'), text, 'stopping freezes the TXT file');

    for (const [language, theme, width] of [['ja', 'dark', 960], ['en', 'light', 1200], ['zh', 'dark', 1200]]) {
      win.setSize(width, 720);
      await run(`window.__vrcpa.updateSettings({ language: ${JSON.stringify(language)}, theme: ${JSON.stringify(theme)} }); true`);
      await delay(180);
      assert.ok(await run(`(() => {
        const dialog = document.querySelector('.livecam-debug-window');
        const box = dialog.getBoundingClientRect();
        return !dialog.textContent.includes('livecam.debug.') && dialog.scrollWidth <= dialog.clientWidth + 1
          && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
      })()`), `dialog fits and is localized in ${language} at ${width}px`);
      await screenshot(`stopped-${language}-${theme}`);
    }
    await close();
    assert.deepEqual(errors, [], 'no renderer errors');
    console.log('Debug desktop: position, send-only TXT persistence, hidden recording, stop, no log text box, three languages and compact layout passed');
  } catch (error) {
    if (win && !win.isDestroyed()) fs.writeFileSync(path.join(profile, 'failure.png'), (await win.webContents.capturePage()).toPNG());
    console.error('Debug desktop artifacts:', profile);
    throw error;
  } finally {
    clearTimeout(timeout);
    if (fake) await fake.close();
    if (win && !win.isDestroyed()) win.__allowClose = true;
    app.quit();
  }
}

if (process.platform !== 'win32') app.exit(0);
else main().catch((error) => { console.error(error); app.exit(1); });
