const crypto = require('node:crypto');
const { safeStorage, shell } = require('electron');
const shadowban = require('../shadowban.cjs');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../main.cjs').IpcContext} ctx
 */
function registerSettingsIpc(ipcMain, ctx) {
  /* ---------- 软件设置 ---------- */

  ipcMain.handle('settings:get', () => ctx.getConfig().settings);

  ipcMain.handle('settings:set', (_e, s) => {
    if (!s || typeof s !== 'object') return;
    const text = JSON.stringify(s);
    if (text.length > 64 * 1024) return;
    ctx.getConfig().settings = JSON.parse(text);
    ctx.saveConfig();
    ctx.syncMcp();
    ctx.syncMemoryMode();
  });

  /* ---------- MCP ---------- */

  ipcMain.handle('mcp:info', () => ({
    ...ctx.getMcpStatus(),
    termsVersion: ctx.getMcpTermsVersion(),
    defaultPort: ctx.getMcpDefaultPort(),
    port: ctx.mcpPort(),
    token: ctx.mcpAllowed() ? ctx.mcpToken() : null,
    exePath: process.execPath,
    bridgePath: ctx.mcpBridgePath(),
  }));
  ipcMain.handle('mcp:regenToken', () => {
    ctx.getConfig().mcpToken = crypto.randomBytes(32).toString('base64url');
    ctx.saveConfig();
    return ctx.getConfig().mcpToken;
  });
  /* ---------- Shadowban 检测（AI 服务商的 API Key 只保存在主进程，经系统加密） ---------- */

  const aiKeys = () => (ctx.getConfig().aiKeys && typeof ctx.getConfig().aiKeys === 'object' ? ctx.getConfig().aiKeys : (ctx.getConfig().aiKeys = {}));
  const readKey = (provider) => {
    const v = aiKeys()[provider];
    if (typeof v !== 'string' || !v) return null;
    try {
      if (v.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'));
      if (v.startsWith('plain:')) return v.slice(6);
    } catch {
      /* 换了电脑或系统账户，旧的密文无法解开 */
    }
    return null;
  };
  ipcMain.handle('ai:keyStatus', () => {
    const out = {};
    for (const p of shadowban.PROVIDERS) out[p] = !!readKey(p);
    return { keys: out, encrypted: safeStorage.isEncryptionAvailable(), defaults: shadowban.DEFAULT_MODELS, compatUrl: shadowban.DEFAULT_COMPAT_URL };
  });
  ipcMain.handle('ai:setKey', (_e, provider, key) => {
    if (!shadowban.PROVIDERS.includes(provider)) return false;
    const k = typeof key === 'string' ? key.trim() : '';
    if (!k) delete aiKeys()[provider];
    else if (k.length > 512) return false;
    else
      aiKeys()[provider] = safeStorage.isEncryptionAvailable()
        ? 'enc:' + safeStorage.encryptString(k).toString('base64')
        : 'plain:' + k;
    ctx.saveConfig();
    return true;
  });
  ipcMain.handle('ai:shadowban', async (_e, req) => {
    const m = ctx.mcpSettings();
    const sb = (ctx.getConfig().settings && ctx.getConfig().settings.shadowban) || {};
    if (Number(m.consentVersion) < ctx.getMcpTermsVersion()) return { ok: false, error: 'consent' };
    if (sb.enabled !== true) return { ok: false, error: 'disabled' };
    const provider = shadowban.PROVIDERS.includes(sb.provider) ? sb.provider : 'anthropic';
    try {
      const result = await shadowban.detect({
        provider,
        model: sb.model,
        baseUrl: sb.baseUrl,
        apiKey: readKey(provider),
        image: req && req.image,
        lang: req && req.lang,
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.code || 'unknown', message: String((err && err.message) || err).slice(0, 300) };
    }
  });

  ipcMain.handle('mcp:reply', (_e, msg) => {
    if (!msg || typeof msg !== 'object') return;
    const p = ctx.takeMcpPending(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(String(msg.error)));
    else p.resolve(msg.result);
  });

  ipcMain.handle('models:status', () => ctx.getOptionalModels().status());
  ipcMain.handle('models:download', (_e, id, revision, accepted) => ctx.getOptionalModels().download(id, revision, accepted));
  ipcMain.handle('models:remove', (_e, id) => ctx.getOptionalModels().remove(id));
  ipcMain.handle('models:license', (_e, id) => shell.openExternal(ctx.getOptionalModels().group(id).licenseUrl));
  ipcMain.handle('models:verify', (_e, id) => ctx.getOptionalModels().verify(id));
}

module.exports = { registerSettingsIpc };
