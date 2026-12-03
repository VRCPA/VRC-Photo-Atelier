const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const LUT_ID = /^lut-[0-9a-f]{16}$/;

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid LUT payload');
  const { name, size, encoding, data } = payload;
  if (typeof name !== 'string' || !Number.isInteger(size) || size < 2 || size > 65 ||
      encoding !== 'u16le-base64' || typeof data !== 'string') {
    throw new Error('Invalid LUT payload');
  }
  const byteLength = size ** 3 * 6;
  if (data.length !== Math.ceil(byteLength / 3) * 4) throw new Error('Invalid LUT data length');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length !== byteLength || bytes.toString('base64') !== data) throw new Error('Invalid LUT data');
  return { name, size, encoding, data };
}

function registerLutIpc(ipcMain, app) {
  const directory = path.join(app.getPath('userData'), 'luts');
  const fileFor = id => {
    if (typeof id !== 'string' || !LUT_ID.test(id)) throw new Error('Invalid LUT ID');
    return path.join(directory, id + '.json');
  };
  const read = async id => {
    try {
      const stored = JSON.parse(await fs.readFile(fileFor(id), 'utf8'));
      const payload = validatePayload(stored);
      if (!Number.isFinite(stored.importedAt)) throw new Error('Invalid LUT import time');
      return { ...payload, importedAt: stored.importedAt };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };

  ipcMain.handle('luts:list', async () => {
    let files;
    try {
      files = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const entries = [];
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.json')) continue;
      const id = file.name.slice(0, -5);
      if (!LUT_ID.test(id)) continue;
      try {
        const payload = await read(id);
        if (payload) entries.push({ id, name: payload.name, size: payload.size, importedAt: payload.importedAt });
      } catch (error) {
        console.warn('[luts] Skipping unreadable LUT', id, error.message);
      }
    }
    return entries;
  });
  const writeQueues = new Map();
  const withWriteLock = (id, task) => {
    const prev = writeQueues.get(id) || Promise.resolve();
    const next = prev.then(task);
    const tracked = next.then(() => {}, () => {}).finally(() => {
      if (writeQueues.get(id) === tracked) writeQueues.delete(id);
    });
    writeQueues.set(id, tracked);
    return next;
  };

  ipcMain.handle('luts:read', (_event, id) => read(id));
  ipcMain.handle('luts:save', async (_event, request) => {
    const destination = fileFor(request?.id);
    const payload = validatePayload(request.payload);
    return withWriteLock(request.id, async () => {
      await fs.mkdir(directory, { recursive: true });
      const temp = path.join(directory, `${request.id}.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(temp, JSON.stringify({ ...payload, importedAt: Date.now() }), { flag: 'wx' });
        await fs.rename(temp, destination);
      } catch (error) {
        await fs.rm(temp, { force: true }).catch(() => {});
        throw error;
      }
    });
  });
  ipcMain.handle('luts:remove', async (_event, id) => {
    const target = fileFor(id);
    return withWriteLock(id, () => fs.rm(target, { force: true }));
  });
}

module.exports = { registerLutIpc };
