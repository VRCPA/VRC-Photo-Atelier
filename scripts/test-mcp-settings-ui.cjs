// Run with Electron. Uses an isolated profile and the actual HeroUI SettingsModal.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
app.setPath('userData', path.resolve('tmp/mcp-settings-ui-' + process.pid));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let vite;
  const errors = [], checks = [];
  const timer = setTimeout(() => { console.error('Settings UI checks timed out', errors); app.exit(1); }, 90000);
  try {
    const { createServer } = await require('./import-vite.cjs')();
    const html = `<!doctype html><html lang="zh-CN" data-theme="dark" class="dark"><body><div id="root"></div>
      <script>window.vrcpa = {
        getSettings: async () => JSON.parse(localStorage.getItem('fixture-settings') || 'null') || {language:'zh',mcp:{enabled:true,consentVersion:2,consentAt:'2026-11-17T12:00:00Z'}},
        setSettings: async value => localStorage.setItem('fixture-settings', JSON.stringify(value)),
        mcpInfo: async () => ({running:true,port:39517,token:'isolated-test-token',exePath:'VRCPA.exe',bridgePath:'mcp-stdio.cjs'}),
        onMcpStatus: () => () => {},
        livecam: {},
        aiKeyStatus: async () => ({keys:{},defaults:{anthropic:'claude',openai:'gpt',gemini:'gemini',compat:''}})
      };</script>
      <script type="module" src="/scripts/test-mcp-settings-ui.tsx"></script></body></html>`;
    vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false,
      watch: { ignored: ['**/tmp/**'] } }, plugins: [{
      name: 'mcp-settings-fixture', configureServer(server) {
        server.middlewares.use('/__mcp_settings_test', async (_req, res) => {
          res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml('/__mcp_settings_test', html));
        });
      },
    }] });
    await vite.listen();
    const url = `http://127.0.0.1:${vite.httpServer.address().port}/__mcp_settings_test`;
    const win = new BrowserWindow({ show: false, width: 1180, height: 900, useContentSize: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    win.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    const run = code => win.webContents.executeJavaScript(code);
    const until = async code => { for (let i = 0; i < 250; i++) { if (await run(`!!(${code})`)) return; await pause(20); } throw new Error('UI timeout: ' + code + '\n' + errors.join('\n')); };
    const check = async (code, label) => { assert.ok(await run(code), label); checks.push(label); };
    const click = async selector => { assert.ok(await run(`!!document.querySelector(${JSON.stringify(selector)})`), selector); await run(`document.querySelector(${JSON.stringify(selector)}).click()`); await pause(100); };
    const dir = path.resolve('tmp/screenshots/mcp-settings'); fs.mkdirSync(dir, { recursive: true });
    const screenshot = async name => { await pause(250); fs.writeFileSync(path.join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
    await win.loadURL(url);
    await until('window.__mcpSettings && document.querySelectorAll(".mcp-section").length === 6');
    await check('document.querySelectorAll(".mcp-section-trigger[aria-expanded=true]").length === 1', 'only connection settings start expanded');
    await screenshot('overview-dark');
    await click('.mcp-section:nth-child(2) .mcp-section-trigger');
    await until('document.querySelectorAll(".mcp-tool-category").length === 3');
    await check('document.querySelectorAll(".mcp-category-trigger[aria-expanded=false]").length === 3', 'tool categories start collapsed');
    await click('.mcp-category-toggle input');
    await check('window.__mcpSettings.getSettings().mcp.disabledTools.length === 15', 'photo category checkbox disables all 15 photo tools');
    await click('.mcp-category-trigger');
    await until('document.querySelector(".mcp-category-trigger").getAttribute("aria-expanded") === "true"');
    await check('document.querySelector(".mcp-tool-category").querySelectorAll(".mcp-tool-row").length === 15', 'photo category shows all 15 individual tools');
    await click('.mcp-tool-row [role=switch]');
    await check('window.__mcpSettings.getSettings().mcp.disabledTools.length === 14', 'individual switch enables one tool in a disabled category');
    await check('document.querySelector(".mcp-category-toggle input").indeterminate', 'category exposes its partial state accessibly');
    await click('.mcp-category-toggle input');
    await check('window.__mcpSettings.getSettings().mcp.disabledTools.length === 0', 'partial category checkbox enables the entire category');
    await click('.mcp-tools-actions button:last-child');
    await check('window.__mcpSettings.getSettings().mcp.disabledTools.length === 50', 'disable all applies to every category');
    await click('.mcp-tools-actions button:first-child');
    await check('window.__mcpSettings.getSettings().mcp.disabledTools.length === 0', 'enable all restores every category');
    await run(`document.querySelector('.mcp-section-trigger').focus()`);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await until('document.querySelector(".mcp-section-trigger").getAttribute("aria-expanded") === "false"');
    checks.push('accordion supports keyboard collapse');
    await run(`document.querySelectorAll('.mcp-category-trigger')[2].click()`);
    await until(`document.querySelectorAll('.mcp-category-trigger')[2].getAttribute('aria-expanded') === 'true'`);
    await until(`document.querySelectorAll('.mcp-tool-category')[2].querySelectorAll('.mcp-tool-row').length === 14`);
    await check('document.querySelector(".mcp-livecam-access [role=switch]").getAttribute("aria-checked") !== "true"', 'live cam tools start disallowed');
    await run(`(() => { const el = document.querySelector('.mcp-livecam-access [role=switch]'); (el.querySelector('input') || el).click(); })()`);
    await until(`[...document.querySelectorAll('[role=dialog]')].some(d => d.textContent.includes('允许 AI 操控 VRChat 相机'))`);
    await run(`(() => { const dialog = [...document.querySelectorAll('[role=dialog]')].find(d => d.textContent.includes('允许 AI 操控 VRChat 相机'));
      [...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === '允许').click(); })()`);
    await until('window.__mcpSettings.getSettings().mcp.livecam === true');
    await check(`window.__mcpSettings.getSettings().mcp.disabledTools.join() === 'livecam_get_preview,livecam_set_advanced' || window.__mcpSettings.getSettings().mcp.disabledTools.length === 0`, 'live cam consent disables the preview and advanced tools by default');
    await run(`window.__mcpSettings.updateSettings({mcp:{...window.__mcpSettings.getSettings().mcp,disabledTools:['set_adjustments']}})`);
    await run(`document.querySelector('.settings-panel:has(.mcp-sections)').scrollTop = 0`);
    await screenshot('tools-dark');
    await run(`window.__mcpSettings.updateSettings({theme:'light',language:'ja'})`);
    await pause(100);
    await screenshot('tools-light-ja');
    await check(`Array.from(document.querySelectorAll('.mcp-section-title')).some(el => el.textContent === 'MCP ツール管理')`, 'Japanese labels render with the light theme');
    await win.reload();
    await until('window.__mcpSettings && document.querySelectorAll(".mcp-section").length === 6');
    await check(`window.__mcpSettings.getSettings().mcp.disabledTools.join() === 'set_adjustments'`, 'permissions persist across a page reload');
    await click('.mcp-section:nth-child(2) .mcp-section-trigger');
    const search = '.mcp-tools-search input';
    await run(`(() => { const input=document.querySelector(${JSON.stringify(search)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'comic_export_png'); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await until('document.querySelectorAll(".mcp-tool-row").length === 1');
    await check(`document.querySelector('.mcp-tool-row code').textContent === 'comic_export_png'`, 'search finds a tool and expands its category');
    await run(`(() => { const input=document.querySelector(${JSON.stringify(search)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no-such-tool'); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await until('document.querySelector(".mcp-tools-empty")');
    checks.push('empty search state renders');
    await run(`window.__mcpSettings.updateSettings({language:'en'})`);
    await check(`document.querySelector('.mcp-tools-empty').textContent === 'No matching tools. Try another name.'`, 'English labels render');
    await run(`window.__mcpSettings.updateSettings({language:'zh'})`);
    await click('.mcp-section:nth-child(3) .mcp-section-trigger');
    const manualSwitch = '.mcp-section:nth-child(3) [role=switch]';
    await until('document.querySelectorAll(".aip-strictness button").length === 3');
    await check(`document.querySelector(${JSON.stringify(manualSwitch)}).checked`, 'privacy defaults to manual in the settings UI');
    await click('.aip-strictness button:last-child');
    await check(`(() => { const {auto, strictness} = window.__mcpSettings.getSettings().mcp.privacy; return !auto && strictness === 'strict'; })()`, 'changing the grade keeps the global mode manual');
    await click(manualSwitch);
    await check(`(() => { const {auto, strictness} = window.__mcpSettings.getSettings().mcp.privacy; return auto && strictness === 'strict'; })()`, 'turning off default manual applies the saved grade');
    await check(`document.querySelector('.mcp-section:nth-child(3) .mcp-section-status').textContent === '缺少模型'`, 'missing models do not silently switch automatic mode off');
    await click(manualSwitch);
    await win.reload();
    await until('window.__mcpSettings && document.querySelectorAll(".mcp-section").length === 6');
    await check(`(() => { const {auto, strictness} = window.__mcpSettings.getSettings().mcp.privacy; return !auto && strictness === 'strict'; })()`, 'default mode and automatic grade persist independently');
    await run('window.__mcpSettings.openVisibility()');
    await until('document.querySelector(".aiv-canvas img")');
    await check(`Array.from(document.querySelectorAll('.aiv-mode button')).map(el => el.textContent.trim()).join('/') === '自动/手动/不发送'`, 'photo dialog shows all three sharing modes');
    await check(`document.querySelector('.aiv-options .setting-row-label').textContent === '只模糊手动标记的区域'`, 'manual mode shows its own explanation');
    await run(`(() => {
      const canvas = document.querySelector('.aiv-canvas'), box = canvas.getBoundingClientRect();
      for (const [type, x, y] of [['pointerdown', .25, .25], ['pointermove', .75, .75], ['pointerup', .75, .75]]) {
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1,
          clientX: box.left + box.width * x, clientY: box.top + box.height * y }));
      }
    })()`);
    await until('document.querySelector(".aiv-box")');
    await click('.aiv-tabs button:nth-child(2)');
    await until('document.querySelector(".aiv-preview")');
    await check(`document.querySelector('.aiv-hint').textContent === '手动 1 处 · 自动 0 处'`, 'manual mode previews the drawn mask');
    await click('.aiv-mode button:first-child');
    await until('document.querySelector(".aiv-withheld")?.textContent.includes("检测模型未安装")');
    await click('.aiv-mode button:nth-child(3)');
    await until('document.querySelector(".aiv-withheld")?.textContent.includes("设为不发送图像")');
    await check(`document.querySelector('.aiv-options .setting-row-label').textContent === '不把这张照片的图像发给 AI'`, 'blocked mode shows its explanation and withholds the preview');
    await click('.aiv-footer .footer-right button:last-child');
    await until('!document.querySelector(".aiv-mode")');
    await run('window.__mcpSettings.openVisibility()');
    await until('document.querySelector(".aiv-box")');
    await check(`document.querySelector('.aiv-mode [aria-checked=true]').textContent.trim() === '不发送'`, 'saving and reopening preserves the mode and drawn mask');
    assert.deepEqual(errors, [], 'no renderer errors');
    console.log(JSON.stringify({ checks, screenshots: dir }, null, 2));
    win.destroy(); await vite.close(); clearTimeout(timer); app.exit(0);
  } catch (error) { console.error(error, errors); if (vite) await vite.close(); clearTimeout(timer); app.exit(1); }
});
