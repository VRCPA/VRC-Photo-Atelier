const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog, shell } = require('electron');
const { filesEqual } = require('../file-compare.cjs');
const { scanPhotos } = require('../workspace-scan.cjs');
const { TARGET: VRC_IMPORT_DIR } = require('../vrc-import.cjs');
const { readSidecarFile, MAX_SIDECAR_BYTES } = require('../indexer/sidecar-file.cjs');

/** 旧版本使用的导出目录名（扫描时继续跳过） */
const LEGACY_EXPORT_DIR = '导出';

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../main.cjs').IpcContext} ctx
 */
function registerWorkspaceIpc(ipcMain, ctx) {
  const scans = new Map();
  const visibility = new Map();
  const visibilitySenders = new WeakSet();

  /* ---------- VRChat 照片目录提醒 ---------- */

  /** VRChat 默认把截图存在 Pictures 目录下的 VRChat 文件夹里，这些照片由 VRChat 自己管理 */
  const VRC_DIR_RE = /^vrchat$/i;
  const pathKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

  /**
   * 与目录相关的 VRChat 照片目录；不是 VRChat 目录则返回 null。
   *  - 目录自身名为 VRChat，或位于名为 VRChat 的文件夹内（如 Pictures/VRChat/2024-01）
   *  - 目录下直接含有名为 VRChat 的文件夹（把 Pictures 这类上级目录当成工作目录时）
   */
  async function vrcPhotoDir(dir) {
    if (typeof dir !== 'string' || !dir) return null;
    const abs = path.resolve(dir);
    if (!(await ctx.isDirAsync(abs))) return null; // 不存在的目录交给 setWorkspace 报错
    for (let cur = abs; ; cur = path.dirname(cur)) {
      if (VRC_DIR_RE.test(path.basename(cur))) return cur;
      const parent = path.dirname(cur);
      if (parent === cur) break;
    }
    try {
      for (const name of await fs.promises.readdir(abs)) {
        if (!VRC_DIR_RE.test(name)) continue;
        const child = path.join(abs, name);
        if (await ctx.isDirAsync(child)) return child;
      }
    } catch {
      /* 读不到目录内容时不提醒 */
    }
    return null;
  }

  /**
   * 工作目录探测：vrcDir 是命中的 VRChat 照片目录，acknowledged 表示之前确认过。
   * forceWarn：主动选择目录时每次都提醒；打开最近目录时不重复提醒已确认的目录。
   */
  async function workspacePick(dir, forceWarn) {
    if (typeof dir !== 'string' || !dir) return null;
    const abs = path.resolve(dir);
    const vrcDir = await vrcPhotoDir(abs);
    const config = ctx.getConfig();
    const acked = Array.isArray(config.vrcWarned) ? config.vrcWarned : [];
    return { dir: abs, vrcDir, acknowledged: !!vrcDir && !forceWarn && acked.includes(pathKey(abs)) };
  }

  /** fs.existsSync 的异步版：任何 stat 失败都视为不存在 */
  const pathExists = (p) => fs.promises.stat(p).then(() => true, () => false);

  async function scanWorkspace() {
    if (!ctx.getWorkspace()) return [];
    const entries = [];
    await scanPhotos({ root: ctx.getWorkspace(), readEntry: ctx.discoverEntry, isPhoto: ctx.isPhoto,
      excludedRootDirs: [LEGACY_EXPORT_DIR, ctx.exportSubfolder()], deepRootDirs: [VRC_IMPORT_DIR],
      onProgress: progress => entries.push(...progress.entries),
    });
    return entries;
  }

  /** 复制文件到工作目录根目录（重名自动加序号；已在工作目录内则不复制） */
  async function importPathsWithStats(paths, root = ctx.getWorkspace()) {
    const assertWorkspace = () => {
      if (!root || ctx.getWorkspace() !== root) throw new Error(ctx.tr('noWs'));
    };
    assertWorkspace();
    const result = { entries: [], added: 0, duplicate: 0, failed: 0 };
    const addedEntries = [];
    const directoryNames = new Map();
    const discoverImported = async abs => {
      const dir = path.dirname(abs);
      if (!directoryNames.has(dir)) directoryNames.set(dir, new Set(await fs.promises.readdir(dir)));
      return ctx.discoverEntry(abs, root, directoryNames.get(dir));
    };
    for (const src of paths) {
      assertWorkspace();
      if (typeof src !== 'string' || !src) continue;
      try {
        const abs = path.resolve(src);
        const st = await fs.promises.stat(abs);
        assertWorkspace();
        if (st.isDirectory()) {
          // Import immediate photo children, preserving the existing folder scope.
          const items = await fs.promises.readdir(abs);
          const child = await importPathsWithStats(items.filter(ctx.isPhoto).map(n => path.join(abs, n)), root);
          result.entries.push(...child.entries);
          result.added += child.added;
          result.duplicate += child.duplicate;
          result.failed += child.failed;
          continue;
        }
        if (!ctx.isPhoto(abs)) continue;
        if (!st.isFile()) { result.failed++; continue; }
        const rel = path.relative(root, abs).split(path.sep).join('/');
        if (ctx.resolveInWorkspace(rel) === abs && !rel.startsWith('..')) {
          result.entries.push(await discoverImported(abs));
          result.duplicate++;
          continue;
        }
        const ext = path.extname(abs);
        const base = path.basename(abs, ext);
        const sidecarExt = ctx.getSidecarExt();
        let dest = path.join(root, base + ext);
        let matchedExisting = false;
        for (let i = 1; ; i++) {
          assertWorkspace();
          let ds = null;
          try { ds = await fs.promises.lstat(dest); }
          catch (e) { if (e.code !== 'ENOENT') throw e; }
          if (ds) {
            if (ds.isFile() && ds.size === st.size && await filesEqual(abs, dest)) {
              matchedExisting = true;
              break;
            }
            dest = path.join(root, `${base} (${i})${ext}`);
            continue;
          }
          // lstat also reserves dangling sidecars; permission errors must not be ignored.
          let sidecar = null;
          try { sidecar = await fs.promises.lstat(dest + sidecarExt); }
          catch (e) { if (e.code !== 'ENOENT') throw e; }
          if (sidecar) {
            dest = path.join(root, `${base} (${i})${ext}`);
            continue;
          }
          assertWorkspace();
          try {
            await fs.promises.copyFile(abs, dest, fs.constants.COPYFILE_EXCL);
            break;
          } catch (err) {
            if (err?.code === 'EEXIST') {
              dest = path.join(root, `${base} (${i})${ext}`);
              continue;
            }
            throw err;
          }
        }
        assertWorkspace();
        directoryNames.get(path.dirname(dest))?.add(path.basename(dest));
        const entry = await discoverImported(dest);
        result.entries.push(entry);
        if (matchedExisting) result.duplicate++;
        else { result.added++; addedEntries.push(entry); }
      } catch (error) {
        assertWorkspace();
        result.failed++;
      }
    }
    assertWorkspace();
    if (addedEntries.length) ctx.indexImported(root, addedEntries);
    return result;
  }

  // Capture callers retain the original array contract.
  async function importPaths(paths, root = ctx.getWorkspace()) {
    return (await importPathsWithStats(paths, root)).entries;
  }

  ipcMain.on('meta:retry', (event, rels) => {
    if (ctx.getMetadataOwner()?.sender !== event.sender || !Array.isArray(rels) || rels.length > 10000) return;
    ctx.getIndexer().retry(rels.filter(rel => typeof rel === 'string' && ctx.resolveInWorkspace(rel)));
  });
  ipcMain.on('gallery:visible', (event, range) => {
    // Only the application renderer can reprioritize background work.
    if (ctx.getMainWebContents() !== event.sender || event.senderFrame !== event.sender.mainFrame) return;
    if (!range || !Number.isSafeInteger(range.generation) || range.generation < 0 ||
        !Array.isArray(range.visible) || !Array.isArray(range.prefetch) ||
        range.visible.length > 10000 || range.prefetch.length > 10000 ||
        ![...range.visible, ...range.prefetch].every(rel => typeof rel === 'string' && ctx.resolveInWorkspace(rel))) return;
    const previous = visibility.get(event.sender.id);
    if (previous != null && range.generation <= previous) return;
    if (previous == null) ctx.getThumbnails().resetVisible();
    if (!visibilitySenders.has(event.sender)) {
      visibilitySenders.add(event.sender);
      const clear = () => { visibility.delete(event.sender.id); ctx.getThumbnails().resetVisible(); };
      event.sender.once('destroyed', clear);
      event.sender.on('did-start-navigation', clear);
    }
    visibility.set(event.sender.id, range.generation);
    ctx.getThumbnails().setVisible(range);
    ctx.getIndexer().setVisible?.(range);
  });
  ipcMain.handle('ws:scanStream', async (event, requestId) => {
    if (!ctx.getWorkspace()) throw new Error(ctx.tr('noWs'));
    if (typeof requestId !== 'string' || requestId.length > 100 || !requestId) throw new Error('Invalid scan ID');
    const sender = event.sender;
    const senderId = sender.id;
    ctx.cancelMetadata();
    ctx.setMetadataOwner({ scanId: requestId, root: ctx.getWorkspace(), sender });
    const root = ctx.getWorkspace();
    const cached = ctx.getIndexer().loadCache?.(requestId, root, { packed: true, limit: 10000 }) ?? Promise.resolve([]);
    let cacheDelivered = false;
    const waitingProgress = [];
    scans.get(senderId)?.controller.abort();
    const job = { requestId, controller: new AbortController() };
    scans.set(senderId, job);
    const cancel = () => {
      job.controller.abort();
      if (ctx.getMetadataOwner()?.scanId === requestId) ctx.cancelMetadata();
    };
    sender.once('destroyed', cancel);
    sender.once('render-process-gone', cancel);
    try {
      const publish = progress => {
        if (scans.get(senderId) !== job || sender.isDestroyed()) return;
        try {
          sender.send('ws:scanProgress', { requestId, ...progress });
          if (ctx.getMetadataOwner()?.scanId === requestId) ctx.getIndexer().start(requestId, root, progress.entries);
        } catch { cancel(); }
      };
      const delivery = cached.then(entries => {
        const metadataOwner = ctx.getMetadataOwner();
        if (metadataOwner?.scanId === requestId && metadataOwner.root === root && !sender.isDestroyed() && !job.controller.signal.aborted)
          sender.send('ws:cachedEntries', { requestId, ...(typeof entries === 'string' ? { patchesJson: entries } : { entries }) });
      }).catch(() => {}).then(() => {
        cacheDelivered = true;
        for (const progress of waitingProgress.splice(0)) publish(progress);
      });
      const result = await scanPhotos({
        root, readEntry: ctx.discoverEntry, isPhoto: ctx.isPhoto, batchSize: 500,
        excludedRootDirs: [LEGACY_EXPORT_DIR, ctx.exportSubfolder()], deepRootDirs: [VRC_IMPORT_DIR],
        signal: job.controller.signal,
        onProgress: (progress) => {
          if (!cacheDelivered) waitingProgress.push(progress); else publish(progress);
        },
      });
      // Deliver predictions before the invoke reply so reconciliation cannot race a late cache event.
      await delivery;
      await ctx.getIndexer().finish?.(requestId, !result.cancelled && !result.limited && result.skipped === 0);
      return result;
    } finally {
      sender.removeListener('destroyed', cancel);
      sender.removeListener('render-process-gone', cancel);
      if (scans.get(senderId) === job) scans.delete(senderId);
    }
  });
  ipcMain.handle('ws:cancelScan', (event, requestId) => {
    const job = scans.get(event.sender.id);
    if (job?.requestId === requestId) job.controller.abort();
    const metadataOwner = ctx.getMetadataOwner();
    if (metadataOwner?.sender === event.sender && metadataOwner.scanId === requestId) ctx.cancelMetadata();
  });

  ipcMain.handle('ws:getState', async () => {
    const config = ctx.getConfig();
    const workspace = ctx.getWorkspace();
    const recent = config.recent;
    const [lastOk, recentOk] = await Promise.all([
      config.lastWorkspace ? ctx.isDirAsync(config.lastWorkspace) : false,
      Promise.all(recent.map((p) => ctx.isDirAsync(p))),
    ]);
    return {
      workspace,
      lastWorkspace: config.lastWorkspace && lastOk ? config.lastWorkspace : null,
      recent: recent.filter((_p, i) => recentOk[i]),
    };
  });

  ipcMain.handle('ws:choose', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: ctx.tr('chooseWs'),
      defaultPath: ctx.getWorkspace() || ctx.getConfig().lastWorkspace || app.getPath('pictures'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    await fs.promises.mkdir(r.filePaths[0], { recursive: true });
    // 只返回探测结果：页面用 HeroUI 对话框提醒，确认后再调用 ws:commit 打开目录
    return workspacePick(r.filePaths[0], true);
  });

  ipcMain.handle('ws:open', (_e, dir) => workspacePick(dir, false));

  /** 页面确认之后真正打开工作目录；VRChat 照片目录必须确认过才放行 */
  ipcMain.handle('ws:commit', async (_e, dir, confirmed) => {
    const cacheCleanup = ctx.getCacheCleanup();
    if (cacheCleanup) await cacheCleanup;
    const pick = await workspacePick(dir, false);
    if (!pick) return ctx.setWorkspace(dir);
    if (pick.vrcDir) {
      const key = pathKey(pick.dir);
      const config = ctx.getConfig();
      const acked = Array.isArray(config.vrcWarned) ? config.vrcWarned : [];
      if (confirmed !== true && !acked.includes(key)) throw new Error(ctx.tr('vrcConfirm'));
      if (!acked.includes(key)) {
        config.vrcWarned = [key, ...acked].slice(0, 20);
        ctx.saveConfig();
      }
    }
    const previous = ctx.getWorkspace();
    const opened = await ctx.setWorkspace(pick.dir);
    if (previous !== opened) ctx.getVrcImport().detach();
    ctx.cancelMetadata();
    ctx.getThumbnails().resetVisible();
    visibility.clear();
    for (const job of scans.values()) job.controller.abort();
    return opened;
  });

  ipcMain.handle('ws:forget', (_e, dir) => {
    const config = ctx.getConfig();
    config.recent = config.recent.filter((p) => p !== dir);
    if (config.lastWorkspace === dir) config.lastWorkspace = null;
    ctx.saveConfig();
    return config.recent;
  });

  ipcMain.handle('ws:scan', () => scanWorkspace());

  ipcMain.handle('ws:importDialog', async (e) => {
    if (!ctx.getWorkspace()) throw new Error(ctx.tr('noWs'));
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, {
      title: ctx.tr('importTitle'),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: ctx.tr('photos'), extensions: ctx.getPhotoExtensions().map((x) => x.slice(1)) },
        { name: ctx.tr('allFiles'), extensions: ['*'] },
      ],
    });
    if (r.canceled) return { entries: [], added: 0, duplicate: 0, failed: 0 };
    return importPathsWithStats(r.filePaths);
  });

  ipcMain.handle('ws:importPaths', (_e, paths) => importPathsWithStats(Array.isArray(paths) ? paths : []));

  ipcMain.handle('ws:readSidecar', async (_event, rel) => {
    const abs = ctx.resolveInWorkspace(rel);
    if (!abs || !ctx.isPhoto(abs)) throw new Error(ctx.tr('badPath'));
    const side = ctx.resolveInWorkspace(rel + ctx.getSidecarExt());
    if (!side) throw new Error(ctx.tr('badPath'));
    try {
      const sidecar = JSON.parse((await readSidecarFile(side)).text);
      if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar)) throw new Error(ctx.tr('badData'));
      return sidecar;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  });

  const sidecarWrites = new Map();
  const enqueuePhotoOp = (abs, fn) => {
    const task = (sidecarWrites.get(abs) ?? Promise.resolve()).catch(() => {}).then(fn);
    sidecarWrites.set(abs, task);
    const cleanup = () => { if (sidecarWrites.get(abs) === task) sidecarWrites.delete(abs); };
    task.then(cleanup, cleanup);
    return task;
  };
  ipcMain.handle('ws:saveSidecar', async (_e, rel, text) => {
    const root = ctx.getWorkspace();
    const abs = ctx.resolveInWorkspace(rel);
    if (!abs || !ctx.isPhoto(abs)) throw new Error(ctx.tr('badPath'));
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_SIDECAR_BYTES) throw new Error(ctx.tr('badData'));
    const dest = ctx.resolveInWorkspace(rel + ctx.getSidecarExt());
    if (!dest) throw new Error(ctx.tr('badPath'));
    await enqueuePhotoOp(abs, async () => {
      if (ctx.getWorkspace() !== root || ctx.resolveInWorkspace(rel + ctx.getSidecarExt()) !== dest) throw new Error(ctx.tr('badPath'));
      if (!await pathExists(abs)) throw new Error(ctx.tr('badPath'));
      const tmp = dest + '.' + crypto.randomUUID() + '.tmp';
      try { await fs.promises.writeFile(tmp, text, 'utf8'); await fs.promises.rename(tmp, dest); }
      finally { await fs.promises.unlink(tmp).catch(() => {}); }
      await ctx.getIndexer().updateSidecar?.(root, rel);
    });
    return path.basename(dest);
  });

  /** 删除照片：图片和它的 .vrcpa 保存文件一起移到系统回收站（可以还原） */
  ipcMain.handle('ws:deletePhoto', async (_e, rel) => {
    const root = ctx.getWorkspace();
    const abs = typeof rel === 'string' && rel ? ctx.resolveInWorkspace(rel) : null;
    if (!abs || !ctx.isPhoto(abs)) return { ok: false, error: 'badPath' };
    try {
      await enqueuePhotoOp(abs, async () => {
        if (ctx.getWorkspace() !== root) throw new Error('badPath');
        const side = ctx.resolveInWorkspace(rel + ctx.getSidecarExt());
        await shell.trashItem(abs);
        if (side && await pathExists(side)) await shell.trashItem(side).catch(() => {});
        await ctx.getIndexer().remove?.(root, rel);
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err).slice(0, 200) };
    }
  });

  ipcMain.handle('ws:reveal', (_e, rel) => {
    if (!ctx.getWorkspace()) return;
    const abs = rel ? ctx.resolveInWorkspace(rel) : null;
    if (abs) shell.showItemInFolder(abs);
    else shell.openPath(ctx.getWorkspace());
  });

  return { hasActiveScans: () => scans.size > 0, importPaths };
}

module.exports = { registerWorkspaceIpc };
