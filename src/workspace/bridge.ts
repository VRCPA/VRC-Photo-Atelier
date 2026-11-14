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
export interface RpsBridge {
  isDesktop: true;
  /** 同步系统标题栏按钮颜色（旧版本桌面端没有） */
  setWindowTheme?: (theme: 'light' | 'dark') => Promise<void>;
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
