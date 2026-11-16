import type { PhotoItem } from '../types/editor';
import type { ComicProject, SplitNode } from './types';

const DATABASE = 'rps-comic';
const BLOB_PREFIX = 'comic-blob:';
let database: Promise<IDBDatabase> | null = null;
let saveQueue: Promise<unknown> = Promise.resolve();

function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of ['projects', 'images', 'meta']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    request.onerror = () => reject(request.error ?? new Error('Cannot open comic storage'));
    request.onblocked = () => reject(new Error('Comic storage upgrade is blocked by another window'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = null; };
      resolve(db);
    };
  }).catch(error => { database = null; throw error; });
  return database;
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = saveQueue.then(operation);
  saveQueue = next.catch(() => {});
  return next;
}

async function read<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly'), request = tx.objectStore(store).get(key);
    tx.oncomplete = () => resolve(request.result as T | undefined);
    tx.onabort = () => reject(tx.error ?? new Error('Cannot read comic data'));
    tx.onerror = () => reject(tx.error ?? new Error('Cannot read comic data'));
  });
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Migration boundary. Unknown future versions are rejected instead of overwritten. */
export function migrateComicProject(value: unknown): ComicProject {
  if (!record(value) || value.version !== 1) throw new Error('Unsupported comic project version');
  if (typeof value.id !== 'string' || !value.id || typeof value.name !== 'string' || typeof value.templateId !== 'string'
    || !record(value.page) || !record(value.panels) || !Array.isArray(value.texts) || !Number.isFinite(value.updatedAt)) throw new Error('Invalid comic project');
  const page = value.page;
  if (![page.width, page.height].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 1)
    || ![page.margin, page.gutter].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)
    || typeof page.background !== 'string' || !record(page.border) || typeof page.border.color !== 'string'
    || typeof page.border.width !== 'number' || !Number.isFinite(page.border.width) || page.border.width < 0) throw new Error('Invalid comic page');
  const ids = new Set<string>();
  const validLayout = (node: unknown, depth = 0): node is SplitNode => {
    if (!record(node) || depth > 64 || ids.size > 4096) return false;
    if (node.kind === 'leaf') {
      if (typeof node.panelId !== 'string' || !node.panelId || ids.has(node.panelId)) return false;
      ids.add(node.panelId); return true;
    }
    return node.kind === 'split' && (node.dir === 'h' || node.dir === 'v')
      && typeof node.ratio === 'number' && Number.isFinite(node.ratio) && typeof node.tilt === 'number' && Number.isFinite(node.tilt)
      && Array.isArray(node.children) && node.children.length === 2 && node.children.every(child => validLayout(child, depth + 1));
  };
  if (!validLayout(value.layout)) throw new Error('Invalid comic layout');
  const point = (v: unknown) => record(v) && typeof v.x === 'number' && Number.isFinite(v.x) && typeof v.y === 'number' && Number.isFinite(v.y);
  for (const id of ids) {
    const panel = value.panels[id];
    if (!record(panel) || panel.id !== id || typeof panel.fill !== 'string') throw new Error('Invalid comic panel');
    if (panel.image !== null) {
      const image = panel.image;
      if (!record(image) || typeof image.src !== 'string' || !(image.photoId === null || typeof image.photoId === 'string')
        || ![image.naturalWidth, image.naturalHeight, image.scale].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0)
        || !point(image.offset) || typeof image.rotation !== 'number' || !Number.isFinite(image.rotation) || typeof image.flipX !== 'boolean') throw new Error('Invalid comic image');
    }
  }
  for (const item of value.texts) {
    if (!record(item) || !['bubble', 'sfx'].includes(String(item.kind)) || typeof item.id !== 'string'
      || typeof item.text !== 'string' || !point(item.center) || !record(item.style)
      || typeof item.rotation !== 'number' || !Number.isFinite(item.rotation)) throw new Error('Invalid comic text');
  }
  return structuredClone(value) as unknown as ComicProject;
}

/** Persist a detached project and its active-project pointer atomically, in invocation order. */
export function saveComicProject(project: ComicProject): Promise<void> {
  const snapshot = migrateComicProject(project);
  // An explicit newer save supersedes any older autosave still waiting on its timer.
  const superseded = pending.get(project.id);
  if (superseded) { clearTimeout(superseded.timer); pending.delete(project.id); }
  const saved = enqueue(async () => {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['projects', 'meta'], 'readwrite');
      tx.objectStore('projects').put(snapshot, snapshot.id);
      tx.objectStore('meta').put(snapshot.id, 'current');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Cannot save comic project'));
      tx.onerror = () => reject(tx.error ?? new Error('Cannot save comic project'));
    });
  });
  if (superseded) void saved.then(() => superseded.waiters.forEach(w => w.resolve()), error => superseded.waiters.forEach(w => w.reject(error)));
  return saved;
}

/** Restore a specific project, or the last active project. No project returns null. */
export async function loadComicProject(id?: string): Promise<ComicProject | null> {
  await saveQueue;
  const key = id ?? await read<string>('meta', 'current');
  if (!key) return null;
  const value = await read<unknown>('projects', key);
  return value === undefined ? null : migrateComicProject(value);
}

/** List detached saved documents, newest first. */
export async function listComicProjects(): Promise<ComicProject[]> {
  await saveQueue;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readonly'), request = tx.objectStore('projects').getAll();
    tx.oncomplete = () => {
      try { resolve(request.result.map(migrateComicProject).sort((a, b) => b.updatedAt - a.updatedAt)); }
      catch (error) { reject(error); }
    };
    tx.onabort = () => reject(tx.error ?? new Error('Cannot list comic projects'));
  });
}

interface PendingSave { project: ComicProject; timer: ReturnType<typeof setTimeout>; waiters: { resolve: () => void; reject: (error: unknown) => void }[] }
const pending = new Map<string, PendingSave>();

async function commitPending(id: string): Promise<void> {
  const entry = pending.get(id);
  if (!entry) return;
  clearTimeout(entry.timer); pending.delete(id);
  try { await saveComicProject(entry.project); entry.waiters.forEach(waiter => waiter.resolve()); }
  catch (error) { entry.waiters.forEach(waiter => waiter.reject(error)); throw error; }
}

/** Coalesce drag-time autosaves per project in windows of at least 300ms, even during continuous edits. */
export function scheduleComicSave(project: ComicProject, delay = 300): Promise<void> {
  const snapshot = migrateComicProject(project), previous = pending.get(project.id);
  return new Promise((resolve, reject) => {
    const timer = previous?.timer ?? setTimeout(() => { void commitPending(project.id).catch(() => {}); }, Math.max(300, Number.isFinite(delay) ? delay : 300));
    pending.set(project.id, { project: snapshot, timer, waiters: [...(previous?.waiters ?? []), { resolve, reject }] });
  });
}

/** Flush autosaves on editor deactivation/unmount; await this before a controlled window close. */
export async function flushComicSaves(): Promise<void> {
  await Promise.all([...pending.keys()].map(commitPending));
  await saveQueue;
}

/** Store an uploaded image under a stable source key (never persist a temporary object URL). */
export function saveComicImage(blob: Blob): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(blob.type) || !blob.size) return Promise.reject(new Error('Unsupported comic image'));
  const key = BLOB_PREFIX + crypto.randomUUID();
  return enqueue(async () => {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('images', 'readwrite'); tx.objectStore('images').put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Cannot save comic image'));
      tx.onerror = () => reject(tx.error ?? new Error('Cannot save comic image'));
    });
    return key;
  });
}

/** Read a stable upload source key; a deleted/missing asset returns null. */
export async function loadComicImage(key: string): Promise<Blob | null> {
  return key.startsWith(BLOB_PREFIX) ? await read<Blob>('images', key) ?? null : null;
}

/** Refresh transient library URLs by photo ID; missing references stay in the document for relinking. */
export function resolveProjectPhotos(project: ComicProject, photos: readonly PhotoItem[]): { project: ComicProject; missingSources: Set<string> } {
  const result = structuredClone(project), available = new Map(photos.map(photo => [photo.id, photo]));
  const missingSources = new Set<string>();
  for (const panel of Object.values(result.panels)) {
    const image = panel.image;
    if (!image?.photoId) continue;
    const photo = available.get(image.photoId);
    if (photo) image.src = photo.url;
    else missingSources.add(image.src);
  }
  return { project: result, missingSources };
}
