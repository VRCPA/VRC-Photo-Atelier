import type { PhotoItem } from '../types/editor';
import type { StorageAmount } from '../platform/bridge';
import type { ComicProject, SplitNode } from './types';
import { comicRevisionActions, recordComicRevision, startComicTimeline, type ComicTimeline } from './timeline';
import { comicPhotoLookup, isComicFileName, isComicFileReference, usesComicLibraryPhoto } from './photoReferences';

const DATABASE = 'vrcpa-comic';
const BLOB_PREFIX = 'comic-blob:';
let database: Promise<IDBDatabase> | null = null;
let saveQueue: Promise<unknown> = Promise.resolve();
let imageAttachments = 0;

/** Keep a just-uploaded asset out of collection until the panel assignment is queued. */
export function beginComicImageAttachment() {
  imageAttachments++;
  return () => { imageAttachments--; };
}

function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of ['projects', 'images', 'meta', 'history']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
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
  if (Object.keys(value.panels).length !== ids.size) throw new Error('Invalid comic panels');
  for (const id of ids) {
    const panel = value.panels[id];
    if (!record(panel) || panel.id !== id || typeof panel.fill !== 'string') throw new Error('Invalid comic panel');
    if (panel.image !== null) {
      const image = panel.image;
      if (!record(image) || typeof image.src !== 'string' || !(image.photoId === null || typeof image.photoId === 'string')
        || (image.fileName !== undefined && !isComicFileName(image.fileName))
        || ![image.naturalWidth, image.naturalHeight, image.scale].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0)
        || !point(image.offset) || typeof image.rotation !== 'number' || !Number.isFinite(image.rotation) || typeof image.flipX !== 'boolean') throw new Error('Invalid comic image');
    }
  }
  const stroke = (v: unknown) => record(v) && typeof v.color === 'string' && Number.isFinite(v.width);
  for (const item of value.texts) {
    if (!record(item) || (item.kind !== 'bubble' && item.kind !== 'sfx') || typeof item.id !== 'string'
      || typeof item.text !== 'string' || !point(item.center) || !record(item.style)
      || !Number.isFinite(item.rotation) || typeof item.fill !== 'string') throw new Error('Invalid comic text');
    const style = item.style;
    if (!['gothic', 'mincho', 'rounded', 'heavy'].includes(String(style.font))
      || (style.family !== undefined && typeof style.family !== 'string')
      || ![style.size, style.lineHeight, style.letterSpacing].every(Number.isFinite)
      || typeof style.color !== 'string' || typeof style.bold !== 'boolean' || typeof style.vertical !== 'boolean'
      || !['start', 'center', 'end'].includes(String(style.align))) throw new Error('Invalid comic text style');
    if (item.kind === 'bubble') {
      if (!['oval', 'shout', 'thought', 'box', 'wavy', 'flash'].includes(String(item.shape))
        || !record(item.size) || ![item.size.w, item.size.h, item.strokeWidth, item.padding].every(Number.isFinite)
        || typeof item.stroke !== 'string' || (item.tail !== null && (!record(item.tail) || !point(item.tail.tip) || !Number.isFinite(item.tail.baseWidth)))) {
        throw new Error('Invalid comic bubble');
      }
    } else if (!point(item.scale) || !Number.isFinite(item.skewX) || !stroke(item.stroke)
      || (item.outerStroke !== null && !stroke(item.outerStroke))
      || (item.shadow !== null && (!record(item.shadow) || typeof item.shadow.color !== 'string' || !Number.isFinite(item.shadow.dx) || !Number.isFinite(item.shadow.dy)))
      || (item.jitter !== undefined && !Number.isFinite(item.jitter))) {
      throw new Error('Invalid comic sound effect');
    }
  }
  return structuredClone(value) as unknown as ComicProject;
}

export function migrateComicTimeline(value: unknown, projectId?: string): ComicTimeline {
  if (!record(value) || !Array.isArray(value.snapshots) || !value.snapshots.length || value.snapshots.length > 100
    || typeof value.index !== 'number' || !Number.isInteger(value.index) || value.index < 0 || value.index >= value.snapshots.length) {
    throw new Error('Invalid comic timeline');
  }
  const snapshots = value.snapshots.map(revision => {
    if (!record(revision) || !comicRevisionActions.some(action => action === revision.action)) throw new Error('Invalid comic revision');
    const project = migrateComicProject(revision.project);
    projectId ??= project.id;
    if (project.id !== projectId) throw new Error('Mismatched comic project IDs');
    return { project, action: revision.action as ComicTimeline['snapshots'][number]['action'] };
  });
  return { snapshots, index: value.index, limit: 100 };
}

/** Save the document, committed timeline, assets, and active pointer together. */
export function saveComicProject(project: ComicProject, timeline?: ComicTimeline, images?: ReadonlyMap<string, Blob>): Promise<void> {
  const snapshot = migrateComicProject(project);
  // An explicit newer save supersedes any older autosave still waiting on its timer.
  const superseded = pending.get(project.id);
  if (superseded) { clearTimeout(superseded.timer); pending.delete(project.id); }
  const saved = enqueue(async () => {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const stores = ['projects', 'meta'];
      if (timeline) stores.push('history');
      if (images?.size) stores.push('images');
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore('projects').put(snapshot, snapshot.id);
      tx.objectStore('meta').put(snapshot.id, 'current');
      if (timeline) tx.objectStore('history').put(timeline, snapshot.id);
      if (images?.size) for (const [key, blob] of images) tx.objectStore('images').put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Cannot save comic project'));
      tx.onerror = () => reject(tx.error ?? new Error('Cannot save comic project'));
    });
  });
  if (superseded) void saved.then(() => superseded.waiters.forEach(w => w.resolve()), error => superseded.waiters.forEach(w => w.reject(error)));
  return saved;
}

/** Read the active document and its history in the same transaction. Older documents get a baseline. */
export async function loadComicSession(id?: string): Promise<{ project: ComicProject; timeline: ComicTimeline } | null> {
  await saveQueue;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'meta', 'history'], 'readonly');
    let projectRequest: IDBRequest | undefined, historyRequest: IDBRequest | undefined;
    const lookup = (key: string) => {
      projectRequest = tx.objectStore('projects').get(key);
      historyRequest = tx.objectStore('history').get(key);
    };
    if (id) lookup(id);
    else {
      const active = tx.objectStore('meta').get('current');
      active.onsuccess = () => { if (active.result) lookup(active.result); };
    }
    tx.oncomplete = () => {
      try {
        if (!projectRequest?.result) { resolve(null); return; }
        const project = migrateComicProject(projectRequest.result);
        let timeline = historyRequest?.result ? migrateComicTimeline(historyRequest.result, project.id) : startComicTimeline(project);
        // A debounced gesture may have been saved just before the window closed.
        if (timeline.snapshots[timeline.index].project.updatedAt !== project.updatedAt) timeline = recordComicRevision(timeline, project);
        resolve({ project, timeline });
      } catch (error) { reject(error); }
    };
    tx.onabort = () => reject(tx.error ?? new Error('Cannot load comic project'));
  });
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
      const list: ComicProject[] = [];
      for (const raw of request.result) {
        try { list.push(migrateComicProject(raw)); }
        catch { /* 跳过损坏或未来版本的单个项目记录，避免阻断整个列表 */ }
      }
      resolve(list.sort((a, b) => b.updatedAt - a.updatedAt));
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
  const key = createComicImageKey();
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

export const createComicImageKey = () => BLOB_PREFIX + crypto.randomUUID();

/** Read a stable upload source key; a deleted/missing asset returns null. */
export async function loadComicImage(key: string): Promise<Blob | null> {
  return key.startsWith(BLOB_PREFIX) ? await read<Blob>('images', key) ?? null : null;
}

const utf8 = new TextEncoder();
const jsonBytes = (value: unknown) => utf8.encode(JSON.stringify(value)).length;
const emptyAmount = (): StorageAmount => ({ count: 0, bytes: 0 });

export interface ComicStorageUsage {
  projects: StorageAmount;
  history: StorageAmount;
  images: StorageAmount;
  unusedImages: StorageAmount;
  historyProjects: { id: string; name: string; updatedAt: number; removable: StorageAmount }[];
}

/** Read references and collect images within one transaction, including both sides of undo. */
async function inspectComicStorage(removeUnused: boolean): Promise<ComicStorageUsage> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'history', 'images'], removeUnused ? 'readwrite' : 'readonly');
    const projects = tx.objectStore('projects').getAll();
    const history = tx.objectStore('history').getAll();
    const usage: ComicStorageUsage = { projects: emptyAmount(), history: emptyAmount(), images: emptyAmount(), unusedImages: emptyAmount(), historyProjects: [] };
    const usedKeys = new Set<string>();
    const collectReferences = (project: ComicProject) => {
      for (const panel of Object.values(project.panels)) {
        const source = panel.image?.src;
        if (source?.startsWith(BLOB_PREFIX)) usedKeys.add(source);
      }
    };
    history.onsuccess = () => {
      const byId = new Map<string, ComicProject>();
      for (const project of projects.result as ComicProject[]) {
        byId.set(project.id, project);
        collectReferences(project);
        usage.projects.count++;
        usage.projects.bytes += jsonBytes(project);
      }
      for (const timeline of history.result as ComicTimeline[]) {
        if (!Array.isArray(timeline.snapshots)) { tx.abort(); return; }
        for (const entry of timeline.snapshots) collectReferences(entry.project);
        const bytes = jsonBytes(timeline);
        usage.history.count += timeline.snapshots.length;
        usage.history.bytes += bytes;
        const project = byId.get(timeline.snapshots[0]?.project.id);
        if (project && timeline.snapshots.length > 1) usage.historyProjects.push({
          id: project.id, name: project.name, updatedAt: project.updatedAt,
          removable: { count: timeline.snapshots.length - 1, bytes: Math.max(0, bytes - jsonBytes(startComicTimeline(project))) },
        });
      }
      const images = tx.objectStore('images').openCursor();
      images.onsuccess = () => {
        const cursor = images.result;
        if (!cursor) return;
        const blob = cursor.value;
        if (blob instanceof Blob) {
          usage.images.count++;
          usage.images.bytes += blob.size;
          if (String(cursor.key).startsWith(BLOB_PREFIX) && !usedKeys.has(String(cursor.key))) {
            usage.unusedImages.count++;
            usage.unusedImages.bytes += blob.size;
            if (removeUnused) cursor.delete();
          }
        }
        cursor.continue();
      };
    };
    tx.oncomplete = () => resolve(usage);
    tx.onabort = () => reject(tx.error ?? new Error('Cannot inspect comic storage'));
  });
}

export async function comicStorageUsage(): Promise<ComicStorageUsage> {
  await flushComicSaves();
  return inspectComicStorage(false);
}

export async function clearUnusedComicImages(): Promise<StorageAmount> {
  await flushComicSaves();
  if (imageAttachments) throw new Error('Comic image assignment in progress');
  return enqueue(async () => (await inspectComicStorage(true)).unusedImages);
}

/** Reset just this project's saved timeline, without changing the active project pointer. */
export async function clearComicHistory(id: string): Promise<ComicTimeline> {
  await flushComicSaves();
  if (imageAttachments) throw new Error('Comic image assignment in progress');
  return enqueue(async () => {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['projects', 'history'], 'readwrite');
      const request = tx.objectStore('projects').get(id);
      let timeline: ComicTimeline;
      request.onsuccess = () => {
        if (!request.result) { tx.abort(); return; }
        timeline = startComicTimeline(migrateComicProject(request.result));
        tx.objectStore('history').put(timeline, id);
      };
      tx.oncomplete = () => resolve(timeline);
      tx.onabort = () => reject(tx.error ?? new Error('Cannot clear comic history'));
    });
  });
}

/** Refresh transient library URLs by photo ID; missing references stay in the document for relinking. */
export function resolveProjectPhotos(project: ComicProject, photos: readonly PhotoItem[]): { project: ComicProject; missingSources: Set<string> } {
  const result = structuredClone(project), findPhoto = comicPhotoLookup(photos);
  const missingSources = new Set<string>();
  for (const panel of Object.values(result.panels)) {
    const image = panel.image;
    if (!image || !usesComicLibraryPhoto(image)) continue;
    const photo = findPhoto(image);
    if (!photo) missingSources.add(image.src);
    else if (!isComicFileReference(image)) image.src = photo.url;
  }
  return { project: result, missingSources };
}
