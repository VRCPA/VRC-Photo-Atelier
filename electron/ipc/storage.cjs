/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../main.cjs').IpcContext} ctx
 */
function registerStorageIpc(ipcMain, ctx) {
  let cacheCleanup = null;

  ipcMain.handle('storage:usage', async event => {
    ctx.storageCaller(event);
    const root = ctx.getWorkspace();
    const [thumb, meta] = await Promise.allSettled([ctx.getThumbnails().storageUsage(root), ctx.getIndexer().storageUsage()]);
    return { workspace: root, thumbnails: thumb.status === 'fulfilled' ? thumb.value : null,
      metadata: meta.status === 'fulfilled' ? meta.value : null, metadataBusy: ctx.metadataBusy() };
  });
  ipcMain.handle('storage:clear', async (event, targets, expectedWorkspace) => {
    ctx.storageCaller(event);
    if (!Array.isArray(targets) || !targets.length || targets.length > 2
      || targets.some(target => target !== 'thumbnails' && target !== 'metadata') || new Set(targets).size !== targets.length) {
      throw new Error(ctx.tr('badData'));
    }
    if (cacheCleanup) throw new Error('Storage cleanup in progress');
    if (targets.includes('thumbnails') && (!ctx.getWorkspace() || ctx.getWorkspace() !== expectedWorkspace)) return { results: [], workspaceChanged: true };
    const root = ctx.getWorkspace();
    cacheCleanup = Promise.all(targets.map(async target => {
      try {
        const result = target === 'thumbnails' ? await ctx.getThumbnails().clearOutside(root)
          : ctx.metadataBusy() ? { busy: true } : await ctx.getIndexer().clearStorage();
        if (result.busy) return { target, status: 'busy' };
        return { target, status: 'done', ...result };
      } catch { return { target, status: 'failed' }; }
    }));
    try { return { results: await cacheCleanup, workspaceChanged: false }; }
    finally { cacheCleanup = null; }
  });

  return () => cacheCleanup;
}

module.exports = { registerStorageIpc };
