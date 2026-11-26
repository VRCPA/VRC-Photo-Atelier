import { useCallback, useEffect, useRef } from 'react';
import { commitHistory, newHistoryStamp } from '../../develop/history';
import { t, timeString, hasKey } from '../../i18n';
import { createShotSequencer, cropToAspect, mergeLiveGrade } from '../../livecam/capture';
import { setLastShotSize } from '../../livecam/lastShot';
import type { LiveShotResult } from '../../livecam/types';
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
}: CaptureDeps): (liveParams: DevelopParams) => Promise<LiveShotResult | undefined> {
  const sequencer = useRef(createShotSequencer()).current;
  useEffect(() => () => { sequencer.begin(); }, [workspace, sequencer]);
  const workspaceRef = useRef({ root: workspace });
  if (workspaceRef.current.root !== workspace) workspaceRef.current = { root: workspace };

  return useCallback(async (liveParams: DevelopParams) => {
    const bridge = vrcpa?.livecam;
    if (!bridge) return;
    const session = workspaceRef.current;
    const track = getSettings().livecam.autoEdit;
    const inWorkspace = () => workspaceRef.current === session && getSettings().livecam.enabled;
    const nameOf = (entry: WorkspaceEntry) => entry.rel.split('/').at(-1) ?? entry.rel;
    const reportFailure = () => {
      if (inWorkspace()) showToast(t('livecam.toast.importFailed', { err: t('livecam.err.importFailed') }));
    };

    try {
      const shot = await bridge.capture({ track });
      if (!inWorkspace()) return shot;
      if (!shot.ok) {
        if (shot.error !== 'captureCooldown') showToast(t(hasKey(`livecam.err.${shot.error}`) ? `livecam.err.${shot.error}` as Parameters<typeof t>[0] : 'livecam.err.importFailed'));
        return shot;
      }
      showToast(t('livecam.toast.captured'));
      const { shotId } = shot;
      if (!track || !shotId) return shot;
      const root = session.root;
      if (!root) {
        showToast(t('livecam.err.noWorkspace'));
        return shot;
      }
      const sequence = sequencer.begin();
      void (async () => {
        const timer = setTimeout(() => {
          if (inWorkspace() && sequencer.isLatest(sequence)) showToast(t('livecam.toast.importing'));
        }, 1500);
        try {
          const result = await bridge.awaitShot(shotId);
          if (!inWorkspace()) return;
          if (!result.ok) {
            showToast(result.error === 'shotTimeout'
              ? t('livecam.toast.timeout')
              : t('livecam.toast.importFailed', { err: t(hasKey(`livecam.err.${result.error}`) ? `livecam.err.${result.error}` as Parameters<typeof t>[0] : 'livecam.err.importFailed') }));
            return;
          }
          setLastShotSize(result.size);
          const id = `${root}|${result.rel}`;
          if (!photoStore.find(id)) addEntriesToGallery(root, [result.entry]);
          await ensureHydrated(id);
          if (!inWorkspace() || !photoStore.find(id)) return;
          const stamp = newHistoryStamp(timeString());
          const guide = getSettings().livecam.guide;
          photoStore.update(id, (photo) => {
            let params = mergeLiveGrade(photo.params, liveParams);
            const w = result.size?.width ?? photo.width;
            const h = result.size?.height ?? photo.height;
            if (guide.cropOnEdit && guide.aspect !== 'original') params = cropToAspect(params, w, h, guide.aspect);
            return commitHistory({ ...photo, params, pendingEdit: true }, t('livecam.history.grade'), undefined, stamp);
          });
          if (sequencer.isLatest(sequence)) {
            openPhotoInDevelop(id);
            showToast(t('livecam.toast.opened', { name: nameOf(result.entry) }));
          } else {
            showToast(t('livecam.toast.graded', { name: nameOf(result.entry) }));
          }
        } finally {
          clearTimeout(timer);
        }
      })().catch(reportFailure);
      return shot;
    } catch {
      reportFailure();
    }
  }, [addEntriesToGallery, ensureHydrated, openPhotoInDevelop, photoStore, sequencer, showToast]);
}
