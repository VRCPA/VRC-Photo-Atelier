/**
 * 软件设置（语言、外观、保存、默认导出）
 *  - 桌面版：保存在 userData/vrcpa-config.json（主进程负责读写，主进程对话框也据此本地化）
 *  - 网页版：localStorage
 */
import { useSyncExternalStore } from 'react';
import { vrcpa } from '../platform/bridge';
import { TagDef } from '../types/editor';
import { sanitizeDisabledMcpTools } from '../mcp/toolCatalog';
import { APP_NAME, APP_SHORT_NAME } from '../constants/brand';
import mcpProtocol from '../../electron/mcp-protocol.json';
import { LOCALE_CODES, type Locale } from '../i18n/bundles';

export const AI_PRIVACY_LEVELS = ['light', 'standard', 'strict'] as const;
export type AiPrivacyStrictness = typeof AI_PRIVACY_LEVELS[number];
export interface AiPrivacySettings {
  /** 未单独设置的照片默认使用自动遮挡。 */
  auto: boolean;
  strictness: AiPrivacyStrictness;
}
const DEFAULT_AI_PRIVACY: AiPrivacySettings = { auto: false, strictness: 'light' };

export interface McpSettings {
  enabled: boolean;
  port: number;
  /** 工具默认全开；仅保存用户关闭的工具，新增工具自动可用。 */
  disabledTools: string[];
  /** 已同意的用户协议版本（0 = 未同意） */
  consentVersion: number;
  /** 同意时间（ISO 8601） */
  consentAt: string | null;
  privacy: AiPrivacySettings;
  /** 允许 AI 操控相机推流（VirtualLens2 模式）；默认关闭，开启前需单独确认 */
  livecam: boolean;
  /** 第一次开启时已把默认关闭的相机推流工具（预览、高级设置）写入 disabledTools */
  livecamInit: boolean;
}
/** 与 electron/main.cjs 共用 electron/mcp-protocol.json（2：加入 Shadowban 检测条款） */
export const MCP_TERMS_VERSION = mcpProtocol.termsVersion;

export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'compat';
export const AI_PROVIDERS: AiProvider[] = ['anthropic', 'openai', 'gemini', 'compat'];
export interface ShadowbanSettings {
  enabled: boolean;
  provider: AiProvider;
  /** 空字符串 = 使用该服务商的默认模型 */
  model: string;
  /** 仅 compat：OpenAI 兼容接口地址（如 Ollama） */
  baseUrl: string;
}
export const LIVE_GUIDE_STYLES = ['none', 'thirds', 'phi', 'spiral', 'triangle', 'diagonal', 'center', 'grid64'] as const;
export type LiveGuideStyle = typeof LIVE_GUIDE_STYLES[number];
export const LIVE_GUIDE_ASPECTS = ['original', '1:1', '4:5', '9:16', '2.39:1'] as const;
export type LiveGuideAspect = typeof LIVE_GUIDE_ASPECTS[number];
export type LiveGuideColor = 'auto' | 'white' | 'black';
/** 推流画面上的构图线与峰值（只画在预览上，不进照片） */
export interface LiveGuideSettings {
  style: LiveGuideStyle;
  /** 黄金螺旋 / 黄金三角的方向：旋转 0..3 × 翻转 */
  orientation: 0 | 1 | 2 | 3;
  flip: boolean;
  aspect: LiveGuideAspect;
  /** 拍后进入修图时按画幅裁切 */
  cropOnEdit: boolean;
  safe: boolean;
  color: LiveGuideColor;
  opacity: number; // 10..100
  peaking: boolean;
}
export const DEFAULT_LIVE_GUIDE: LiveGuideSettings = {
  style: 'thirds', orientation: 0, flip: false, aspect: 'original', cropOnEdit: false,
  safe: false, color: 'auto', opacity: 60, peaking: false,
};
/** 位姿发送策略：自动（操控走老节奏、运镜走高频率）、始终操控优先、始终运动优先 */
export const LIVECAM_MOTION_MODES = ['auto', 'control', 'motion'] as const;
export type LiveCamMotion = typeof LIVECAM_MOTION_MODES[number];

export const LIVECAM_VCAM_RES = ['720p', '1080p'] as const;
export type LiveVcamResolution = typeof LIVECAM_VCAM_RES[number];
export const LIVECAM_VCAM_FPS = [30, 60] as const;
export type LiveVcamFps = typeof LIVECAM_VCAM_FPS[number];
export interface LiveVcamSettings { resolution: LiveVcamResolution; fps: LiveVcamFps }
export const DEFAULT_LIVE_VCAM: LiveVcamSettings = { resolution: '1080p', fps: 30 };
export interface LiveCamSettings {
  vcam: LiveVcamSettings;
  printMode: boolean;
  /** 设置 → 额外功能 → VirtualLens2 模式 */
  enabled: boolean;
  /** 首次引导弹窗是否已看过 */
  onboardingSeen: boolean;
  /** 拍照后自动进入修改照片 */
  autoEdit: boolean;
  /** 机位移动速度（米/秒，0.1 ~ 10） */
  moveSpeed: number;
  /** 定时拍摄：按快门后倒数 3 秒 */
  timer: boolean;
  /** 位姿发送策略（操控优先 / 运动优先 / 自动） */
  motion: LiveCamMotion;
  guide: LiveGuideSettings;
}
export const DEFAULT_LIVECAM: LiveCamSettings = {
  vcam: DEFAULT_LIVE_VCAM, printMode: false, enabled: false, onboardingSeen: false, autoEdit: true, moveSpeed: 1, timer: false, motion: 'auto', guide: DEFAULT_LIVE_GUIDE,
};
export const MCP_DEFAULT_PORT = mcpProtocol.defaultPort;

export type { Locale };
export type ThemeMode = 'dark' | 'light' | 'system';
export type LibraryMode = 'standard' | 'vrchat';
export type ExportFormat = 'jpeg' | 'png' | 'webp';
export type WatermarkPos = 'bottom-right' | 'bottom-center' | 'bottom-left';

export interface ExportSettings {
  location: 'workspace' | 'custom' | 'ask';
  customDir: string;
  useSubfolder: boolean;
  subfolder: string;
  conflict: 'rename' | 'overwrite' | 'skip' | 'ask';
  naming: 'suffix' | 'original' | 'date' | 'custom';
  suffix: string;
  customText: string;
  startNumber: number;
  format: ExportFormat;
  quality: number; // 1..100
  resizeEnabled: boolean;
  resizeMode: 'long' | 'short' | 'width' | 'height' | 'percent';
  resizeValue: number; // 像素或百分比
  dontEnlarge: boolean;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkPos: WatermarkPos;
  watermarkSize: number; // 短边百分比 1..10
  watermarkOpacity: number; // 0..100
  afterExport: 'none' | 'reveal';
  /** 单张文件大小上限（MB，0 = 不限制）；JPEG / WebP 会逐步降低品质以满足 */
  maxFileMB: number;
}

export type SceneModelPreference = 'auto' | 'scene-lite' | 'scene-hq';
export interface AppSettings {
  /** 降低实时预览与缓存预算，不影响最终导出画质。 */
  lowMemoryMode: boolean;
  sceneModel: SceneModelPreference;
  /** null = 首次启动，尚未选择语言 */
  language: Locale | null;
  theme: ThemeMode;
  /** 用当前照片的模糊色彩作为窗口背景（画布区域始终保持中性灰） */
  ambientBackground: boolean;
  openLastWorkspace: boolean;
  /** 启动时自动检查 GitHub Releases 新版本 */
  autoCheckUpdate: boolean;
  /** 工作区初次分流引导是否已完成 */
  workspaceOnboardingSeen: boolean;
  autoSaveEnabled: boolean;
  autoSaveInterval: number; // 秒
  saveOnSwitch: boolean;
  historyLimit: number;
  /** “自动”按钮的风格 */
  autoStyle: 'vrchat' | 'standard';
  /** 图库显示模式：常规模式 / VRChat 文件夹模式 */
  libraryMode: LibraryMode;
  /** 画布右上角的 VRChat 信息卡是否收起 */
  vrcInfoCollapsed: boolean;
  /** 画布左上角的工具条是否收起 */
  canvasToolbarCollapsed: boolean;
  /** 自定义标签（照片里只存 id） */
  tags: TagDef[];
  /** GPU 加速：主体/背景蒙版模型用显卡（WebGPU）推理；不支持或出错时自动改用 CPU */
  aiGpu: boolean;
  /** AI 接入（MCP）。consentVersion 低于当前协议版本时视为未同意，主进程不会启动服务 */
  mcp: McpSettings;
  shadowban: ShadowbanSettings;
  /** 相机推流（VirtualLens2 模式） */
  livecam: LiveCamSettings;
  export: ExportSettings;
}

export const DEFAULT_EXPORT: ExportSettings = {
  location: 'workspace',
  customDir: '',
  useSubfolder: true,
  subfolder: 'Export',
  conflict: 'rename',
  naming: 'suffix',
  suffix: '_edit',
  customText: APP_SHORT_NAME,
  startNumber: 1,
  format: 'jpeg',
  quality: 92,
  resizeEnabled: false,
  resizeMode: 'long',
  resizeValue: 2048,
  dontEnlarge: true,
  watermarkEnabled: false,
  watermarkText: `© ${APP_NAME}`,
  watermarkPos: 'bottom-right',
  watermarkSize: 3,
  watermarkOpacity: 80,
  afterExport: 'none',
  maxFileMB: 0,
};

export const DEFAULT_SETTINGS: AppSettings = {
  lowMemoryMode: false,
  sceneModel: 'auto',
  language: null,
  theme: 'dark',
  ambientBackground: true,
  openLastWorkspace: true,
  autoCheckUpdate: true,
  workspaceOnboardingSeen: false,
  autoSaveEnabled: true,
  autoSaveInterval: 60,
  saveOnSwitch: false,
  historyLimit: 60,
  autoStyle: 'vrchat',
  libraryMode: 'standard',
  vrcInfoCollapsed: false,
  canvasToolbarCollapsed: false,
  tags: [],
  aiGpu: true,
  mcp: { enabled: false, port: MCP_DEFAULT_PORT, disabledTools: [], consentVersion: 0, consentAt: null, privacy: DEFAULT_AI_PRIVACY, livecam: false, livecamInit: false },
  shadowban: { enabled: false, provider: 'anthropic', model: '', baseUrl: '' },
  livecam: DEFAULT_LIVECAM,
  export: DEFAULT_EXPORT,
};

export const AUTO_SAVE_INTERVALS = [15, 30, 60, 120, 300, 600];
export const HISTORY_LIMITS = [20, 60, 100, 200];

const LS_KEY = 'vrcpa-settings';

const pick = <T,>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const str = (v: unknown, fallback: string, max = 200) => (typeof v === 'string' ? v.slice(0, max) : fallback);
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** 校验外部数据（配置文件可能被手动修改或来自旧版本） */
function sanitizeMcp(input: any): McpSettings {
  const m = input && typeof input === 'object' ? input : {};
  const port = Math.round(Number(m.port));
  const auto = m.privacy?.auto === true && m.privacy.strictness !== 'manual';
  const strictness = pick(m.privacy?.strictness, AI_PRIVACY_LEVELS, auto ? 'standard' : DEFAULT_AI_PRIVACY.strictness);
  return {
    enabled: m.enabled === true,
    disabledTools: sanitizeDisabledMcpTools(m.disabledTools),
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : MCP_DEFAULT_PORT,
    consentVersion: Number.isInteger(m.consentVersion) && m.consentVersion > 0 ? m.consentVersion : 0,
    consentAt: typeof m.consentAt === 'string' ? m.consentAt.slice(0, 40) : null,
    privacy: { auto, strictness },
    livecam: m.livecam === true,
    livecamInit: m.livecamInit === true,
  };
}

function sanitizeLiveGuide(input: any): LiveGuideSettings {
  const g = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_LIVE_GUIDE;
  const orientation = Math.round(num(g.orientation, 0, 3, d.orientation)) as LiveGuideSettings['orientation'];
  return {
    style: pick(g.style, LIVE_GUIDE_STYLES, d.style),
    orientation,
    flip: bool(g.flip, d.flip),
    aspect: pick(g.aspect, LIVE_GUIDE_ASPECTS, d.aspect),
    cropOnEdit: bool(g.cropOnEdit, d.cropOnEdit),
    safe: bool(g.safe, d.safe),
    color: pick(g.color, ['auto', 'white', 'black'] as const, d.color),
    opacity: Math.round(num(g.opacity, 10, 100, d.opacity)),
    peaking: bool(g.peaking, d.peaking),
  };
}

/** 标签可选颜色 */
export const TAG_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#94a3b8'];

export function createTag(name: string, color = TAG_COLORS[3]): TagDef {
  return { id: `tag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: name.slice(0, 24), color };
}

function sanitizeTags(input: any): TagDef[] {
  if (!Array.isArray(input)) return [];
  const out: TagDef[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 24) : '';
    if (!id || !name || out.some((t) => t.id === id)) continue;
    const color = /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : TAG_COLORS[out.length % TAG_COLORS.length];
    out.push({ id, name, color });
    if (out.length >= 40) break;
  }
  return out;
}

export function sanitizeSettings(input: any): AppSettings {
  const s = input && typeof input === 'object' ? input : {};
  const e = s.export && typeof s.export === 'object' ? s.export : {};
  const d = DEFAULT_EXPORT;
  return {
    lowMemoryMode: bool(s.lowMemoryMode, DEFAULT_SETTINGS.lowMemoryMode),
    language: s.language === null || s.language === undefined ? null : pick(s.language, LOCALE_CODES, 'en'),
    theme: pick(s.theme, ['dark', 'light', 'system'] as const, DEFAULT_SETTINGS.theme),
    ambientBackground: bool(s.ambientBackground, true),
    openLastWorkspace: bool(s.openLastWorkspace, true),
    autoCheckUpdate: bool(s.autoCheckUpdate, DEFAULT_SETTINGS.autoCheckUpdate),
    workspaceOnboardingSeen: bool(s.workspaceOnboardingSeen, DEFAULT_SETTINGS.workspaceOnboardingSeen),
    autoSaveEnabled: bool(s.autoSaveEnabled, DEFAULT_SETTINGS.autoSaveEnabled),
    autoSaveInterval: num(s.autoSaveInterval, 5, 3600, DEFAULT_SETTINGS.autoSaveInterval),
    saveOnSwitch: bool(s.saveOnSwitch, false),
    historyLimit: num(s.historyLimit, 1, 500, DEFAULT_SETTINGS.historyLimit),
    vrcInfoCollapsed: bool(s.vrcInfoCollapsed, false),
    canvasToolbarCollapsed: bool(s.canvasToolbarCollapsed, false),
    autoStyle: pick(s.autoStyle, ['vrchat', 'standard'] as const, 'vrchat'),
    libraryMode: pick(s.libraryMode, ['standard', 'vrchat'] as const, DEFAULT_SETTINGS.libraryMode),
    tags: sanitizeTags(s.tags),
    aiGpu: bool(s.aiGpu, DEFAULT_SETTINGS.aiGpu),
    sceneModel: pick(s.sceneModel, ['auto', 'scene-lite', 'scene-hq'] as const, 'auto'),
    mcp: sanitizeMcp(s.mcp),
    shadowban: {
      enabled: bool(s.shadowban?.enabled, false),
      provider: pick(s.shadowban?.provider, AI_PROVIDERS, 'anthropic'),
      model: str(s.shadowban?.model, '', 120).trim(),
      baseUrl: str(s.shadowban?.baseUrl, '', 300).trim(),
    },
    livecam: {
      enabled: bool(s.livecam?.enabled, DEFAULT_LIVECAM.enabled),
      onboardingSeen: bool(s.livecam?.onboardingSeen, DEFAULT_LIVECAM.onboardingSeen),
      vcam: {
        resolution: pick(s.livecam?.vcam?.resolution, LIVECAM_VCAM_RES, DEFAULT_LIVE_VCAM.resolution),
        fps: s.livecam?.vcam?.fps === 60 ? 60 : 30,
      },
      printMode: bool(s.livecam?.printMode, DEFAULT_LIVECAM.printMode),
      autoEdit: bool(s.livecam?.autoEdit, DEFAULT_LIVECAM.autoEdit),
      moveSpeed: num(s.livecam?.moveSpeed, 0.1, 10, DEFAULT_LIVECAM.moveSpeed),
      timer: bool(s.livecam?.timer, DEFAULT_LIVECAM.timer),
      motion: pick(s.livecam?.motion, LIVECAM_MOTION_MODES, DEFAULT_LIVECAM.motion),
      guide: sanitizeLiveGuide(s.livecam?.guide),
    },
    export: {
      location: pick(e.location, ['workspace', 'custom', 'ask'] as const, d.location),
      customDir: str(e.customDir, '', 1024),
      useSubfolder: bool(e.useSubfolder, d.useSubfolder),
      subfolder: str(e.subfolder, d.subfolder, 120),
      conflict: pick(e.conflict, ['rename', 'overwrite', 'skip', 'ask'] as const, d.conflict),
      naming: pick(e.naming, ['suffix', 'original', 'date', 'custom'] as const, d.naming),
      suffix: str(e.suffix, d.suffix, 60),
      customText: str(e.customText, d.customText, 60),
      startNumber: Math.round(num(e.startNumber, 0, 999999, d.startNumber)),
      format: pick(e.format, ['jpeg', 'png', 'webp'] as const, d.format),
      quality: Math.round(num(e.quality, 1, 100, d.quality)),
      resizeEnabled: bool(e.resizeEnabled, d.resizeEnabled),
      resizeMode: pick(e.resizeMode, ['long', 'short', 'width', 'height', 'percent'] as const, d.resizeMode),
      resizeValue: Math.round(num(e.resizeValue, 1, 30000, d.resizeValue)),
      dontEnlarge: bool(e.dontEnlarge, d.dontEnlarge),
      watermarkEnabled: bool(e.watermarkEnabled, d.watermarkEnabled),
      watermarkText: str(e.watermarkText, d.watermarkText, 200),
      watermarkPos: pick(e.watermarkPos, ['bottom-right', 'bottom-center', 'bottom-left'] as const, d.watermarkPos),
      watermarkSize: num(e.watermarkSize, 1, 10, d.watermarkSize),
      watermarkOpacity: Math.round(num(e.watermarkOpacity, 0, 100, d.watermarkOpacity)),
      afterExport: pick(e.afterExport, ['none', 'reveal'] as const, d.afterExport),
      maxFileMB: num(e.maxFileMB, 0, 100, d.maxFileMB),
    },
  };
}

let current: AppSettings = DEFAULT_SETTINGS;
const listeners = new Set<() => void>();

export const getSettings = () => current;

export function subscribeSettings(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function persist(s: AppSettings) {
  if (vrcpa) {
    vrcpa.setSettings(s).catch((err) => console.error('save settings failed', err));
  } else {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(s));
    } catch {
      /* 隐私模式等 */
    }
  }
}

export function updateSettings(patch: Partial<Omit<AppSettings, 'export'>> & { export?: Partial<ExportSettings> }) {
  current = sanitizeSettings({ ...current, ...patch, export: { ...current.export, ...(patch.export ?? {}) } });
  persist(current);
  listeners.forEach((l) => l());
}

/** 接收来自宿主进程推送的外部设置快照（不回写持久化，避免跨进程写循环） */
export function applyExternalSettings(raw: unknown) {
  current = sanitizeSettings(raw);
  listeners.forEach((l) => l());
}

export function resetSettings() {
  updateSettings({ ...DEFAULT_SETTINGS, language: current.language });
}

/** 启动时调用一次 */
export async function loadSettings(): Promise<AppSettings> {
  let raw: unknown = null;
  if (vrcpa) {
    raw = await vrcpa.getSettings().catch(() => null);
  } else {
    try {
      raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    } catch {
      raw = null;
    }
  }
  current = sanitizeSettings(raw);
  listeners.forEach((l) => l());
  return current;
}

export function useSettings(): AppSettings {
  return useSyncExternalStore(subscribeSettings, getSettings);
}
