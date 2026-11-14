import { DevelopParams, HistoryEntry, PhotoItem, SidecarFile, WorkspaceEntry } from '../types/editor';
import { t } from '../i18n';
import { getSettings } from '../settings/settings';
import { parseVrcMeta } from '../vrchat/metadata';
import { cloneParams, createDefaultParams, sanitizeParams } from '../constants/defaults';

export { rps } from './bridge';
export type { RpsBridge } from './bridge';

export const SIDECAR_EXT = '.rps';
const RAW_EXTS = ['ARW', 'CR2', 'CR3', 'NEF', 'DNG', 'ORF', 'RW2', 'PEF', 'RAF', 'SRW'];

const enc = (rel: string) => rel.split('/').map(encodeURIComponent).join('/');
export const wsFileUrl = (rel: string, mtime = 0) => `rps://ws/${enc(rel)}?v=${Math.round(mtime)}`;
export const wsThumbUrl = (rel: string, mtime = 0) => `rps://thumb/${enc(rel)}?s=360&v=${Math.round(mtime)}`;

export const isRawName = (name: string) => RAW_EXTS.includes((name.split('.').pop() || '').toUpperCase());

export const currentHistoryId = (p: PhotoItem) => p.history[p.historyIndex]?.id ?? null;

/** 照片是否有未保存的修改 */
export function isPhotoDirty(p: PhotoItem): boolean {
  if (!p.relPath) return false;
  return !!p.metaDirty || !!p.pendingEdit || currentHistoryId(p) !== (p.savedHistoryId ?? null);
}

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

/** 工作目录扫描结果 → 照片（若存在 .rps 保存文件则自动载入） */
export function photoFromEntry(e: WorkspaceEntry, root: string): PhotoItem {
  const ext = (e.name.split('.').pop() || '').toUpperCase();
  const sc = (e.sidecar && typeof e.sidecar === 'object' ? e.sidecar : null) as Partial<SidecarFile> | null;
  const params = sc?.params ? sanitizeParams(resolveOverlayAssets(sc.params, sc.overlayAssets)) : createDefaultParams();
  let history = sanitizeHistory(sc?.history, params, sc?.overlayAssets);
  let historyIndex = typeof sc?.historyIndex === 'number' ? sc.historyIndex : history.length - 1;
  if (!history.length) {
    history = [
      {
        id: `init-${e.rel}`,
        label: sc ? t('hist.loaded') : t('hist.open'),
        timestamp: '',
        params: cloneParams(params),
      },
    ];
    historyIndex = 0;
  }
  historyIndex = Math.max(0, Math.min(history.length - 1, historyIndex));
  return {
    id: `${root}|${e.rel}`,
    name: e.name,
    relPath: e.rel,
    url: wsFileUrl(e.rel, e.mtime),
    thumbUrl: wsThumbUrl(e.rel, e.mtime),
    width: sc?.width ?? 0,
    height: sc?.height ?? 0,
    fileSize: e.size,
    mtime: e.mtime,
    vrc: parseVrcMeta(e.pngText, e.name),
    meta: {
      camera: '-',
      lens: '-',
      iso: 0,
      shutter: '-',
      aperture: '-',
      focalLength: '-',
      format: isRawName(e.name) ? `${ext} RAW` : ext,
    },
    rating: typeof sc?.rating === 'number' ? sc.rating : 0,
    flag: sc?.flag ?? 'none',
    colorLabel: sc?.colorLabel ?? 'none',
    tags: Array.isArray(sc?.tags) ? sc!.tags!.filter((x): x is string => typeof x === 'string') : [],
    tagDefs: Array.isArray(sc?.tagDefs)
      ? sc!.tagDefs!.filter((t): t is any => !!t && typeof t.id === 'string' && typeof t.name === 'string')
      : [],
    params,
    history,
    historyIndex,
    snapshots: Array.isArray(sc?.snapshots)
      ? sc!.snapshots!.map((s: any) => ({ ...s, params: sanitizeParams(resolveOverlayAssets(s.params, sc?.overlayAssets)) }))
      : [],
    savedHistoryId: history[historyIndex].id,
    metaDirty: false,
    pendingEdit: false,
  };
}

/** 照片 → 保存文件内容（历史记录按设置保留最近 N 步） */
export function buildSidecar(p: PhotoItem): SidecarFile {
  let history = p.history;
  let historyIndex = p.historyIndex;
  const limit = getSettings().historyLimit;
  if (history.length > limit) {
    const start = Math.max(0, Math.min(historyIndex, history.length - limit));
    history = history.slice(start, start + limit);
    historyIndex -= start;
  }
  const overlayAssets: Record<string, string> = {};
  const assetIds = new Map<string, string>();
  const pack = (params: DevelopParams): DevelopParams => ({ ...params, overlays: (params.overlays ?? []).map(layer => {
    if (!layer.src?.startsWith('data:image/png;base64,')) return layer;
    let id = assetIds.get(layer.src);
    if (!id) { id = `png-${assetIds.size + 1}`; assetIds.set(layer.src, id); overlayAssets[id] = layer.src; }
    return { ...layer, src: `asset:${id}` };
  }) });
  return {
    overlayAssets,
    app: 'Rom Photo Studio',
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
    params: pack(p.params),
    history: history.map(h => ({ ...h, params: pack(h.params) })),
    historyIndex,
    snapshots: p.snapshots.map(s => ({ ...s, params: pack(s.params) })),
  };
}
