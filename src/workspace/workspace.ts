import { HistoryEntry, PhotoItem, SidecarFile, WorkspaceEntry } from '../types/editor';
import { cloneParams, createDefaultParams, sanitizeParams } from '../constants/defaults';

/** 桌面版预加载脚本暴露的 API（网页版为 null） */
export interface RpsBridge {
  isDesktop: true;
  getState(): Promise<{ workspace: string | null; lastWorkspace: string | null; recent: string[] }>;
  chooseWorkspace(): Promise<string | null>;
  openWorkspace(dir: string): Promise<string>;
  forgetWorkspace(dir: string): Promise<string[]>;
  scan(): Promise<WorkspaceEntry[]>;
  importDialog(): Promise<WorkspaceEntry[]>;
  importPaths(paths: string[]): Promise<WorkspaceEntry[]>;
  saveSidecar(rel: string, text: string): Promise<string>;
  reveal(rel?: string): Promise<void>;
  askUnsaved(count: number): Promise<'save' | 'discard' | 'cancel'>;
  confirmClose(): Promise<void>;
  cancelClose(): Promise<void>;
  onRequestClose(cb: () => void): () => void;
  pathForFile(file: File): string | null;
}

export const rps: RpsBridge | null = (window as any).rps ?? null;

export const SIDECAR_EXT = '.rps';
const RAW_EXTS = ['ARW', 'CR2', 'CR3', 'NEF', 'DNG', 'ORF', 'RW2', 'PEF', 'RAF', 'SRW'];
const MAX_SAVED_HISTORY = 60;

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

function sanitizeHistory(list: unknown, fallbackParams: ReturnType<typeof createDefaultParams>): HistoryEntry[] {
  if (!Array.isArray(list) || !list.length) return [];
  return list
    .filter((h) => h && typeof h === 'object' && (h as any).params)
    .map((h: any, i) => ({
      id: typeof h.id === 'string' ? h.id : `h-load-${i}`,
      label: typeof h.label === 'string' ? h.label : '修改',
      timestamp: typeof h.timestamp === 'string' ? h.timestamp : '',
      params: h.params ? sanitizeParams(h.params) : cloneParams(fallbackParams),
    }));
}

/** 工作目录扫描结果 → 照片（若存在 .rps 保存文件则自动载入） */
export function photoFromEntry(e: WorkspaceEntry, root: string): PhotoItem {
  const ext = (e.name.split('.').pop() || '').toUpperCase();
  const sc = (e.sidecar && typeof e.sidecar === 'object' ? e.sidecar : null) as Partial<SidecarFile> | null;
  const params = sc?.params ? sanitizeParams(sc.params) : createDefaultParams();
  let history = sanitizeHistory(sc?.history, params);
  let historyIndex = typeof sc?.historyIndex === 'number' ? sc.historyIndex : history.length - 1;
  if (!history.length) {
    history = [
      {
        id: `init-${e.rel}`,
        label: sc ? '载入保存的修改' : '打开照片',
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
    params,
    history,
    historyIndex,
    snapshots: Array.isArray(sc?.snapshots)
      ? sc!.snapshots!.map((s: any) => ({ ...s, params: sanitizeParams(s.params) }))
      : [],
    savedHistoryId: history[historyIndex].id,
    metaDirty: false,
    pendingEdit: false,
  };
}

/** 照片 → 保存文件内容（历史记录最多保留最近 60 步） */
export function buildSidecar(p: PhotoItem): SidecarFile {
  let history = p.history;
  let historyIndex = p.historyIndex;
  if (history.length > MAX_SAVED_HISTORY) {
    const start = Math.max(0, Math.min(historyIndex, history.length - MAX_SAVED_HISTORY));
    history = history.slice(start, start + MAX_SAVED_HISTORY);
    historyIndex -= start;
  }
  return {
    app: 'Rom Photo Studio',
    version: 1,
    file: p.name,
    savedAt: new Date().toISOString(),
    width: p.width,
    height: p.height,
    rating: p.rating,
    flag: p.flag,
    colorLabel: p.colorLabel,
    params: p.params,
    history,
    historyIndex,
    snapshots: p.snapshots,
  };
}
