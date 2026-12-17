import type { ModuleMode, PhotoItem } from '../types/editor';

export interface ShortcutContext {
  studioVisible: boolean;
  moduleMode: ModuleMode;
  activeTool: 'develop' | 'crop' | 'mask' | 'layers';
  guideActive: boolean;
  dialogOpen: boolean;
  targetIsTextField: boolean;
  targetInGuideCardButton: boolean;
  /** 是否有照片可编辑/评分（默认 true 以兼容旧调用） */
  hasPhoto?: boolean;
  /** 焦点是否位于交互控件（按钮、开关、复选框等），避免 Space 劫持键盘激活 */
  targetIsInteractiveControl?: boolean;
  /** 是否有菜单/右键菜单/下拉列表浮层打开 */
  menuOpen?: boolean;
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
  if (ctx.menuOpen) return null;
  if ((e.key === ' ' || e.key === 'Enter') && ctx.targetInGuideCardButton) return null;

  const hasPhoto = ctx.hasPhoto ?? true;
  const inDevelop = ctx.moduleMode === 'develop';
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

  if (ctrl && k === 's') return hasPhoto ? resolved({ type: e.repeat ? 'none' : e.shiftKey ? 'saveAll' : 'save' }) : null;
  if (e.key === ' ') {
    if (!inDevelop || ctx.targetIsInteractiveControl) return null;
    return resolved({ type: 'spaceDown' });
  }
  if (ctrl && (e.key === '=' || e.key === '+')) return inDevelop ? resolved({ type: 'zoomIn' }) : null;
  if (ctrl && e.key === '-') return inDevelop ? resolved({ type: 'zoomOut' }) : null;
  if (ctrl && e.key === '0') return inDevelop ? resolved({ type: 'zoomReset' }) : null;
  if (ctrl && e.shiftKey && k === 'i') return resolved({ type: 'importPhotos' });
  if (ctrl && e.shiftKey && k === 'e') return hasPhoto ? resolved({ type: 'openExport' }) : null;
  if (e.key === 'Alt') return inDevelop ? resolved({ type: 'altDown' }) : null;
  if (ctrl && k === 'z') return inDevelop && hasPhoto ? resolved({ type: e.shiftKey ? 'redo' : 'undo' }) : null;
  if (ctrl && k === 'y') return inDevelop && hasPhoto ? resolved({ type: 'redo' }) : null;
  if (ctrl && e.shiftKey && k === 'c') return hasPhoto ? resolved({ type: 'copySettings' }) : null;
  if (ctrl && e.shiftKey && k === 'v') return hasPhoto ? resolved({ type: 'pasteSettings' }) : null;
  if (ctrl) return null;

  if (k === 'g') return resolved({ type: 'setModule', mode: 'library' }, false);
  if (k === 'd') return resolved({ type: 'setModule', mode: 'develop' }, false);

  if (inDevelop) {
    if (e.key === '\\') return hasPhoto ? resolved({ type: 'bypassPreview' }, false) : null;
    if (k === 'y') return hasPhoto ? resolved({ type: 'toggleSplit' }, false) : null;
    if (k === 'j') return hasPhoto ? resolved({ type: 'toggleClipping' }, false) : null;
    if (k === 'o') return hasPhoto ? resolved({ type: 'toggleMaskOverlay' }, false) : null;
    if (k === 'r') return hasPhoto ? resolved({ type: 'toggleCrop' }, false) : null;
    if (k === 'm') return hasPhoto ? resolved({ type: 'toggleMask' }, false) : null;
    if (k === 'w') return hasPhoto ? resolved({ type: 'toggleWhiteBalance' }, false) : null;
    if (k === 'z') return hasPhoto ? resolved({ type: 'zoomToggle100' }, false) : null;
    if (e.key === '[') return hasPhoto ? resolved({ type: 'brushSmaller' }, false) : null;
    if (e.key === ']') return hasPhoto ? resolved({ type: 'brushLarger' }, false) : null;
    if (e.key === 'Escape') return resolved({ type: 'escape' }, false);
    if (e.key === 'Enter' && ctx.activeTool === 'crop') return resolved({ type: 'exitCrop' }, false);
  }
  if (!hasPhoto) return null;
  if (['0', '1', '2', '3', '4', '5'].includes(e.key)) return resolved({ type: 'rate', stars: parseInt(e.key, 10) }, false);
  if (k === 'p') return resolved({ type: 'flag', flag: 'picked' }, false);
  if (k === 'x') return resolved({ type: 'flag', flag: 'rejected' }, false);
  if (k === 'u') return resolved({ type: 'flag', flag: 'none' }, false);
  return null;
}
