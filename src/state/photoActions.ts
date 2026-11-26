import type { DevelopParams, PhotoAiPrivacy, PhotoItem, PresetItem, SnapshotItem } from '../types/editor';
import type { PhotoStore } from './photoStore';
import type { cloneParams, createDefaultParams, DEFAULT_LIGHT_POS } from '../constants/defaults';
import type { commitHistory, jumpHistory, HistoryStamp } from '../develop/history';
import type { mergePresetParams } from '../develop/presets';

export type PhotoMetaPatch = Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>;
export type ParamsPatch = Partial<DevelopParams> | ((params: DevelopParams) => Partial<DevelopParams> | null);
export type LocateLight = (params: DevelopParams) => { x: number; y: number } | null;

/** Existing codecs are injected because defaults imports the React/settings i18n layer. */
export interface PhotoActionHelpers {
  cloneParams: typeof cloneParams;
  createDefaultParams: typeof createDefaultParams;
  defaultLightPosition: typeof DEFAULT_LIGHT_POS;
  commitHistory: typeof commitHistory;
  jumpHistory: typeof jumpHistory;
  mergePresetParams: typeof mergePresetParams;
}

/** Synchronous domain actions. Read the store at invocation; summary edits require hydration. */
export function createPhotoActions(store: PhotoStore, helpers: PhotoActionHelpers) {
  const { cloneParams, createDefaultParams, defaultLightPosition: DEFAULT_LIGHT_POS,
    commitHistory, jumpHistory, mergePresetParams } = helpers;
  const edit = (id: string, fn: (photo: PhotoItem) => PhotoItem) =>
    store.update(id, photo => photo.sidecarState === 'summary' ? photo : fn(photo));

  function updatePhotoParams(id: string, patch: ParamsPatch, locateLight?: LocateLight) {
    edit(id, photo => {
      const next = typeof patch === 'function' ? patch(photo.params) : patch;
      if (!next) return photo;
      let merged = { ...photo.params, ...next };
      const lightSum = (p: DevelopParams) => (p.flareAmount ?? 0) + (p.leakAmount ?? 0) + (p.raysAmount ?? 0);
      const atDefaultLight = Math.abs((photo.params.lightX ?? DEFAULT_LIGHT_POS.x) - DEFAULT_LIGHT_POS.x) < 1e-4 &&
        Math.abs((photo.params.lightY ?? DEFAULT_LIGHT_POS.y) - DEFAULT_LIGHT_POS.y) < 1e-4;
      if (lightSum(photo.params) <= 0 && lightSum(merged) > 0 && atDefaultLight && next.lightX === undefined && next.lightY === undefined) {
        const found = locateLight?.(merged);
        if (found) merged = { ...merged, lightX: found.x, lightY: found.y };
      }
      return { ...photo, params: merged, pendingEdit: true };
    });
  }
  function commitPhotoHistory(id: string, label: string, stamp: HistoryStamp, params?: DevelopParams) {
    edit(id, photo => commitHistory(photo, label, params, stamp));
  }
  function jumpPhotoHistory(id: string, index: number) {
    if (!Number.isFinite(index)) return;
    edit(id, photo => photo.history.length ? jumpHistory(photo, Math.trunc(index)) : photo);
  }
  function undoPhoto(id: string): string | undefined {
    const photo = store.find(id);
    if (!photo || photo.sidecarState === 'summary' || photo.historyIndex <= 0) return;
    const label = photo.history[photo.historyIndex].label;
    jumpPhotoHistory(id, photo.historyIndex - 1);
    return label;
  }
  function redoPhoto(id: string): string | undefined {
    const photo = store.find(id);
    if (!photo || photo.sidecarState === 'summary' || photo.historyIndex >= photo.history.length - 1) return;
    const label = photo.history[photo.historyIndex + 1].label;
    jumpPhotoHistory(id, photo.historyIndex + 1);
    return label;
  }
  function applyPhotoPreset(id: string, preset: PresetItem, label: string, stamp: HistoryStamp) {
    edit(id, photo => commitHistory(photo, label, mergePresetParams(photo.params, preset), stamp));
  }
  function resetPhotoParams(id: string, label: string, stamp: HistoryStamp) {
    commitPhotoHistory(id, label, stamp, createDefaultParams());
  }
  function createPhotoSnapshot(id: string, snapshot: Omit<SnapshotItem, 'params'>) {
    edit(id, photo => ({ ...photo, snapshots: [{ ...snapshot, params: cloneParams(photo.params) }, ...photo.snapshots], metaDirty: true }));
  }
  function applyPhotoSnapshot(id: string, snapshot: SnapshotItem, label: string, stamp: HistoryStamp) {
    commitPhotoHistory(id, label, stamp, cloneParams(snapshot.params));
  }
  function deletePhotoSnapshot(id: string, snapshotId: string) {
    edit(id, photo => ({ ...photo, snapshots: photo.snapshots.filter(s => s.id !== snapshotId), metaDirty: true }));
  }
  // Summary metadata patches are allowed; the caller journals them for hydration.
  function updatePhotoMeta(id: string, patch: PhotoMetaPatch) {
    store.update(id, photo => ({ ...photo, ...patch, metaDirty: true }));
  }
  function togglePhotoTag(id: string, tagId: string) {
    edit(id, photo => {
      const tags = photo.tags ?? [];
      return { ...photo, tags: tags.includes(tagId) ? tags.filter(t => t !== tagId) : [...tags, tagId], metaDirty: true };
    });
  }
  /** Privacy is normalized by the platform adapter with the sidecar codec. */
  function updatePhotoAiPrivacy(id: string, value: PhotoAiPrivacy | undefined) {
    edit(id, photo => JSON.stringify(photo.aiPrivacy ?? null) === JSON.stringify(value ?? null)
      ? photo : { ...photo, aiPrivacy: value, metaDirty: true });
  }
  function deletePhotoTag(tagId: string) {
    store.set(photos => photos.map(photo => photo.sidecarState !== 'summary' && photo.tags?.includes(tagId)
      ? { ...photo, tags: photo.tags.filter(t => t !== tagId), tagDefs: (photo.tagDefs ?? []).filter(t => t.id !== tagId), metaDirty: true }
      : photo));
  }
  return { updatePhotoParams, commitPhotoHistory, jumpPhotoHistory, undoPhoto, redoPhoto, applyPhotoPreset,
    resetPhotoParams, createPhotoSnapshot, applyPhotoSnapshot, deletePhotoSnapshot, updatePhotoMeta,
    togglePhotoTag, updatePhotoAiPrivacy, deletePhotoTag };
}
