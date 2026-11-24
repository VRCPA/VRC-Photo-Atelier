import { useCallback, useEffect, useRef } from 'react';
import { commitHistory, newHistoryStamp } from '../../develop/history';
import { t, timeString } from '../../i18n';
import { createShotSequencer, mergeLiveGrade } from '../../livecam/capture';
import { getSettings } from '../../settings/settings';
import type { PhotoStore } from '../../state/photoStore';
import type { DevelopParams, WorkspaceEntry } from '../../types/editor';
import { vrcpa } from '../../workspace/bridge';

interface CaptureDeps {
  workspace: string | null;
  photoStore: PhotoStore;
  addEntriesToGallery: (workspace: string, entries: WorkspaceEntry[]) => void;
  ensureHydrated: (id: string) => Promise<unknown>;
  openPhotoInDevelop: (id: string) => void;
  showToast: (msg: string) => void;
}

export function useLiveCamCapture({
  workspace, photoStore, addEntriesToGallery, ensureHydrated, openPhotoInDevelop, showToast,
}: CaptureDeps): (liveParams: DevelopParams) => void {
  const sequencer = useRef(createShotSequencer()).current;
  useEffect(() => () => { sequencer.begin(); }, [workspace, sequencer]);
  const workspaceRef = useRef({ root: workspace });
  if (workspaceRef.current.root !== workspace) workspaceRef.current = { root: workspace };

  return useCallback((liveParams: DevelopParams) => {
    const bridge = vrcpa?.livecam;
    if (!bridge) return;
    const session = workspaceRef.current;
    const track = getSettings().livecam.autoEdit;
    const sequence = track ? sequencer.begin() : 0;
    const inWorkspace = () => workspaceRef.current === session && getSettings().livecam.enabled;
    const nameOf = (entry: WorkspaceEntry) => entry.rel.split('/').at(-1) ?? entry.rel;

    void (async () => {
      const shot = await bridge.capture({ track });
      if (!inWorkspace()) return;
      if (!shot.ok) {
        showToast(t(`livecam.err.${shot.error ?? 'importFailed'}`));
        return;
      }
      showToast(t('livecam.toast.captured'));
      if (!track || !shot.shotId) return;
      if (!session.root) {
        showToast(t('livecam.err.noWorkspace'));
        return;
      }
      const timer = setTimeout(() => {
        if (inWorkspace() && sequencer.isLatest(sequence)) showToast(t('livecam.toast.importing'));
      }, 1500);
      try {
        const result = await bridge.awaitShot(shot.shotId);
        if (!inWorkspace()) return;
        if (!result.ok) {
          showToast(result.error === 'shotTimeout'
            ? t('livecam.toast.timeout')
            : t('livecam.toast.importFailed', { err: t(`livecam.err.${result.error}`) }));
          return;
        }
        const id = `${session.root}|${result.rel}`;
        if (!photoStore.find(id)) addEntriesToGallery(session.root, [result.entry]);
        await ensureHydrated(id);
        if (!inWorkspace() || !photoStore.find(id)) return;
        const stamp = newHistoryStamp(timeString());
        photoStore.update(id, (photo) => commitHistory({
          ...photo, params: mergeLiveGrade(photo.params, liveParams), pendingEdit: true,
        }, t('livecam.history.grade'), undefined, stamp));
        if (sequencer.isLatest(sequence)) {
          openPhotoInDevelop(id);
          showToast(t('livecam.toast.opened', { name: nameOf(result.entry) }));
        } else {
          showToast(t('livecam.toast.graded', { name: nameOf(result.entry) }));
        }
      } finally {
        clearTimeout(timer);
      }
    })().catch(() => {
      if (inWorkspace()) showToast(t('livecam.toast.importFailed', { err: t('livecam.err.importFailed') }));
    });
  }, [addEntriesToGallery, ensureHydrated, openPhotoInDevelop, photoStore, sequencer, showToast]);
}
