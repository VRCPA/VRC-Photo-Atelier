'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');
const electron = require('electron');
const { app, BrowserWindow } = electron;
const { startFakeServer } = require('./fake-vrchat-osc.cjs');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'tmp');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, 'livecam-curve-tl-'));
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
    livecam: { enabled: true, autoEdit: true, moveSpeed: 1, onboardingSeen: true },
  },
}));

async function main() {
  const errors = [];
  const windows = [];
  let win;
  let fake;
  const timeout = setTimeout(() => {
    console.error('Curve timeline desktop test timed out', profile);
    app.exit(1);
  }, 120_000);

  const dumpFailure = async () => {
    if (!win || win.isDestroyed()) return;
    try {
      const png = (await win.webContents.capturePage()).toPNG();
      fs.writeFileSync(path.join(out, 'curve-timeline-fail.png'), png);
      const state = await win.webContents.executeJavaScript(`(() => ({
        title: document.querySelector('.livecam-curve-apply')?.textContent ?? null,
        inputs: [...document.querySelectorAll('.lc-key-time input')].map(i => i.value),
        spans: document.querySelectorAll('.lc-tl-span').length,
        keys: document.querySelectorAll('.lc-tl-key').length,
      }))()`).catch(() => null);
      fs.writeFileSync(path.join(out, 'curve-timeline-fail.json'), JSON.stringify({ errors, state }, null, 2));
    } catch { /* ignore */ }
  };

  try {
    fake = await startFakeServer({ oscPort: 0, httpPort: 0, album, cameraClosed: false });
    Object.assign(process.env, {
      VRCPA_USER_DATA: profile,
      VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
      VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
      VRCPA_LIVECAM_FAKE_SPOUT: '1',
      VRCPA_LIVECAM_ALBUM: album,
    });
    app.setPath('userData', profile);
    app.setPath('pictures', pictures);

    class TestWindow extends BrowserWindow {
      constructor(options) {
        super({ ...options, width: 1280, height: 720, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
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
      if (details.level === 'error') errors.push(details.message);
    });

    const run = (js) => win.webContents.executeJavaScript(js);
    const until = async (js, label, timeoutMs = 12_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await run(`(async () => Boolean(await (${js})))()`).catch(() => false)) return;
        await delay(40);
      }
      assert.fail(`Timed out waiting for ${label}\n${errors.join('\n')}`);
    };
    const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
    const clickButton = (scope, label) => run(`
      [...document.querySelectorAll(${JSON.stringify(scope + ' button')})]
        .find(button => button.textContent.trim() === ${JSON.stringify(label)}).click(); true
    `);

    // 1. 进入相机推流页 → 机位与运镜 → 自定义 → 保存 3 个机位
    await until('document.querySelector(\'[data-guide="top-livecam"]\')', 'Live Cam tab');
    await click('[data-guide="top-livecam"]');
    await until('document.querySelector(".livecam-side-slot")', 'Live Cam page');
    await clickButton('.livecam-side-slot:first-child .livecam-side-tabs', '机位与运镜');
    await until('document.querySelector(".livecam-path-seg")', 'shots panel');
    await clickButton('.livecam-path-seg', '自定义');
    await until('document.querySelector(".livecam-path-keybtns")', 'custom key buttons');
    await until('!document.querySelector(".livecam-path-keybtns button").disabled', 'rig ready to add keys');

    for (let i = 0; i < 3; i++) {
      await clickButton('.livecam-path-keybtns', '添加当前机位');
      await delay(80);
    }

    // 2. 打开曲线窗口，验证时间轴 3 个点与标尺 0s..6s
    await click('.livecam-curve-open');
    await until('document.querySelector(".livecam-curve-win")', 'curve window');

    const initial = await run(`(() => {
      const winEl = document.querySelector('.livecam-curve-win');
      const canvasEl = document.querySelector('.livecam-canvas-wrap');
      const winRect = winEl.getBoundingClientRect();
      const canvasRect = canvasEl.getBoundingClientRect();
      const labels = [...document.querySelectorAll('.lc-tl-ruler .lc-tl-label')].map(el => el.textContent.trim());
      const keys = document.querySelectorAll('.lc-tl-key').length;
      const inputs = [...document.querySelectorAll('.lc-key-time input')].map(i => Number(i.value));
      const toolbar = document.querySelector('.livecam-curve-toolbar');
      return {
        keys,
        labels,
        inputs,
        overflowX: winEl.scrollWidth > winEl.clientWidth + 1,
        toolbarWrap: toolbar.scrollHeight > 36,
        canvasHeight: canvasRect.height,
        noOverlap: canvasRect.bottom <= winRect.top + 1,
      };
    })()`);
    assert.equal(initial.keys, 3, 'timeline renders 3 key dots');
    assert.equal(initial.labels[0], '0s', 'ruler starts at 0s');
    assert.equal(initial.labels[initial.labels.length - 1], '6s', 'ruler ends at current duration 6s');
    assert.deepEqual(initial.inputs, [0, 3, 6], '3 keys spread at 0, 3, 6 s');
    assert.equal(initial.overflowX, false, 'no horizontal overflow at 1280x720');
    assert.equal(initial.toolbarWrap, false, 'toolbar stays on one line at 1280x720');
    assert.ok(initial.canvasHeight >= 160, `preview canvas stays visible above dock (${initial.canvasHeight}px)`);
    assert.equal(initial.noOverlap, true, 'docked curve drawer does not overlap preview canvas');

    // 3. 验证 960x640 窗口尺寸也不横向滚动、工具条不换行
    win.setSize(960, 640);
    await delay(120);
    const compact = await run(`(() => {
      const winEl = document.querySelector('.livecam-curve-win');
      const toolbar = document.querySelector('.livecam-curve-toolbar');
      return {
        overflowX: winEl.scrollWidth > winEl.clientWidth + 1,
        toolbarWrap: toolbar.scrollHeight > 36,
      };
    })()`);
    assert.equal(compact.overflowX, false, 'no horizontal overflow at 960x640');
    assert.equal(compact.toolbarWrap, false, 'toolbar stays on one line at 960x640');
    win.setSize(1280, 720);
    await delay(80);

    // 4. 全选 3 帧 → 点「缓入」→ 断言第 2 帧时间 > 原值，且回弹禁点、区间内停留禁点
    await run(`(() => {
      const svg = document.querySelector('.lc-tl');
      svg.focus();
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true, cancelable: true }));
    })()`);
    await until('document.querySelector(".livecam-curve-apply")?.textContent.includes("第 1 → 3 帧")', 'all 3 keys selected');

    await clickButton('.livecam-curve-presets', '缓入');
    await delay(100);
    const afterEaseIn = await run(`(() => ({
      inputs: [...document.querySelectorAll('.lc-key-time input')].map(i => Number(i.value)),
      spans: document.querySelectorAll('.lc-tl-span').length,
      backOutDisabled: [...document.querySelectorAll('.livecam-curve-preset')].find(b => b.textContent.trim() === '回弹')?.disabled,
      holdDisabled: document.querySelector('.lc-key-hold')?.disabled,
    }))()`);
    assert.equal(afterEaseIn.inputs[0], 0, 'first key stays at 0');
    assert.equal(afterEaseIn.inputs[2], 6, 'last key stays at 6');
    assert.ok(afterEaseIn.inputs[1] > 3.0, `easeIn delays middle key (${afterEaseIn.inputs[1]} > 3)`);
    assert.equal(afterEaseIn.spans, 1, 'one EaseSpan bar rendered');
    assert.equal(afterEaseIn.backOutDisabled, true, 'backOut disabled for span mode');
    assert.equal(afterEaseIn.holdDisabled, true, 'hold disabled inside eased span');

    // 5. 同区间切「缓出」→ 从原基线重算（第 2 帧 < 3，不叠加）
    await clickButton('.livecam-curve-presets', '缓出');
    await delay(100);
    const midEaseOut = await run('Number(document.querySelectorAll(".lc-key-time input")[1].value)');
    assert.ok(midEaseOut < 3.0, `easeOut moves middle key earlier from base (${midEaseOut} < 3)`);

    // 6. 点「还原」→ 恢复原值 3 s，区间条消失
    await clickButton('.livecam-curve-presets', '还原');
    await delay(100);
    const afterReset = await run(`(() => ({
      inputs: [...document.querySelectorAll('.lc-key-time input')].map(i => Number(i.value)),
      spans: document.querySelectorAll('.lc-tl-span').length,
    }))()`);
    assert.deepEqual(afterReset.inputs, [0, 3, 6], 'reset restores exact original times');
    assert.equal(afterReset.spans, 0, 'span bar cleared on reset');

    // 7. 验证四通道页签均可用（机位 / 光圈 / 曝光 / 焦距），并测试镜头关键帧全流程
    const tabsState = await run(`(() => {
      const tabs = [...document.querySelectorAll('.livecam-curve-tabs [role="tab"]')];
      return {
        count: tabs.length,
        anyDisabled: tabs.some(el => el.getAttribute('aria-disabled') === 'true' || el.disabled),
        hasSoonText: document.querySelector('.livecam-curve-channels').textContent.includes('即将支持'),
      };
    })()`);
    assert.equal(tabsState.count, 4, 'all 4 channel tabs rendered');
    assert.equal(tabsState.anyDisabled, false, 'no channel tab disabled');
    assert.equal(tabsState.hasSoonText, false, 'no coming-soon badge remains');

    // 切到「光圈」→ 创建起止关键帧 → 校验光学网格、无超尺寸图标、HeroUI 滑块与光学读数 → 套用缓入 → 切换缓动视图
    await run(`
      [...document.querySelectorAll('.livecam-curve-tabs [role="tab"]')]
        .find(el => el.textContent.includes('光圈')).click(); true
    `);
    await until('document.querySelector(".livecam-lens-empty")', 'aperture empty state');
    const emptyIconCheck = await run(`(() => {
      const icons = [...document.querySelectorAll('.livecam-curve-win button svg:not(.livecam-curve-mini)')];
      const maxW = Math.max(0, ...icons.map(el => el.getBoundingClientRect().width));
      const hasGrid = Boolean(document.querySelector('.livecam-lens-svg'));
      return { maxW, hasGrid };
    })()`);
    assert.equal(emptyIconCheck.hasGrid, true, 'optical coordinate grid renders in empty state');
    assert.ok(emptyIconCheck.maxW <= 24, `button icons stay normal size (max ${emptyIconCheck.maxW}px <= 24px)`);
    if (process.env.VRCPA_CURVE_SNAP_DIR) {
      await delay(260);
      fs.mkdirSync(process.env.VRCPA_CURVE_SNAP_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.VRCPA_CURVE_SNAP_DIR, '1-aperture-empty-dark.png'), (await win.webContents.capturePage()).toPNG());
    }

    await clickButton('.livecam-lens-empty-actions', '创建起止关键帧');
    await until('document.querySelectorAll(".livecam-lens-node").length === 2', 'aperture start & end nodes');
    const apertureState = await run(`(() => ({
      tlKeys: document.querySelectorAll('.lc-tl-key').length,
      nodes: document.querySelectorAll('.livecam-lens-node').length,
      hasSlider: Boolean(document.querySelector('.lc-lens-slider')),
      valTexts: [...document.querySelectorAll('.lc-key-val')].map(el => el.textContent.trim()),
      chBadge: [...document.querySelectorAll('.livecam-curve-tabs [role="tab"]')]
        .find(el => el.textContent.includes('光圈'))?.querySelector('.livecam-curve-ch-count')?.textContent?.trim(),
    }))()`);
    assert.equal(apertureState.tlKeys, 2, 'aperture timeline has 2 keys');
    assert.equal(apertureState.nodes, 2, 'aperture value graph has 2 nodes');
    assert.equal(apertureState.hasSlider, true, 'HeroUI lens value slider rendered');
    assert.equal(apertureState.valTexts.length, 2, 'aperture rows show formatted values');
    assert.equal(apertureState.chBadge, '2', 'aperture tab shows key count badge');

    await clickButton('.livecam-curve-presets', '缓入');
    await delay(100);
    assert.equal(await run('document.querySelectorAll(".lc-tl-span").length'), 1, 'aperture ease span rendered');
    if (process.env.VRCPA_CURVE_SNAP_DIR) {
      fs.writeFileSync(path.join(process.env.VRCPA_CURVE_SNAP_DIR, '2-aperture-value-dark.png'), (await win.webContents.capturePage()).toPNG());
    }
    await clickButton('.livecam-curve-mode-seg', '缓动');
    await until('document.querySelectorAll(".livecam-curve-handle").length === 2', 'ease handles in lens ease mode');
    if (process.env.VRCPA_CURVE_SNAP_DIR) {
      fs.writeFileSync(path.join(process.env.VRCPA_CURVE_SNAP_DIR, '3-aperture-ease-dark.png'), (await win.webContents.capturePage()).toPNG());
    }

    // 切到「曝光」和「焦距」分别添加关键帧
    for (const chLabel of ['曝光', '焦距']) {
      await run(`
        [...document.querySelectorAll('.livecam-curve-tabs [role="tab"]')]
          .find(el => el.textContent.includes(${JSON.stringify(chLabel)})).click(); true
      `);
      await until('document.querySelector(".livecam-lens-empty")', `${chLabel} empty state`);
      await clickButton('.lc-key-actions', '添加关键帧');
      await until('document.querySelectorAll(".livecam-lens-node").length === 1', `${chLabel} key added`);
    }

    // 8. 切换三语确认无裸 key 泄漏，并在亮色主题下验证截图
    if (process.env.VRCPA_CURVE_SNAP_DIR) {
      await run(`window.__vrcpa.updateSettings({ language: 'ja', theme: 'light' }); true`);
      await delay(120);
      await run(`[...document.querySelectorAll('.livecam-curve-tabs [role="tab"]')][1].click(); true`);
      await delay(100);
      fs.writeFileSync(path.join(process.env.VRCPA_CURVE_SNAP_DIR, '4-aperture-value-light-ja.png'), (await win.webContents.capturePage()).toPNG());
      await run(`window.__vrcpa.updateSettings({ theme: 'dark' }); true`);
      await delay(80);
    }
    for (const lang of ['en', 'ja', 'zh']) {
      await run(`window.__vrcpa.updateSettings({ language: ${JSON.stringify(lang)} }); true`);
      await delay(80);
      const rawLeak = await run('document.querySelector(".livecam-curve-win").textContent.includes("livecam.curve.")');
      assert.equal(rawLeak, false, `no raw i18n key in ${lang}`);
    }

    assert.deepEqual(errors, [], 'no renderer console errors');
  } catch (err) {
    await dumpFailure();
    throw err;
  } finally {
    clearTimeout(timeout);
    if (fake) await fake.close();
    if (win && !win.isDestroyed()) win.__allowClose = true;
    app.quit();
  }
}

if (process.platform !== 'win32') app.exit(0);
else main().catch((err) => { console.error(err); process.exitCode = 1; app.exit(1); });
