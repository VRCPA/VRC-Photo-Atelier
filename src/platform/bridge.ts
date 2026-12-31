import type { DevelopParams, PhotoMetaPatch, WorkspaceEntry } from '../types/editor';
import type { LutAssetPayload } from '../lut/types';
import type {
  LiveAwaitResult,
  LiveCamDebugState,
  LiveCamResult,
  LiveCamStatus,
  LiveVcamStatus,
  LiveLens,
  LivePose,
  LiveShotResult,
  Vl2SettingName,
} from '../livecam/types';
import { installTauriBridge, isTauriRuntime } from './tauriBridge';

export interface ImportPathsResult {
  entries: WorkspaceEntry[];
  added: number;
  duplicate: number;
  failed: number;
}

export interface GalleryVisible {
  generation: number;
  visible: string[];
  prefetch: string[];
}

export interface MetaPatches {
  scanId: string;
  patches: PhotoMetaPatch[];
  progress: { done: number; total: number; errors: number };
}
export interface MetaProgress { done: number; total: number; errors: number }
export interface CachedWorkspaceEntries {
  requestId: string;
  /** Packed in the worker to avoid cloning 10000 objects across both bridges. */
  patchesJson?: string;
  entries?: (WorkspaceEntry & { meta: PhotoMetaPatch })[];
}

export interface WorkspaceScanResult {
  loaded: number;
  discovered: number;
  skipped: number;
  limited: boolean;
  discoveryDone: boolean;
  cancelled: boolean;
}
export interface WorkspaceScanProgress extends Omit<WorkspaceScanResult, 'cancelled'> {
  requestId: string;
  entries: WorkspaceEntry[];
}
export interface WorkspaceLoadState {
  status: 'loading' | 'stopped' | 'error' | 'done';
  loaded: number;
  skipped: number;
  limited: boolean;
  error?: string;
}

export interface ExportWriteRequest {
  /** 文件名（不含目录） */
  name: string;
  data: ArrayBuffer;
  location: 'workspace' | 'custom' | 'ask';
  customDir: string;
  useSubfolder: boolean;
  subfolder: string;
  conflict: 'rename' | 'overwrite' | 'skip' | 'ask';
  reveal: boolean;
}

export type OptionalModelSlot = 'subject' | 'scene' | 'faceparse' | 'aicheck';
export type OptionalModelTier = 'standard' | 'lite' | 'hq' | 'enhanced';
export interface OptionalModelStatus {
  slot: OptionalModelSlot; tier: OptionalModelTier; licenseLabel: string; preferGpu: boolean;
  id: string; name: string; revision: string; source: string; licenseUrl: string;
  size: number; installed: boolean; downloading: boolean; downloaded: number; error: string | null;
}

export interface HardwareGpuInfo {
  name: string;
  vendorId?: number;
  deviceId?: number;
  active?: boolean;
}

export interface HardwareInfo {
  gpus: HardwareGpuInfo[];
  cpuModel: string;
  cpuCores: number;
  totalMemoryMB: number;
  platform: string;
  arch: string;
}

export type ExportWriteResult =
  | { status: 'written'; path: string; name: string }
  | { status: 'skipped'; name: string }
  | { status: 'canceled' };

export interface StorageAmount { count: number; bytes: number }
export type DiskCacheKind = 'thumbnails' | 'metadata';
export interface DiskStorageUsage {
  workspace: string | null;
  thumbnails: { canClear: boolean; current: StorageAmount; outside: StorageAmount; unknown: StorageAmount } | null;
  metadata: StorageAmount | null;
  metadataBusy: boolean;
}
export interface DiskCacheCleanup {
  workspaceChanged: boolean;
  results: Array<{ target: DiskCacheKind; status: 'busy' | 'failed' }
    | ({ target: DiskCacheKind; status: 'done'; failed: number } & StorageAmount)>;
}

/** 工作目录探测结果：VRChat 照片目录需要用户确认后才能打开 */
export interface WorkspacePick {
  /** 目录绝对路径 */
  dir: string;
  /** 命中的 VRChat 照片目录；不是 VRChat 目录时为 null */
  vrcDir: string | null;
  /** 之前已经确认过这个 VRChat 目录（最近目录 / 启动时自动打开不重复提醒） */
  acknowledged: boolean;
}

export type VrcImportFrequency = 'manual' | 'startup' | '1' | '5' | '10';
export type VrcImportError = 'workspaceUnavailable' | 'sourceUnavailable' | 'sourceChanged' | 'overlap' | 'targetUnavailable' | 'unsupportedTarget' | 'invalidSettings' | 'io';
export interface VrcImportCandidate {
  token: string;
  path: string;
  detected: boolean;
}
export interface VrcImportCounts {
  added: number;
  skipped: number;
  deferred: number;
  failed: number;
  error: VrcImportError | null;
}
export interface VrcImportState {
  workspace: string | null;
  source: string | null;
  enabled: boolean;
  frequency: VrcImportFrequency;
  progress: VrcImportCounts | null;
  last: (VrcImportCounts & { at: number }) | null;
}
type VrcImportReply = { error?: VrcImportError };
interface VrcImportBridge {
  activate(workspace: string): Promise<VrcImportState>;
  detect(workspace: string): Promise<VrcImportReply & { candidate?: VrcImportCandidate; path?: string }>;
  choose(workspace: string): Promise<VrcImportReply & { candidate?: VrcImportCandidate; path?: string }>;
  reveal(workspace: string, token?: string): Promise<VrcImportReply>;
  configure(workspace: string, settings: { token?: string; frequency: VrcImportFrequency; enabled: boolean }): Promise<VrcImportReply>;
  sync(workspace: string): Promise<VrcImportReply>;
  onStatus(cb: (state: VrcImportState) => void): () => void;
  onEntries(cb: (batch: { workspace: string; entries: WorkspaceEntry[] }) => void): () => void;
}

/** 桌面版预加载脚本暴露的 API（网页版为 null） */
export interface McpStatus {
  running: boolean;
  port: number;
  /** port_in_use 或其他错误信息 */
  error: string | null;
}
export interface McpInfo extends McpStatus {
  termsVersion: number;
  defaultPort: number;
  token: string | null;
  exePath: string;
  bridgePath: string;
}
export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };
export interface McpToolResult {
  content: McpContent[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export type AiProviderId = 'anthropic' | 'openai' | 'gemini' | 'compat';
export interface AiKeyStatus {
  keys: Record<AiProviderId, boolean>;
  /** 系统是否支持加密保存（Windows 一般为 true） */
  encrypted: boolean;
  defaults: Record<AiProviderId, string>;
  compatUrl: string;
  /** 检测到旧版 Electron safeStorage 密文（无法跨宿主解密）的服务商，需提示用户重新填写 */
  legacyKeysNeedReentry?: AiProviderId[];
}
export interface ShadowbanResult {
  /** 0–100 */
  probability: number;
  reason: string;
  model: string;
  provider: AiProviderId;
  at: string;
}
export type ShadowbanResponse =
  | { ok: true; result: ShadowbanResult }
  | { ok: false; error: string; message?: string };

export type UpdateCheckResult =
  | { status: 'private-repo'; currentVersion: string; releasesUrl: string }
  | { status: 'no-release'; currentVersion: string; releasesUrl: string }
  | { status: 'rate-limited'; currentVersion: string; releasesUrl: string }
  | { status: 'up-to-date'; currentVersion: string; latestVersion: string; releaseUrl: string; publishedAt: string | null }
  | {
      status: 'update-available';
      currentVersion: string;
      latestVersion: string;
      releaseUrl: string;
      publishedAt: string | null;
      releaseName: string;
    }
  | { status: 'error'; currentVersion: string; releasesUrl: string; message: string };

export interface LiveCamBridge {
  vcamStart(opts: { width: number; height: number; fps: number }): Promise<LiveCamResult>;
  vcamStop(): Promise<void>;
  vcamInstallDriver(): Promise<LiveCamResult>;
  vcamUninstallDriver(): Promise<LiveCamResult>;
  vcamRefreshDriver(): Promise<LiveVcamStatus>;
  getStatus(): Promise<LiveCamStatus>;
  getDebug(): Promise<LiveCamDebugState>;
  setDebugRecording(on: boolean): Promise<LiveCamDebugState>;
  setDebugReadback(on: boolean): Promise<LiveCamDebugState>;
  revealDebugLog(): Promise<boolean>;
  /** 页面可见或会话进行中时为 true；为 false 且无会话时主进程停止轮询 */
  setActive(active: boolean): Promise<void>;
  setPrintMode(on: boolean): Promise<LiveCamResult>;
  setCamera(on: boolean, opts?: { printMode?: boolean }): Promise<LiveCamResult>;
  setTakeover(on: boolean): Promise<LiveCamResult>;
  setWorldLock(on: boolean): Promise<LiveCamResult>;
  setMarkerVisible(on: boolean): Promise<LiveCamResult>;
  /** 结束会话并复原（关闭 VirtualLens2 模式时调用） */
  endSession(): Promise<void>;
  sendPose(pose: LivePose): void;            // fire-and-forget
  sendLens(patch: Partial<LiveLens>): void;  // fire-and-forget
  /** 修改一项 VL2 设置（对焦、遮罩、输出、疑难修正）；结束会话时复原 */
  setVl2(name: Vl2SettingName, value: boolean | number): Promise<LiveCamResult>;
  /** 模拟触屏：x 从左到右、y 从下到上，-1..1 */
  touchFocus(x: number, y: number): Promise<LiveCamResult>;
  onStatus(cb: (s: LiveCamStatus) => void): () => void;
  previewStart(): Promise<LiveCamResult>;
  previewStop(): Promise<void>;
  /** 仅允许 src/livecam/frameSource.ts 调用：通知主进程帧已释放（背压） */
  frameAck(seq: number): void;
  capture(opts: { track: boolean }): Promise<LiveShotResult>;
  awaitShot(shotId: string): Promise<LiveAwaitResult>;
}

export interface AiOrtRunRequest {
  model: string;
  input: Float32Array;
  dims: number[];
  preferGpu: boolean;
  threads: boolean;
}

export interface AiOrtRunResult {
  data: Float32Array;
  dims: number[];
  ms: { load: number; run: number };
}

export interface AiOrtBridge {
  run(req: AiOrtRunRequest): Promise<AiOrtRunResult>;
  reset(slot?: 'gpu' | 'cpu' | 'all'): Promise<void>;
}

export interface LiveCamHelperSyncPayload {
  workspace?: string | null;
  settings?: unknown;
  luts?: Array<{ id: string; name: string; size: number; importedAt: number }>;
  models?: OptionalModelStatus[];
}

export interface LiveCamHelperBridge {
  getWorkspace: () => Promise<string | null>;
  commitShot: (payload: {
    rel?: string;
    entry?: WorkspaceEntry;
    filePath?: string;
    size?: { width: number; height: number } | null;
    liveParams: Record<string, unknown>;
    guide?: Record<string, unknown>;
    autoEdit: boolean;
  }) => Promise<{ ok: boolean; rel?: string; entry?: WorkspaceEntry; error?: string }>;
  reportStatus: (status: { cameraOn: boolean; vcamRunning: boolean }) => void;
  openMainSettings: (tab?: string) => void;
  openMainManual: (topicId?: string) => void;
  onSync: (cb: (payload: LiveCamHelperSyncPayload) => void) => () => void;
}

export interface LiveCamExtensionManifest {
  protocolVersion: number;
  version: string;
  minAppVersion: string;
  assetName: string;
  downloadUrl: string;
  size: number;
  sha256: string;
  releaseUrl?: string | null;
}

export interface LiveCamExtensionStatus {
  supported: boolean;
  protocolVersion: number;
  installed: boolean;
  version: string | null;
  installDir: string;
  downloading: boolean;
  downloaded: number;
  totalBytes: number;
  error: string | null;
  latest: LiveCamExtensionManifest | null;
}

export interface LiveCamHelperStatus {
  supported: boolean;
  protocolVersion: number;
  installed: boolean;
  running: boolean;
  connected: boolean;
  pid: number | null;
  bridgePort: number;
  helperPort: number | null;
  cameraOn: boolean;
  vcamRunning: boolean;
  error: string | null;
}

export interface LiveCamCapturedEvent {
  workspace?: string | null;
  rel?: string | null;
  entry?: WorkspaceEntry | null;
  size?: { width: number; height: number } | null;
  liveParams?: Partial<DevelopParams> | null;
  guide?: { aspect?: string; cropOnEdit?: boolean } | null;
  autoEdit?: boolean;
}

export interface LiveCamHelperEvent {
  type: 'openSettings' | 'openManual' | 'status';
  tab?: string;
  topicId?: string;
}

export interface LiveCamExtensionBridge {
  supported: boolean;
  status(): Promise<LiveCamExtensionStatus>;
  check(): Promise<LiveCamExtensionManifest | null>;
  install(): Promise<LiveCamExtensionStatus>;
  remove(): Promise<LiveCamExtensionStatus>;
  helperStatus(): Promise<LiveCamHelperStatus>;
  openHelper(): Promise<LiveCamHelperStatus>;
  closeHelper(): Promise<LiveCamHelperStatus>;
  focusHelper(): Promise<boolean>;
  onHelperStatus(cb: (status: LiveCamHelperStatus) => void): () => void;
  onCaptured(cb: (event: LiveCamCapturedEvent) => void): () => void;
  onHelperEvent(cb: (event: LiveCamHelperEvent) => void): () => void;
}

export interface VrcpaBridge {
  vrcImport?: VrcImportBridge;
  livecam?: LiveCamBridge;
  livecamHelper?: LiveCamHelperBridge;
  livecamExtension?: LiveCamExtensionBridge;
  onSettingsUpdated?: (cb: (settings: unknown) => void) => () => void;
  onLutsChanged?: (cb: () => void) => () => void;
  mediaOrigin?: { ws: string; thumb: string; app?: string };
  onFileDrop?: (cb: (paths: string[]) => void) => () => void;
  aiOrt?: AiOrtBridge;
  lutList?: () => Promise<Array<{ id: string; name: string; size: number; importedAt: number }>>;
  lutRead?: (id: string) => Promise<(LutAssetPayload & { importedAt: number }) | null>;
  lutSave?: (req: { id: string; payload: LutAssetPayload }) => Promise<void>;
  lutRemove?: (id: string) => Promise<void>;
  modelStatus?: () => Promise<OptionalModelStatus[]>;
  modelDownload?: (id: string, revision: string, accepted: boolean) => Promise<void>;
  modelRemove?: (id: string) => Promise<void>;
  modelLicense?: (id: string) => Promise<void>;
  modelVerify?: (id?: string) => Promise<{ checked: number; failed: string[] }>;
  isDesktop: true;
  platform?: string;
  storageUsage?: () => Promise<DiskStorageUsage>;
  clearStorageCaches?: (targets: DiskCacheKind[], workspace: string | null) => Promise<DiskCacheCleanup>;
  listFonts?: () => Promise<string[]>;
  /** 同步系统窗口原生主题源、底色与标题栏按钮颜色（旧版本桌面端没有） */
  setWindowTheme?: (theme: 'light' | 'dark' | 'system') => Promise<void>;
  mcpInfo?: () => Promise<McpInfo>;
  mcpRegenToken?: () => Promise<string>;
  /** 把照片和它的 .vrcpa 保存文件移到系统回收站 */
  deletePhoto?: (relPath: string) => Promise<{ ok: boolean; error?: string }>;
  aiKeyStatus?: () => Promise<AiKeyStatus>;
  aiSetKey?: (provider: AiProviderId, key: string | null) => Promise<boolean>;
  /** image：JPEG base64；lang：结果说明使用的语言 */
  shadowbanCheck?: (image: string, lang: string) => Promise<ShadowbanResponse>;
  onMcpCall?: (handler: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>) => () => void;
  onMcpStatus?: (cb: (s: McpStatus) => void) => () => void;
  getState(): Promise<{ workspace: string | null; lastWorkspace: string | null; recent: string[] }>;
  /** 选择工作目录：只选择并探测，确认后由 commitWorkspace 真正打开 */
  chooseWorkspace(): Promise<WorkspacePick | null>;
  /** 打开已有的工作目录（最近目录 / 启动时自动打开） */
  openWorkspace(dir: string): Promise<WorkspacePick | null>;
  /** 把目录设为工作目录；VRChat 照片目录需要 confirmed 为 true 或之前确认过 */
  commitWorkspace(dir: string, confirmed: boolean): Promise<string>;
  forgetWorkspace(dir: string): Promise<string[]>;
  scan(): Promise<WorkspaceEntry[]>;
  scanStream?: (requestId: string) => Promise<WorkspaceScanResult>;
  cancelScan?: (requestId: string) => Promise<void>;
  onScanProgress?: (cb: (progress: WorkspaceScanProgress) => void) => () => void;
  onCachedEntries?: (cb: (event: CachedWorkspaceEntries) => void) => () => void;
  onMetaPatches?: (cb: (event: MetaPatches) => void) => () => void;
  readSidecar?: (rel: string) => Promise<unknown | null>;
  setVisible?: (range: GalleryVisible) => void;
  retryMeta?: (rels: string[]) => void;
  importDialog(): Promise<ImportPathsResult | WorkspaceEntry[]>;
  importPaths(paths: string[]): Promise<ImportPathsResult | WorkspaceEntry[]>;
  saveSidecar(rel: string, text: string): Promise<string>;
  reveal(rel?: string): Promise<void>;
  askUnsaved(count: number): Promise<'save' | 'discard' | 'cancel'>;
  confirmClose(): Promise<void>;
  cancelClose(): Promise<void>;
  onRequestClose(cb: () => void): () => void;
  pathForFile(file: File): string | null;
  getSettings(): Promise<unknown>;
  setSettings(settings: unknown): Promise<void>;
  chooseDirectory(defaultPath?: string): Promise<string | null>;
  writeExport(req: ExportWriteRequest): Promise<ExportWriteResult>;
  copyImage(data: ArrayBuffer): Promise<boolean>;
  openXCompose(): Promise<void>;
  checkUpdate?: () => Promise<UpdateCheckResult>;
  hardwareInfo?: () => Promise<HardwareInfo>;
}

const existingBridge: VrcpaBridge | null =
  (typeof window !== 'undefined' ? (window as { vrcpa?: VrcpaBridge }).vrcpa : null) ?? null;

export const vrcpa: VrcpaBridge | null =
  existingBridge ?? (isTauriRuntime() ? installTauriBridge() : null);
