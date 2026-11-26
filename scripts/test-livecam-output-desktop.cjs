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
const profile = fs.mkdtempSync(path.join(root, 'tmp', 'livecam-output-desktop-'));
const workspace = path.join(profile, 'work');
const pictures = path.join(profile, 'pictures');
fs.mkdirSync(workspace); fs.mkdirSync(pictures);
fs.writeFileSync(path.join(workspace, 'sample.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVR4nGP4z8DAwMDAwAABAwMBjJ9E3AAAAABJRU5ErkJggg==', 'base64'));
fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({
  lastWorkspace: workspace, recent: [workspace], vrcWarned: [workspace.toLowerCase()],
  settings: {
    language: 'zh', theme: 'dark', openLastWorkspace: true, ambientBackground: false,
    livecam: { enabled: true, autoEdit: false, onboardingSeen: true },
    mcp: { enabled: false },
  },
}));

async function main() {
  let fake, win;
  const windows = [], errors = [], messages = [];
  let statusDelayMs = 0;
  const timeout = setTimeout(() => { console.error('Output desktop test timed out', profile); app.exit(1); }, 150_000);
  try {
    const fakeOptions = { oscPort: 0, httpPort: 0, onMessage: (address, [value]) => messages.push([address, value]) };
    fake = await startFakeServer(fakeOptions);
    Object.assign(process.env, {
      VRCPA_USER_DATA: profile,
      VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
      VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
      VRCPA_LIVECAM_FAKE_SPOUT: '1080p', VRCPA_LIVECAM_FAKE_VCAM: '1',
    });
    app.setPath('userData', profile); app.setPath('pictures', pictures);
    class TestWindow extends BrowserWindow {
      constructor(options) {
        super({ ...options, width: 1200, height: 720, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
        windows.push(this);
        const send = this.webContents.send.bind(this.webContents);
        this.webContents.send = (channel, ...args) => {
          if (channel === 'livecam:status' && statusDelayMs && ['starting', 'running'].includes(args[0]?.vcam?.state)) {
            setTimeout(() => { if (!this.isDestroyed()) send(channel, ...args); }, statusDelayMs);
          } else send(channel, ...args);
        };
      }
      show() {}
      maximize() {}
    }
    const load = Module._load;
    Module._load = function (request, ...args) {
      return request === 'electron' ? { ...electron, BrowserWindow: TestWindow } : load.call(this, request, ...args);
    };
    try { require('../electron/main.cjs'); } finally { Module._load = load; }
    app.removeAllListeners('window-all-closed');
    app.on('window-all-closed', () => {});
    await app.whenReady();
    win = windows[0];
    win.webContents.on('console-message', (details) => {
      if (details.level === 'error' || /too many active webgl contexts/i.test(details.message)) errors.push(details.message);
    });
    const run = async (code) => {
      try { return await win.webContents.executeJavaScript(code); }
      catch (error) { throw new Error(`Renderer script failed: ${code}\n${error}\n${errors.join('\n')}`); }
    };
    const until = async (code, label, timeoutMs = 12_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await run(`(async () => Boolean(await (${code})))()`).catch(() => false)) return;
        await delay(50);
      }
      throw new Error(`Timed out: ${label}; ${errors.join('\n')}`);
    };
    const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
    const status = () => run('window.vrcpa.livecam.getStatus()');
    const vc = '.livecam-out-group input[aria-label="虚拟摄像头"]';
    const print = '.livecam-out-group input[aria-label="自动切换 Print 模式"]';
    const quick = '.livecam-hud-tools button[aria-label="虚拟摄像头"]';
    const cameraTab = '.livecam-side-slot:last-child .livecam-side-tabs button:last-child';
    const nextVideo = () => until('document.querySelector(".livecam-hud-info") && document.querySelector(".livecam-canvas").width > 1', 'preview frame');
    const shotMessages = () => messages.filter(([address]) => address === OSC_ADDR.cameraCapture).length;
    const outputOn = () => until('(async () => { const s = (await window.vrcpa.livecam.getStatus()).vcam; return s.state === "running" && s.fps > 3; })()', 'virtual output frames');

    await until('window.__vrcpa?.photoList.length === 1 && document.querySelector("[data-guide=top-livecam]")', 'workspace');
    await click('[data-guide=top-livecam]');
    await until('document.querySelector(".livecam-deck")', 'Live Cam');
    await click(cameraTab);
    await until('document.querySelector(".livecam-out-group") && !document.querySelector(".livecam-out-group input[aria-label=虚拟摄像头]").disabled', 'driver ready');
    assert.equal(await run('document.querySelector(".livecam-cp-scroll").firstElementChild.classList.contains("livecam-out-group")'), true);

    // Output settings remain usable when the avatar has no VL2 parameters.
    fakeOptions.noVl2 = true;
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vl2 === "fail")()', 'missing VL2');
    assert.equal(await run(`document.querySelector(${JSON.stringify(print)}).disabled`), false);
    assert.equal(await run(`document.querySelector(${JSON.stringify(vc)}).disabled`), false);
    fakeOptions.noVl2 = false;
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vl2 === "ok")()', 'VL2 restored');

    await click(print);
    await until('window.__vrcpa.settings().livecam.printMode', 'Print preference');
    const offset = messages.length;
    await click('.livecam-cam-btn');
    await nextVideo();
    await until('document.querySelector(".livecam-cam small")?.textContent.includes("Print")', 'Print subtitle');
    const opening = messages.slice(offset).filter(([address]) => address === OSC_ADDR.cameraMode || address === OSC_ADDR.cameraStreaming);
    assert.deepEqual(opening, [[OSC_ADDR.cameraMode, 2], [OSC_ADDR.cameraStreaming, true], [OSC_ADDR.cameraMode, 5]]);
    const printOffOffset = messages.length;
    await click(print);
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vrcCameraMode === 2)()', 'Stream mode restored');
    await until('document.querySelector(".livecam-cam small")?.textContent.includes("Stream")', 'Stream subtitle restored');
    assert.deepEqual(
      messages.slice(printOffOffset).filter(([address]) => address === OSC_ADDR.cameraMode),
      [[OSC_ADDR.cameraMode, 2]],
    );
    fakeOptions.noVrcPlus = true;
    await click(print);
    await until(`document.body.textContent.includes("需要 VRChat+ 会员") && !document.querySelector(${JSON.stringify(print)}).disabled`, 'non-VRC+ warning');
    assert.equal((await status()).camera, 'on');
    assert.equal((await status()).vrcCameraMode, 2);
    fakeOptions.noVrcPlus = false;

    statusDelayMs = 200;
    await click(vc);
    await outputOn();
    await until('document.querySelector(".livecam-hud-vcam[data-live]") && document.querySelector(".livecam-hud-tools button[aria-label=虚拟摄像头]").getAttribute("aria-pressed") === "true"', 'virtual camera HUD');
    statusDelayMs = 0;
    await delay(250);
    assert.equal((await status()).vcam.width, 1920);
    assert.equal((await status()).vcam.height, 1080);
    assert.equal(await run('document.querySelector(".livecam-hud-tools > :last-child").getAttribute("aria-label")'), '按住查看未调色的画面');
    await run('[...document.querySelectorAll(".livecam-out-group button")].find(e=>e.textContent.trim()==="720P").click(); true');
    await until('(async () => { const s = (await window.vrcpa.livecam.getStatus()).vcam; return s.width === 1280 && s.height === 720 && s.fps > 3; })()', '720p restart');
    await run('[...document.querySelectorAll(".livecam-out-group button")].find(e=>e.textContent.trim()==="60 fps").click(); true');
    await until('window.__vrcpa.settings().livecam.vcam.fps === 60', '60fps preference');
    await outputOn();

    await run('window.__outputCanvas = document.querySelector(".livecam-canvas"); window.__outputGl = window.__outputCanvas.getContext("webgl2"); true');
    const guide = await run('window.__vrcpa.settings().livecam.guide.style');
    const shots = shotMessages();
    for (const mode of ['library', 'develop']) {
      await click(`[data-key="${mode}"]`);
      await until(`document.querySelector('.vrcpa-shell.is-${mode}') && document.querySelector('.livecam-bg-host[hidden]')`, `background ${mode}`);
      await delay(1200);
      assert.equal((await status()).vcam.state, 'running');
      assert.ok((await status()).vcam.fps > 3, `${mode} keeps rendering`);
      await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })); true`);
      await delay(100);
      assert.equal(await run('window.__vrcpa.settings().livecam.guide.style'), guide);
      assert.equal(shotMessages(), shots, 'Hidden Live Cam must not shoot');
      assert.equal(await run('window.__outputCanvas === document.querySelector(".livecam-canvas") && !window.__outputGl.isContextLost()'), true);
    }
    await click('[data-guide=top-livecam]');
    await nextVideo();
    await until('!document.querySelector(".livecam-bg-host[hidden]")', 'returned to same Live Cam');
    assert.equal(await run('window.__outputCanvas === document.querySelector(".livecam-canvas")'), true);

    // Disabling just the local preview must not stop the virtual camera.
    await click('.livecam-blk-session input[aria-label="预览"]');
    await delay(1200);
    assert.ok((await status()).vcam.fps > 3);
    await click('.livecam-blk-session input[aria-label="预览"]');
    await nextVideo();

    const labels = { zh: '虚拟摄像头', en: 'Virtual camera', ja: '仮想カメラ' };
    for (const width of [1200, 1280]) {
      win.setContentSize(width, 720);
      for (const language of ['zh', 'en', 'ja']) for (const theme of ['dark', 'light']) {
        await run(`window.__vrcpa.updateSettings(${JSON.stringify({ language, theme })}); true`);
        await until(`document.documentElement.dataset.theme === '${theme}' && !!document.querySelector('.livecam-out-group input[aria-label="${labels[language]}"]')`, 'translated output panel');
        const layout = await run(`(() => {
          const el = document.documentElement, group = document.querySelector('.livecam-out-group');
          return { size: [el.scrollWidth, el.scrollHeight, innerWidth, innerHeight],
            overflow: group.scrollWidth > group.clientWidth,
            titles: [...document.querySelectorAll('.livecam-deck [title], .livecam-overlay [title]')].filter(e => e.getAttribute('title')?.trim()).length,
            keys: /livecam\\.[a-zA-Z]/.test(document.querySelector('.livecam-bg-host').textContent) };
        })()`);
        assert.deepEqual(layout.size, [width, 720, width, 720], JSON.stringify({ language, theme, layout }));
        assert.equal(layout.overflow, false);
        assert.equal(layout.titles, 0);
        assert.equal(layout.keys, false);
      }
    }
    // Force the camera panel to 280px without changing the application's styles.
    await run(`window.__narrowStyle = document.createElement('style'); window.__narrowStyle.textContent = '.livecam-workspace { grid-template-columns: 264px minmax(0,1fr) 280px; }'; document.head.append(window.__narrowStyle); true`);
    for (const language of ['zh', 'en', 'ja']) {
      await run(`window.__vrcpa.updateSettings({language:'${language}'}); true`);
      await delay(150);
      const measured = await run(`(() => { const p = document.querySelector('.livecam-side-slot:last-child'), g = document.querySelector('.livecam-out-group'); return [p.getBoundingClientRect().width, g.scrollWidth, g.clientWidth]; })()`);
      assert.equal(measured[0], 280);
      assert.ok(measured[1] <= measured[2], `${language} narrow panel: ${measured}`);
    }
    await run('window.__narrowStyle.remove(); window.__vrcpa.updateSettings({language:"zh", theme:"dark"}); true');
    await run('document.fonts.ready.then(()=>true)');
    win.webContents.invalidate();
    await delay(500);
    fs.writeFileSync(path.join(profile, 'stage-c-output.png'), (await win.webContents.capturePage()).toPNG());

    // Driver controls use only the fake implementation; never invoke UAC here.
    await click('.livecam-out-driver button');
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vcam.driver === "not_installed")()', 'fake uninstall');
    assert.equal(await run(`document.querySelector(${JSON.stringify(vc)}).disabled`), true);
    assert.equal((await status()).vcam.state, 'off');
    await click(quick);
    await until('document.body.textContent.includes("请先安装虚拟摄像头驱动")', 'quick toggle routes to install');
    await click('.livecam-out-driver button');
    await until(`!document.querySelector(${JSON.stringify(vc)}).disabled`, 'fake install');

    await click('[data-guide=top-settings] button');
    await until('document.querySelector(".settings-modal [role=tab]")', 'settings');
    await run('[...document.querySelectorAll(".settings-modal [role=tab]")].find(e=>e.textContent.includes("额外功能")).click(); true');
    await until('document.querySelectorAll(".extra-livecam .setting-row").length === 2', 'driver settings row');
    await click('.extra-livecam .setting-row:last-child button');
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vcam.driver === "not_installed")()', 'settings fake uninstall');
    await click('.extra-livecam .setting-row:last-child button');
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vcam.driver === "installed")()', 'settings fake install');
    await click('.settings-modal [data-slot=modal-close-trigger]');
    await until('!document.querySelector("[role=dialog]")', 'settings closed');

    await click(vc); await outputOn();
    const closingOffset = messages.length;
    await click('.livecam-cam-btn');
    await until('(async () => { const s = await window.vrcpa.livecam.getStatus(); return s.camera === "off" && s.vcam.state === "off"; })()', 'camera closes virtual output');
    const closing = messages.slice(closingOffset).filter(([address]) => address === OSC_ADDR.cameraMode || address === OSC_ADDR.cameraStreaming);
    assert.deepEqual(closing, [[OSC_ADDR.cameraStreaming, false], [OSC_ADDR.cameraMode, 1]]);
    assert.equal(await run(`document.querySelector(${JSON.stringify(vc)}).checked`), false);
    await click(vc);
    await until('(async () => (await window.vrcpa.livecam.getStatus()).vcam.state === "running")()', 'prepare output before opening the camera');
    assert.equal(await run(`document.querySelector(${JSON.stringify(vc)}).checked`), true);
    await click('.livecam-cam-btn'); await nextVideo(); await outputOn();
    await click('[data-guide=top-settings] button');
    await until('document.querySelector(".settings-modal [role=tab]")', 'settings for feature disable');
    await run('[...document.querySelectorAll(".settings-modal [role=tab]")].find(e=>e.textContent.includes("额外功能")).click(); true');
    await until('document.querySelectorAll(".extra-livecam .setting-row").length === 2', 'driver row before disable');
    await click('.extra-livecam input[aria-label="VirtualLens2 模式"]');
    await until('(async () => { const s = await window.vrcpa.livecam.getStatus(); return s.camera === "off" && s.vcam.state === "off" && !document.querySelector(".livecam-bg-host") && document.querySelectorAll(".extra-livecam .setting-row").length === 1; })()', 'disable feature stops output and unmounts background view');
    assert.deepEqual(errors, []);
    console.log('Stage C UI: Print/fallback, virtual output, resize, background pages/shortcuts, three languages/two themes, 280px panel, driver controls and shutdown passed');
    console.log('UI screenshot:', path.join(profile, 'stage-c-output.png'));
  } catch (error) {
    if (win && !win.isDestroyed()) {
      fs.writeFileSync(path.join(profile, 'failure.png'), (await win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(profile, 'failure.txt'), await win.webContents.executeJavaScript('document.body.innerText').catch(() => ''));
      console.error('Failure status:', await win.webContents.executeJavaScript('window.vrcpa.livecam.getStatus()').catch(()=>null));
      console.error('Native titles:', await win.webContents.executeJavaScript('[...document.querySelectorAll(".livecam-deck [title], .livecam-overlay [title]")].map(e=>e.outerHTML.slice(0,500))').catch(()=>null));
    }
    throw error;
  } finally {
    await fake?.close();
    for (const window of windows) { window.__allowClose = true; window.destroy(); }
    clearTimeout(timeout);
  }
}

if (process.platform !== 'win32') app.exit(0);
else main().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
