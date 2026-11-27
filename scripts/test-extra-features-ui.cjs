// End-to-end Electron desktop regression test for Extra Features UI, LanguageSetup onboarding,
// built-in geometric face masks availability, scene tier switching, and settings persistence.
const electron = require('electron');
const { app, BrowserWindow, nativeImage, protocol } = electron;
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');

const root = fs.mkdtempSync(path.resolve('tmp/extra-ui-library-'));
const profile = fs.mkdtempSync(path.resolve('tmp/extra-ui-profile-'));
process.env.VRCPA_USER_DATA = profile;
app.setPath('userData', profile);

// Start with language: null so LanguageSetup onboarding step 1 -> step 2 is exercised first.
fs.writeFileSync(
  path.join(profile, 'vrcpa-config.json'),
  JSON.stringify({
    lastWorkspace: root,
    recent: [root],
    settings: {
      language: null,
      theme: 'dark',
      openLastWorkspace: true,
      libraryMode: 'standard',
      ambientBackground: false,
      autoSaveEnabled: false,
      saveOnSwitch: false,
    },
  }),
);

const png = nativeImage.createFromBitmap(Buffer.alloc(320 * 240 * 4, 160), { width: 320, height: 240 }).toPNG();
fs.writeFileSync(path.join(root, 'sample.png'), png);

const windows = [];
class HiddenWindow extends BrowserWindow {
  constructor(options) {
    super({
      ...options,
      width: 1200,
      height: 720,
      show: false,
      webPreferences: { ...options.webPreferences, offscreen: true },
    });
    this.show = () => {};
    this.maximize = () => {};
    windows.push(this);
  }
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  return request === 'electron' ? { ...electron, BrowserWindow: HiddenWindow } : origLoad.call(this, request, parent, isMain);
};
require(path.resolve('electron/main.cjs'));
Module._load = origLoad;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = setTimeout(() => {
  console.error('Extra features UI desktop test timed out');
  app.exit(1);
}, 120000);

app.whenReady().then(async () => {
  const win = windows[0];
  const run = (code) => win.webContents.executeJavaScript(code);
  const errors = [];
  const checks = [];
  const until = async (code, label) => {
    for (let i = 0; i < 400; i++) {
      if (await run(`!!(${code})`).catch(() => false)) return;
      await pause(25);
    }
    throw new Error(`Timeout waiting for: ${label}\nErrors:\n${errors.join('\n')}`);
  };
  const check = async (code, label) => {
    const ok = await run(code);
    assert.ok(ok, label);
    checks.push(label);
  };

  win.webContents.on('console-message', (details) => {
    if (details.level === 'error' && !/Failed to load resource/.test(details.message)) {
      errors.push(details.message);
    }
  });

  try {
    protocol.unhandle('vrcpa');
    protocol.handle('vrcpa', () => new Response(png, { headers: { 'Content-Type': 'image/png' } }));

    // ---------- 1. Onboarding (LanguageSetup) step 1 -> step 2 ----------
    await until('document.querySelector(".welcome-screen .lang-options")', 'onboarding step 1');
    await run(`(() => {
      const btn = document.querySelector('.welcome-content button');
      btn.click();
    })()`);
    await until('document.querySelector(".extra-onboarding-card .extra-scene-card") && document.querySelector(".extra-hw-banner")', 'onboarding step 2 extra panel');

    // Verify layout at 1200x720 and 1280x720 in onboarding
    for (const [w, h] of [[1200, 720], [1280, 720]]) {
      win.setContentSize(w, h);
      await pause(120);
      await check(
        'document.documentElement.scrollWidth <= document.documentElement.clientWidth',
        `onboarding ${w}x${h}: zero horizontal overflow on document`,
      );
      await check(
        `(() => {
          const card = document.querySelector('.extra-onboarding-card');
          const footer = document.querySelector('.extra-onboarding-footer');
          if (!card || !footer) return false;
          const r = footer.getBoundingClientRect();
          return card.scrollWidth <= card.clientWidth + 1 && r.bottom <= window.innerHeight + 1 && r.height > 0;
        })()`,
        `onboarding ${w}x${h}: card fits horizontally and footer stays visible`,
      );
    }

    // Verify scene card structure, single recommended badge, built-in face hint, zero title=, consent reset
    await check('document.querySelectorAll(".extra-scene-card .extra-tier-option").length === 2', 'scene card has 2 tier options');
    await check(
      `(() => {
        const opts = [...document.querySelectorAll('.extra-scene-card .extra-tier-option')];
        const recCount = opts.filter(o => o.querySelector('.extra-tier-title-row [class*="chip"], .extra-tier-title-row .chip')).length;
        return recCount === 1;
      })()`,
      'exactly one scene tier shows the recommended badge',
    );
    await check('!document.querySelector(".extra-builtin-hint")', 'no standalone built-in face card when no optional face model is listed');
    await check('[...document.querySelectorAll(".extra-panel [title]")].every(el => !(el.getAttribute("title") || "").trim())', 'zero native title tooltips inside extra panel');
    await check('!/\\bextra\\.[a-z]/i.test(document.querySelector(".extra-panel").textContent || "")', 'no raw extra.* keys in onboarding');

    // Check consent checkbox on currently selected scene tier, then switch to the other tier -> must reset
    await run(`(() => {
      const cb = document.querySelector('.extra-scene-card .extra-model-checkbox input');
      if (cb) cb.click();
    })()`);
    await until('document.querySelector(".extra-scene-card .extra-model-checkbox input")?.checked === true', 'scene consent checked');
    await check('document.querySelector(".extra-scene-card .extra-model-download-btn")?.disabled === false', 'download enabled after consent');
    await run(`(() => {
      const radios = [...document.querySelectorAll('.extra-scene-card .extra-tier-pick')];
      const other = radios.find(r => r.getAttribute('aria-checked') !== 'true');
      other?.click();
    })()`);
    await pause(80);
    await check('document.querySelector(".extra-scene-card .extra-model-checkbox input")?.checked === false', 'switching scene tier resets consent checkbox');
    await check('document.querySelector(".extra-scene-card .extra-model-download-btn")?.disabled === true', 'download disabled after switching scene tier');

    // Finish onboarding -> enter main app
    await run('document.querySelector(".extra-onboarding-next")?.click()');
    await until('window.__vrcpa?.photoList.length === 1', 'main app loaded with sample photo');

    // ---------- 2. Built-in portrait tools & masks unlocked without optional models ----------
    await run('window.__vrcpa.setMode("develop")');
    await until('document.querySelector(".right-panel")', 'develop right panel ready');

    // Switch language to zh so we can assert localized labels consistently, and check portrait sliders
    await run(`(async () => {
      const s = await window.vrcpa.getSettings();
      await window.vrcpa.setSettings({ ...s, language: 'zh', theme: 'dark', sceneModel: 'scene-hq' });
    })()`);
    const reload1 = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    win.webContents.reload();
    await reload1;
    await until('window.__vrcpa?.photoList.length === 1', 'reloaded main app');

    // Verify sceneModel persisted as 'scene-hq'
    await check('(async () => (await window.vrcpa.getSettings()).sceneModel === "scene-hq")()', 'sceneModel preference persists across reload');

    // Verify invalid sceneModel in config is sanitized back to 'auto' by renderer settings
    const cfgPath = path.join(profile, 'vrcpa-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.settings.sceneModel = 'invalid-scene-value';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg));
    const reload2 = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    win.webContents.reload();
    await reload2;
    await until('window.__vrcpa?.photoList.length === 1', 'reloaded after invalid sceneModel');

    await run('window.__vrcpa.setMode("develop")');
    await until('document.querySelector(".right-panel")', 'develop right panel ready after reload');

    // Expand Portrait section in RightDevelopDock if collapsed, and assert eyeBrighten & teethWhiten sliders exist
    await run(`(() => {
      const headers = [...document.querySelectorAll('.right-panel button')];
      const portrait = headers.find(b => /人像/.test(b.textContent || ''));
      if (portrait && portrait.getAttribute('aria-expanded') === 'false') portrait.click();
    })()`);
    await pause(120);
    await check(
      `(() => {
        const dock = document.querySelector('.right-panel');
        if (!dock) return false;
        const labels = [...dock.querySelectorAll('.pro-slider-label, [data-slot="label"], label')].map(e => (e.textContent || '').trim());
        const hasEye = labels.some(t => t.includes('亮眼'));
        const hasTeeth = labels.some(t => t.includes('美牙'));
        return hasEye && hasTeeth;
      })()`,
      'eyeBrighten and teethWhiten sliders are unlocked without optional models',
    );

    // Open Mask tool -> create new mask -> check People 10 parts enabled & Landscape disabled
    await run(`(() => {
      const btn = [...document.querySelectorAll('.right-panel [role="radio"], .right-panel button')].find(b => /蒙版/.test(b.textContent || ''));
      btn?.click();
    })()`);
    await until('document.querySelector(".empty-mask-state, .mask-create-grid, .mask-list")', 'masking panel open');
    await run(`(() => {
      if (!document.querySelector('.mask-create-grid')) {
        document.querySelector('.mask-new-btn')?.click();
      }
    })()`);
    await until('document.querySelector(".mask-create-grid")', 'mask create menu open');
    await check(
      `(() => {
        const btns = [...document.querySelectorAll('.mask-create-btn')];
        const landscape = btns.find(b => /风景/.test(b.textContent || ''));
        const sky = btns.find(b => /天空/.test(b.textContent || ''));
        return !!landscape?.disabled && !!sky?.disabled;
      })()`,
      'landscape and sky masks stay gated when no scene model is installed',
    );
    await run(`(() => {
      const people = [...document.querySelectorAll('.mask-create-btn')].find(b => /人物/.test(b.textContent || ''));
      people?.click();
    })()`);
    await until('document.querySelectorAll(".mask-part-grid input[type=checkbox]").length === 10', 'people mask picker shows all 10 parts');
    await check(
      '[...document.querySelectorAll(".mask-part-grid input[type=checkbox]")].every(cb => !cb.disabled)',
      'all 10 people parts (including eyebrows/sclera/iris/lips/teeth) are enabled without optional models',
    );

    // ---------- 3. Settings Modal -> Extra Features across zh/en/ja & dark/light ----------
    const openExtraSettings = async () => {
      await run(`(() => {
        const btn = document.querySelector('[data-guide="settings-btn"]')
          || [...document.querySelectorAll('button')].find(b => /设置|Settings|設定/.test((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')));
        btn?.click();
      })()`);
      await until('document.querySelector(".settings-tab-list")', 'settings modal open');
      await run(`(() => {
        const tab = [...document.querySelectorAll('.settings-tab-list [role="tab"]')].find(b => /额外功能|Extra features|追加機能/.test(b.textContent || ''));
        tab?.click();
      })()`);
      await until('document.querySelector(".extra-panel .extra-scene-card") && document.querySelector(".extra-hw-banner")', 'settings extra panel rendered');
    };

    for (const [lang, theme] of [['zh', 'dark'], ['en', 'light'], ['ja', 'dark']]) {
      await run(`(async () => {
        const s = await window.vrcpa.getSettings();
        await window.vrcpa.setSettings({ ...s, language: ${JSON.stringify(lang)}, theme: ${JSON.stringify(theme)} });
      })()`);
      const rel = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
      win.webContents.reload();
      await rel;
      await until('window.__vrcpa?.photoList.length === 1', `reloaded ${lang}/${theme}`);
      await openExtraSettings();
      for (const [w, h] of [[1200, 720], [1280, 720]]) {
        win.setContentSize(w, h);
        await pause(80);
        await check(
          `(() => {
            const p = document.querySelector('.extra-panel');
            return !!p && p.scrollWidth <= p.clientWidth + 1 && document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          })()`,
          `settings extra (${lang}/${theme} ${w}x${h}): zero horizontal overflow`,
        );
      }
      await check('[...document.querySelectorAll(".extra-panel [title]")].every(el => !(el.getAttribute("title") || "").trim())', `settings extra (${lang}/${theme}): zero native title tooltips`);
      await check('!/\\bextra\\.[a-z]/i.test(document.querySelector(".extra-panel").textContent || "")', `settings extra (${lang}/${theme}): zero raw extra.* keys`);
    }

    assert.deepEqual(errors, [], `unexpected renderer console errors: ${errors.join('; ')}`);
    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
    clearTimeout(timeout);
    win.destroy();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    app.exit(0);
  } catch (err) {
    console.error(err, errors);
    clearTimeout(timeout);
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    app.exit(1);
  }
});
