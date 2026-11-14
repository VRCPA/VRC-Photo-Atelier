import type { WorkspaceEntry } from '../types/editor';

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

export type ExportWriteResult =
  | { status: 'written'; path: string; name: string }
  | { status: 'skipped'; name: string }
  | { status: 'canceled' };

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

export interface RpsBridge {
  isDesktop: true;
  listFonts?: () => Promise<string[]>;
  /** 同步系统标题栏按钮颜色（旧版本桌面端没有） */
  setWindowTheme?: (theme: 'light' | 'dark') => Promise<void>;
  mcpInfo?: () => Promise<McpInfo>;
  mcpRegenToken?: () => Promise<string>;
  /** 把照片和它的 .rps 保存文件移到系统回收站 */
  deletePhoto?: (relPath: string) => Promise<{ ok: boolean; error?: string }>;
  aiKeyStatus?: () => Promise<AiKeyStatus>;
  aiSetKey?: (provider: AiProviderId, key: string | null) => Promise<boolean>;
  /** image：JPEG base64；lang：结果说明使用的语言 */
  shadowbanCheck?: (image: string, lang: string) => Promise<ShadowbanResponse>;
  onMcpCall?: (handler: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>) => () => void;
  onMcpStatus?: (cb: (s: McpStatus) => void) => () => void;
  getState(): Promise<{ workspace: string | null; lastWorkspace: string | null; recent: string[] }>;
  chooseWorkspace(): Promise<string | null>;
  openWorkspace(dir: string): Promise<string>;
  forgetWorkspace(dir: string): Promise<string[]>;
  scan(): Promise<WorkspaceEntry[]>;
  importDialog(): Promise<WorkspaceEntry[]>;
  importPaths(paths: string[]): Promise<WorkspaceEntry[]>;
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
}

export const rps: RpsBridge | null = (window as any).rps ?? null;
