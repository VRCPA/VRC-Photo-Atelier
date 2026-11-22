// Deliberately stalled IPC fixtures exercise the real App before/after each batch.
import type { WorkspaceEntry } from '../src/types/editor';
import type { WorkspaceScanProgress, WorkspaceScanResult } from '../src/workspace/bridge';

let workspace: string | null = null, nextWorkspace = 'C:/fixtures/Second';
const firstWorkspace = 'C:/fixtures/Photos';
const listeners = new Set<(event: WorkspaceScanProgress) => void>();
const scans: Array<{ id: string; resolve: (result: WorkspaceScanResult) => void; reject: (error: Error) => void; cancelled: boolean }> = [];
const pick = (dir: string) => ({ dir, vrcDir: null, acknowledged: false });
const noop = () => {};
(window as any).vrcpa = {
  isDesktop: true,
  getSettings: async () => ({ language: 'zh', theme: 'dark', openLastWorkspace: true, ambientBackground: false, libraryMode: 'standard', autoSaveEnabled: false, saveOnSwitch: false }),
  getState: async () => ({ workspace, lastWorkspace: firstWorkspace, recent: [firstWorkspace] }),
  openWorkspace: async (dir: string) => pick(dir),
  chooseWorkspace: async () => pick(nextWorkspace),
  commitWorkspace: async (dir: string) => workspace = dir,
  onScanProgress: (cb: (event: WorkspaceScanProgress) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
  scanStream: (id: string) => new Promise<WorkspaceScanResult>((resolve, reject) => scans.push({ id, resolve, reject, cancelled: false })),
  cancelScan: async (id: string) => { const scan = scans.find(s => s.id === id); if (scan) scan.cancelled = true; },
  modelStatus: async () => [],
  onRequestClose: () => noop, setWindowTheme: async () => {}, setSettings: async () => {},
  reveal: async () => {}, askUnsaved: async () => 'discard',
  importDialog: async () => [],
  deletePhoto: async () => ({ ok: true }),
};
function entries(names: string[]): WorkspaceEntry[] {
  return names.map(name => ({ rel: name + '.png', name: name + '.png', size: 1, mtime: 1, hasSidecar: true,
    sidecar: { rating: name === 'first' ? 4 : 0 }, pngText: null }));
}
(window as any).__scanTest = {
  read: () => ({ scans: scans.map(s => ({ id: s.id, cancelled: s.cancelled })), listeners: listeners.size }),
  emit: (index: number, names: string[]) => { for (const cb of listeners) cb({ requestId: scans[index].id,
    entries: entries(names), loaded: names.length, discovered: names.length, skipped: 0, limited: false, discoveryDone: false }); },
  finish: (index: number, count: number) => scans[index].resolve({ loaded: count, discovered: count, skipped: 0, limited: false, discoveryDone: true, cancelled: false }),
  fail: (index: number) => scans[index].reject(new Error('Folder unavailable')),
  next: (dir: string) => { nextWorkspace = dir; },
};
void import('../src/main');
