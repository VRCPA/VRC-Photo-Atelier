import { useMemo, type RefObject } from 'react';
import { clearAiCache } from '../../ai/segmentation';
import type { toast } from '@heroui/react';
import type { AgentContext } from '../../mcp/agent';
import type { PhotoAiPrivacy, PhotoItem, PresetItem, SnapshotItem } from '../../types/editor';
import type { PhotoStore } from '../../state/photoStore';
import { createPhotoActions, type LocateLight, type ParamsPatch, type PhotoMetaPatch } from '../../state/photoActions';
import { commitHistory, jumpHistory, newHistoryStamp } from '../../develop/history';
import { mergePresetParams } from '../../develop/presets';
import { flushComicSaves } from '../../comic/storage';
import { cloneParams, createDefaultParams, DEFAULT_LIGHT_POS, presetName } from '../../constants/defaults';
import { ensureLutAssets } from '../../lut/lutStore';
import { vrcpa } from '../../platform/bridge';
import { isPhotoDirty, sameAiPrivacy, sanitizeAiPrivacy } from '../../workspace/workspace';
import { createTag, getSettings, TAG_COLORS, updateSettings } from '../../settings/settings';
import { t, timeString } from '../../i18n';
import { savePhotoEdits } from './useAutoSave';
import { useStableCallback } from './useStableCallback';

interface StudioControllerOptions {
  photoStore: PhotoStore;
  currentPhoto: PhotoItem;
  currentPhotoId: string;
  ensureHydrated: (id: string) => Promise<PhotoItem>;
  metadataEdits: RefObject<Map<string, PhotoMetaPatch>>;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
  locateLight: LocateLight;
  getEngine: () => AgentContext['engine'];
  selectPhoto: (id: string) => void;
  onPhotoRemoved: (id: string) => void;
}

type AgentState = Pick<AgentContext, 'workspace' | 'hasPhoto' | 'moduleMode' | 'presets' | 'tags' |
  'aiStatus' | 'engine' | 'loadedPhotoId' | 'setModuleMode' | 'autoTone'>;

/** React/platform adapter for the same synchronous operations used by UI and MCP. */
export function useStudioController(options: StudioControllerOptions) {
  const { photoStore, currentPhoto, currentPhotoId, ensureHydrated, metadataEdits, showToast } = options;
  const actions = useMemo(() => createPhotoActions(photoStore, {
    cloneParams, createDefaultParams, defaultLightPosition: DEFAULT_LIGHT_POS,
    commitHistory, jumpHistory, mergePresetParams,
  }), [photoStore]);
  const stamp = () => newHistoryStamp(timeString());
  const savePhotos = useStableCallback((ids: string[], quiet: boolean = false) =>
    savePhotoEdits({ ids, quiet, photoStore, ensureHydrated, metadataEdits, showToast }));
  const resolveUnsaved = useStableCallback(async () => {
    await flushComicSaves().catch(() => {});
    const ids = photoStore.get().filter(isPhotoDirty).map(p => p.id);
    if (!ids.length || !vrcpa) return true;
    const choice = await vrcpa.askUnsaved(ids.length);
    if (choice === 'cancel') return false;
    if (choice === 'save' && await savePhotos(ids, true) < ids.length) return false;
    return true;
  });
  const handleUpdateParams = useStableCallback((patch: ParamsPatch) =>
    actions.updatePhotoParams(currentPhoto.id, patch, options.locateLight));
  const handleCommitHistory = useStableCallback((label: string, params?: PhotoItem['params']) =>
    actions.commitPhotoHistory(currentPhoto.id, label, stamp(), params));
  const handleJumpHistory = useStableCallback((index: number) => actions.jumpPhotoHistory(currentPhoto.id, index));
  const handleUndo = useStableCallback(() => {
    const label = actions.undoPhoto(currentPhoto.id);
    if (label !== undefined) showToast(t('toast.undo', { label }));
  });
  const handleRedo = useStableCallback(() => {
    const label = actions.redoPhoto(currentPhoto.id);
    if (label !== undefined) showToast(t('toast.redo', { label }));
  });
  const handleResetAll = useStableCallback(() => {
    const photo = photoStore.find(currentPhoto.id);
    if (!photo || photo.sidecarState === 'summary') return;
    actions.resetPhotoParams(currentPhoto.id, t('hist.resetAll'), stamp());
    showToast(t('toast.resetAll'));
  });
  const handleApplyPreset = useStableCallback((preset: PresetItem, notify: boolean = true) => {
    const before = photoStore.find(currentPhoto.id);
    if (!before || before.sidecarState === 'summary') return;
    actions.applyPhotoPreset(currentPhoto.id, preset, t('hist.preset', { name: presetName(preset) }), stamp());
    const photo = photoStore.find(currentPhoto.id);
    if (photo && photo.sidecarState !== 'summary') {
      try { ensureLutAssets(photo.params, options.getEngine()); }
      catch (error) { console.warn('Could not upload preset LUT', error); }
    }
    if (notify) showToast(t('toast.presetApplied', { name: presetName(preset) }));
  });
  const createSnapshot = useStableCallback(() => {
    const photo = photoStore.find(currentPhoto.id);
    if (!photo || photo.sidecarState === 'summary') return;
    const now = timeString();
    const name = t('left.snapshotName', { n: photo.snapshots.length + 1, time: now });
    actions.createPhotoSnapshot(photo.id, { id: `snap-${Date.now()}`, name, timestamp: now });
    showToast(t('toast.snapshot', { name }));
  });
  const applySnapshot = useStableCallback((snapshot: SnapshotItem) =>
    actions.applyPhotoSnapshot(currentPhoto.id, snapshot, t('hist.snapshot', { name: snapshot.name }), stamp()));
  const deleteSnapshot = useStableCallback((id: string) => actions.deletePhotoSnapshot(currentPhoto.id, id));
  const updatePhotoMeta = useStableCallback((id: string, patch: PhotoMetaPatch) => {
    metadataEdits.current.set(id, { ...metadataEdits.current.get(id), ...patch });
    actions.updatePhotoMeta(id, patch);
  });
  const togglePhotoTag = useStableCallback(async (id: string, tagId: string) => {
    if (await ensureHydrated(id).catch(() => null)) actions.togglePhotoTag(id, tagId);
  });
  const updateAiPrivacy = useStableCallback(async (id: string, next: PhotoAiPrivacy) => {
    if (!await ensureHydrated(id).catch(() => null)) return false;
    const value = sanitizeAiPrivacy(next);
    if (!sameAiPrivacy(photoStore.find(id)?.aiPrivacy, value)) actions.updatePhotoAiPrivacy(id, value);
    return true;
  });
  const createPhotoTag = useStableCallback((name: string) => {
    const settings = getSettings();
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) return null;
    const existing = settings.tags.find(tag => tag.name === trimmed);
    if (existing) return existing.id;
    const tag = createTag(trimmed, TAG_COLORS[settings.tags.length % TAG_COLORS.length]);
    updateSettings({ tags: [...settings.tags, tag] });
    return tag.id;
  });
  const deleteTag = useStableCallback(async (id: string) => {
    for (const photo of photoStore.get()) {
      if (photo.sidecarState === 'summary') await ensureHydrated(photo.id).catch(() => {});
    }
    updateSettings({ tags: getSettings().tags.filter(tag => tag.id !== id) });
    actions.deletePhotoTag(id);
  });
  const deletePhoto = useStableCallback(async (id: string) => {
    const photo = photoStore.find(id);
    if (!photo) return false;
    if (!vrcpa?.deletePhoto || !photo.relPath) {
      showToast(t('toast.deleteUnavailable'));
      return false;
    }
    const result = await vrcpa.deletePhoto(photo.relPath);
    if (!result.ok) {
      showToast(t('toast.deleteFailed', { err: result.error ?? '' }));
      return false;
    }
    const latest = photoStore.get();
    const index = latest.findIndex(p => p.id === id);
    const next = index < 0 ? null : latest[index + 1] ?? latest[index - 1] ?? null;
    clearAiCache(id);
    photoStore.set(photos => photos.filter(p => p.id !== id));
    if (currentPhotoId === id) options.selectPhoto(next?.id ?? '');
    options.onPhotoRemoved(id);
    showToast(t('toast.deleted', { name: photo.name }));
    return true;
  });

  // Called during render; the ref consumed by createAgent is refreshed by App every render.
  function buildAgentContext(state: AgentState): AgentContext {
    return {
      ...state,
      get photos() { return photoStore.get(); },
      get currentPhoto() { return photoStore.find(currentPhoto.id) ?? currentPhoto; },
      get params() { return this.currentPhoto.params; },
      selectPhoto: options.selectPhoto,
      commit: handleCommitHistory, undo: handleUndo, redo: handleRedo,
      applyPreset: handleApplyPreset, save: ids => savePhotos(ids, true),
      ensureHydrated, updateMeta: updatePhotoMeta, createTag: createPhotoTag,
    };
  }
  return { savePhotos, resolveUnsaved, handleUpdateParams, handleCommitHistory, handleJumpHistory,
    handleUndo, handleRedo, handleResetAll, handleApplyPreset, createSnapshot, applySnapshot, deleteSnapshot,
    updatePhotoMeta, togglePhotoTag, updateAiPrivacy, createPhotoTag, deleteTag, deletePhoto, buildAgentContext };
}
