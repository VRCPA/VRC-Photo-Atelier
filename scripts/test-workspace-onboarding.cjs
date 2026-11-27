// Real sandboxed preload, main IPC and built UI. All photos, profiles and OSC are local fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const electron = require('electron');
const { app, BrowserWindow, nativeImage, ipcMain } = electron;
const { startFakeServer } = require('./fake-vrchat-osc.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
fs.mkdirSync(path.resolve('tmp'), { recursive: true });
const profile = fs.mkdtempSync(path.resolve('tmp/workspace-onboarding-'));
const workspace = path.join(profile, 'photos');
const empty = path.join(profile, 'empty');
const album = path.join(profile, 'pictures', 'VRChat');
for (const dir of [workspace, empty, album]) fs.mkdirSync(dir, { recursive: true });
const png = nativeImage.createFromBitmap(Buffer.alloc(320 * 240 * 4, 160), { width: 320, height: 240 }).toPNG();
fs.writeFileSync(path.join(workspace, 'sample.png'), png);
const configPath = path.join(profile, 'vrcpa-config.json');
fs.writeFileSync(configPath, JSON.stringify({ lastWorkspace: workspace, recent: [workspace], settings: {
  language: 'zh', theme: 'dark', openLastWorkspace: true, ambientBackground: false,
  autoSaveEnabled: false, saveOnSwitch: false, livecam: { enabled: false, onboardingSeen: false },
} }));
app.setPath('userData', profile);
app.setPath('pictures', path.dirname(album));
process.env.VRCPA_USER_DATA = profile;
let detectedSource = album, detects = 0;
const windows = [];
class HiddenWindow extends BrowserWindow {
  constructor(options) {
    super({ ...options, width: 1200, height: 720, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
    this.show = () => {}; this.maximize = () => {};
    windows.push(this);
  }
}

async function main() {
  const fake = await startFakeServer({ oscPort: 0, httpPort: 0, album, cameraClosed: true });
  Object.assign(process.env, {
    VRCPA_LIVECAM_OSC: `127.0.0.1:${fake.oscPort}`,
    VRCPA_LIVECAM_OSCQUERY: `http://127.0.0.1:${fake.httpPort}`,
    VRCPA_LIVECAM_FAKE_SPOUT: '1', VRCPA_LIVECAM_ALBUM: album,
  });
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'electron') return { ...electron, BrowserWindow: HiddenWindow };
    const value = originalLoad.call(this, request, parent, isMain);
    // Use the production importer, but never inspect the user's real photo configuration.
    if (request === './vrc-import.cjs' && parent?.filename === path.resolve('electron/main.cjs')) {
      return { ...value, guessAlbum: async () => { detects++; return detectedSource; } };
    }
    return value;
  };
  try { require('../electron/main.cjs'); } finally { Module._load = originalLoad; }
  await app.whenReady();
  const win = windows[0], errors = [], checks = [];
  const run = code => win.webContents.executeJavaScript(code);
  const until = async (code, label) => {
    for (let i = 0; i < 400; i++) {
      if (await run(`(async () => Boolean(await (${code})))()`).catch(() => false)) return;
      await pause(25);
    }
    throw new Error(`Timeout: ${label}\n${errors.join('\n')}`);
  };
  const check = async (code, label) => { assert.ok(await run(code), label); checks.push(label); };
  const click = async selector => {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    await run(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
  };
  const button = async (selector, label) => {
    await until(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(b => b.textContent.trim() === ${JSON.stringify(label)})`, label);
    await run(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click(); true`);
  };
  const reload = async patch => {
    await run(`(async () => { const s = await window.vrcpa.getSettings(); await window.vrcpa.setSettings({ ...s, ...${JSON.stringify(patch)} }); })()`);
    const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    win.webContents.reload(); await loaded;
    await until('window.vrcpa && window.__vrcpa', 'renderer after reload');
  };
  const choices = async () => until('document.querySelectorAll(".ws-onboarding-choice").length === 3', 'three intent choices');
  const closeWizard = async () => { await click('.ws-onboarding-modal .modal__close-trigger'); await until('!document.querySelector(".ws-onboarding-modal")', 'wizard closed'); };
  const replay = async () => {
    await click('[data-guide="top-manual"]');
    await click('.guide-replay-btn'); await choices();
    await until('!document.querySelector(".guide-modal")', 'manual yielded to wizard');
  };
  const guideStep = async n => until(`document.querySelector('.guide-layer .guide-progress')?.textContent.includes('${n} / 4') && !document.querySelector('.guide-layer button[aria-disabled="true"]')`, `guide step ${n}`);
  const highlighted = async target => { await until(`(() => {
    const anchor = document.querySelector('[data-guide="${target}"]');
    const target = (anchor && getComputedStyle(anchor).display === 'contents' ? anchor.querySelector('button') : anchor)?.getBoundingClientRect();
    const hole = document.querySelector('.guide-outline')?.getBoundingClientRect();
    // A tall section may be clipped by its scrolling panel. Its visible highlight
    // must still align with the target after the transition has settled.
    return target && hole && hole.width > 0 && hole.height > 0 && Math.abs(hole.left - Math.max(0, target.left - 6)) < 2
      && hole.right >= target.right - 1 && Math.max(hole.top, target.top) < Math.min(hole.bottom, target.bottom);
  })()`, 'highlight ' + target); checks.push('highlight ' + target); };
  const health = async label => check(`(() => {
    const modal = document.querySelector('.ws-onboarding-modal');
    const box = modal?.getBoundingClientRect();
    const regions = modal && [modal, ...modal.querySelectorAll('.ws-onboarding-body, .ws-onboarding-choice, .vrc-import-settings, .setting-row, .vrc-import-actions')];
    return box && box.height <= innerHeight - 48 + 1 && regions.every(el => el.scrollWidth <= el.clientWidth + 1)
      && !/\\b(?:onboarding|guide)\\.[a-z]/i.test(modal.textContent)
      && !modal.querySelector('button[title], .vrc-import-path[title]');
  })()`, label);
  win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  try {
    await until('window.__vrcpa?.photoList.length === 1', 'auto-restored workspace');
    await pause(1700);
    await check('!document.querySelector(".ws-onboarding-modal")', 'legacy auto-restore never opens onboarding');

    // Full Cartesian product of locale, theme and required window dimensions, on both pages.
    for (const language of ['zh', 'en', 'ja']) for (const theme of ['dark', 'light']) {
      await reload({ language, theme, openLastWorkspace: false, workspaceOnboardingSeen: false });
      await click('.welcome-recent-open'); await choices();
      for (const width of [1200, 1280]) { win.setContentSize(width, 720); await pause(80); await health(`${language}/${theme}/${width}: intent layout`); }
      await click('.ws-onboarding-choice[data-intent="enhance"]');
      await until('document.querySelector(".vrc-import-settings.is-embedded .vrc-import-path") && !document.querySelector(".vrc-import-settings[aria-busy=true]")', 'auto-detected source');
      const count = detects;
      for (const width of [1200, 1280]) { win.setContentSize(width, 720); await pause(80); await health(`${language}/${theme}/${width}: auto-copy layout`); }
      assert.equal(detects, count, 'rerenders must not repeat automatic detection');
      await check('document.querySelectorAll(".ws-onboarding-footer button").length === 2 && !document.querySelector(".ws-onboarding-footer .button--primary")', 'unconfigured footer has one skip exit');
      await closeWizard();
    }

    await reload({ language: 'zh', theme: 'dark', openLastWorkspace: false, workspaceOnboardingSeen: false });
    await click('.welcome-recent-open'); await choices();
    await click('.ws-onboarding-choice[data-intent="self"]');
    await until('!document.querySelector(".ws-onboarding-modal")', 'self branch closed');
    await pause(1600);
    await check('document.querySelector(".vrcpa-shell.is-library") && !document.querySelector(".guide-layer, .guide-hint") && localStorage.getItem("vrcpa.guide.hintSeen") === "1"', 'self branch stays in library and suppresses hint');
    assert.equal(JSON.parse(fs.readFileSync(configPath)).settings.workspaceOnboardingSeen, true, 'onboarding completion persisted');
    await reload({ openLastWorkspace: true });
    await until('window.__vrcpa?.photoList.length === 1', 'restored after completion');
    await check('!document.querySelector(".ws-onboarding-modal, .guide-hint")', 'completion survives reload');

    await click('[data-guide="top-settings"] button');
    await button('.settings-tab-list [role="tab"]', '常规');
    await button('.settings-panel button', '重新运行引导'); await choices();
    await until('!document.querySelector(".settings-modal")', 'settings yielded to wizard');
    await closeWizard();
    await replay();
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until('!document.querySelector(".ws-onboarding-modal")', 'Escape dismisses wizard');
    await replay(); await pause(200);
    win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: 8, y: 8, clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: 8, y: 8, clickCount: 1 });
    await until('!document.querySelector(".ws-onboarding-modal")', 'backdrop dismisses wizard');
    await check('!document.querySelector(".guide-layer, .guide-hint")', 'dismissal leaves no guide or hint');
    await replay();
    await click('.ws-onboarding-choice[data-intent="enhance"]');
    await button('.ws-onboarding-footer button', '跳过，稍后再说'); await guideStep(1);
    await highlighted('lib-first-card');
    await run('document.querySelector("[data-guide=lib-first-card]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); true');
    await guideStep(2); await highlighted('left-presets');
    await button('.guide-card-actions button', '上一步'); await guideStep(1);
    await pause(300);
    await check('document.querySelector(".vrcpa-shell.is-library") && document.querySelector(".guide-progress").textContent.includes("1 / 4")', 'previous step stays stable without auto-advance bounce');
    await button('.guide-card-actions button', '下一步'); await guideStep(2);
    await check('!!document.querySelector(".vrcpa-shell.is-develop")', 'Next opens a photo automatically');
    await button('.guide-card-actions button', '下一步'); await guideStep(3); await highlighted('top-settings');
    await button('.guide-card-scroll button', '打开 AI 接入 (MCP) 设置');
    await until('document.querySelector(".settings-modal [role=tab][aria-selected=true]")?.textContent.includes("AI 接入") && !document.querySelector(".guide-layer")', 'MCP settings pause spotlight');
    await check('!document.documentElement.classList.contains("guide-active")', 'paused spotlight releases guide-active class');
    await click('.settings-modal .modal__close-trigger'); await guideStep(3);
    await highlighted('top-settings');
    await button('.guide-card-scroll button', '打开 AI 接入 (MCP) 设置');
    await until('document.querySelector(".mcp-consent-actions button")', 'isolated-profile MCP consent');
    await run('[...document.querySelectorAll(".mcp-consent-checks input")].forEach(input => input.click()); true');
    await until('document.querySelector(".mcp-consent-actions button")?.disabled === false', 'MCP consent ready');
    await click('.mcp-consent-actions button');
    await until('document.querySelector("[data-guide=top-mcp]") && !document.querySelector(".guide-layer")', 'MCP enabled while spotlight paused');
    await click('.settings-modal .modal__close-trigger'); await guideStep(3); await highlighted('top-mcp');
    await button('.guide-card-actions button', '下一步'); await guideStep(4); await highlighted('top-manual');
    await button('.guide-card-actions button', '打开手册');
    await until('document.querySelector(".guide-modal") && !document.querySelector(".guide-layer")', 'manual opened from final primary action');
    await click('.guide-modal .modal__close-trigger');
    await until('!document.querySelector(".guide-modal")', 'manual closed');

    // Real importer saves configuration and emits state; the wizard only receives its callback.
    await replay(); await click('.ws-onboarding-choice[data-intent="enhance"]');
    await until('document.querySelector(".vrc-import-path") && !document.querySelector(".vrc-import-settings[aria-busy=true]")', 'source confirmed');
    await button('.vrc-import-actions button', '确认使用此目录');
    await button('.vrc-import-actions button', '保存');
    await until('document.querySelector(".ws-onboarding-ready") && document.querySelector(".ws-onboarding-footer .button--primary")', 'configured footer changes to Continue');
    await check('document.querySelectorAll(".ws-onboarding-footer button").length === 2 && !document.querySelector(".ws-onboarding-footer").textContent.includes("跳过")', 'ready footer has one continue exit');
    await closeWizard(); await replay(); await click('.ws-onboarding-choice[data-intent="enhance"]'); await guideStep(1);
    await check('!document.querySelector(".ws-onboarding-modal")', 'already enabled copying skips page two');
    await button('.guide-card-actions button', '结束');

    // Empty folders and overlapping source folders still offer a complete exit.
    await replay();
    await click('.ws-onboarding-choice[data-intent="enhance"]');
    await run(`window.__vrcpa.openWorkspace(${JSON.stringify(empty)})`);
    await until(`window.__vrcpa.workspace === ${JSON.stringify(empty)}`, 'empty workspace');
    await pause(350);
    await check('!document.querySelector(".guide-layer, .ws-onboarding-modal")', 'workspace switch cancels delayed tour');
    detectedSource = empty;
    await replay(); await click('.ws-onboarding-choice[data-intent="enhance"]');
    await until('document.querySelector(".vrc-import-notice")', 'overlap is neutral notice');
    await health('overlap: no overflow or native titles');
    await check('!document.querySelector(".vrc-import-error")', 'overlap avoids error styling');
    await button('.ws-onboarding-footer button', '跳过，稍后再说'); await guideStep(1); await highlighted('top-import');
    await check('!!document.querySelector(".guide-card-fallback")', 'empty folder shows import fallback hint');
    for (const step of [2, 3, 4]) { await button('.guide-card-actions button', '下一步'); await guideStep(step); }
    await button('.guide-card-actions button', '完成');
    await until('!document.querySelector(".guide-layer")', 'empty-folder tour finished');
    detectedSource = album;

    assert.equal((await run('window.vrcpa.getSettings()')).livecam.enabled, false);
    await replay(); await click('.ws-onboarding-choice[data-intent="vl2"]');
    await button('.ws-onboarding-footer button', '跳过，稍后再说');
    await until('document.querySelector(".vrcpa-shell.is-livecam") && document.querySelector(".livecam-onb")', 'VL2 enabled before entering its existing onboarding');
    await pause(500);
    await check('(async () => (await window.vrcpa.getSettings()).livecam.enabled && !!document.querySelector(".vrcpa-shell.is-livecam"))()', 'VL2 remains active without guard bounce');
    assert.deepEqual(errors, [], 'renderer console errors');
    const result = { passed: checks.length, checks, detects, errors };
    fs.writeFileSync(path.resolve('tmp/onboarding-e2e-results.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    fs.writeFileSync(path.join(profile, 'failure.png'), (await win.webContents.capturePage()).toPNG());
    console.error('Onboarding failure artifacts:', profile);
    console.error(await run('({ text: document.body.innerText.slice(-3500), dialogs: [...document.querySelectorAll("[role=dialog]")].map(el => el.className) })'));
    throw error;
  } finally {
    win.destroy();
    await fake.close();
  }
}
const timeout = setTimeout(() => { console.error('Workspace onboarding desktop timeout', profile); app.exit(1); }, 180000);
main().then(() => { clearTimeout(timeout); app.exit(0); }).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
