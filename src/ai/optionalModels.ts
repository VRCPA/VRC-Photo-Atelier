import { useEffect, useSyncExternalStore } from 'react';
import { vrcpa, OptionalModelStatus } from '../workspace/bridge';
import { t } from '../i18n';
import type { MaskComponent } from '../types/editor';

let models: OptionalModelStatus[] = [];
let initialized = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
export const modelInstalled = (id: string) => models.some(m => m.id === id && m.installed);
export const maskModel = (kind: string) => ['subject', 'background'].includes(kind) ? 'subject'
  : ['sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground'].includes(kind) ? 'scene' : ['eyebrows', 'sclera', 'iris', 'lips', 'teeth'].includes(kind) ? 'faceparse' : null;
export const maskAvailable = (kind: string) => !maskModel(kind) || modelInstalled(maskModel(kind)!);
export const componentsAvailable = (components: MaskComponent[]): boolean => components.every(c =>
  (c.type !== 'ai' || !c.aiKind || maskAvailable(c.aiKind)) && (!c.children || componentsAvailable(c.children)));
async function fetchModels() {
  const next = await vrcpa?.modelStatus?.() ?? [];
  const prevSnap = JSON.stringify(models);
  const nextSnap = JSON.stringify(next);
  const changed = JSON.stringify(models.filter(m => m.installed).map(m => m.id)) !== JSON.stringify(next.filter(m => m.installed).map(m => m.id));
  if (!initialized || prevSnap !== nextSnap) {
    models = next;
    initialized = true;
    listeners.forEach(fn => fn());
  }
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new Event('vrcpa-models-changed'));
}
export function refreshModels() {
  const run = loading ? loading.then(fetchModels, fetchModels) : fetchModels();
  const tracked = run.finally(() => { if (loading === tracked) loading = null; });
  loading = tracked;
  return tracked;
}
export async function ensureModels() {
  if (initialized) return;
  await (loading ?? refreshModels());
}
export async function requireMask(kind: string) {
  await ensureModels();
  if (!maskAvailable(kind)) throw new Error(t('extra.unavailable'));
}
export function useModels() {
  useEffect(() => { void refreshModels().catch(console.error); }, []);
  return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => models);
}
export async function modelCapabilities() {
  await refreshModels();
  return {
    optional_models: models.map(m => ({ id: m.id, installed: m.installed, downloading: m.downloading })),
    subject_background_masks: modelInstalled('subject'), background_blur: modelInstalled('subject'),
    sky_landscape_masks: modelInstalled('scene'), enhanced_face_parsing: modelInstalled('faceparse'),
    ai_privacy_models: modelInstalled('aicheck'),
    basic_people_masks: true,
    instruction: 'Missing optional models are unavailable. Ask the user to review terms and download in Settings > Extra features. Do not attempt downloads or accept terms for the user. Basic MediaPipe people masks remain available; face parsing is an optional enhancement.',
  };
}
