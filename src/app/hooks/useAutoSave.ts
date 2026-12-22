import { useEffect, useRef, useState, type RefObject } from 'react';
import type { toast } from '@heroui/react';
import { t, timeString } from '../../i18n';
import { getSettings, type AppSettings } from '../../settings/settings';
import type { PhotoStore } from '../../state/photoStore';
import type { PhotoItem, SnapshotItem } from '../../types/editor';
import { vrcpa } from '../../platform/bridge';
import { currentHistoryId, isPhotoDirty, savePhotoSidecar, SIDECAR_EXT } from '../../workspace/workspace';

interface AutoSaveOptions {
  photoStore: PhotoStore;
  currentPhotoId: string;
  workspace: string | null;
  settings: Pick<AppSettings, 'autoSaveEnabled' | 'autoSaveInterval'>;
  savePhotos: (ids: string[], quiet?: boolean) => Promise<number>;
}

interface AutoSave {
  lastAutoSave: string | null;
}

export function useAutoSave({ photoStore, currentPhotoId, workspace, settings, savePhotos }: AutoSaveOptions): AutoSave {
  const [lastAutoSave, setLastAutoSave] = useState<string | null>(null);

  useEffect(() => {
    setLastAutoSave(null);
  }, [workspace]);

  // 按设置的间隔，静默保存所有未保存的照片（拖动滑块中途不打断：只保存已提交的修改也没关系，下次会再保存）
  useEffect(() => {
    if (!vrcpa || !workspace || !settings.autoSaveEnabled) return;
    const id = window.setInterval(async () => {
      const ids = photoStore.get().filter(isPhotoDirty).map((p) => p.id);
      if (!ids.length) return;
      const n = await savePhotos(ids, true);
      if (n) setLastAutoSave(timeString());
    }, Math.max(5, settings.autoSaveInterval) * 1000);
    return () => window.clearInterval(id);
  }, [workspace, settings.autoSaveEnabled, settings.autoSaveInterval, savePhotos]);

  // 切换照片时保存刚离开的照片
  const prevPhotoIdRef = useRef<string>('');
  useEffect(() => {
    const prev = prevPhotoIdRef.current;
    prevPhotoIdRef.current = currentPhotoId;
    if (!vrcpa || !prev || prev === currentPhotoId || !getSettings().saveOnSwitch) return;
    const p = photoStore.find(prev);
    if (p && isPhotoDirty(p)) savePhotos([prev], true).then((n) => n && setLastAutoSave(timeString()));
  }, [currentPhotoId, savePhotos]);

  return { lastAutoSave };
}

/** 标签数组先比引用，再逐项比较，避免序列化分配。 */
function sameTags(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 快照只会整体替换（新建 / 删除都生成新数组，单个快照创建后不会原地修改），
 * 所以逐项比引用即可；引用不同时才退回到对该项做 JSON 比较，结果与整体 JSON 比较一致。
 */
function sameSnapshots(a: readonly SnapshotItem[], b: readonly SnapshotItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i] && JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  }
  return true;
}

interface SavePhotoEditsOptions {
  ids: string[];
  quiet: boolean;
  photoStore: PhotoStore;
  ensureHydrated: (id: string) => Promise<PhotoItem>;
  metadataEdits: RefObject<Map<string, Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel' | 'tags'>>>>;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
}

/** 保存照片修改到工作目录（<文件名>.vrcpa）。返回成功数量 */
export async function savePhotoEdits({
  ids, quiet, photoStore, ensureHydrated, metadataEdits, showToast,
}: SavePhotoEditsOptions): Promise<number> {
  if (!vrcpa) {
    if (!quiet) showToast(t('toast.webNoSave'));
    return 0;
  }
  const idSet = new Set(ids);
  const targets = photoStore.get().filter((p) => idSet.has(p.id) && p.relPath);
  let ok = 0;
  const saved: Record<string, { historyId: string | null; photo: PhotoItem }> = {};
  for (const p of targets) {
    let hydratedOk = p.sidecarState !== 'summary';
    try {
      const hydrated = await ensureHydrated(p.id);
      hydratedOk = true;
      if (!await savePhotoSidecar(hydrated, vrcpa)) continue;
      saved[p.id] = { historyId: currentHistoryId(hydrated), photo: hydrated };
      const latest = photoStore.find(p.id);
      if (latest && latest.rating === hydrated.rating && latest.flag === hydrated.flag && latest.colorLabel === hydrated.colorLabel &&
          sameTags(latest.tags, hydrated.tags)) metadataEdits.current.delete(p.id);
      ok++;
    } catch (err) {
      if (!hydratedOk) continue; // Hydration already reports this failure once.
      console.error('save failed', p.relPath, err);
      showToast(t('toast.saveFailed', { name: p.name, err: (err as Error).message }));
    }
  }
  if (ok) {
    photoStore.set((prev) =>
      prev.map((p) =>
        p.id in saved
          ? {
              ...p,
              sidecarState: 'full',
              savedHistoryId: saved[p.id].historyId,
              metaDirty: p.rating !== saved[p.id].photo.rating || p.flag !== saved[p.id].photo.flag || p.colorLabel !== saved[p.id].photo.colorLabel ||
                !sameTags(p.tags, saved[p.id].photo.tags) ||
                p.aiPrivacy !== saved[p.id].photo.aiPrivacy ||
                !sameSnapshots(p.snapshots, saved[p.id].photo.snapshots),
              // 保存时已经写入了未提交的参数；若期间又有新的修改则保持未保存状态
              pendingEdit: currentHistoryId(p) === saved[p.id].historyId && p.params === saved[p.id].photo.params ? false : p.pendingEdit,
            }
          : p
      )
    );
    if (!quiet) {
      const firstSavedName = Object.values(saved)[0]?.photo.name ?? targets[0].name;
      showToast(ok === 1 ? t('toast.savedOne', { name: `${firstSavedName}${SIDECAR_EXT}` }) : t('toast.savedMany', { count: ok }));
    }
  }
  return ok;
}
