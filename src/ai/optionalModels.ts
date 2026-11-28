import { useEffect, useSyncExternalStore } from 'react';
import { vrcpa, OptionalModelStatus } from '../platform/bridge';
import { t } from '../i18n';
import type { MaskComponent } from '../types/editor';
import type { OptionalModelSlot } from '../platform/bridge';
import type { SceneModelPreference } from '../settings/settings';

export function slotOfModel(m: Pick<OptionalModelStatus, 'id'> & Partial<Pick<OptionalModelStatus, 'slot'>>): OptionalModelSlot | null {
  if (m.slot) return m.slot;
  if (m.id === 'scene' || m.id === 'scene-lite' || m.id === 'scene-hq') return 'scene';
  if (m.id === 'faceparse-ep') return 'faceparse';
  return m.id === 'subject' || m.id === 'aicheck' ? m.id : null;
}
export const modelsInSlot = (slot: OptionalModelSlot) => models.filter(m => slotOfModel(m) === slot);
export const hasCapability = (slot: OptionalModelSlot) => modelsInSlot(slot).some(m => m.installed);
export function activeSceneModel(pref: SceneModelPreference = 'auto', recommendedTier: 'lite' | 'hq' = 'lite'): OptionalModelStatus | null {
  const installed = modelsInSlot('scene').filter(m => m.installed);
  return installed.find(m => m.id === pref)
    ?? installed.find(m => (m.tier ?? (m.id === 'scene-hq' ? 'hq' : 'lite')) === recommendedTier)
    ?? installed[0] ?? null;
}
export const activeFaceParseModel = () => modelsInSlot('faceparse').find(m => m.id === 'faceparse-ep' && m.installed) ?? null;
export const modelPrefersGpu = (id: string) => id !== 'censor' && id !== 'rating'
  && (models.find(m => m.id === id)?.preferGpu ?? id === 'subject');

let models: OptionalModelStatus[] = [];
let initialized = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
export const modelInstalled = (id: string) => models.some(m => m.id === id && m.installed);
export const maskModel = (kind: string): OptionalModelSlot | null => ['subject', 'background'].includes(kind) ? 'subject'
  : ['sky', 'vegetation', 'water', 'mountain', 'architecture', 'ground'].includes(kind) ? 'scene' : null;
export const maskAvailable = (kind: string) => !maskModel(kind) || hasCapability(maskModel(kind)!);
export const componentsAvailable = (components: MaskComponent[]): boolean => components.every(c =>
  (c.type !== 'ai' || !c.aiKind || maskAvailable(c.aiKind)) && (!c.children || componentsAvailable(c.children)));
async function fetchModels() {
  const next = await vrcpa?.modelStatus?.() ?? [];
  const prevSnap = JSON.stringify(models);
  const nextSnap = JSON.stringify(next);
  const installedVersions = (items: OptionalModelStatus[]) => JSON.stringify(items.filter(m => m.installed)
    .map(m => [m.id, m.revision, m.slot, m.tier]));
  const changed = installedVersions(models) !== installedVersions(next);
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
    subject_background_masks: hasCapability('subject'), background_blur: hasCapability('subject'),
    sky_landscape_masks: hasCapability('scene'), enhanced_face_parsing: hasCapability('faceparse'),
    built_in_face_masks: true,
    ai_privacy_models: modelInstalled('aicheck'),
    basic_people_masks: true,
    instruction: 'Missing optional models are unavailable. Ask the user to review terms and download in Settings > Extra features. Do not attempt downloads or accept terms for the user. Built-in MediaPipe people and facial-feature masks (including eye brightening and teeth whitening) work without extra downloads.',
  };
}
