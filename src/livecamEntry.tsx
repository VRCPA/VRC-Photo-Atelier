/**
 * Standalone slim entrypoint for the on-demand Windows Electron LiveCam Helper window.
 * Built via `vite.livecam.config.ts` into `dist-livecam/` — excludes MediaPipe/ONNX WASM,
 * bundled AI models, comic/border/personal-card views, and full CJK variable fonts.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import ReactDOM from 'react-dom/client';
import { Toast, toast } from '@heroui/react';
import { BUILTIN_PRESETS, cloneParams, createDefaultParams } from './constants/defaults';
import { LOCALE_TAG, hasKey, t, useT } from './i18n';
import { createShotSequencer } from './livecam/capture';
import { setLastShotSize } from './livecam/lastShot';
import { useLiveCamStatus } from './livecam/session';
import type { LiveShotResult } from './livecam/types';
import { deleteLut, importLutFiles, listLuts, reloadLuts, type LutImportSummary } from './lut/lutStore';
import { createLiveCamTools } from './mcp/livecamAgent';
import { applyGlobalPatch } from './mcp/patchParams';
import { refreshModels } from './ai/optionalModels';
import { vrcpa } from './platform/bridge';
import { applyExternalSettings, getSettings, loadSettings, useSettings } from './settings/settings';
import type { DevelopParams, LutRef, PresetItem, WorkspaceEntry } from './types/editor';
import { LiveCamView } from './components/livecam/LiveCamView';
import './styles/livecam-entry.css';

const desktopPlatform = (window as any).vrcpa?.platform;
if (typeof desktopPlatform === 'string') {
  document.documentElement.dataset.platform = desktopPlatform;
}

const CUSTOM_PRESETS_STORAGE_KEY = 'vrcpa.customPresets.v1';

function loadSavedCustomPresets(): PresetItem[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PresetItem =>
        !!item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        item.category === 'custom' &&
        typeof item.params === 'object',
    );
  } catch {
    return [];
  }
}

function persistCustomPresets(items: PresetItem[]) {
  try {
    const custom = items.filter((p) => p.category === 'custom');
    window.localStorage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(custom));
  } catch {
    /* ignore quota errors */
  }
}

function lutPreset(ref: LutRef): PresetItem {
  return { id: ref.id, name: ref.name, category: 'lut', categoryLabel: 'LUT', description: '', params: { lut: ref } };
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribeDark = (cb: () => void) => {
  darkQuery.addEventListener('change', cb);
  return () => darkQuery.removeEventListener('change', cb);
};

function useDocumentTheme() {
  const s = useSettings();
  const systemDark = useSyncExternalStore(subscribeDark, () => darkQuery.matches);
  const theme = s.theme === 'system' ? (systemDark ? 'dark' : 'light') : s.theme;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('light', theme === 'light');
    root.style.colorScheme = theme;
    vrcpa?.setWindowTheme?.(s.theme);
  }, [theme, s.theme]);
  useEffect(() => {
    document.documentElement.lang = LOCALE_TAG[s.language ?? 'en'];
  }, [s.language]);
}

const LiveCamHelperApp: React.FC = () => {
  useDocumentTheme();
  useT();
  const status = useLiveCamStatus();
  const [workspace, setWorkspace] = useState<string | null>(null);
  const workspaceRef = useRef<string | null>(null);
  workspaceRef.current = workspace;

  const [regularPresets, setRegularPresets] = useState<PresetItem[]>(() => [
    ...loadSavedCustomPresets(),
    ...BUILTIN_PRESETS,
  ]);
  const [lutPresets, setLutPresets] = useState<PresetItem[]>([]);
  const presets = useMemo(() => [...lutPresets, ...regularPresets], [lutPresets, regularPresets]);

  const lastToast = useRef<string | null>(null);
  const showToast = useCallback((msg: string) => {
    if (lastToast.current) toast.close(lastToast.current);
    lastToast.current = toast(msg, { timeout: 2800 });
  }, []);

  const refreshLutPresets = useCallback(async (forceReload = false) => {
    try {
      const refs = forceReload ? await reloadLuts() : await listLuts();
      setLutPresets(refs.map(lutPreset));
    } catch (err) {
      console.warn('[livecam-helper] Failed to load LUTs', err);
    }
  }, []);

  // Load initial workspace, LUTs, and optional model status from Tauri bridge
  useEffect(() => {
    void vrcpa?.livecamHelper?.getWorkspace().then((ws) => setWorkspace(ws)).catch(() => {});
    void refreshLutPresets(false);
    void refreshModels().catch(() => {});
  }, [refreshLutPresets]);

  // Subscribe to live state pushes from Tauri main window
  useEffect(() => {
    const helper = vrcpa?.livecamHelper;
    if (!helper) return;
    return helper.onSync((payload) => {
      if (payload.settings !== undefined) {
        applyExternalSettings(payload.settings);
      }
      if (payload.workspace !== undefined) {
        setWorkspace(payload.workspace);
      }
      if (payload.luts !== undefined) {
        void refreshLutPresets(true);
      }
      if (payload.models !== undefined) {
        void refreshModels().catch(() => {});
      }
    });
  }, [refreshLutPresets]);

  // Report live camera/VCam running state back to helper main -> Tauri heartbeat
  useEffect(() => {
    vrcpa?.livecamHelper?.reportStatus({
      cameraOn: status.camera === 'on' || status.camera === 'opening',
      vcamRunning: status.vcam.state === 'running' || status.vcam.state === 'starting',
    });
  }, [status.camera, status.vcam.state]);

  // Register MCP `livecam_*` tools directly inside this helper window
  useEffect(() => {
    if (!vrcpa?.onMcpCall) return;
    const tools = createLiveCamTools({
      setModuleMode: () => {},
      applyPatch: applyGlobalPatch,
    });
    return vrcpa.onMcpCall(async (name, args) => {
      const fn = tools[name];
      if (!fn) throw new Error(`Unknown Live Cam tool: ${name}`);
      return fn(args);
    });
  }, []);

  // Post-capture shutter handoff: trigger OSC shutter -> track album -> import & notify Tauri main window
  const sequencer = useRef(createShotSequencer()).current;
  useEffect(() => () => { sequencer.begin(); }, [workspace, sequencer]);

  const onHelperShutter = useCallback(
    async (liveParams: DevelopParams): Promise<LiveShotResult | undefined> => {
      const bridge = vrcpa?.livecam;
      const helper = vrcpa?.livecamHelper;
      if (!bridge) return undefined;
      const rootAtStart = workspaceRef.current;
      const track = getSettings().livecam.autoEdit;
      const stillValid = () => workspaceRef.current === rootAtStart;
      const nameOf = (entry: WorkspaceEntry) => entry.rel.split('/').at(-1) ?? entry.rel;
      const reportFailure = () => {
        if (stillValid()) showToast(t('livecam.toast.importFailed', { err: t('livecam.err.importFailed') }));
      };

      try {
        const shot = await bridge.capture({ track });
        if (!stillValid()) return shot;
        if (!shot.ok) {
          if (shot.error !== 'captureCooldown') {
            showToast(
              t(
                hasKey(`livecam.err.${shot.error}`)
                  ? (`livecam.err.${shot.error}` as Parameters<typeof t>[0])
                  : 'livecam.err.importFailed',
              ),
            );
          }
          return shot;
        }
        showToast(t('livecam.toast.captured'));
        const { shotId } = shot;
        if (!track || !shotId) return shot;
        if (!rootAtStart) {
          showToast(t('livecam.err.noWorkspace'));
          return shot;
        }

        const seq = sequencer.begin();
        void (async () => {
          const timer = setTimeout(() => {
            if (stillValid() && sequencer.isLatest(seq)) showToast(t('livecam.toast.importing'));
          }, 1500);
          try {
            const result = await bridge.awaitShot(shotId);
            if (!stillValid()) return;
            if (!result.ok) {
              showToast(
                result.error === 'shotTimeout'
                  ? t('livecam.toast.timeout')
                  : t('livecam.toast.importFailed', {
                      err: t(
                        hasKey(`livecam.err.${result.error}`)
                          ? (`livecam.err.${result.error}` as Parameters<typeof t>[0])
                          : 'livecam.err.importFailed',
                      ),
                    }),
              );
              return;
            }
            setLastShotSize(result.size);
            const autoEdit = sequencer.isLatest(seq) && getSettings().livecam.autoEdit;
            await helper?.commitShot({
              rel: result.rel,
              entry: result.entry,
              size: result.size ?? null,
              liveParams: liveParams as unknown as Record<string, unknown>,
              guide: getSettings().livecam.guide as unknown as Record<string, unknown>,
              autoEdit,
            });
            showToast(
              autoEdit
                ? t('livecam.toast.opened', { name: nameOf(result.entry) })
                : t('livecam.toast.graded', { name: nameOf(result.entry) }),
            );
          } finally {
            clearTimeout(timer);
          }
        })().catch(reportFailure);
        return shot;
      } catch {
        reportFailure();
        return undefined;
      }
    },
    [sequencer, showToast],
  );

  const handleSaveCustomPreset = useCallback(
    (name: string, fromParams?: DevelopParams) => {
      if (!fromParams) return;
      const p = cloneParams(fromParams);
      const custom: PresetItem = {
        id: `custom-${Date.now()}`,
        name,
        category: 'custom',
        categoryLabel: t('preset.user'),
        badge: 'USER',
        description: t('preset.userDesc'),
        params: { ...p, masks: [], overlays: [], crop: createDefaultParams().crop },
      };
      setRegularPresets((prev) => {
        const next = [custom, ...prev];
        persistCustomPresets(next);
        return next;
      });
      showToast(t('toast.presetSaved', { name }));
    },
    [showToast],
  );

  const handleImportLutFiles = useCallback(
    async (files: File[]): Promise<LutImportSummary> => {
      const result = await importLutFiles(files);
      await refreshLutPresets(true);
      const { imported, duplicates, failed } = result;
      const count = imported.length + duplicates.length;
      if (files.length === 1 && failed.length === 1) {
        const { code, line, expected, got } = failed[0];
        showToast(t(`lut.err.${code}`, { line: line ?? '', expected: expected ?? '', got: got ?? '' }));
      } else if (files.length === 1 && imported.length === 1) {
        showToast(t('toast.lutImported', { name: imported[0].name }));
      } else if (files.length === 1 && duplicates.length === 1) {
        showToast(t('toast.lutDuplicate', { name: duplicates[0].name }));
      } else if (files.length) {
        showToast(t('toast.lutImportSummary', { ok: count, fail: failed.length }));
      }
      return result;
    },
    [refreshLutPresets, showToast],
  );

  const handleDeleteLutPreset = useCallback(
    (id: string) => {
      const ref = lutPresets.find((preset) => preset.id === id);
      if (!ref) return;
      void deleteLut(id)
        .then(async () => {
          await refreshLutPresets(true);
          showToast(t('toast.lutDeleted', { name: ref.name }));
        })
        .catch((error) => showToast(t('toast.deleteFailed', { err: (error as Error).message })));
    },
    [lutPresets, refreshLutPresets, showToast],
  );

  // Expose minimal diagnostics handle for automated integration tests
  useEffect(() => {
    (window as any).__vrcpaLiveCamHelper = {
      getWorkspace: () => workspaceRef.current,
      getSettings,
    };
  }, []);

  return (
    <div className="livecam-helper-shell">
      <div className="livecam-helper-titlebar">
        <span>VRC Photo Atelier · VirtualLens2 Live Cam</span>
      </div>
      <div className="livecam-helper-body">
        <LiveCamView
          pageActive={true}
          presets={presets}
          missingLut={null}
          onSaveCustomPreset={handleSaveCustomPreset}
          onImportLutFiles={handleImportLutFiles}
          onDeleteLutPreset={handleDeleteLutPreset}
          showToast={showToast}
          openManual={(topicId) => vrcpa?.livecamHelper?.openMainManual(topicId)}
          openSettings={(tab) => vrcpa?.livecamHelper?.openMainSettings(tab)}
          onShutter={onHelperShutter}
        />
      </div>
      <Toast.Provider placement="bottom" maxVisibleToasts={3} className="vrcpa-toasts" />
    </div>
  );
};

loadSettings().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <LiveCamHelperApp />
    </React.StrictMode>,
  );
});
