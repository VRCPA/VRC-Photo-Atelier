import cubeText from '../tmp/fixtures/lut/warm-33.cube?raw';
import { BUILTIN_PRESETS } from '../src/constants/defaults';
import { listLuts } from '../src/lut/lutStore';
import { createAgent, toJpeg, type AgentContext } from '../src/mcp/agent';
import type { DevelopParams, PhotoItem, PresetItem } from '../src/types/editor';

interface Debug {
  params: DevelopParams;
  engine: AgentContext['engine'];
  photos: string[];
  photoList: Array<{ id: string; name: string; rating: number; flag: PhotoItem['flag']; tags: string[] }>;
  setMode: AgentContext['setModuleMode'];
  commit: AgentContext['commit'];
  applyPreset: (id: string) => boolean;
  presetIds: string[];
}

declare global {
  interface Window { __vrcpa: Debug }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(cond: () => boolean | Promise<boolean>, label: string) {
  for (let i = 0; i < 240; i++) {
    try { if (await cond()) return; } catch { /* engine may not have a photo yet */ }
    await sleep(50);
  }
  throw new Error(`Timeout: ${label}`);
}

function debug() {
  return window.__vrcpa;
}

function photo(): PhotoItem {
  const id = debug().photos[0];
  const info = debug().photoList.find((item) => item.id === id);
  return {
    id,
    name: info?.name ?? 'lut-mcp.png',
    url: '',
    width: 64,
    height: 64,
    meta: { camera: '-', lens: '-', iso: 0, shutter: '-', aperture: '-', focalLength: '-', format: 'png' },
    rating: info?.rating ?? 0,
    flag: info?.flag ?? 'none',
    colorLabel: 'none',
    tags: info?.tags ?? [],
    params: debug().params,
    history: [{ id: 'h0', label: 'import', timestamp: '', params: debug().params }],
    historyIndex: 0,
    snapshots: [],
    metaStatus: 'ready',
    sidecarState: 'none',
  };
}

let lutPresets: PresetItem[] = [];

async function refreshLuts() {
  lutPresets = (await listLuts()).map((ref) => ({
    id: ref.id, name: ref.name, category: 'lut', categoryLabel: 'LUT', description: '', params: { lut: ref },
  }));
}

function context(): AgentContext {
  const current = photo();
  return {
    workspace: null,
    photos: [current],
    currentPhoto: current,
    hasPhoto: true,
    params: debug().params,
    moduleMode: 'develop',
    presets: [...lutPresets, ...BUILTIN_PRESETS],
    tags: [],
    aiStatus: {},
    engine: debug().engine,
    loadedPhotoId: debug().engine ? current.id : null,
    selectPhoto: () => {},
    setModuleMode: debug().setMode,
    commit: debug().commit,
    undo: () => {},
    redo: () => {},
    applyPreset: (preset) => { debug().applyPreset(preset.id); },
    autoTone: async () => {},
    save: async () => 0,
    updateMeta: () => {},
    createTag: () => null,
  };
}

function imageData(result: { content: Array<{ type: string; data?: string }> }) {
  const image = result.content.find((item) => item.type === 'image');
  if (!image?.data) throw new Error('Tool result has no preview image');
  return image.data;
}

async function importGrayPhoto() {
  const blob = await new Promise<Blob>((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return reject(new Error('Could not allocate the test photo'));
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 64, 64);
    canvas.toBlob((file) => file ? resolve(file) : reject(new Error('Could not encode the test photo')));
  });
  const transfer = new DataTransfer();
  transfer.items.add(new File([blob], 'lut-mcp.png', { type: 'image/png' }));
  const input = document.querySelector<HTMLInputElement>('input[accept^="image/"]');
  if (!input) throw new Error('Photo import input is missing');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function importWarmCube() {
  const transfer = new DataTransfer();
  transfer.items.add(new File([cubeText], 'warm-33.cube', { type: 'text/plain' }));
  const input = document.querySelector<HTMLInputElement>('input[accept=".cube"]');
  if (!input) throw new Error('LUT import input is missing');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export async function run() {
  await importGrayPhoto();
  await waitFor(() => debug()?.photos?.length === 1 && !!debug().engine, 'photo engine');
  await waitFor(() => {
    const img = debug().engine!.renderPreview(debug().params, 16);
    return [...img.data].some((value, index) => index % 4 !== 3 && value > 8);
  }, 'gray preview');

  const before = imageData(await createAgent(context, () => {})('get_preview', { max_size: 96 }));
  importWarmCube();
  await waitFor(async () => {
    await refreshLuts();
    return lutPresets.some((preset) => preset.name === 'Warm Sunset 33' && preset.params.lut?.size === 33);
  }, 'imported LUT');
  const lutId = lutPresets.find((preset) => preset.name === 'Warm Sunset 33')!.id;
  await waitFor(() => debug().presetIds.includes(lutId), 'LUT preset in the app');
  await refreshLuts();

  const agent = createAgent(context, () => {});
  const listed = JSON.parse((await agent('list_presets', {})).content[0].text as string) as Array<{
    name: string; category: string; description?: string; preset_id: string;
  }>;
  const preset = listed.find((item) => item.preset_id === lutId);
  if (!preset) throw new Error('list_presets did not include the imported LUT');

  const applied = await agent('apply_preset', { preset_id: lutId, return_preview: true });
  const appliedImage = imageData(applied);
  const state = JSON.parse((await agent('get_editor_state', {})).content[0].text as string);
  const after = imageData(await agent('get_preview', { max_size: 96 }));
  const direct = toJpeg(debug().engine!.renderPreview(debug().params, 96));
  const withoutLut = toJpeg(debug().engine!.renderPreview({ ...debug().params, lut: null }, 96));
  const lutBeforePatch = JSON.stringify(debug().params.lut);

  const ignored = JSON.parse((await agent('set_adjustments', {
    adjustments: { lut: { name: 'nope', size: 2, id: 'lut-0000000000000000' } },
    return_preview: false,
  })).content[0].text as string) as { notes?: string[] };
  const lutAfterIgnore = JSON.stringify(debug().params.lut);

  let unknownRejected = false;
  try {
    await agent('set_adjustments', { adjustments: { notARealKey: 1 }, return_preview: false });
  } catch (error) {
    unknownRejected = /Unknown adjustment keys: notARealKey/.test(String(error));
  }

  const reset = JSON.parse((await agent('set_adjustments', {
    adjustments: { exposure: 0.2 },
    reset_first: true,
    return_preview: false,
  })).content[0].text as string);

  return {
    ok: true,
    preset,
    lut: state.current_photo.lut,
    adjustmentsHaveLut: Object.prototype.hasOwnProperty.call(state.current_photo.adjustments, 'lut'),
    note: ignored.notes ?? [],
    lutUnchanged: lutBeforePatch === lutAfterIgnore,
    unknownRejected,
    resetClearedLut: debug().params.lut == null,
    resetExposure: reset,
    previewChanged: before !== appliedImage && before !== after,
    applyPreviewMatchesEngine: appliedImage === direct || appliedImage === after,
    previewMatchesEngine: after === direct,
    previewHasLut: after !== withoutLut && appliedImage !== withoutLut,
  };
}
