import type { WorkspaceEntry } from '../types/editor';

export type LiveCheck = 'ok' | 'fail' | 'checking' | 'unknown';
export type LiveCameraState = 'off' | 'opening' | 'on' | 'closing';
export type LiveSpoutState = 'off' | 'starting' | 'waiting' | 'receiving' | 'error';

export type LiveCamErrorCode =
  | 'vcamUnavailable' | 'vcamNotInstalled' | 'vcamDriverBusy' | 'vcamUacCancelled' | 'vcamInstallFailed'
  | 'printUnavailable'
  | 'unsupported'        // 非 Windows 桌面版
  | 'vrchatNotRunning'
  | 'oscUnavailable'     // 找不到 VRChat OSCQuery / 发送失败
  | 'noVl2'              // 当前模型没有 VL2 参数
  | 'noRig'              // 当前模型没有 VRCPA_Cam* 参数
  | 'noWorldLock'
  | 'worldLockNoResponse'
  | 'noMarker'
  | 'markerNoResponse'
  | 'vrcCameraClosed'    // VRChat 内置相机未打开（未手动打开相机时 /usercamera/* 指令会挂起不生效）
  | 'cameraNoResponse'   // 发出相机指令后读回的状态不一致
  | 'spoutUnavailable'   // 原生模块加载失败
  | 'spoutNoSender'
  | 'busy'               // 上一个开关操作尚未完成
  | 'captureCooldown'
  | 'noWorkspace'
  | 'shotTimeout'
  | 'importFailed'
  | 'notImplemented'
  | 'vl2Unsupported';    // 当前模型的 VirtualLens2 没有这个参数（版本较旧或未开启该功能）

/** 发给 VRChat 的归一化位姿，在 [-1, 1] 内。旧版插件的读回不含横滚。 */
export interface LivePose { x: number; y: number; z: number; yaw: number; pitch: number; roll?: number }
/** VL2 镜头参数，归一化 [0, 1] */
export interface LiveLens { zoom: number; aperture: number; exposure: number }
/** VL2 设置里的只读量程；读不到时为 null，UI 显示百分比 */
export interface LiveLensRanges { zoomMin: number; zoomMax: number; apertureMin: number; apertureMax: number; exposureRange: number }

/** VL2 对焦模式：点 / 人脸 / 自拍 */
export type Vl2AfMode = 0 | 1 | 2;
/** 可由本软件修改的 VL2 设置；null 表示当前模型没有该参数 */
export interface Vl2Settings {
  afMode: number | null;          // 0 点对焦 · 1 人脸 · 2 自拍
  afSpeed: number | null;         // 0 立即 · 1 快 · 2 中 · 3 慢
  trackingSpeed: number | null;   // 同上
  focusLock: boolean | null;
  distance: number | null;        // 0..1；0 = 自动对焦
  localPlayer: boolean | null;
  remotePlayer: boolean | null;
  ui: boolean | null;
  items: boolean | null;
  resolution: number | null;      // 0 FHD · 1 QHD · 2 4K · 3 8K
  farPlane: number | null;        // 0 默认 · 1 ×10 · 2 ×100
  depthEnabler: boolean | null;
  depthCleaner: number | null;    // 0 关 · 1 最近 · 2 最远
}
export type Vl2SettingName = keyof Vl2Settings;
/** VL2 只读信息 */
export interface Vl2Info {
  version: number | null;         // X*10000 + Y*100 + Z
  outputWidth: number | null;     // Avatar 设置的输出尺寸
  outputHeight: number | null;
  touch: boolean;                 // 支持模拟触屏（2.10.2+）
}
export interface LiveSpoutStatus {
  state: LiveSpoutState;
  sender: string | null;
  width: number;
  height: number;
  fps: number;
  error: LiveCamErrorCode | null;
}

export type LiveVcamDriverState = 'unknown' | 'not_installed' | 'installed' | 'mismatch' | 'unavailable';
export type LiveVcamState = 'off' | 'starting' | 'running' | 'error';
export interface LiveVcamStatus {
  driver: LiveVcamDriverState;
  state: LiveVcamState;
  deviceName: string;
  width: number;
  height: number;
  fps: number;
  connected: boolean;
  error: LiveCamErrorCode | null;
}
export interface LiveCamStatus {
  vcam: LiveVcamStatus;
  supported: boolean;
  vrchat: LiveCheck;          // VRChat.exe 是否在运行
  osc: LiveCheck;             // 能否连上 VRChat 的 OSC（OSCQuery 可达）
  vrcCamera: LiveCheck;       // 由 OSC 相机模式、Zoom 和当前推流会话的回读判定
  vl2: LiveCheck;             // 当前模型有 VirtualLens2_Enable 与 VirtualLens2_ExternalPose
  rig: LiveCheck;             // 当前模型有 5 个 VRCPA_Cam*（= 「VRCPA 插件」）
  avatarId: string | null;
  controlReadVersion: number; // Incremented only on a new OSCQuery read.
  vrcCameraMode: number | null;
  printMode: boolean;
  camera: LiveCameraState;
  takeover: boolean;          // 本软件已让 VL2 跟随 CameraPOS（Enable=1 且 ExternalPose=1）
  worldLocked: boolean | null; // null 表示当前 Avatar 未提供世界锁定参数
  markerVisible: boolean | null; // null 表示当前 Avatar 未提供远程指示标参数
  pose: LivePose | null;      // 最近一次从 VRChat 读到的位姿参数；连接 / 换模型时用于同步
  lens: LiveLens | null;      // 最近一次读到的镜头参数
  lensRanges: LiveLensRanges | null;
  vl2Settings: Vl2Settings | null;
  vl2Info: Vl2Info | null;
  spoutAvailable: boolean;
  spout: LiveSpoutStatus;
  error: LiveCamErrorCode | null; // 最近一次操作失败的原因；下一次成功操作后清空
}

export interface LiveCamResult { ok: boolean; error?: LiveCamErrorCode; warning?: LiveCamErrorCode }
export interface LiveCamDebugState {
  enabled: boolean;
  readbackEnabled: boolean;
  filePath: string | null;
  count: number;
  error: string | null;
}
export interface LiveShotResult { ok: boolean; shotId?: string; error?: LiveCamErrorCode; cooldownMs?: number }
export type LiveAwaitResult =
  | { ok: true; rel: string; entry: WorkspaceEntry; size?: { width: number; height: number } }
  | { ok: false; error: LiveCamErrorCode; detail?: string };

export type LookDir = 'up' | 'down' | 'left' | 'right';

export const EMPTY_LIVECAM_STATUS: LiveCamStatus = {
  supported: false, vrchat: 'unknown', osc: 'unknown', vrcCamera: 'unknown', vl2: 'unknown', rig: 'unknown',
  vcam: { driver: 'unknown', state: 'off', deviceName: 'VRCPA Virtual Camera', width: 0, height: 0, fps: 0, connected: false, error: null },
  vrcCameraMode: null, printMode: false,
  avatarId: null, controlReadVersion: 0, camera: 'off', takeover: false, worldLocked: null, markerVisible: null, pose: null, lens: null, lensRanges: null,
  vl2Settings: null, vl2Info: null, spoutAvailable: false,
  spout: { state: 'off', sender: null, width: 0, height: 0, fps: 0, error: null }, error: null,
};
