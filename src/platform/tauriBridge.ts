/**
 * Tauri v2 host bridge implementing `VrcpaBridge` (`window.vrcpa`).
 * Keeps all `@tauri-apps/api` calls strictly isolated inside `src/platform/`
 * so the rest of `src/` remains host-agnostic and Electron stays 100% compatible.
 */
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen, type Event as TauriEvent, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AiKeyStatus,
  AiOrtRunRequest,
  AiOrtRunResult,
  AiProviderId,
  CachedWorkspaceEntries,
  DiskCacheCleanup,
  DiskCacheKind,
  DiskStorageUsage,
  ExportWriteRequest,
  ExportWriteResult,
  GalleryVisible,
  HardwareInfo,
  ImportPathsResult,
  LiveCamCapturedEvent,
  LiveCamExtensionManifest,
  LiveCamExtensionStatus,
  LiveCamHelperEvent,
  LiveCamHelperStatus,
  McpInfo,
  McpStatus,
  McpToolResult,
  MetaPatches,
  OptionalModelStatus,
  ShadowbanResponse,
  UpdateCheckResult,
  VrcImportState,
  VrcpaBridge,
  WorkspacePick,
  WorkspaceScanProgress,
  WorkspaceScanResult,
} from './bridge';
import type { LutAssetPayload } from '../lut/types';
import type { WorkspaceEntry } from '../types/editor';

export type DesktopPlatform = 'win32' | 'darwin' | 'linux';

export type InvokeFn = <T = unknown>(
  cmd: string,
  args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
) => Promise<T>;

export type ListenFn = <T = unknown>(
  event: string,
  handler: (event: TauriEvent<T>) => void,
) => Promise<UnlistenFn>;

export interface TauriBridgeDeps {
  invoke?: InvokeFn;
  listen?: ListenFn;
  platform?: DesktopPlatform;
  locationOrigin?: string;
  applyHostStyles?: boolean;
}

export function isTauriRuntime(win: unknown = typeof window !== 'undefined' ? window : undefined): boolean {
  return !!win && typeof win === 'object' && '__TAURI_INTERNALS__' in win;
}

export function detectDesktopPlatform(nav?: { userAgent?: string; platform?: string }): DesktopPlatform {
  const n = nav ?? (typeof navigator !== 'undefined' ? navigator : {});
  const text = `${n.platform ?? ''} ${n.userAgent ?? ''}`;
  if (/Win/i.test(text)) return 'win32';
  if (/Mac/i.test(text)) return 'darwin';
  return 'linux';
}

export function mediaOriginsForTauri(platform: DesktopPlatform, locationOrigin?: string) {
  const origin =
    locationOrigin ??
    (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : platform === 'win32'
        ? 'http://tauri.localhost'
        : 'tauri://localhost');
  if (platform === 'win32') {
    return {
      ws: 'http://vrcpa.localhost/ws',
      thumb: 'http://vrcpa.localhost/thumb',
      app: origin,
    };
  }
  return {
    ws: 'vrcpa://localhost/ws',
    thumb: 'vrcpa://localhost/thumb',
    app: origin,
  };
}

/**
 * Pack `[u32 LE header_len][JSON header][raw payload bytes]` for zero-JSON binary Tauri IPC.
 * Used by both `export_write` and `ai_ort_run`.
 */
export function packBinaryFrame(header: Record<string, unknown>, payload: Uint8Array): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + headerBytes.byteLength + payload.byteLength);
  new DataView(out.buffer).setUint32(0, headerBytes.byteLength, true);
  out.set(headerBytes, 4);
  out.set(payload, 4 + headerBytes.byteLength);
  return out;
}

/**
 * Unpack `[u32 LE header_len][JSON header][raw f32 LE bytes]` returned by Rust `ai_ort_run`.
 */
export function unpackOrtResponseFrame(raw: ArrayBuffer | Uint8Array): AiOrtRunResult {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.byteLength < 4) throw new Error('Truncated ai_ort_run binary response');
  const hdrLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  if (hdrLen === 0 || 4 + hdrLen > bytes.byteLength) {
    throw new Error('Invalid ai_ort_run binary header length');
  }
  const hdr = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + hdrLen))) as {
    dims?: number[];
    loadMs?: number;
    runMs?: number;
  };
  const payload = bytes.slice(4 + hdrLen);
  if (payload.byteLength % 4 !== 0) {
    throw new Error('Unaligned ai_ort_run float32 output payload');
  }
  return {
    data: new Float32Array(payload.buffer, payload.byteOffset, payload.byteLength / 4),
    dims: Array.isArray(hdr.dims) ? hdr.dims : [],
    ms: {
      load: typeof hdr.loadMs === 'number' && Number.isFinite(hdr.loadMs) ? hdr.loadMs : 0,
      run: typeof hdr.runMs === 'number' && Number.isFinite(hdr.runMs) ? hdr.runMs : 0,
    },
  };
}

/**
 * Wrap Tauri's async `listen(...)` into a synchronous unsubscribe function.
 * Safely cleans up even if the caller unsubscribes before `listen(...)` resolves.
 */
export function createEventSubscriber(listen: ListenFn) {
  return function subscribe<T>(eventName: string, cb: (payload: T) => void): () => void {
    let active = true;
    let unlisten: UnlistenFn | null = null;
    void listen<T>(eventName, (ev) => {
      if (active) cb(ev.payload);
    })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      active = false;
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
    };
  };
}

/** Apply host platform & native-titlebar safe-area CSS custom properties so CSS never depends on Chromium WCO env(). */
export function applyTauriHostLayoutVars(platform: DesktopPlatform) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.platform = platform;
  root.dataset.host = 'tauri';
  // Tauri currently uses native OS window chrome (`decorations: true`), so topbar caption insets are 0px
  // on both Windows (native Win11 Snap Layout) and macOS (native traffic lights in titlebar).
  root.style.setProperty('--host-caption-left', '0px');
  root.style.setProperty('--host-caption-w', '0px');
}

export function createTauriBridge(deps: TauriBridgeDeps = {}): VrcpaBridge {
  const invoke: InvokeFn = deps.invoke ?? ((cmd, args) => tauriInvoke(cmd, args as never));
  const listen: ListenFn = deps.listen ?? ((ev, handler) => tauriListen(ev, handler));
  const platform = deps.platform ?? detectDesktopPlatform();
  const subscribe = createEventSubscriber(listen);

  if (deps.applyHostStyles !== false) {
    applyTauriHostLayoutVars(platform);
  }

  return {
    isDesktop: true,
    platform,
    mediaOrigin: mediaOriginsForTauri(platform, deps.locationOrigin),

    // ---- Native drag-and-drop ----
    onFileDrop: (cb) => subscribe<string[]>('vrcpa:file-drop', cb),

    // ---- Native Rust ORT inference (DG-2 = B1) ----
    aiOrt: {
      run: async (req: AiOrtRunRequest): Promise<AiOrtRunResult> => {
        const tensorBytes = new Uint8Array(req.input.buffer, req.input.byteOffset, req.input.byteLength);
        const framed = packBinaryFrame(
          {
            model: req.model,
            dims: req.dims,
            preferGpu: req.preferGpu,
            threads: req.threads,
          },
          tensorBytes,
        );
        const reply = await invoke<ArrayBuffer>('ai_ort_run', framed);
        return unpackOrtResponseFrame(reply);
      },
      reset: async (slot) => {
        await invoke('ai_ort_reset', { slot: slot ?? null });
      },
    },

    // ---- Windows on-demand LiveCam Electron extension & helper control (DG-5) ----
    livecamExtension: {
      supported: platform === 'win32',
      status: () => invoke<LiveCamExtensionStatus>('ext_livecam_status'),
      check: () => invoke<LiveCamExtensionManifest | null>('ext_livecam_check'),
      install: () => invoke<LiveCamExtensionStatus>('ext_livecam_install'),
      remove: () => invoke<LiveCamExtensionStatus>('ext_livecam_remove'),
      helperStatus: () => invoke<LiveCamHelperStatus>('livecam_helper_status'),
      openHelper: () => invoke<LiveCamHelperStatus>('livecam_helper_open'),
      closeHelper: () => invoke<LiveCamHelperStatus>('livecam_helper_close'),
      focusHelper: () => invoke<boolean>('livecam_helper_focus'),
      onHelperStatus: (cb) => subscribe<LiveCamHelperStatus>('livecam:helperStatus', cb),
      onCaptured: (cb) => subscribe<LiveCamCapturedEvent>('livecam:captured', cb),
      onHelperEvent: (cb) => subscribe<LiveCamHelperEvent>('livecam:helperEvent', cb),
    },
    onSettingsUpdated: (cb) => subscribe<unknown>('settings:updated', cb),
    onLutsChanged: (cb) => subscribe<void>('luts:changed', () => cb()),

    // ---- Storage & caches ----
    storageUsage: () => invoke<DiskStorageUsage>('storage_usage'),
    clearStorageCaches: (targets: DiskCacheKind[], workspace: string | null) =>
      invoke<DiskCacheCleanup>('storage_clear', { targets, workspace }),

    // ---- VRChat auto-import ----
    vrcImport: {
      activate: (workspace) => invoke<VrcImportState>('vrc_import_activate', { workspace }),
      detect: (workspace) => invoke('vrc_import_detect', { workspace }),
      choose: (workspace) => invoke('vrc_import_choose', { workspace }),
      reveal: (workspace, token) => invoke('vrc_import_reveal', { workspace, token: token ?? null }),
      configure: (workspace, settings) =>
        invoke('vrc_import_configure', {
          workspace,
          settings: {
            token: settings.token ?? null,
            frequency: settings.frequency,
            enabled: settings.enabled,
          },
        }),
      sync: (workspace) => invoke('vrc_import_sync', { workspace }),
      onStatus: (cb) => subscribe<VrcImportState>('vrcImport:status', cb),
      onEntries: (cb) => subscribe<{ workspace: string; entries: WorkspaceEntry[] }>('vrcImport:entries', cb),
    },

    // ---- Optional AI models ----
    modelStatus: () => invoke<OptionalModelStatus[]>('models_status'),
    modelDownload: (id, revision, accepted) => invoke<void>('models_download', { id, revision, accepted }),
    modelRemove: (id) => invoke<void>('models_remove', { id }),
    modelLicense: (id) => invoke<void>('models_license', { id }),
    modelVerify: (id) => invoke<{ checked: number; failed: string[] }>('models_verify', { id: id ?? null }),

    // ---- LUT library ----
    lutList: () => invoke<Array<{ id: string; name: string; size: number; importedAt: number }>>('luts_list'),
    lutRead: (id) => invoke<(LutAssetPayload & { importedAt: number }) | null>('luts_read', { id }),
    lutSave: (req) => invoke<void>('luts_save', { id: req.id, payload: req.payload }),
    lutRemove: (id) => invoke<void>('luts_remove', { id }),

    // ---- System fonts / hardware / window / updates ----
    listFonts: () => invoke<string[]>('fonts_list'),
    hardwareInfo: () => invoke<HardwareInfo>('app_hardware_info'),
    checkUpdate: () => invoke<UpdateCheckResult>('app_check_update'),
    openXCompose: () => invoke<void>('app_open_x_compose'),
    setWindowTheme: (theme) => invoke<void>('win_set_theme', { theme }),

    // ---- Workspace, scanning, indexing, sidecars ----
    getState: () =>
      invoke<{ workspace: string | null; lastWorkspace: string | null; recent: string[] }>('ws_get_state'),
    chooseWorkspace: () => invoke<WorkspacePick | null>('ws_choose'),
    openWorkspace: (dir) => invoke<WorkspacePick | null>('ws_open', { dir }),
    commitWorkspace: (dir, confirmed) => invoke<string>('ws_commit', { dir, confirmed }),
    forgetWorkspace: (dir) => invoke<string[]>('ws_forget', { dir }),
    scan: () => invoke<WorkspaceEntry[]>('ws_scan'),
    scanStream: (requestId) => invoke<WorkspaceScanResult>('ws_scan_stream', { requestId }),
    cancelScan: (requestId) => invoke<void>('ws_cancel_scan', { requestId }),
    onCachedEntries: (cb) => subscribe<CachedWorkspaceEntries>('ws:cachedEntries', cb),
    onScanProgress: (cb) => subscribe<WorkspaceScanProgress>('ws:scanProgress', cb),
    onMetaPatches: (cb) => subscribe<MetaPatches>('meta:patches', cb),
    retryMeta: (rels) => {
      void invoke('meta_retry', { rels }).catch(() => {});
    },
    setVisible: (range: GalleryVisible) => {
      void invoke('gallery_visible', { range }).catch(() => {});
    },
    importDialog: () => invoke<ImportPathsResult>('ws_import_dialog'),
    importPaths: (paths) => invoke<ImportPathsResult>('ws_import_paths', { paths }),
    saveSidecar: (rel, text) => invoke<string>('ws_save_sidecar', { rel, text }),
    readSidecar: (rel) => invoke<unknown | null>('ws_read_sidecar', { rel }),
    reveal: (rel) => invoke<void>('ws_reveal', { rel: rel ?? null }),
    deletePhoto: (relPath) => invoke<{ ok: boolean; error?: string }>('ws_delete_photo', { rel: relPath }),

    // ---- Close confirmation guard ----
    askUnsaved: (count) => invoke<'save' | 'discard' | 'cancel'>('ui_unsaved', { count }),
    confirmClose: () => invoke<void>('app_confirm_close'),
    cancelClose: () => invoke<void>('app_cancel_close'),
    onRequestClose: (cb) => subscribe<void>('app:requestClose', () => cb()),

    // ---- Settings & secrets ----
    getSettings: () => invoke<unknown>('settings_get'),
    setSettings: (settings) => invoke<void>('settings_set', { settings }),
    aiKeyStatus: () => invoke<AiKeyStatus>('ai_key_status'),
    aiSetKey: (provider: AiProviderId, key: string | null) => invoke<boolean>('ai_set_key', { provider, key }),
    shadowbanCheck: (image, lang) => invoke<ShadowbanResponse>('ai_shadowban', { image, lang }),

    // ---- Export & clipboard (raw binary payloads) ----
    chooseDirectory: (defaultPath) => invoke<string | null>('dialog_choose_dir', { defaultPath: defaultPath ?? null }),
    writeExport: (req: ExportWriteRequest) => {
      const payload = new Uint8Array(req.data);
      const framed = packBinaryFrame(
        {
          name: req.name,
          location: req.location,
          customDir: req.customDir,
          useSubfolder: req.useSubfolder,
          subfolder: req.subfolder,
          conflict: req.conflict,
          reveal: req.reveal,
        },
        payload,
      );
      return invoke<ExportWriteResult>('export_write', framed);
    },
    copyImage: (data: ArrayBuffer) => invoke<boolean>('clipboard_write_image', new Uint8Array(data)),

    // ---- MCP server & tool execution ----
    mcpInfo: () => invoke<McpInfo>('mcp_info'),
    mcpRegenToken: () => invoke<string>('mcp_regen_token'),
    onMcpCall: (handler: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>) =>
      subscribe<{ id: number; name: string; args?: Record<string, unknown> }>('mcp:call', (msg) => {
        void Promise.resolve()
          .then(() => handler(msg.name, msg.args ?? {}))
          .then(
            (result) => invoke('mcp_reply', { id: msg.id, result, error: null }),
            (err) =>
              invoke('mcp_reply', {
                id: msg.id,
                result: null,
                error: err instanceof Error ? err.message : String(err),
              }),
          )
          .catch(() => {});
      }),
    onMcpStatus: (cb) => subscribe<McpStatus>('mcp:status', cb),

    // Native OS file drops arrive via `vrcpa:file-drop` (`onFileDrop`); DOM `File` objects carry no host path in WebView.
    pathForFile: () => null,
  };
}

/** Instantiate and mount the Tauri bridge onto `window.vrcpa` (idempotent). */
export function installTauriBridge(deps?: TauriBridgeDeps): VrcpaBridge {
  const win = typeof window !== 'undefined' ? (window as unknown as { vrcpa?: VrcpaBridge }) : null;
  if (win?.vrcpa) return win.vrcpa;
  const bridge = createTauriBridge(deps);
  if (win) win.vrcpa = bridge;
  return bridge;
}
