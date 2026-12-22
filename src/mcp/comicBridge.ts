import type { ComicProject, ComicTemplate } from '../comic/types';
import type { ComicSelection } from '../components/comic/ComicCanvas';
import type { PhotoItem } from '../types/editor';

export interface ComicSnapshot {
  ready: boolean;
  active: boolean;
  project: ComicProject | null;
  selection: ComicSelection;
  photos: PhotoItem[];
  canUndo: boolean;
  canRedo: boolean;
  saved: boolean;
  saveError: boolean;
}
export interface ComicController {
  snapshot: () => ComicSnapshot;
  finishEditing: () => void;
  apply: (project: ComicProject, selection?: ComicSelection) => void;
  create: (template: ComicTemplate, keepImages: boolean, name?: string) => void | Promise<void>;
  select: (selection: ComicSelection) => void;
  undo: () => boolean;
  redo: () => boolean;
  save: () => Promise<void>;
  clearHistory: (projectId: string) => Promise<void>;
}

let controller: (() => ComicController) | null = null;
let activate: (() => void) | null = null;
export const getComicController = () => controller?.() ?? null;
export const activateComicFeature = () => activate?.();
export function registerComicController(provider: () => ComicController): () => void {
  controller = provider;
  return () => { if (controller === provider) controller = null; };
}
export function registerComicActivator(callback: () => void): () => void {
  activate = callback;
  return () => { if (activate === callback) activate = null; };
}
