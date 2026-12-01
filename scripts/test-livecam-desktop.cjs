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
    mcp: { enabled: true, port: 46077, consentVersion: 2, consentAt: '2026-11-25T00:00:00Z', livecam: true, livecamInit: true, disabledTools: ['livecam_get_preview', 'livecam_set_advanced'] },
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
    const worldLock = '.livecam-blk-move .livecam-worldlock-btn';
    const preview = '.livecam-blk-session input[aria-label="预览"]';
    const camera = '.livecam-cam-btn';
    const checklist = '.livecam-stage-ck';
    const rollSlot = '.livecam-move-side > :nth-child(2)';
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
    await run('localStorage.setItem("vrcpa.vl2.connectionTourSeen", "1"); true');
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
        const step = document.querySelector('${checklist} .livecam-ck-step[data-step=osc][data-open]');
        const image = step?.querySelector('img');
        const card = document.querySelector('${checklist}');
        return image?.naturalWidth === 457 && step.textContent.includes('Enabled') &&
          card.scrollHeight <= card.clientHeight + 1;
      })()`, 'checklist expands the OSC step with the menu image');
      assert.ok(await run(`!!document.querySelector('${worldLock}:disabled')`), 'world lock stays visible when OSC is disconnected');
      assert.ok(await run(`document.querySelector('.livecam-lens-list .pro-slider-value')?.textContent === '—'`), 'unread lens values show a dash');
      assert.ok(await run(`!!document.querySelector('${rollSlot}.livecam-slider-na')`), 'roll stays visible without a reading');
      await clickButton(checklist, '安装说明');
      await until('document.querySelector(".livecam-onb")', 'checklist opens installation guide');
      await click('.livecam-onb [data-slot=modal-close-trigger]');
      await until('!document.querySelector(".livecam-onb")', 'closed OSC installation guide');
      fake.state.buildTree = buildOscTree;
      await until(`document.querySelector('${checklist} .livecam-ck-step[data-step=camera][data-open]')`, 'OSC reconnected');

      fakeOptions.noVl2 = true;
      fakeOptions.noRig = true;
      await until(`document.querySelectorAll('${checklist} .livecam-ck-step[data-state=fail] .livecam-ck-inline-link[target=_blank]').length === 2`, 'missing plugins link to their downloads');
      assert.ok(await run(`document.querySelector('.livecam-blk-move .livecam-reason')?.textContent.includes('未检测到 VRCPA 插件')`), 'move block explains the missing plugin');
      fakeOptions.noVl2 = false;
      fakeOptions.noRig = false;
      await until(`document.querySelectorAll('${checklist} .livecam-ck-step[data-state=fail]').length === 1`, 'restored plugin statuses');
    }
    assert.equal(await run('document.querySelectorAll(".livecam-grade-slot[inert]").length'), 2);
    if (!keyboardOnly) {
      await until(`(() => {
        const step = document.querySelector('${checklist} .livecam-ck-step[data-step=camera][data-open]');
        return step?.querySelector('img')?.naturalWidth > 0 && step.textContent.includes('之后点击下面的按钮');
      })()`, 'camera menu image and instructions');
      assert.equal(await run(`(() => {
        const card = document.querySelector('${checklist}');
        return card.scrollHeight <= card.clientHeight + 1;
      })()`), true, 'camera guide fits in the stage');
      await hoverTooltip(shutter, '先打开相机');
      fake.state.toggleCameraOpen();
      await until('(await window.vrcpa.livecam.getStatus()).vrcCamera === "ok"', 'VRChat camera opened');
    }
    let offset = messages.length;
    if (keyboardOnly) await click(camera);
    else await clickButton(checklist, '我已打开');
    await nextFrame();
    assert.deepEqual(cameraOrder(offset), expectedOpen);
    assert.deepEqual(await run('[document.documentElement.scrollWidth, document.documentElement.scrollHeight, innerWidth, innerHeight]'), [1200, 720, 1200, 720]);
    if (keyboardOnly) {
      await verifyCameraKeyboard({ win, run, until, messages, fake });
      assert.deepEqual(errors, []);
      await close();
      return;
    }
    const nativeHints = await run(`[...document.querySelectorAll('.livecam-deck [title], .livecam-overlay [title]')]
      .map(element => element.title).filter(Boolean)`);
    assert.deepEqual(nativeHints, [], 'Live Cam controls have no native tooltip text');
    await hoverTooltip('.livecam-blk-shoot .livecam-row .switch__control', '新照片会带着当前调色');
    await hoverTooltip('.livecam-joystick', '移动摇杆');
    await hoverTooltip('.livecam-dpad-up', '抬头');
    await hoverTooltip('.livecam-lens-list .pro-slider-row', '双击复位');
    await hoverTooltip('.livecam-hud-tools > :last-child', '按住查看未调色的画面');
    const rollRow = `${rollSlot} .pro-slider-row`;
    const rollInput = `${rollSlot}:not([data-disabled]) input`;
    assert.equal(await run(`!!document.querySelector('${rollSlot}[data-disabled] input')`), true, 'legacy five-axis rig keeps a disabled roll slider');
    assert.ok(await run(`document.querySelector('.livecam-blk-move .livecam-reason')?.textContent.includes('不支持横滚')`), 'legacy rig explains the missing roll');
    assert.equal(await run(`!!document.querySelector('${worldLock}:disabled')`), true, 'unsupported world lock stays visible and disabled');
    fakeOptions.roll = true;
    fakeOptions.worldLock = true;
    await until(`document.querySelector('${rollInput}')`, 'roll control on the updated rig');
    await until(`document.querySelector('${worldLock}:enabled[aria-pressed=false]')`, 'world lock supported');
    const worldLockOffset = messages.length;
    await click(worldLock);
    await until(`document.querySelector('${worldLock}[aria-pressed=true]')`, 'world lock confirmed');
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
    await until(`document.querySelector('${worldLock}[aria-pressed=false]')`, 'world lock released');
    assert.deepEqual(messages.slice(worldLockOffset).filter(([address]) => address === OSC_ADDR.anchorWorldLock),
      [[OSC_ADDR.anchorWorldLock, 1], [OSC_ADDR.anchorWorldLock, 0]]);
    fakeOptions.roll = false;
    fakeOptions.worldLock = false;
    await until(`document.querySelector('${rollSlot}[data-disabled]')`, 'legacy rig disables the roll control');
    await until(`document.querySelector('${worldLock}:disabled')`, 'legacy rig disables the world lock control again');

    await click(preview);
    await until(`!(${frame}) && document.querySelectorAll(".livecam-grade-slot[inert]").length === 2`, 'preview paused');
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

    // VRCPA_TEST_LIVECAM_UI_SHOTS=1：保存新界面截图到 tmp/screenshots/livecam-ui，便于人工检查
    const snap = process.env.VRCPA_TEST_LIVECAM_UI_SHOTS === '1'
      ? (name) => screenshot(path.join(root, 'tmp', 'screenshots', 'livecam-ui', `${name}.png`)) : async () => {};
    await verifyNewControls({ run, until, click, clickButton, messages, fake, win, snap });
    await verifyLiveCamMcp({ run, until, messages, fake, win });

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
    await until('document.querySelector(".livecam-hud-warn")?.textContent.includes("1920")', 'photo vs VL2 resolution warning');
    const autoEdit = '.livecam-blk-shoot .livecam-row input';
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
    if (!stressSeconds) {
      const restored = new Map(messages.slice(offset).filter(([address]) => address.startsWith('/avatar/parameters/VirtualLens2_')));
      assert.equal(restored.get('/avatar/parameters/VirtualLens2_RemotePlayerMask'), true, 'mask restored on close');
      assert.equal(restored.get('/avatar/parameters/VirtualLens2_Resolution'), 2, 'VL2 resolution restored on close');
    }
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

/** 新功能：相机页设置与复原、对焦、点画面对焦、构图线、书签、运镜、分辨率提醒 */
async function verifyNewControls({ run, until, click, clickButton, messages, fake, win, snap }) {
  const P = '/avatar/parameters/';
  const sent = (offset, name) => messages.slice(offset).filter(([address]) => address === P + name).map(([, value]) => value);
  const waitSent = async (offset, name, label, test = () => true) => {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && !sent(offset, name).some(test)) await delay(25);
    assert.ok(sent(offset, name).some(test), label);
  };

  // 构图线默认三分法：4 条线画在画面上
  await until('document.querySelectorAll(".livecam-guides-svg .livecam-guide-line").length >= 4', 'thirds guide drawn on the preview');
  await snap('1-stage');
  await click('.livecam-hud-tools .livecam-tb-btn');
  await until('document.querySelector(".livecam-guide-pop")', 'guide menu');
  await delay(400);
  await snap('2-guide-menu');
  await run(`document.querySelector('.livecam-guide-pop [role=dialog]').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); true`);
  await until('!document.querySelector(".livecam-guide-pop")', 'guide menu closed');

  // 右栏「相机」页：关掉「其他玩家」，会话结束时复原
  await clickButton('.livecam-side-slot:last-child .livecam-side-tabs', '相机');
  await until('document.querySelector(".livecam-cp input[aria-label=\\"其他玩家\\"]")', 'camera page');
  let offset = messages.length;
  await click('.livecam-cp input[aria-label="其他玩家"]');
  await waitSent(offset, 'VirtualLens2_RemotePlayerMask', 'mask sent as a bool', (v) => v === false);
  await until('(await window.vrcpa.livecam.getStatus()).vl2Settings?.remotePlayer === false', 'mask read back');
  await clickButton('.livecam-cp', 'QHD');
  await waitSent(offset, 'VirtualLens2_Resolution', 'VL2 resolution sent', (v) => v === 1);
  await snap('3-camera-page');
  await clickButton('.livecam-side-slot:last-child .livecam-side-tabs', '调色');

  // 镜头 - / + 微调按钮：按显示单位 1 步进，且快速双击不误触发重置
  const zoomRow = '.livecam-lens-list > :nth-child(1)';
  const readText = (sel) => run(`document.querySelector(${JSON.stringify(sel)})?.textContent?.trim()`);
  const parseNum = (text) => Number(String(text).replace('\u2212', '-').match(/-?\d+(?:\.\d+)?/)?.[0]);
  const zoomBefore = parseNum(await readText(`${zoomRow} .pro-slider-value`));
  await click(`${zoomRow} .pro-slider-step-btn[data-step="1"]`);
  await until(`Number(document.querySelector('${zoomRow} .pro-slider-value')?.textContent?.match(/\\d+/)?.[0]) === ${zoomBefore + 1}`, 'zoom +1 display step');
  await run(`document.querySelector('${zoomRow} .pro-slider-step-btn[data-step="1"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true`);
  await delay(60);
  assert.equal(parseNum(await readText(`${zoomRow} .pro-slider-value`)), zoomBefore + 1, 'dblclick on stepper button does not reset slider');
  await click(`${zoomRow} .pro-slider-step-btn[data-step="-1"]`);
  await until(`Number(document.querySelector('${zoomRow} .pro-slider-value')?.textContent?.match(/\\d+/)?.[0]) === ${zoomBefore}`, 'zoom -1 display step');

  // 对焦：手动 → 发送距离 + 微调 1%；点 → 距离归零并切回点对焦
  offset = messages.length;
  await clickButton('.livecam-focus', '手动');
  await waitSent(offset, 'VirtualLens2_Distance', 'manual focus sends a distance', (v) => v > 0);
  await until('(await window.vrcpa.livecam.getStatus()).vl2Settings?.distance > 0', 'manual focus read back');
  const distBefore = parseNum(await readText('.livecam-focus .pro-slider-value'));
  await click('.livecam-focus .pro-slider-step-btn[data-step="1"]');
  await until(`document.querySelector('.livecam-focus .pro-slider-value')?.textContent?.trim() === '${distBefore + 1}%'`, 'focus distance +1%');
  await click('.livecam-focus .pro-slider-step-btn[data-step="-1"]');
  await until(`document.querySelector('.livecam-focus .pro-slider-value')?.textContent?.trim() === '${distBefore}%'`, 'focus distance -1%');
  offset = messages.length;
  await clickButton('.livecam-focus', '人脸');
  await waitSent(offset, 'VirtualLens2_Distance', 'auto focus clears the distance', (v) => v === 0);
  await waitSent(offset, 'VirtualLens2_AFMode', 'face AF selected', (v) => v === 1);

  // 左键点画面：模拟触屏坐标 + TouchOverride 脉冲
  offset = messages.length;
  const point = await run(`(() => {
    const r = document.querySelector('.livecam-canvas').getBoundingClientRect();
    return { x: Math.round(r.left + r.width * 0.75), y: Math.round(r.top + r.height * 0.25) };
  })()`);
  const debug = win.webContents.debugger;
  debug.attach('1.3');
  try {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await debug.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  } finally {
    debug.detach();
  }
  await waitSent(offset, 'VirtualLens2_TouchOverride', 'touch pressed', (v) => v === true);
  await waitSent(offset, 'VirtualLens2_TouchOverride', 'touch released', (v) => v === false);
  const [tx] = sent(offset, 'VirtualLens2_TouchOverrideX');
  const [ty] = sent(offset, 'VirtualLens2_TouchOverrideY');
  assert.ok(Math.abs(tx - 0.5) < 0.05 && Math.abs(ty - 0.5) < 0.05, `touch maps to VL2 coordinates (${tx}, ${ty})`);

  // 书签：Ctrl+1 保存 → 移动 → 1 平滑回到书签
  const key = (code, ctrl = false) => run(`window.dispatchEvent(new KeyboardEvent('keydown', {code:'${code}', key:'${code.slice(-1)}', ctrlKey:${ctrl}, bubbles:true, cancelable:true})); true`);
  await key('Digit1', true);
  await until('JSON.parse(localStorage.getItem("vrcpa-livecam-bookmarks") || "[]").length === 1', 'bookmark saved');
  const saved = fake.state.values.get(P + 'VRCPA_CamYaw');
  await run(`(() => {
    const b = document.querySelector('.livecam-dpad-left');
    b.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
    setTimeout(() => b.dispatchEvent(new KeyboardEvent('keyup', {key:'Enter', bubbles:true})), 300);
  })()`);
  await delay(700);
  const beforeRecall = messages.length;
  await key('Digit1');
  await waitSent(beforeRecall, 'VRCPA_CamYaw', 'bookmark recall moves the camera back', () => true);
  await delay(1100);
  assert.ok(Math.abs(fake.state.values.get(P + 'VRCPA_CamYaw') - saved) < 1e-3, 'bookmark restores the pose');

  // 运镜：左栏播放环绕 → yaw 连续变化 → Esc 停止
  await clickButton('.livecam-side-slot:first-child .livecam-side-tabs', '机位与运镜');
  await until('document.querySelector(".livecam-path-start")', 'camera move panel');
  await snap('4-shots-page');
  offset = messages.length;
  await click('.livecam-path-start');
  await until('document.querySelector(".livecam-path-stop")', 'camera move playing');
  await delay(600);
  assert.ok(new Set(sent(offset, 'VRCPA_CamYaw').map((v) => v.toFixed(3))).size >= 5, 'orbit sweeps the yaw');
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true, cancelable:true})); true`);
  await until('!document.querySelector(".livecam-path-stop")', 'Esc stops the camera move');
  // 曲线窗口：自定义两帧 → 套预设 → Esc 关闭
  await clickButton('.livecam-path-seg', '自定义');
  await until('document.querySelector(".livecam-curve-open")', 'curve button');
  assert.equal(await run('document.querySelector(".livecam-curve-open").disabled'), true, 'curve needs two keyframes');
  await clickButton('.livecam-path-keybtns', '添加当前机位');
  await delay(120);
  await clickButton('.livecam-path-keybtns', '添加当前机位');
  await delay(120);
  assert.equal(await run('document.querySelector(".livecam-curve-open").disabled'), false, 'curve opens with two keyframes');
  // 日语下检验自定义关键帧按钮与分段栏均不溢出卡片边界
  await run('window.__vrcpa.updateSettings({ language: "ja" }); true');
  await until('document.querySelector(".livecam-path-keybtns")?.textContent?.includes("現在の位置を追加")', 'Japanese shots panel');
  await snap('4b-shots-ja-custom');
  assert.equal(await run(`(() => {
    const card = document.querySelector('[data-guide="livecam-path"]').getBoundingClientRect();
    const scroll = document.querySelector('.livecam-sp-scroll');
    const items = [...document.querySelectorAll('.livecam-path-seg .toggle-button, .livecam-path-keybtns button')];
    return scroll.scrollWidth <= scroll.clientWidth + 1 && items.every(el => el.getBoundingClientRect().right <= card.right - 1);
  })()`), true, 'Japanese path controls stay within the panel card');
  await run('window.__vrcpa.updateSettings({ language: "zh" }); true');
  await until('document.querySelector(".livecam-path-keybtns")?.textContent?.includes("添加当前机位")', 'Chinese shots panel restored');
  await click('.livecam-curve-open');
  await until('document.querySelector(".livecam-curve-win")', 'curve window');
  assert.equal(await run('document.querySelectorAll(".livecam-curve-preset").length'), 10, 'all curve presets listed');
  const curveBefore = await run('document.querySelector(".livecam-curve-line").getAttribute("d")');
  await run(`[...document.querySelectorAll('.livecam-curve-preset')]
    .find(button => button.textContent.trim() === '缓入').click(); true`);
  await delay(120);
  const curveAfter = await run('document.querySelector(".livecam-curve-line").getAttribute("d")');
  assert.notEqual(curveAfter, curveBefore, 'applying a preset redraws the curve');
  assert.equal(await run(`[...document.querySelectorAll('.livecam-curve-preset')]
    .find(button => button.textContent.trim() === '缓入').getAttribute('aria-pressed')`), 'true', 'preset is selected');
  assert.equal(await run('document.querySelectorAll(".lc-key-list li").length'), 2, 'key list shows both keys');
  assert.equal(await run('document.querySelector(".lc-key-list li:nth-child(1) .lc-key-move-btn[data-move=up]").disabled'), true, 'first key cannot move up');
  assert.equal(await run('document.querySelector(".lc-key-list li:nth-child(2) .lc-key-move-btn[data-move=down]").disabled'), true, 'last key cannot move down');
  await click('.lc-key-list li:nth-child(2) .lc-key-move-btn[data-move=up]');
  await until('document.querySelector(".lc-key-list li:nth-child(1)").classList.contains("is-sel")', 'moved key stays selected at new index');
  await snap('5a-curve-open');
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true, cancelable:true})); true`);
  await until('!document.querySelector(".livecam-curve-win")', 'Esc closes the curve window');
  await snap('5-curve-window');

  await clickButton('.livecam-side-slot:first-child .livecam-side-tabs', '调色预设');
}

/** MCP：相机推流工具真的能通过 HTTP 调用，关掉授权后立即从工具列表消失 */
async function verifyLiveCamMcp({ run, until, messages, fake, win }) {
  // 前面的功能开关会把整份设置写回（不含 mcp），这里重新开启 AI 接入
  await run(`(async () => { const s = await window.vrcpa.getSettings();
    await window.vrcpa.setSettings({ ...s, livecam: { ...s.livecam, enabled: true },
      mcp: { ...s.mcp, enabled: true, consentVersion: 2, consentAt: '2026-11-25T00:00:00Z', livecam: true, livecamInit: true } }); })()`);
  let info = await run('window.vrcpa.mcpInfo()');
  const mcpDeadline = Date.now() + 8000;
  while (!info.running && Date.now() < mcpDeadline) { await delay(100); info = await run('window.vrcpa.mcpInfo()'); }
  assert.ok(info.running && info.port > 0 && info.token, 'MCP server running');
  let id = 0;
  const rpc = async (method, params) => {
    const res = await fetch(`http://127.0.0.1:${info.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${info.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  const names = async () => (await rpc('tools/list')).result.tools.map((tool) => tool.name);
  const call = (name, args = {}) => rpc('tools/call', { name, arguments: args });
  const stateOf = async () => JSON.parse((await call('livecam_get_state')).result.content[0].text);
  const untilState = async (test, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await stateOf();
      if (test(state)) return state;
      await delay(100);
    }
    assert.fail(`MCP state never matched: ${label}`);
  };
  const setAiAccess = async (allowed) => {
    await run(`(async () => { const s = await window.vrcpa.getSettings(); await window.vrcpa.setSettings({ ...s, mcp: { ...s.mcp, livecam: ${allowed} } }); })()`);
    await until(`(async () => (await window.vrcpa.getSettings()).mcp.livecam === ${allowed})()`, `AI access ${allowed}`);
  };

  const live = (await names()).filter((n) => n.startsWith('livecam_'));
  assert.equal(live.length, 12, 'live cam tools advertised except the two default-off ones');

  const state = await stateOf();
  assert.equal(state.checks.virtual_lens2, 'ok');
  assert.equal(state.checks.vrcpa_plugin, 'ok');
  assert.equal(state.live_cam_page_open, true);
  assert.ok(state.pose && Number.isFinite(state.pose.x), 'pose reported in meters');
  assert.equal(state.camera, 'on');

  const offset = messages.length;
  const moved = await call('livecam_move', { yaw: 20, duration: 0 });
  assert.equal(JSON.parse(moved.result.content[0].text).ok, true);
  const yawDeadline = Date.now() + 3000;
  while (Date.now() < yawDeadline && !messages.slice(offset).some(([a, v]) => a === OSC_ADDR.camYaw && v > 0.05)) await delay(25);
  assert.ok(messages.slice(offset).some(([a, v]) => a === OSC_ADDR.camYaw && v > 0.05), 'an AI move reaches VRChat');

  const refused = await call('livecam_move', { forward: 50 });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /outside ±10 m/);

  const lensOffset = messages.length;
  const lens = JSON.parse((await call('livecam_set_lens', { focal_mm: 50 })).result.content[0].text);
  assert.equal(lens.ok, true);
  const lensDeadline = Date.now() + 3000;
  while (Date.now() < lensDeadline && !messages.slice(lensOffset).some(([a]) => a === '/avatar/parameters/VirtualLens2_Zoom')) await delay(25);
  assert.ok(messages.slice(lensOffset).some(([a]) => a === '/avatar/parameters/VirtualLens2_Zoom'), 'lens change sent to VL2');
  assert.ok(Math.abs(lens.sent.focal_mm - 50) < 2, 'focal length converts back to ~50 mm');

  const path = await call('livecam_play_path', { preset: 'orbit', duration: 2, radius: 2, sweep: 90 });
  assert.equal(JSON.parse(path.result.content[0].text).ok, true);
  await untilState((s) => s.camera_move?.playing === true, 'AI camera move playing');
  await untilState((s) => s.camera_move && s.camera_move.playing === false, 'AI camera move finished', 12000);
  const after = await stateOf();
  assert.equal(after.camera_move.stopped_by, 'done');

  await setAiAccess(false);
  assert.equal((await names()).filter((n) => n.startsWith('livecam_')).length, 0, 'live cam tools disappear with the permission');
  const blocked = await call('livecam_get_state');
  assert.equal(blocked.result.isError, true);
  assert.match(blocked.result.content[0].text, /not available/);
  await setAiAccess(true);
  assert.equal((await names()).filter((n) => n.startsWith('livecam_')).length, 12, 'tools return when allowed again');
}

async function verifyCameraKeyboard({ win, run, until, messages, fake }) {
  await run('window.__vrcpa.updateSettings({ livecam: { ...window.__vrcpa.settings().livecam, autoEdit: false } })');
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
    const shotOffset = messages.length;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 3, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 2, clickCount: 1 });
    const shotDeadline = Date.now() + 3000;
    while (!messages.slice(shotOffset).some(([a, v]) => a === OSC_ADDR.cameraCapture && v === false) && Date.now() < shotDeadline) await delay(20);
    assert.ok(messages.slice(shotOffset).some(([a, v]) => a === OSC_ADDR.cameraCapture && v === true));
    assert.ok(messages.slice(shotOffset).some(([a, v]) => a === OSC_ADDR.cameraCapture && v === false));
    assert.ok(!messages.slice(shotOffset).some(([a]) => a === OSC_ADDR.vl2TouchOverride));
    assert.ok(await run('document.pointerLockElement?.matches(".livecam-canvas-wrap[data-locked]")'));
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
