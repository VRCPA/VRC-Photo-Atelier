import { AiPrivacyRect, DevelopParams, HistoryEntry, PhotoAiPrivacy, PhotoItem, PhotoMetaPatch, SidecarFile, WorkspaceEntry } from '../types/editor';
import { t } from '../i18n';
import { getSettings } from '../settings/settings';
import { parseVrcMeta } from '../vrchat/metadata';
import { cloneParams, createDefaultParams, sanitizeParams } from '../constants/defaults';
import { collectLutAssets, registerLutAssets } from '../lut/lutStore';
import { APP_NAME, MEDIA_SCHEME } from '../constants/brand';
import type { VrcpaBridge } from '../platform/bridge';

export { SIDECAR_EXT } from '../constants/brand';
const RAW_EXTS = ['ARW', 'CR2', 'CR3', 'NEF', 'DNG', 'ORF', 'RW2', 'PEF', 'RAF', 'SRW'];

const enc = (rel: string) => rel.split('/').map(encodeURIComponent).join('/');
export const wsFileUrl = (rel: string, mtime = 0) => `${MEDIA_SCHEME}://ws/${enc(rel)}?v=${mtime}`;
export const wsThumbUrl = (rel: string, mtime = 0, fileSize?: number) =>
  `${MEDIA_SCHEME}://thumb/${enc(rel)}?s=360${fileSize == null ? '' : `&fs=${fileSize}`}&v=${mtime}`;

export const isRawName = (name: string) => RAW_EXTS.includes((name.split('.').pop() || '').toUpperCase());

export { currentHistoryId, isPhotoDirty } from './photoDirty';

/** Resolve only embedded PNG references; never fetch paths or URLs from sidecars. */
function resolveOverlayAssets(params: any, assets?: Record<string, string>) {
  if (!params || !Array.isArray(params.overlays) || !assets) return params;
  return { ...params, overlays: params.overlays.map((layer: any) => {
    if (!layer || typeof layer.src !== 'string' || !layer.src.startsWith('asset:')) return layer;
    const id = layer.src.slice(6);
    const src = Object.prototype.hasOwnProperty.call(assets, id) ? assets[id] : undefined;
    return { ...layer, src: typeof src === 'string' && src.startsWith('data:image/png;base64,') ? src : undefined };
  }) };
}

function sanitizeHistory(list: unknown, fallbackParams: ReturnType<typeof createDefaultParams>, assets?: Record<string, string>): HistoryEntry[] {
  if (!Array.isArray(list) || !list.length) return [];
  return list
    .filter((h) => h && typeof h === 'object' && (h as any).params)
    .map((h: any, i) => ({
      id: typeof h.id === 'string' ? h.id : `h-load-${i}`,
      label: typeof h.label === 'string' ? h.label : t('hist.edit'),
      timestamp: typeof h.timestamp === 'string' ? h.timestamp : '',
      params: h.params ? sanitizeParams(resolveOverlayAssets(h.params, assets)) : cloneParams(fallbackParams),
    }));
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** 读入 / 保存前统一规范化；没有有效内容时返回 undefined（不写入 .vrcpa） */
export function sanitizeAiPrivacy(raw: unknown): PhotoAiPrivacy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as { rects?: unknown; block?: unknown; mode?: unknown };
  const rects: AiPrivacyRect[] = [];
  if (Array.isArray(obj.rects)) {
    for (const item of obj.rects) {
      if (rects.length >= 32) break;
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const r = item as Record<string, unknown>;
      if (
        typeof r.x !== 'number' || !Number.isFinite(r.x) ||
        typeof r.y !== 'number' || !Number.isFinite(r.y) ||
        typeof r.w !== 'number' || !Number.isFinite(r.w) ||
        typeof r.h !== 'number' || !Number.isFinite(r.h)
      ) continue;
      const x = clamp01(r.x);
      const y = clamp01(r.y);
      const w = Math.max(0, Math.min(1 - x, r.w));
      const h = Math.max(0, Math.min(1 - y, r.h));
      if (w < 0.005 || h < 0.005) continue;
      const rx = round4(x);
      const ry = round4(y);
      const rw = Math.min(round4(1 - rx), round4(w));
      const rh = Math.min(round4(1 - ry), round4(h));
      rects.push({ x: rx, y: ry, w: rw, h: rh });
    }
  }
  const block = obj.block === true;
  if (!block && (obj.mode === 'auto' || obj.mode === 'manual')) return { rects, block, mode: obj.mode };
  if (rects.length === 0 && !block) return undefined;
  return { rects, block };
}

export function sameAiPrivacy(a: PhotoAiPrivacy | undefined, b: PhotoAiPrivacy | undefined): boolean {
  return JSON.stringify(sanitizeAiPrivacy(a) ?? null) === JSON.stringify(sanitizeAiPrivacy(b) ?? null);
}

/** Lightweight sidecar restore when only current DevelopParams are needed (e.g. Border/Comic rendering). */
export function restoreSidecarParams(sc: unknown): DevelopParams | null {
  if (!sc || typeof sc !== 'object' || Array.isArray(sc)) return null;
  const file = sc as Partial<SidecarFile>;
  registerLutAssets(file.lutAssets);
  return file.params ? sanitizeParams(resolveOverlayAssets(file.params, file.overlayAssets)) : createDefaultParams();
}

/** Shared full restore for legacy entries and deferred hydration. */
function restoreSidecar(sc: Partial<SidecarFile> | null, rel: string) {
  registerLutAssets(sc?.lutAssets);
  const params = sc?.params ? sanitizeParams(resolveOverlayAssets(sc.params, sc.overlayAssets)) : createDefaultParams();
  let history = sanitizeHistory(sc?.history, params, sc?.overlayAssets);
  const rawHistoryIndex = typeof sc?.historyIndex === 'number' && Number.isFinite(sc.historyIndex)
    ? Math.trunc(sc.historyIndex)
    : history.length - 1;
  let historyIndex = rawHistoryIndex;
  if (!history.length) {
    history = [
      {
        id: `init-${rel}`,
        label: sc ? t('hist.loaded') : t('hist.open'),
        timestamp: '',
        params: cloneParams(params),
      },
    ];
    historyIndex = 0;
  }
  historyIndex = Math.max(0, Math.min(history.length - 1, historyIndex));
  const rating = typeof sc?.rating === 'number' && Number.isFinite(sc.rating)
    ? Math.max(0, Math.min(5, Math.round(sc.rating)))
    : 0;
  return {
    rating,
    flag: sc?.flag ?? 'none',
    colorLabel: sc?.colorLabel ?? 'none',
    tags: Array.isArray(sc?.tags) ? sc!.tags!.filter((x): x is string => typeof x === 'string') : [],
    tagDefs: Array.isArray(sc?.tagDefs)
      ? sc!.tagDefs!.filter((t): t is any => !!t && typeof t.id === 'string' && typeof t.name === 'string')
      : [],
    aiPrivacy: sanitizeAiPrivacy(sc?.aiPrivacy),
    params,
    history,
    historyIndex,
    snapshots: Array.isArray(sc?.snapshots)
      ? sc!.snapshots!
          .filter((s: any): s is Record<string, any> => !!s && typeof s === 'object' && !Array.isArray(s))
          .map((s: any) => ({ ...s, params: sanitizeParams(resolveOverlayAssets(s.params, sc?.overlayAssets)) }))
      : [],
    savedHistoryId: history[historyIndex].id,
    metaDirty: false,
    pendingEdit: false,
  };
}

/** 工作目录扫描结果 → 照片（若存在 .vrcpa 保存文件则自动载入） */
export function photoFromEntry(e: WorkspaceEntry, root: string): PhotoItem {
  const ext = (e.name.split('.').pop() || '').toUpperCase();
  const sc = (e.sidecar && typeof e.sidecar === 'object' ? e.sidecar : null) as Partial<SidecarFile> | null;
  return {
    id: `${root}|${e.rel}`,
    name: e.name,
    relPath: e.rel,
    url: wsFileUrl(e.rel, e.mtime),
    thumbUrl: wsThumbUrl(e.rel, e.mtime, e.size),
    width: sc?.width ?? 0,
    height: sc?.height ?? 0,
    fileSize: e.size,
    mtime: e.mtime,
    vrc: parseVrcMeta(e.pngText, e.name),
    metaStatus: 'ready',
    sidecarState: sc ? 'full' : 'none',
    meta: {
      camera: '-',
      lens: '-',
      iso: 0,
      shutter: '-',
      aperture: '-',
      focalLength: '-',
      format: isRawName(e.name) ? `${ext} RAW` : ext,
    },
    ...restoreSidecar(sc, e.rel),
  };
}

// Catalog entries use immutable defaults. Editing replaces params; full .vrcpa hydration
// still creates independent histories. Avoid cloning thousands of unused parameter trees.
function freezeTree<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freezeTree(child); Object.freeze(value); }
  return value;
}
const catalogDefaults = freezeTree(createDefaultParams());
function catalogPhoto(e: WorkspaceEntry, root: string, patch?: PhotoMetaPatch): PhotoItem {
  const dimensions = /_(\d+)x(\d+)(?=\.[^.]+$)/i.exec(e.name);
  const sidecar = patch?.sidecar;
  const initialId = `init-${e.rel}`, ext = (e.name.split('.').pop() || '').toUpperCase();
  return { id: `${root}|${e.rel}`, name: e.name, relPath: e.rel,
    url: wsFileUrl(e.rel, e.mtime), thumbUrl: wsThumbUrl(e.rel, e.mtime, e.size), fileSize: e.size, mtime: e.mtime,
    metaStatus: patch?.status ?? 'pending', sidecarState: e.hasSidecar ? 'summary' : 'none',
    ...(patch ? { savedEdits: sidecar?.hasEdits ?? false } : {}), vrc: patch ? patch.vrc : parseVrcMeta(null, e.name),
    width: patch?.width ?? sidecar?.width ?? (dimensions ? Number(dimensions[1]) : 0),
    height: patch?.height ?? sidecar?.height ?? (dimensions ? Number(dimensions[2]) : 0),
    rating: sidecar?.rating ?? 0, flag: sidecar?.flag ?? 'none', colorLabel: sidecar?.colorLabel ?? 'none',
    tags: sidecar?.tags ?? [], tagDefs: sidecar?.tagDefs ?? [],
    meta: { camera: '-', lens: '-', iso: 0, shutter: '-', aperture: '-', focalLength: '-', format: isRawName(e.name) ? `${ext} RAW` : ext },
    params: catalogDefaults, history: [{ id: initialId, label: t('hist.open'), timestamp: '', params: catalogDefaults }],
    historyIndex: 0, snapshots: [], savedHistoryId: initialId, metaDirty: false, pendingEdit: false,
  };
}
/** Lightweight entries appear immediately; legacy metadata keeps its full restore path. */
export function photoFromDiscovery(e: WorkspaceEntry, root: string): PhotoItem {
  return 'sidecar' in e || 'pngText' in e ? photoFromEntry(e, root) : catalogPhoto(e, root);
}
export function photoFromCached(e: WorkspaceEntry & { meta: PhotoMetaPatch }, root: string): PhotoItem {
  return catalogPhoto(e, root, e.meta);
}

/**
 * Metadata edits made in the library win over the saved summary, even during I/O.
 * 注：`aiPrivacy` 不在摘要中，且 `updateAiPrivacy` 会先等照片 hydrate 完成再写入，
 * 因此这里不需要额外保留 `photo.aiPrivacy`，不会出现「改完才读入、被覆盖」的情况。
 */
export function hydratePhoto(photo: PhotoItem, sidecar: unknown,
  metaOverrides?: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>,
): PhotoItem {
  if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar)) {
    if (photo.sidecarState === 'summary') throw new Error('Saved photo history could not be read');
    return { ...photo, sidecarState: 'full' };
  }
  const restored = restoreSidecar(sidecar as Partial<SidecarFile>, photo.relPath ?? photo.name);
  const dimensions = sidecar as Partial<SidecarFile>;
  return { ...photo, ...restored, sidecarState: 'full',
    width: photo.width || (typeof dimensions.width === 'number' ? dimensions.width : 0),
    height: photo.height || (typeof dimensions.height === 'number' ? dimensions.height : 0),
    savedEdits: restored.history.length > 1 || restored.snapshots.length > 0,
    ...(photo.metaDirty ? { ...(metaOverrides ?? { rating: photo.rating, flag: photo.flag, colorLabel: photo.colorLabel,
      tags: photo.tags, tagDefs: photo.tagDefs }), metaDirty: true } : {}),
  };
}

/** One in-flight read per photo; callers choose whether failures should notify. */
export function createPhotoHydrator(options: {
  getPhoto: (id: string) => PhotoItem | undefined;
  readSidecar: (rel: string) => Promise<unknown | null>;
  commit: (id: string, sidecar: unknown) => PhotoItem;
  onError: (photo: PhotoItem, error: Error) => void;
}) {
  const pending = new Map<string, Promise<PhotoItem>>(), notified = new Set<string>();
  return {
    async ensureHydrated(id: string, quiet = false): Promise<PhotoItem> {
      const photo = options.getPhoto(id);
      if (!photo) throw new Error('Photo is no longer in this workspace');
      if (photo.sidecarState !== 'summary') return photo;
      let promise = pending.get(id);
      if (!promise) {
        promise = (async () => {
          const sidecar = await options.readSidecar(photo.relPath!);
          if (!options.getPhoto(id)) throw new Error('Photo is no longer in this workspace');
          if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar)) throw new Error('Saved photo history could not be read');
          return options.commit(id, sidecar);
        })().finally(() => pending.delete(id));
        pending.set(id, promise);
      }
      try { return await promise; }
      catch (error) {
        if (!quiet && !notified.has(id) && options.getPhoto(id)) {
          notified.add(id); options.onError(photo, error as Error);
        }
        throw error;
      }
    },
  };
}

export async function savePhotoSidecar(p: PhotoItem,
  bridge: Pick<VrcpaBridge, 'saveSidecar'>,
  ensureHydrated?: (id: string) => Promise<PhotoItem>,
): Promise<boolean> {
  if (!p.relPath) return false;
  if (ensureHydrated) p = await ensureHydrated(p.id);
  else if (p.sidecarState === 'summary') throw new Error('Full sidecar history has not been restored');
  const full = p.sidecarState === 'full' ? p : hydratePhoto(p, null);
  await bridge.saveSidecar(full.relPath!, JSON.stringify(buildSidecar(full)));
  return true;
}

/** 照片 → 保存文件内容（历史记录按设置保留最近 N 步） */
export function buildSidecar(p: PhotoItem): SidecarFile {
  if (p.sidecarState === 'summary') {
    throw new Error('Full sidecar history has not been restored');
  }
  let history = p.history;
  let historyIndex = p.historyIndex;
  const limit = getSettings().historyLimit;
  if (history.length > limit) {
    const start = Math.max(0, Math.min(historyIndex, history.length - limit));
    history = history.slice(start, start + limit);
    historyIndex -= start;
  }
  const lutAssets = collectLutAssets([p.params, ...history.map(h => h.params), ...p.snapshots.map(s => s.params)]);
  const overlayAssets: Record<string, string> = {};
  const assetIds = new Map<string, string>();
  const pack = (params: DevelopParams): DevelopParams => ({ ...params, overlays: (params.overlays ?? []).map(layer => {
    if (!layer.src?.startsWith('data:image/png;base64,')) return layer;
    let id = assetIds.get(layer.src);
    if (!id) { id = `png-${assetIds.size + 1}`; assetIds.set(layer.src, id); overlayAssets[id] = layer.src; }
    return { ...layer, src: `asset:${id}` };
  }) });
  const ap = sanitizeAiPrivacy(p.aiPrivacy);
  return {
    overlayAssets,
    ...(Object.keys(lutAssets).length ? { lutAssets } : {}),
    app: APP_NAME,
    version: 1,
    file: p.name,
    savedAt: new Date().toISOString(),
    width: p.width,
    height: p.height,
    rating: p.rating,
    flag: p.flag,
    colorLabel: p.colorLabel,
    tags: p.tags ?? [],
    tagDefs: (p.tags ?? [])
      .map((id) => getSettings().tags.find((x) => x.id === id) ?? p.tagDefs?.find((x) => x.id === id))
      .filter((x): x is NonNullable<typeof x> => !!x),
    ...(ap ? { aiPrivacy: ap } : {}),
    params: pack(p.params),
    history: history.map(h => ({ ...h, params: pack(h.params) })),
    historyIndex,
    snapshots: p.snapshots.map(s => ({ ...s, params: pack(s.params) })),
  };
}
