// Delayed sidecar reads reproduce canvas replacement in the real App and StrictMode.
import type { WorkspaceScanProgress, WorkspaceScanResult } from '../src/platform/bridge';

let workspace: string | null = null;
let scan: { id: string; resolve: (result: WorkspaceScanResult) => void } | null = null;
const listeners = new Set<(event: WorkspaceScanProgress) => void>();
const pendingReads = new Map<string, (sidecar: unknown) => void>();
const fixture = window as any;
const names = ['first.png', 'saved-low.png', 'third.png', 'saved-normal.png'];

fixture.vrcpa = {
  isDesktop: true,
  getSettings: async () => ({ language: 'zh', theme: 'dark', lowMemoryMode: true, openLastWorkspace: true,
    workspaceOnboardingSeen: true, ambientBackground: false, libraryMode: 'standard', autoSaveEnabled: false, saveOnSwitch: false }),
  getState: async () => ({ workspace, lastWorkspace: 'C:/fixtures/Viewport', recent: [] }),
  openWorkspace: async (dir: string) => ({ dir, vrcDir: null, acknowledged: false }),
  commitWorkspace: async (dir: string) => workspace = dir,
  onScanProgress: (callback: (event: WorkspaceScanProgress) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
  scanStream: (id: string) => new Promise<WorkspaceScanResult>(resolve => { scan = { id, resolve }; }),
  cancelScan: async () => {},
  modelStatus: async () => [],
  onRequestClose: () => () => {},
  setWindowTheme: async () => {},
  setSettings: async () => {},
  reveal: async () => {},
  askUnsaved: async () => 'discard',
  importDialog: async () => [],
  readSidecar: (rel: string) => new Promise(resolve => { pendingReads.set(rel, resolve); }),
};

fixture.__viewportTest = {
  get ready() { return !!scan; },
  get pendingReads() { return [...pendingReads.keys()]; },
  emit() {
    if (!scan) throw new Error('Scan has not started');
    const entries = names.map(name => ({ rel: name, name, size: 1, mtime: 1, hasSidecar: name.startsWith('saved-') }));
    const result = { loaded: entries.length, discovered: entries.length, skipped: 0, limited: false, discoveryDone: true, cancelled: false };
    for (const callback of listeners) callback({ ...result, requestId: scan.id, entries });
    scan.resolve(result);
  },
  completeRead(rel: string) {
    const resolve = pendingReads.get(rel);
    if (!resolve) throw new Error('No pending sidecar read: ' + rel);
    pendingReads.delete(rel);
    resolve({ app: 'VRC Photo Atelier', version: 1, file: rel, width: 1080, height: 720,
      params: { exposure: .2 }, history: [], snapshots: [] });
  },
  wheel(deltaY: number, viewport = document.querySelector('.canvas-viewport')) {
    if (!viewport) throw new Error('No viewport');
    const rect = viewport.getBoundingClientRect();
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY,
      clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 });
    viewport.dispatchEvent(event);
    return event.defaultPrevented;
  },
  state() {
    const viewport = document.querySelector<HTMLElement>('.canvas-viewport');
    const stage = document.querySelector<HTMLElement>('.canvas-stage-inner');
    if (!viewport || !stage) return null;
    const transform = new DOMMatrix(stage.style.transform), rect = viewport.getBoundingClientRect();
    const fit = Math.min((rect.width - 40) / 1080, (rect.height - 40) / 720);
    return { zoom: transform.a, x: transform.e, y: transform.f, panning: viewport.classList.contains('cursor-grabbing'),
      width: stage.offsetWidth, height: stage.offsetHeight,
      fitWidth: Math.round(1080 * fit), fitHeight: Math.round(720 * fit) };
  },
};

void import('../src/main');
