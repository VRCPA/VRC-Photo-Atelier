/** Allow app permissions only for the trusted window's top-level page. */
function installAppPermissions(contents, devUrl) {
  const allowed = new Set(['local-fonts', 'clipboard-sanitized-write', 'pointerLock']);
  const trusted = (requester, permission, url, isMainFrame) => {
    if (requester !== contents || !isMainFrame || !allowed.has(permission)) return false;
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password) return false;
      return devUrl ? parsed.origin === new URL(devUrl).origin : parsed.protocol === 'app:' && parsed.host === 'local';
    } catch { return false; }
  };
  contents.session.setPermissionCheckHandler((requester, permission, origin, details) =>
    trusted(requester, permission, details.requestingUrl ?? origin, details.isMainFrame));
  contents.session.setPermissionRequestHandler((requester, permission, callback, details) => {
    callback(trusted(requester, permission, details.requestingUrl, details.isMainFrame));
  });
}

module.exports = { installAppPermissions };
