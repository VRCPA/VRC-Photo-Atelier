import type { WorkspaceEntry } from '../types/editor';

export type LiveCheck = 'ok' | 'fail' | 'checking' | 'unknown';
export type LiveCameraState = 'off' | 'opening' | 'on' | 'closing';
export type LiveSpoutState = 'off' | 'starting' | 'waiting' | 'receiving' | 'error';

export type LiveCamErrorCode =
  | 'unsupported'        // 非 Windows 桌面版
  | 'vrchatNotRunning'
  | 'oscUnavailable'     // 找不到 VRChat OSCQuery / 发送失败
  | 'noVl2'              // 当前模型没有 VL2 参数
  | 'noRig'              // 当前模型没有 VRCPA_Cam* 参数
  | 'noWorldLock'
  | 'worldLockNoResponse'
  | 'vrcCameraClosed'    // VRChat 内置相机未打开（未手动打开相机时 /usercamera/* 指令会挂起不生效）
  | 'cameraNoResponse'   // 发出相机指令后读回的状态不一致
  | 'spoutUnavailable'   // 原生模块加载失败
  | 'spoutNoSender'
  | 'busy'               // 上一个开关操作尚未完成
  | 'captureCooldown'
  | 'noWorkspace'
  | 'shotTimeout'
  | 'importFailed'
  | 'notImplemented';

/** 发给 VRChat 的归一化位姿，在 [-1, 1] 内。旧版插件的读回不含横滚。 */
export interface LivePose { x: number; y: number; z: number; yaw: number; pitch: number; roll?: number }
/** VL2 镜头参数，归一化 [0, 1] */
export interface LiveLens { zoom: number; aperture: number; exposure: number }
/** VL2 设置里的只读量程；读不到时为 null，UI 显示百分比 */
export interface LiveLensRanges { zoomMin: number; zoomMax: number; apertureMin: number; apertureMax: number; exposureRange: number }

export interface LiveSpoutStatus {
  state: LiveSpoutState;
  sender: string | null;
  width: number;
  height: number;
  fps: number;
  error: LiveCamErrorCode | null;
}

export interface LiveCamStatus {
  supported: boolean;
  vrchat: LiveCheck;          // VRChat.exe 是否在运行
  osc: LiveCheck;             // 能否连上 VRChat 的 OSC（OSCQuery 可达）
  vrcCamera: LiveCheck;       // VRChat 内置相机是否已在游戏内打开（Zoom 为有限数且 Mode > 0）
  vl2: LiveCheck;             // 当前模型有 VirtualLens2_Enable 与 VirtualLens2_ExternalPose
  rig: LiveCheck;             // 当前模型有 5 个 VRCPA_Cam*（= 「VRCPA 插件」）
  avatarId: string | null;
  controlReadVersion: number; // Incremented only on a new OSCQuery read.
  camera: LiveCameraState;
  takeover: boolean;          // 本软件已让 VL2 跟随 CameraPOS（Enable=1 且 ExternalPose=1）
  worldLocked: boolean | null; // null 表示当前 Avatar 未提供世界锁定参数
  pose: LivePose | null;      // 最近一次从 VRChat 读到的位姿参数；连接 / 换模型时用于同步
  lens: LiveLens | null;      // 最近一次读到的镜头参数
  lensRanges: LiveLensRanges | null;
  spout: LiveSpoutStatus;
  error: LiveCamErrorCode | null; // 最近一次操作失败的原因；下一次成功操作后清空
}

export interface LiveCamResult { ok: boolean; error?: LiveCamErrorCode }
export interface LiveShotResult { ok: boolean; shotId?: string; error?: LiveCamErrorCode; cooldownMs?: number }
export type LiveAwaitResult =
  | { ok: true; rel: string; entry: WorkspaceEntry }
  | { ok: false; error: LiveCamErrorCode; detail?: string };

export type LookDir = 'up' | 'down' | 'left' | 'right';

export const EMPTY_LIVECAM_STATUS: LiveCamStatus = {
  supported: false, vrchat: 'unknown', osc: 'unknown', vrcCamera: 'unknown', vl2: 'unknown', rig: 'unknown',
  avatarId: null, controlReadVersion: 0, camera: 'off', takeover: false, worldLocked: null, pose: null, lens: null, lensRanges: null,
  spout: { state: 'off', sender: null, width: 0, height: 0, fps: 0, error: null }, error: null,
};
