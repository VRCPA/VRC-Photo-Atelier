import { sanitizeParams } from '../constants/defaults';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import type { DevelopParams, LutRef } from '../types/editor';
import { vrcpa } from '../platform/bridge';
import { decodeLutPayload, encodeLutPayload, lutId, toLutData } from './codec';
import { parseCube } from './cube';
import type { CubeErrorCode, LutAssetPayload, LutData } from './types';

export interface LutImportSummary {
  imported: LutRef[];
  duplicates: LutRef[];
  failed: Array<{ fileName: string; code: CubeErrorCode | 'readFailed'; line?: number; expected?: number; got?: number }>;
}

type LibraryEntry = LutAssetPayload & { id: string; importedAt: number };
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const LUT_ID = /^lut-[0-9a-f]{16}$/;
const cache = new Map<string, { ref: LutRef; data: LutData; payload: LutAssetPayload }>();
const embedded = new Map<string, LutAssetPayload>();
const library = new Map<string, { ref: LutRef; importedAt: number }>();
let loaded = false;
let database: Promise<IDBDatabase> | null = null;
let queue = Promise.resolve();

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const operation = queue.then(run);
  queue = operation.then(() => {}, () => {});
  return operation;
}

function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vrcpa-luts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('luts');
    request.onblocked = () => reject(new Error('LUT database upgrade is blocked'));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = null; };
      resolve(db);
    };
  }).catch(error => { database = null; throw error; });
  return database;
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('luts', mode);
    const request = run(tx.objectStore('luts'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(request.error ?? tx.error ?? new Error('LUT storage transaction was aborted'));
  });
}

function rememberLibraryEntry(id: string, payload: LutAssetPayload, importedAt: number) {
  const data = decodePayload(payload);
  const ref = { id, name: payload.name.slice(0, 120), size: data.size };
  library.set(id, { ref, importedAt });
  if (!cache.has(id)) cache.set(id, { ref, data, payload });
  return ref;
}

function decodePayload(payload: LutAssetPayload): LutData {
  // Reject oversized embedded strings before allocating space to decode them.
  if (!payload || !Number.isInteger(payload.size) || payload.size < 2 || payload.size > 65 ||
      typeof payload.data !== 'string' || payload.data.length !== payload.size ** 3 * 8) {
    throw new Error('Invalid LUT payload');
  }
  return decodeLutPayload(payload);
}

async function loadLibrary() {
  if (loaded) return;
  if (vrcpa) {
    const entries = await vrcpa.lutList?.() ?? [];
    if (entries.length > 200) console.warn('[luts] More than 200 LUTs in the library');
    for (const { id } of entries) {
      try {
        const payload = await vrcpa.lutRead?.(id);
        if (payload) {
          const { importedAt, ...asset } = payload;
          rememberLibraryEntry(id, asset, importedAt);
        }
      } catch (error) {
        console.warn('[luts] Could not load LUT', id, error);
      }
    }
  } else {
    const entries: LibraryEntry[] = await transact('readonly', store => store.getAll());
    if (entries.length > 200) console.warn('[luts] More than 200 LUTs in the library');
    for (const entry of entries) {
      try {
        const { id, importedAt, ...asset } = entry;
        if (!LUT_ID.test(id) || !Number.isFinite(importedAt)) throw new Error('Invalid LUT record');
        rememberLibraryEntry(id, asset, importedAt);
      } catch (error) {
        console.warn('[luts] Could not load LUT', entry?.id, error);
      }
    }
  }
  loaded = true;
}

export function listLuts(): Promise<LutRef[]> {
  return enqueue(async () => {
    await loadLibrary();
    return [...library.values()].sort((a, b) => b.importedAt - a.importedAt).map(({ ref }) => ref);
  });
}

/** 强制重新从宿主同步 LUT 列表（跨进程同步变更时调用） */
export function reloadLuts(): Promise<LutRef[]> {
  return enqueue(async () => {
    loaded = false;
    library.clear();
    await loadLibrary();
    return [...library.values()].sort((a, b) => b.importedAt - a.importedAt).map(({ ref }) => ref);
  });
}

export function importLutFiles(files: File[]): Promise<LutImportSummary> {
  return enqueue(async () => {
    const summary: LutImportSummary = { imported: [], duplicates: [], failed: [] };
    for (const file of files) {
      const fileName = file.name;
      if (file.size > MAX_FILE_BYTES) {
        summary.failed.push({ fileName, code: 'tooLarge' });
        continue;
      }
      try {
        const parsed = parseCube(await file.text());
        if (!parsed.ok) {
          summary.failed.push({ fileName, ...parsed.error });
          continue;
        }
        await loadLibrary();
        const data = toLutData(parsed.lut);
        const id = await lutId(data);
        const existing = library.get(id);
        if (existing) {
          summary.duplicates.push(existing.ref);
          continue;
        }
        const name = (parsed.lut.title || fileName.replace(/\.cube$/i, '')).slice(0, 120);
        const payload = encodeLutPayload(data, name);
        const importedAt = Date.now();
        if (vrcpa) {
          if (!vrcpa.lutSave) throw new Error('Desktop LUT storage is unavailable');
          await vrcpa.lutSave({ id, payload });
        } else {
          try {
            await transact('readwrite', store => store.add({ ...payload, id, importedAt }, id));
          } catch (error) {
            if (!(error instanceof DOMException) || error.name !== 'ConstraintError') throw error;
            const stored: LibraryEntry | undefined = await transact('readonly', store => store.get(id));
            if (!stored) throw error;
            const { id: storedId, importedAt: storedAt, ...asset } = stored;
            summary.duplicates.push(rememberLibraryEntry(storedId, asset, storedAt));
            continue;
          }
        }
        // Use the same values on first render as when decoding after a restart.
        summary.imported.push(rememberLibraryEntry(id, payload, importedAt));
      } catch (error) {
        console.warn('[luts] Could not import LUT', fileName, error);
        summary.failed.push({ fileName, code: 'readFailed' });
      }
    }
    return summary;
  });
}

export function deleteLut(id: string): Promise<void> {
  return enqueue(async () => {
    if (!LUT_ID.test(id)) throw new Error('Invalid LUT ID');
    await loadLibrary();
    if (vrcpa) {
      if (!vrcpa.lutRemove) throw new Error('Desktop LUT storage is unavailable');
      await vrcpa.lutRemove(id);
    } else {
      await transact('readwrite', store => store.delete(id));
    }
    library.delete(id);
  });
}

export function getLut(id: string): LutData | null {
  return cache.get(id)?.data ?? null;
}

export function registerLutAssets(assets?: Record<string, LutAssetPayload>) {
  if (!assets || typeof assets !== 'object' || Array.isArray(assets)) return;
  for (const [id, payload] of Object.entries(assets)) {
    if (!LUT_ID.test(id) || (embedded.has(id) && embedded.get(id) === payload)) continue;
    embedded.set(id, payload);
    try {
      const data = decodePayload(payload);
      if (!cache.has(id)) cache.set(id, { ref: { id, name: payload.name, size: data.size }, data, payload });
    } catch (error) {
      console.warn('[luts] Could not decode embedded LUT', id, error);
    }
  }
}

export function collectLutAssets(paramsList: DevelopParams[]): Record<string, LutAssetPayload> {
  const assets: Record<string, LutAssetPayload> = {};
  const ids = new Set(paramsList.flatMap(params => params.lut ? [params.lut.id] : []));
  for (const id of ids) {
    if (!LUT_ID.test(id)) continue;
    const cached = cache.get(id);
    if (cached) assets[id] = cached.payload;
    else if (embedded.has(id)) assets[id] = embedded.get(id)!;
    else console.warn('[luts] Missing LUT payload', id);
  }
  return assets;
}

export function ensureLutAssets(params: DevelopParams, engine?: Pick<WebGLPhotoEngine, 'hasLut' | 'setLut'> | null): boolean {
  if (!params.lut) return true;
  const { id } = params.lut;
  const data = getLut(id);
  if (!data) return false;
  if (engine && !engine.hasLut(id)) engine.setLut(id, data);
  return true;
}

export function serializePresetParams(params: DevelopParams): string {
  return JSON.stringify(params.lut ? { ...params, lutAssets: collectLutAssets([params]) } : params, null, 2);
}

export function parsePresetParams(text: string): DevelopParams {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return sanitizeParams(parsed);
  const { lutAssets, ...params } = parsed;
  registerLutAssets(lutAssets);
  return sanitizeParams(params);
}

export async function saveLutExportFile(name: string, bytes: Uint8Array, mime: string): Promise<'written' | 'canceled'> {
  if (vrcpa) {
    const result = await vrcpa.writeExport({ name, data: new Uint8Array(bytes).buffer, location: 'ask', reveal: true,
      customDir: '', useSubfolder: false, subfolder: '', conflict: 'ask' });
    return result.status === 'written' ? 'written' : 'canceled';
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'written';
}
