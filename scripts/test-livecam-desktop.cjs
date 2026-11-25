'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');
const electron = require('electron');
const { app, BrowserWindow, nativeImage } = electron;
const { startFakeServer } = require('./fake-vrchat-osc.cjs');
const { OSC_ADDR } = require('../electron/livecam/session.cjs');
const { sidecarExt } = require('../electron/brand.json');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'tmp');
const stressSeconds = Number(process.env.VRCPA_TEST_LIVECAM_STRESS_SECONDS ?? 0);
const keyboardOnly = process.argv.includes('--keyboard-only');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'livecam-desktop-'));
const workspace = path.join(profile, 'work');
const pictures = path.join(profile, 'pictures');
const album = path.join(pictures, 'VRChat');
for (const dir of [workspace, album]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(workspace, 'sample.png'), Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVR4nGP4z8DAwMDAwAABAwMBjJ9E3AAAAABJRU5ErkJggg==', 'base64',
));
fs.writeFileSync(path.join(profile, 'vrcpa-config.json'), JSON.stringify({
  lastWorkspace: workspace, recent: [workspace], vrcWarned: [workspace.toLowerCase()],
  settings: {
    language: 'zh', theme: 'dark', openLastWorkspace: true, libraryMode: 'standard', ambientBackground: false,
    autoSaveEnabled: true, autoSaveInterval: 5, saveOnSwitch: false,
    livecam: { enabled: false, autoEdit: true, moveSpeed: 1, onboardingSeen: false },
  },
}));

async function main() {
  const messages = [];
  const errors = [];
  const windows = [];
  let win;
  let fake;
  let showPreviousControls = false;
  const delayedControls = new Map();
  const previousControls = new Map();
  const timeout = setTimeout(() => {
    console.error('Live Cam desktop test timed out', profile);
    app.exit(1);
  }, (120 + stressSeconds) * 1000);
  try {
    const fakeOptions = {
      oscPort: 0, httpPort: 0, album, cameraClosed: !keyboardOnly,
      onMessage(address, [value]) {
        messages.push([address, value]);
        if (showPreviousControls && previousControls.has(address)) {
          delayedControls.set(address, value);
          fake.state.values.set(address, previousControls.get(address));
        }
      },
    };
    fake = await startFakeServer(fakeOptions);
    Object.assign(process.env, {
      VRCPA_USER_DATA: profile,
      VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
      VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
      VRCPA_LIVECAM_FAKE_SPOUT: stressSeconds ? '1080p' : '1',
      VRCPA_LIVECAM_ALBUM: album,
    });
    app.setPath('userData', profile);
    app.setPath('pictures', pictures);
    class TestWindow extends BrowserWindow {
      constructor(options) {
        // Chromium grants pointer lock only to the native renderer, so measure
        // that separately from the offscreen preview and stress tests.
        super({ ...options, width: 1200, height: 720, show: false, webPreferences: { ...options.webPreferences, offscreen: !keyboardOnly } });
        windows.push(this);
      }
      show() {}
      maximize() {}
    }
    const load = Module._load;
    Module._load = function (request, ...args) {
      if (request === 'electron') return { ...electron, BrowserWindow: TestWindow };
      return load.call(this, request, ...args);
    };
    try { require('../electron/main.cjs'); } finally { Module._load = load; }
    await app.whenReady();
    win = windows[0];
    assert.ok(win, 'renderer window created');
    win.webContents.on('console-message', (details) => {
      if (details.level === 'error' || /too many active webgl contexts/i.test(details.message)) errors.push(details.message);
    });
    const run = (js) => win.webContents.executeJavaScript(js);
    const until = async (js, label, timeoutMs = 10_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await run(`(async () => Boolean(await (${js})))()`).catch(() => false)) return;
        await delay(40);
      }
      assert.fail(`Timed out waiting for ${label}\n${errors.join('\n')}`);
    };
    const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
    const hoverTooltip = async (selector, text) => {
      const point = await run(`(() => {
        const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      const debug = win.webContents.debugger;
      debug.attach('1.3');
      const move = (position) => debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
      try {
        await move({ x: 1, y: 1 });
        await move(point);
        await until(`[...document.querySelectorAll('.vrcpa-tooltip[role="tooltip"]')]
          .some(tooltip => tooltip.textContent.includes(${JSON.stringify(text)}))`, `HeroUI tooltip for ${selector}`, 3000);
      } finally {
        await move({ x: 1, y: 1 });
        debug.detach();
      }
    };
    const clickButton = (scope, label) => run(`
      [...document.querySelectorAll(${JSON.stringify(scope + ' button')})]
        .find(button => button.textContent.trim() === ${JSON.stringify(label)}).click(); true
    `);
    const getStatus = () => run('window.vrcpa.livecam.getStatus()');
    const screenshot = async (file) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    };
    const gear = '[data-guide="top-settings"] button';
    const tab = '[data-guide="top-livecam"]';
    const shutter = '[data-guide="livecam-shutter"]';
    const worldLock = '.livecam-block-shoot input[role="switch"][aria-label="世界锁定"]';
    const worldLockTrack = '.livecam-block-shoot .livecam-toggle-row:last-child .switch__control';
    const preview = '.livecam-switches button:nth-of-type(2)';
    const camera = '.livecam-switches button:nth-of-type(1)';
    const cameraMessages = new Set([OSC_ADDR.cameraMode, OSC_ADDR.cameraStreaming, OSC_ADDR.vl2Enable, OSC_ADDR.vl2ExternalPose]);
    const cameraOrder = (offset) => messages.slice(offset).filter(([address]) => cameraMessages.has(address));
    const expectedOpen = [[OSC_ADDR.vl2Enable, 1], [OSC_ADDR.vl2ExternalPose, 1], [OSC_ADDR.cameraMode, 2], [OSC_ADDR.cameraStreaming, true]];
    const expectedClose = [[OSC_ADDR.cameraStreaming, false], [OSC_ADDR.cameraMode, 1], [OSC_ADDR.vl2ExternalPose, 0], [OSC_ADDR.vl2Enable, 0]];
    const frame = 'document.querySelector(".livecam-hud-info")';
    const nextFrame = async () => {
      await until(`(async () => document.querySelector(".livecam-hud-info") &&
        ((status) => status.camera === "on" && status.spout.state === "receiving")(
          await window.vrcpa.livecam.getStatus()))()`, 'painted test pattern and open camera');
    };
    const mode = (value) => `document.querySelector('.vrcpa-shell')?.classList.contains('is-${value}')`;
    const close = async () => {
      clearTimeout(timeout);
      await fake.close();
      win.__allowClose = true;
      app.quit();
    };
    const setFeature = async (enabled) => {
      await click(gear);
      await until('document.querySelector(".settings-modal [role=tab]")', 'settings tabs');
      await run(`[...document.querySelectorAll('.settings-modal [role=tab]')].find(tab => tab.textContent.includes('额外功能')).click(); true`);
      await until('document.querySelector("[data-guide=settings-livecam] input")', 'feature toggle');
      await click('[data-guide=settings-livecam] input');
      await click('.settings-modal [data-slot=modal-close-trigger]');
      await until(`!document.querySelector(".settings-modal") && Boolean(document.querySelector('${tab}')) === ${enabled}`, 'feature switch');
    };

    await until('window.__vrcpa?.photoList.length === 1 && document.querySelector(\'[data-key="develop"]\')', 'workspace');
    assert.equal(await run(`Boolean(document.querySelector('${tab}'))`), false);
    await click('[data-key="develop"]');
    await until(mode('develop'), 'Develop regression');
    for (const selector of ['.exif-bar', '[data-guide=dock-tools]', '[data-guide=dock-sec-portrait]', '[data-guide=left-snapshots]', '[data-guide=left-history]']) {
      assert.ok(await run(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), selector);
    }
    await setFeature(true);
    await click(tab);
    await until('document.querySelectorAll(".livecam-onb-req[data-state=ok]").length === 3', 'first-run checks');
    assert.equal(await run('document.querySelectorAll(".livecam-onb-link[target=_blank]").length'), 2);
    await clickButton('.livecam-onb', '查看说明书');
    await until('[...document.querySelectorAll("[role=dialog] h2, [role=dialog] h3")].some(e => e.textContent.includes("相机推流与遥控拍照"))', 'guide opens Live Cam topic');
    const shots = path.join(root, 'tmp', 'screenshots', 'livecam-guide');
    if (process.env.VRCPA_TEST_LIVECAM_SHOTS === '1') {
      await screenshot(path.join(shots, 'zh.png'));
      await run('window.__vrcpa.updateSettings({language:"en"}); true');
      await until('document.body.textContent.includes("Live Cam and remote capture")', 'English guide');
      await screenshot(path.join(shots, 'en.png'));
      await run('window.__vrcpa.updateSettings({language:"zh"}); true');
    }
    await click('.guide-modal [data-slot=modal-close-trigger]');
    await until('!document.querySelector("[role=dialog]")', 'closed guide');
    if (!keyboardOnly) {
      const buildOscTree = fake.state.buildTree;
      fake.state.buildTree = () => {
        const tree = buildOscTree();
        tree.CONTENTS.usercamera.CONTENTS = {};
        return tree;
      };
      await until(`(() => {
        const card = document.querySelector('.livecam-stage-card[data-kind=osc]');
        const image = card?.querySelector('h3 + img');
        return image?.naturalWidth === 457 && image.nextElementSibling?.textContent.includes('Enabled') &&
          card.scrollHeight <= card.clientHeight + 1;
      })()`, 'OSC menu image and instructions');
      assert.ok(await run(`!!document.querySelector('${worldLock}:disabled')`), 'world lock stays visible when OSC is disconnected');
      await hoverTooltip('.livecam-status-row[data-state=fail] button', 'Enabled');
      await clickButton('.livecam-stage-card[data-kind=osc]', '安装说明');
      await until('document.querySelector(".livecam-onb")', 'OSC card opens installation guide');
      await click('.livecam-onb [data-slot=modal-close-trigger]');
      await until('!document.querySelector(".livecam-onb")', 'closed OSC installation guide');
      fake.state.buildTree = buildOscTree;
      await until('document.querySelector(".livecam-stage-card[data-kind=camera]")', 'OSC reconnected');

      const redRows = '.livecam-status-row[data-state=fail]';
      assert.equal(await run('document.querySelectorAll(".livecam-status-list button").length'), 0);
      fakeOptions.noVl2 = true;
      fakeOptions.noRig = true;
      await until(`document.querySelectorAll('${redRows} button').length === 2`, 'missing plugin status actions');
      for (const index of [0, 1]) {
        await run(`document.querySelectorAll('${redRows} button')[${index}].click(); true`);
        await until('document.querySelectorAll(".livecam-onb-req[data-state=missing] .livecam-onb-link").length === 2', 'status action opens installation guide');
        await click('.livecam-onb [data-slot=modal-close-trigger]');
        await until('!document.querySelector(".livecam-onb")', 'closed installation guide');
      }
      fakeOptions.noVl2 = false;
      fakeOptions.noRig = false;
      await until('document.querySelectorAll(".livecam-status-list button").length === 0', 'restored plugin statuses');
    }
    assert.equal(await run('document.querySelectorAll(".livecam-side-slot[inert]").length'), 2);
    if (!keyboardOnly) {
      await until(`(() => {
        const title = document.querySelector('.livecam-stage-card-title');
        const image = title?.nextElementSibling;
        return title?.textContent === '相机未打开' && image?.naturalWidth > 0 &&
          image.nextElementSibling?.textContent.includes('之后点击下面的按钮');
      })()`, 'camera menu image and instructions');
      assert.equal(await run(`(() => {
        const card = document.querySelector('.livecam-stage-card');
        return card.scrollHeight <= card.clientHeight + 1;
      })()`), true, 'camera guide fits in the stage');
      await hoverTooltip(shutter, '先打开相机');
      fake.state.toggleCameraOpen();
      await until('(await window.vrcpa.livecam.getStatus()).vrcCamera === "ok"', 'VRChat camera opened');
    }
    let offset = messages.length;
    if (keyboardOnly) await click(camera);
    else await clickButton('.livecam-stage-card', '我已打开');
    await nextFrame();
    assert.deepEqual(cameraOrder(offset), expectedOpen);
    assert.deepEqual(await run('[document.documentElement.scrollWidth, document.documentElement.scrollHeight, innerWidth, innerHeight]'), [1200, 720, 1200, 720]);
    if (keyboardOnly) {
      await verifyCameraKeyboard({ win, run, until, messages, fake });
      assert.deepEqual(errors, []);
      await close();
      return;
    }
    const nativeHints = await run(`[...document.querySelectorAll('.livecam-panel [title], .livecam-overlay [title]')]
      .map(element => element.title).filter(Boolean)`);
    assert.deepEqual(nativeHints, [], 'Live Cam controls have no native tooltip text');
    await hoverTooltip('.livecam-toggle-row:first-child .switch__control', '新照片会带着当前调色');
    await hoverTooltip('.livecam-joystick', '移动摇杆');
    await hoverTooltip('.livecam-dpad-up', '抬头');
    await hoverTooltip('.livecam-lens-list .pro-slider-row', '双击复位');
    await hoverTooltip('.livecam-hud-actions button', '按住查看未调色的画面');
    const rollRow = `.livecam-move-sliders .pro-slider-row:nth-child(2)`;
    const rollInput = `${rollRow} input`;
    assert.equal(await run(`!!document.querySelector('${rollInput}')`), false, 'legacy five-axis rig');
    assert.equal(await run(`(() => {
      const input = document.querySelector('${worldLock}');
      const row = input?.closest('.livecam-toggle-row');
      const vl2 = row?.previousElementSibling;
      if (!input?.disabled || !vl2?.querySelector('input[aria-label="VL2 跟随 VRCPA 机位"]')) return false;
      const track = row.querySelector('.switch__control').getBoundingClientRect();
      const vl2Track = vl2.querySelector('.switch__control').getBoundingClientRect();
      const labelColor = element => getComputedStyle(element.querySelector('.livecam-toggle-label')).color;
      row.focus();
      const borderless = getComputedStyle(row).outlineStyle === 'none' && !row.querySelector('button, svg');
      row.blur();
      return borderless && labelColor(row) !== labelColor(vl2) &&
        track.width > 0 && track.width === vl2Track.width && track.right === vl2Track.right &&
        track.bottom < row.closest('.livecam-panel').getBoundingClientRect().bottom;
    })()`), true, 'disabled world lock matches the VL2 switch layout and dims without decoration');
    await hoverTooltip(worldLockTrack, '不支持世界锁定');
    fakeOptions.roll = true;
    fakeOptions.worldLock = true;
    await until(`document.querySelector('${rollInput}')`, 'roll control on the updated rig');
    await until(`document.querySelector('${worldLock}:enabled:not(:checked)')`, 'world lock supported');
    const worldLockOffset = messages.length;
    await click(worldLock);
    await until(`document.querySelector('${worldLock}:checked')`, 'world lock confirmed');
    const rollOffset = messages.length;
    await run(`(() => {
      const input = document.querySelector('${rollInput}');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '90');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await until('(await window.vrcpa.livecam.getStatus()).pose?.roll === 0.5', 'roll sent and read back');
    assert.deepEqual(messages.slice(rollOffset).filter(([address]) => address.includes('VRCPA_Cam')), [[OSC_ADDR.camRoll, 0.5]]);
    await run(`document.querySelector('${rollRow}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true`);
    await until('(await window.vrcpa.livecam.getStatus()).pose?.roll === 0', 'roll reset sent');
    await click(worldLock);
    await until(`document.querySelector('${worldLock}:not(:checked)')`, 'world lock released');
    assert.deepEqual(messages.slice(worldLockOffset).filter(([address]) => address === OSC_ADDR.anchorWorldLock),
      [[OSC_ADDR.anchorWorldLock, 1], [OSC_ADDR.anchorWorldLock, 0]]);
    fakeOptions.roll = false;
    fakeOptions.worldLock = false;
    await until(`!document.querySelector('${rollInput}')`, 'legacy rig hides the roll control');
    await until(`document.querySelector('${worldLock}:disabled')`, 'legacy rig disables the world lock control again');

    await click(preview);
    await until(`!(${frame}) && document.querySelectorAll(".livecam-side-slot[inert]").length === 2`, 'preview paused');
    await click(preview);
    await nextFrame();

    await run(`(() => {
      const input = [...document.querySelectorAll('.right-panel input[type=range]')]
        .find(element => element.labels?.[0]?.textContent === '曝光度');
      if (!input) throw new Error('Missing grade exposure slider');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '1.25');
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
    await until('JSON.parse(localStorage.getItem("vrcpa-livecam-params"))?.exposure === 1.25', 'live exposure slider');
    for (const address of [OSC_ADDR.vl2Zoom, OSC_ADDR.camPitch]) {
      previousControls.set(address, fake.state.values.get(address));
    }
    showPreviousControls = true;
    const zoomSlider = '.livecam-lens-list input[type=range]';
    await run(`(() => {
      const input = document.querySelector('${zoomSlider}');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '42');
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
    await run(`(() => {
      const button = document.querySelector('.livecam-dpad-up');
      button.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
      setTimeout(() => button.dispatchEvent(new KeyboardEvent('keyup', {key:'Enter', bubbles:true})), 250);
    })()`);
    await delay(650);
    const beforeStaleRead = (await getStatus()).controlReadVersion;
    await until(`(async () => (await window.vrcpa.livecam.getStatus()).controlReadVersion > ${beforeStaleRead})()`, 'stale camera control readback');
    assert.equal(await run(`document.querySelector('${zoomSlider}').value`), '42', 'stale OSCQuery could not reset the zoom slider');
    assert.ok(Math.abs(delayedControls.get(OSC_ADDR.camPitch)) > 0.01, 'the vertical move was sent');
    const beforeYaw = messages.length;
    await run(`(() => {
      const button = document.querySelector('.livecam-dpad-right');
      button.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
      setTimeout(() => button.dispatchEvent(new KeyboardEvent('keyup', {key:'Enter', bubbles:true})), 250);
    })()`);
    const movedBy = Date.now() + 2000;
    while (!messages.some(([address, value]) => address === OSC_ADDR.camYaw && value > 0) && Date.now() < movedBy) await delay(25);
    assert.ok(messages.some(([address, value]) => address === OSC_ADDR.camYaw && value > 0), 'hold control sent yaw');
    assert.ok(!messages.slice(beforeYaw).some(([address]) => address === OSC_ADDR.camPitch), 'changing yaw preserves the unconfirmed pitch');
    showPreviousControls = false;
    for (const [address, value] of delayedControls) fake.state.values.set(address, value);

    if (stressSeconds) await stress({ run, click, until, nextFrame, tab, preview, camera, frame, mode, getStatus, profile, seconds: stressSeconds });
    const fireAt = Date.now();
    await click(shutter);
    await until(`${mode('develop')} && window.__vrcpa.params.exposure === 1.25 && window.__vrcpa.photoList.length === 2`, 'graded photo in Develop');
    const shutterMs = Date.now() - fireAt;
    assert.equal((await getStatus()).camera, 'on', 'auto-edit keeps the game camera on');
    const first = (await run('window.__vrcpa.photoList')).find(photo => photo.rel !== 'sample.png');
    assert.equal(nativeImage.createFromPath(path.join(workspace, first.rel)).getSize().width, 1920);
    const sidecar = path.join(workspace, first.rel + sidecarExt);
    const saveDeadline = Date.now() + 10000;
    while (!fs.existsSync(sidecar) && Date.now() < saveDeadline) await delay(100);
    const saved = fs.readFileSync(sidecar, 'utf8');
    assert.match(saved, /相机推流调色/);
    assert.equal(JSON.parse(saved).params.exposure, 1.25);

    await click(tab);
    await nextFrame();
    const autoEdit = '.livecam-block-shoot .livecam-toggle-row:first-child input';
    await click(autoEdit);
    await click(shutter);
    await delay(2000);
    assert.ok(await run(mode('livecam')), 'untracked capture leaves Live Cam open');
    assert.equal((await run('window.__vrcpa.photoList')).length, 2);
    assert.equal(fs.readdirSync(album, { recursive: true }).filter(name => name.endsWith('.png')).length, 2);

    assert.equal(await run(`(async () => {
      const root = window.__vrcpa.workspace;
      const {candidate} = await window.vrcpa.vrcImport.detect(root);
      await window.vrcpa.vrcImport.configure(root, {token:candidate.token, enabled:true, frequency:'manual'});
      return true;
    })()`), true);
    // Synchronize the two earlier PNGs first, as a real ongoing workspace profile would.
    await run('window.vrcpa.vrcImport.sync(window.__vrcpa.workspace)');
    await until('window.__vrcpa.photoList.filter(photo => photo.rel.startsWith("VRC_Photos/")).length === 2', 'initial sync');
    await click(autoEdit);
    const shutterReady = `document.querySelector('${shutter}:enabled')`;
    const shutterCooling = `document.querySelector('${shutter}:disabled')`;
    const space = `window.dispatchEvent(new KeyboardEvent('keydown', {key:' ', code:'Space', cancelable:true}))`;
    const burstOffset = messages.length;
    await run(`(() => {
      const button = document.querySelector('${shutter}');
      button.click();
      button.click();
      document.querySelector('.livecam-canvas-wrap').focus();
      ${space};
    })()`);
    await until(shutterCooling, 'shutter cooling down');
    await run(space);
    await until(shutterReady, 'shutter available again');
    assert.deepEqual(messages.slice(burstOffset).filter(([address]) => address === OSC_ADDR.cameraCapture)
      .map(([, value]) => value), [true, false], 'rapid clicks and Space send only one shutter pulse');
    await run(space);
    await until(shutterCooling, 'Space triggers the shutter');
    await until(shutterReady, 'shutter available after Space');
    await click(shutter);
    await until(`${mode('develop')} && window.__vrcpa.photoList.filter(photo => photo.rel.startsWith('VRC_Photos/')).length === 5`, 'three synchronized shots and latest Develop selection', 22000);
    const burst = (await run('window.__vrcpa.photoList')).filter(photo => photo.rel.startsWith('VRC_Photos/'));
    const latest = [...burst].sort((a, b) => b.name.localeCompare(a.name))[0];
    assert.equal(await run('document.querySelector(".film-card.is-current .film-filename")?.title'), latest.name, 'latest capture selected');
    assert.equal(await run('window.__vrcpa.params.exposure'), 1.25);
    assert.equal(burst.filter(photo => photo.steps > 1).length, 3);
    assert.equal(fs.readdirSync(workspace).filter(name => name.endsWith('.png')).length, 2, 'no duplicate at workspace root');
    const pulse = messages.filter(([address]) => address === OSC_ADDR.cameraCapture).map(([, value]) => value);
    assert.deepEqual(pulse, [true, false, true, false, true, false, true, false, true, false]);

    await click(tab);
    await nextFrame();
    offset = messages.length;
    await click(camera);
    await until('(async () => (await window.vrcpa.livecam.getStatus()).camera === "off")()', 'camera restored');
    assert.deepEqual(cameraOrder(offset), expectedClose);
    await click(camera);
    await nextFrame();
    offset = messages.length;
    await setFeature(false);
    await until('(async () => (await window.vrcpa.livecam.getStatus()).camera === "off")()', 'session shut down with feature');
    assert.deepEqual(cameraOrder(offset), expectedClose);
    assert.ok(await run(mode('library')));
    assert.equal((await getStatus()).spout.state, 'off');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, shutterMs, burstPhotos: burst.length, profile }));
    await close();
  } catch (error) {
    clearTimeout(timeout);
    fs.writeFileSync(path.join(profile, 'osc.json'), JSON.stringify(messages, null, 2));
    if (win && !win.isDestroyed()) {
      try { fs.writeFileSync(path.join(profile, 'failure.png'), (await win.webContents.capturePage()).toPNG()); } catch {}
    }
    console.error(error, '\nRenderer errors:', errors, '\nDiagnostics:', profile);
    await fake?.close();
    app.exit(1);
  }
}

async function verifyCameraKeyboard({ win, run, until, messages, fake }) {
  win.webContents.focus();
  const debug = win.webContents.debugger;
  debug.attach('1.3');
  const send = (method, args) => debug.sendCommand(method, args);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const { x, y } = await run(`(() => {
    const rect = document.querySelector('.livecam-canvas-wrap').getBoundingClientRect();
    document.querySelector('.livecam-lens-list input').focus();
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
  })()`);
  const mouse = (type, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: 'right', buttons, clickCount: 1 });
  const key = (type, letter) => send('Input.dispatchKeyEvent', {
    type, key: letter.toLowerCase(), code: `Key${letter}`, windowsVirtualKeyCode: letter.charCodeAt(0),
  });
  try {
    await mouse('mousePressed', 2);
    for (const [letter, address, direction] of [
      ['W', OSC_ADDR.camZ, -1], ['S', OSC_ADDR.camZ, 1],
      ['A', OSC_ADDR.camX, 1], ['D', OSC_ADDR.camX, -1],
      ['Q', OSC_ADDR.camY, -1], ['E', OSC_ADDR.camY, 1],
    ]) {
      const before = fake.state.values.get(address);
      const offset = messages.length;
      await key('keyDown', letter);
      try {
        if (letter === 'W') {
          await until('document.pointerLockElement?.matches(".livecam-canvas-wrap[data-locked]")', 'right-click pointer lock');
          assert.ok(await run('document.activeElement === document.pointerLockElement'), 'right-click transfers focus from the lens slider');
        }
        const deadline = Date.now() + 2500;
        while (Date.now() < deadline && !messages.slice(offset).some(([axis, value]) =>
          axis === address && (value - before) * direction > 0.005)) await delay(20);
        assert.ok(messages.slice(offset).some(([axis, value]) =>
          axis === address && (value - before) * direction > 0.005), `${letter} sends motion on ${address}`);
      } finally {
        await key('keyUp', letter);
      }
      await delay(60);
    }
    await mouse('mouseReleased', 0);
    await until('document.pointerLockElement === null', 'releasing the right mouse button exits pointer lock');
    await delay(60);
    const offset = messages.length;
    await key('keyDown', 'W');
    await delay(1200);
    await key('keyUp', 'W');
    assert.ok(!messages.slice(offset).some(([address]) => address === OSC_ADDR.camZ), 'W does not move the camera after release');
  } finally {
    await mouse('mouseReleased', 0);
    await send('Emulation.setFocusEmulationEnabled', { enabled: false });
    debug.detach();
  }
}

async function stress({ run, click, until, nextFrame, tab, preview, camera, frame, mode, getStatus, profile, seconds }) {
  for (let cycle = 0; cycle < 30; cycle++) {
    await click('[data-key=library]');
    await until(mode('library'), 'leave Live Cam');
    await click(tab);
    await nextFrame();
  }
  for (let cycle = 0; cycle < 50; cycle++) {
    await click(preview);
    await until(`!(${frame}) && (async () => (await window.vrcpa.livecam.getStatus()).spout.state === "off")()`, 'disable preview');
    await click(preview);
    await nextFrame();
  }
  for (let cycle = 0; cycle < 20; cycle++) {
    await click(camera);
    await until('(async () => (await window.vrcpa.livecam.getStatus()).camera === "off")()', 'disable camera');
    await click(camera);
    await nextFrame();
  }
  console.log('Completed 30 page, 50 preview, and 20 camera cycles. Sampling continuous preview.');
  const report = path.join(profile, 'stress.ndjson');
  const start = Date.now();
  do {
    const { spout } = await getStatus();
    const metrics = app.getAppMetrics().filter(metric => ['Browser', 'Tab', 'GPU'].includes(metric.type));
    assert.equal(spout.state, 'receiving');
    assert.ok(await run(`Boolean(${frame})`));
    const sample = { elapsed: Math.round((Date.now() - start) / 1000), fps: spout.fps,
      memoryKB: metrics.map(({ pid, type, memory }) => ({ pid, type, kb: memory.workingSetSize })) };
    fs.appendFileSync(report, JSON.stringify(sample) + '\n');
    const remaining = seconds * 1000 - (Date.now() - start);
    if (remaining <= 0) break;
    await delay(Math.min(60000, remaining));
  } while (true);
}

if (process.platform !== 'win32') app.exit(0);
else void main();
