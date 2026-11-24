import type { ModuleMode, PhotoItem } from '../types/editor';

export interface ShortcutContext {
  studioVisible: boolean;
  moduleMode: ModuleMode;
  activeTool: 'develop' | 'crop' | 'mask' | 'layers';
  guideActive: boolean;
  dialogOpen: boolean;
  targetIsTextField: boolean;
  targetInGuideCardButton: boolean;
}

export type ShortcutAction =
  | { type: 'none' | 'openManual' | 'openSettings' | 'save' | 'saveAll' | 'spaceDown' }
  | { type: 'zoomIn' | 'zoomOut' | 'zoomReset' | 'zoomToggle100' }
  | { type: 'importPhotos' | 'openExport' | 'altDown' | 'undo' | 'redo' }
  | { type: 'copySettings' | 'pasteSettings' | 'bypassPreview' | 'toggleSplit' | 'toggleClipping' | 'toggleMaskOverlay' }
  | { type: 'toggleCrop' | 'toggleMask' | 'toggleWhiteBalance' | 'brushSmaller' | 'brushLarger' | 'escape' | 'exitCrop' }
  | { type: 'setModule'; mode: 'library' | 'develop' }
  | { type: 'rate'; stars: number }
  | { type: 'flag'; flag: PhotoItem['flag'] };

export interface ResolvedShortcut {
  action: ShortcutAction;
  preventDefault: boolean;
}

type ShortcutKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'defaultPrevented'>;

function resolved(action: ShortcutAction, preventDefault = true): ResolvedShortcut {
  return { action, preventDefault };
}

export function resolveShortcut(e: ShortcutKey, ctx: ShortcutContext): ResolvedShortcut | null {
  if (e.defaultPrevented) return null;
  if (e.key === 'F1' && ctx.studioVisible) {
    return resolved({ type: !ctx.guideActive && !ctx.dialogOpen ? 'openManual' : 'none' });
  }
  if (ctx.targetIsTextField) return null;
  if (ctx.dialogOpen) return null;
  if ((e.key === ' ' || e.key === 'Enter') && ctx.targetInGuideCardButton) return null;

  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && e.key === ',') return resolved({ type: 'openSettings' });
  // Live Cam owns WASD/Space and blocks global single-key shortcuts (including G/D).
  if (ctx.moduleMode === 'livecam') return null;
  if (!ctrl && !e.altKey && !e.shiftKey && (k === 'g' || k === 'd')) {
    return resolved({ type: 'setModule', mode: k === 'g' ? 'library' : 'develop' });
  }
  // Feature editors own their editing shortcuts.
  if (ctx.moduleMode === 'more') return null;

  if (ctrl && k === 's') return resolved({ type: e.repeat ? 'none' : e.shiftKey ? 'saveAll' : 'save' });
  if (e.key === ' ') return resolved({ type: 'spaceDown' });
  if (ctrl && (e.key === '=' || e.key === '+')) return resolved({ type: 'zoomIn' });
  if (ctrl && e.key === '-') return resolved({ type: 'zoomOut' });
  if (ctrl && e.key === '0') return resolved({ type: 'zoomReset' });
  if (ctrl && e.shiftKey && k === 'i') return resolved({ type: 'importPhotos' });
  if (ctrl && e.shiftKey && k === 'e') return resolved({ type: 'openExport' });
  if (e.key === 'Alt') return resolved({ type: 'altDown' });
  if (ctrl && k === 'z') return resolved({ type: e.shiftKey ? 'redo' : 'undo' });
  if (ctrl && k === 'y') return resolved({ type: 'redo' });
  if (ctrl && e.shiftKey && k === 'c') return resolved({ type: 'copySettings' });
  if (ctrl && e.shiftKey && k === 'v') return resolved({ type: 'pasteSettings' });
  if (ctrl) return null;

  if (e.key === '\\') return resolved({ type: 'bypassPreview' }, false);
  if (k === 'y') return resolved({ type: 'toggleSplit' }, false);
  if (k === 'j') return resolved({ type: 'toggleClipping' }, false);
  if (k === 'o') return resolved({ type: 'toggleMaskOverlay' }, false);
  if (k === 'r') return resolved({ type: 'toggleCrop' }, false);
  if (k === 'm') return resolved({ type: 'toggleMask' }, false);
  if (k === 'w') return resolved({ type: 'toggleWhiteBalance' }, false);
  if (k === 'g') return resolved({ type: 'setModule', mode: 'library' }, false);
  if (k === 'd') return resolved({ type: 'setModule', mode: 'develop' }, false);
  if (k === 'z') return resolved({ type: 'zoomToggle100' }, false);
  if (e.key === '[') return resolved({ type: 'brushSmaller' }, false);
  if (e.key === ']') return resolved({ type: 'brushLarger' }, false);
  if (e.key === 'Escape') return resolved({ type: 'escape' }, false);
  if (e.key === 'Enter' && ctx.activeTool === 'crop') return resolved({ type: 'exitCrop' }, false);
  if (['0', '1', '2', '3', '4', '5'].includes(e.key)) return resolved({ type: 'rate', stars: parseInt(e.key, 10) }, false);
  if (k === 'p') return resolved({ type: 'flag', flag: 'picked' }, false);
  if (k === 'x') return resolved({ type: 'flag', flag: 'rejected' }, false);
  if (k === 'u') return resolved({ type: 'flag', flag: 'none' }, false);
  return null;
}
