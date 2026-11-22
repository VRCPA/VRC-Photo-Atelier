import { updateSettings } from '../src/settings/settings';
import { createAgent, type AgentContext } from '../src/mcp/agent';
import { photoFromEntry } from '../src/workspace/workspace';
import type { DevelopParams, ModuleMode } from '../src/types/editor';
import type { WebGLPhotoEngine } from '../src/engine/WebGLEngine';

interface DebugApi {
  params: DevelopParams;
  engine: WebGLPhotoEngine | null;
  photos: string[];
  photoList: { id: string; steps: number; rating: number; flag: string }[];
  setMode: (mode: ModuleMode) => void;
  setTool: (tool: string) => void;
  setParams: (params: DevelopParams) => void;
  selectPhoto: (id: string) => void;
}
const state = window as unknown as { __vrcpa: DebugApi; __testResult: unknown };
const debug = () => state.__vrcpa;
const results: string[] = [];
const check = (ok: unknown, label: string) => { if (!ok) throw new Error(label); results.push(label); };
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
async function until(test: () => unknown, label: string) {
  const started = performance.now();
  while (!test()) { if (performance.now() - started > 15000) throw new Error('Timeout: ' + label); await wait(); }
}
const mode = (): ModuleMode => document.querySelector('.is-more') ? 'more' : document.querySelector('.is-develop') ? 'develop' : 'library';
async function switchTo(next: ModuleMode) {
  debug().setMode(next);
  await until(() => mode() === next, next);
  if (next === 'develop') await until(() => debug().engine && document.querySelector('canvas.webgl-main-canvas'), 'develop engine');
  await wait();
}
function key(key: string, modifiers: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers });
  window.dispatchEvent(event); return event;
}
function assertTopbar() {
  const header = document.querySelector('.topbar')!.getBoundingClientRect();
  const children = [...document.querySelector('.topbar')!.children].filter(node => getComputedStyle(node).display !== 'none');
  let right = header.left;
  for (const node of children) {
    const rect = node.getBoundingClientRect();
    if (rect.left < right - 1 || rect.right > header.right + 1 || rect.top < header.top - 1 || rect.bottom > header.bottom + 1) throw new Error('Topbar overlap/overflow: ' + node.className);
    right = rect.right;
  }
  if (document.documentElement.scrollWidth > innerWidth) throw new Error('Horizontal scrollbar');
  const tabs = [...document.querySelectorAll('.module-tabs [role="tab"]')];
  if (tabs.length !== 3 || tabs.map(tab => tab.getAttribute('data-key')).join() === '') throw new Error('Expected three module tabs');
}

try {
  await until(() => debug(), 'app initialized');
  check(document.querySelectorAll('.module-tabs [role="tab"]').length === 3, 'One HeroUI Tabs contains three module buttons');
  const sample = document.createElement('canvas'); sample.width = 160; sample.height = 100;
  const ctx = sample.getContext('2d')!; ctx.fillStyle = '#ff6000'; ctx.fillRect(0, 0, 80, 100); ctx.fillStyle = '#0060ff'; ctx.fillRect(80, 0, 80, 100);
  const blob = await new Promise<Blob>(resolve => sample.toBlob(value => resolve(value!)));
  const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'module-test.png', { type: 'image/png' }));
  const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
  input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => debug().photos.length === 1, 'photo import');
  await switchTo('develop');
  debug().setParams({ ...debug().params, exposure: .2 });
  await until(() => debug().photoList[0].steps > 1, 'history edit');
  const original = JSON.stringify(debug().params), metadata = JSON.stringify(debug().photoList), id = debug().photos[0];
  const sectionToggle = (side: string) => document.querySelector<HTMLButtonElement>(`.${side}-panel .panel-section-toggle[aria-expanded]`)!;
  sectionToggle('left').click(); sectionToggle('right').click();
  await until(() => sectionToggle('left').getAttribute('aria-expanded') === 'false' && sectionToggle('right').getAttribute('aria-expanded') === 'false', 'collapse photo panels');
  await switchTo('more');
  const placeholder = document.querySelector('.more-root');
  check(placeholder && !placeholder.hasAttribute('hidden') && !document.querySelector('.studio-main-workspace') && !document.querySelector('.filmstrip'), 'More replaces the photo workspace and filmstrip');
  check(!document.querySelector('.topbar-center') && !document.querySelector('.save-btn'), 'More hides photo tools, save and export controls');
  check(debug().engine === null, 'Leaving develop releases its engine reference');
  for (const k of ['y', 'j', 'o', 'r', 'm', 'w', 'z', '[', ']', '\\', '1', 'p', 'Delete', ' ']) {
    check(!key(k).defaultPrevented, `More leaves ${JSON.stringify(k)} for the feature editor`);
  }
  for (const k of ['z', 'y', 's']) check(!key(k, { ctrlKey: true }).defaultPrevented, `More leaves Ctrl+${k} for feature history/save`);
  for (const k of ['c', 'v', 'i', 'e']) check(!key(k, { ctrlKey: true, shiftKey: true }).defaultPrevented, `More does not run Ctrl+Shift+${k} photo actions`);
  const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer });
  document.querySelector('.vrcpa-shell')!.dispatchEvent(drop);
  await wait(80);
  check(debug().photos.length === 1 && JSON.stringify(debug().params) === original && JSON.stringify(debug().photoList) === metadata, 'Photo state is unchanged by feature shortcuts and dropped files');

  const engines = new Set<WebGLPhotoEngine>();
  for (let i = 0; i < 20; i++) {
    await switchTo('library');
    await switchTo('develop');
    const engine = debug().engine!; engines.add(engine);
    const image = engine.renderFull(debug().params);
    if (!image?.width || !image?.height) throw new Error('Photo render failed after switching');
    await switchTo('more');
    const gl = engine.getCanvas().getContext('webgl2');
    await until(() => !gl || gl.isContextLost(), 'released WebGL context');
  }
  check(engines.size === 20 && debug().engine === null, '20 module round trips create working engines and release every old GPU context');
  check(debug().photos[0] === id && JSON.stringify(debug().params) === original, 'Photo selection and adjustments survive all module switches');
  check(document.querySelector('.more-root') === placeholder, 'Feature view retains the same mounted DOM and local-state lifetime');
  await switchTo('develop');
  check(sectionToggle('left').getAttribute('aria-expanded') === 'false' && sectionToggle('right').getAttribute('aria-expanded') === 'false', 'Left/right panel expansion state survives module unmounts');
  await switchTo('more');

  const photo = photoFromEntry({ rel: 'module-test.png', name: 'module-test.png', size: blob.size, mtime: 1, sidecar: null }, 'test');
  photo.id = id;
  const context = (): AgentContext => ({
    workspace: null, photos: [photo], currentPhoto: photo, hasPhoto: true, params: debug().params, moduleMode: mode(), presets: [], tags: [], aiStatus: {},
    engine: debug().engine, loadedPhotoId: debug().engine ? id : null, selectPhoto: debug().selectPhoto, setModuleMode: debug().setMode,
    commit: () => {}, undo: () => {}, redo: () => {}, applyPreset: () => {}, autoTone: async () => {}, save: async () => 0, updateMeta: () => {}, createTag: () => null,
  });
  const agent = createAgent(context, () => {});
  await agent('select_photo', { photo_id: 'module-test.png' });
  check(mode() === 'develop' && !!debug().engine, 'MCP select_photo switches from More back to a loaded develop canvas');
  await switchTo('more'); key('g'); await until(() => mode() === 'library', 'G module key');
  await switchTo('more'); key('d'); await until(() => mode() === 'develop', 'D module key');
  check(true, 'G and D remain global module shortcuts from More');
  await switchTo('more'); key(',', { ctrlKey: true });
  await until(() => document.querySelector('[role="dialog"]'), 'settings shortcut');
  document.querySelector<HTMLButtonElement>('.settings-modal [data-slot="modal-close-trigger"]')!.click();
  await until(() => !document.querySelector('[role="dialog"]'), 'settings closed');
  check(true, 'Ctrl+, still opens settings in More');
  for (const language of ['zh', 'ja', 'en'] as const) for (const theme of ['light', 'dark'] as const) {
    updateSettings({ language, theme }); await wait(280);
    for (const next of ['library', 'develop', 'more'] as const) {
      await switchTo(next); assertTopbar();
    }
    check(true, `1280x720 ${language}/${theme}: all module headers fit without overlap`);
  }
  state.__testResult = { ok: true, results };
} catch (error) {
  console.error(error);
  state.__testResult = { ok: false, results, error: String(error), stack: (error as Error).stack };
}
