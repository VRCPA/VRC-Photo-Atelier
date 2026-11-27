const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReadStream } = require('node:fs');
const catalog = require('./optional-models.json');

function createModelStore(root, fetcher = fetch, models = catalog) {
  const jobs = new Map();
  let verifying = null;
  const group = id => {
    const g = models.find(x => x.id === id);
    if (!g) throw new Error('Unknown optional model');
    return g;
  };
  const hash = async file => {
    const h = crypto.createHash('sha256');
    for await (const chunk of createReadStream(file)) h.update(chunk);
    return h.digest('hex');
  };
  async function ready(g) {
    try {
      const receipt = JSON.parse(await fs.readFile(path.join(root, g.id, 'receipt.json'), 'utf8'));
      if (receipt.revision !== g.revision || receipt.accepted !== true) return false;
      for (const f of g.files) {
        const file = path.join(root, g.id, f.name);
        if ((await fs.stat(file)).size !== f.size) return false;
      }
      return true;
    } catch { return false; }
  }
  async function verify(id) {
    if (verifying) return verifying;
    const targets = id != null ? [group(id)] : models;
    verifying = (async () => {
      let checked = 0;
      const failed = [];
      for (const g of targets) {
        if (jobs.get(g.id)?.downloading) continue;
        if (!(await ready(g))) continue;
        checked++;
        let ok = true;
        try {
          for (const f of g.files) {
            const file = path.join(root, g.id, f.name);
            if ((await fs.stat(file)).size !== f.size || await hash(file) !== f.sha256) {
              ok = false;
              break;
            }
          }
        } catch {
          ok = false;
        }
        if (!ok) {
          failed.push(g.id);
          await fs.rm(path.join(root, g.id, 'receipt.json'), { force: true });
          jobs.set(g.id, { downloading: false, downloaded: 0, error: 'Model checksum mismatch' });
        } else if (!jobs.get(g.id)?.downloading) {
          jobs.delete(g.id);
        }
      }
      return { checked, failed };
    })().finally(() => { verifying = null; });
    return verifying;
  }
  async function status() {
    return Promise.all(models.map(async g => ({
      id: g.id, name: g.name, revision: g.revision, source: g.source, licenseUrl: g.licenseUrl,
      slot: g.slot ?? (g.id.startsWith('scene') ? 'scene' : g.id.startsWith('faceparse') ? 'faceparse' : g.id),
      tier: g.tier ?? (g.id === 'scene-hq' ? 'hq' : g.id.startsWith('scene') ? 'lite' : g.id.startsWith('faceparse') ? 'enhanced' : 'standard'),
      licenseLabel: g.licenseLabel ?? '', preferGpu: g.preferGpu ?? (g.id === 'subject'),
      size: g.files.reduce((n, f) => n + f.size, 0), installed: await ready(g),
      ...(jobs.get(g.id) || { downloading: false, downloaded: 0, error: null }),
    })));
  }
  async function download(id, revision, accepted) {
    const g = group(id);
    if (accepted !== true || revision !== g.revision) throw new Error('Review and acknowledge the current model terms first.');
    if (jobs.get(id)?.downloading) throw new Error('Download already running');
    if (await ready(g)) return;
    if (jobs.get(id)?.downloading) throw new Error('Download already running');
    const state = { downloading: true, downloaded: 0, error: null };
    jobs.set(id, state);
    const dir = path.join(root, id);
    const acceptedAt = new Date().toISOString();
    try {
      await fs.mkdir(dir, { recursive: true });
      for (const f of g.files) {
        const target = path.join(dir, f.name), temp = target + '.part';
        try {
          const response = await fetcher(f.url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
          if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
          const out = await fs.open(temp, 'w');
          const h = crypto.createHash('sha256');
          let size = 0;
          try {
            for await (const chunk of response.body) {
              size += chunk.length;
              if (size > f.size) throw new Error('Unexpected model size');
              await out.writeFile(chunk);
              h.update(chunk); state.downloaded += chunk.length;
            }
          } finally { await out.close(); }
          if (size !== f.size || h.digest('hex') !== f.sha256) throw new Error('Model checksum mismatch');
          await fs.rename(temp, target);
        } finally { await fs.rm(temp, { force: true }); }
      }
      const receipt = { revision, accepted: true, acceptedAt, licenseUrl: g.licenseUrl };
      await fs.writeFile(path.join(dir, 'receipt.json.part'), JSON.stringify(receipt));
      await fs.rename(path.join(dir, 'receipt.json.part'), path.join(dir, 'receipt.json'));
    } catch (e) {
      const details = [e.message || String(e), e.cause?.code, e.cause?.message].filter(Boolean);
      state.error = [...new Set(details)].join(' · ');
      throw new Error(state.error);
    } finally { state.downloading = false; }
  }
  async function remove(id) {
    const g = group(id);
    if (jobs.get(id)?.downloading) throw new Error('Download already running');
    jobs.delete(id);
    const dir = path.join(root, g.id);
    await fs.rm(path.join(dir, 'receipt.json'), { force: true });
    await fs.rm(dir, { recursive: true, force: true });
  }
  async function resolve(name) {
    const g = models.find(g => g.files.some(f => f.name === name));
    if (!g) return undefined; // Not an optional asset.
    return await ready(g) ? path.join(root, g.id, name) : null;
  }
  return { status, download, remove, resolve, verify, group };
}
module.exports = { createModelStore };
