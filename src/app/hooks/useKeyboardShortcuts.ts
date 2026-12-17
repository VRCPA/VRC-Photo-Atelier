import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { BrushSettings } from '../../components/MaskingPanel';
import type { GuideHost } from '../../guide/bridge';
import { isGuideActive } from '../../guide/store';
import { t } from '../../i18n';
import type { ModuleMode, PhotoItem } from '../../types/editor';
import { resolveShortcut, type ShortcutContext } from '../shortcuts';
import { clampPan, zoomAroundPoint } from './useViewport';

interface KeyboardActions {
  save: () => void;
  saveAll: () => void;
  importPhotos: () => void;
}

interface KeyboardShortcutsOptions {
  actions: KeyboardActions;
  currentPhoto: Pick<PhotoItem, 'id'>;
  hasPhoto: boolean;
  studioVisible: boolean;
  moduleMode: ModuleMode;
  activeTool: ShortcutContext['activeTool'];
  guideHost: RefObject<GuideHost>;
  outDims: { w: number };
  viewportSize: { w: number; h: number };
  cssW: number;
  cssH: number;
  dpr: number;
  zoom: number;
  pan: { x: number; y: number };
  cursorUvRef: RefObject<{ u: number; v: number } | null>;
  maxZoom: number;
  zoom100: number;
  setZoom: Dispatch<SetStateAction<number>>;
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  setBrush: Dispatch<SetStateAction<BrushSettings>>;
  setActiveTool: Dispatch<SetStateAction<ShortcutContext['activeTool']>>;
  setModuleMode: (mode: ModuleMode) => void;
  setSettingsOpen: (open: boolean) => void;
  setBypassPreview: (bypass: boolean) => void;
  setSplitCompare: Dispatch<SetStateAction<boolean>>;
  setShowClipping: Dispatch<SetStateAction<boolean>>;
  setWbPickerActive: Dispatch<SetStateAction<boolean>>;
  setSamplingColor: (active: boolean) => void;
  openExport: () => void;
  toggleMaskOverlay: () => void;
  handleUndo: () => void;
  handleRedo: () => void;
  handleCopySettings: () => void;
  handlePasteSettings: () => void;
  updatePhotoMeta: (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag'>>) => void;
  showToast: (message: string) => void;
}

interface KeyboardShortcuts {
  altDown: boolean;
  setAltDown: (down: boolean) => void;
  spaceDown: boolean;
  setSpaceDown: (down: boolean) => void;
  spaceDownRef: RefObject<boolean>;
}

export function useKeyboardShortcuts({
  actions, currentPhoto, hasPhoto, studioVisible, moduleMode, activeTool, guideHost, outDims, viewportSize, cssW, cssH, dpr,
  zoom, pan, cursorUvRef, maxZoom, zoom100,
  setZoom, setPan, setBrush, setActiveTool, setModuleMode, setSettingsOpen, setBypassPreview, setSplitCompare,
  setShowClipping, setWbPickerActive, setSamplingColor, openExport, toggleMaskOverlay,
  handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast,
}: KeyboardShortcutsOptions): KeyboardShortcuts {
  const [altDown, setAltDown] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const spaceDownRef = useRef(false);
  const keyActionsRef = useRef(actions);
  keyActionsRef.current = actions;
  const viewRef = useRef({ zoom, pan, cursorUvRef, cssW, cssH, viewportSize, zoom100 });
  viewRef.current = { zoom, pan, cursorUvRef, cssW, cssH, viewportSize, zoom100 };

  useEffect(() => {
    const isTextField = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
      if (el.tagName !== 'INPUT') return false;
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      // 滑块、复选框和按钮获得焦点时仍允许全局快捷键。
      return !['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(type);
    };

    const isInteractiveControl = (t: EventTarget | null) => {
      if (!(t instanceof Element)) return false;
      return !!t.closest('button, a[href], input, select, textarea, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="option"], [role="slider"]');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const shortcut = resolveShortcut(e, {
        studioVisible, moduleMode, activeTool, hasPhoto,
        get guideActive() { return isGuideActive(); },
        get dialogOpen() {
          return !!document.querySelector('.modal__backdrop:not([data-exiting="true"]) :is([role="dialog"], [role="alertdialog"])');
        },
        get menuOpen() {
          return !!document.querySelector('.ctx-menu, .tag-filter-pop, [role="menu"]:not([data-exiting="true"]), [role="listbox"]:not([data-exiting="true"])');
        },
        get targetIsTextField() { return isTextField(e.target); },
        get targetIsInteractiveControl() { return isInteractiveControl(e.target); },
        get targetInGuideCardButton() {
          return e.target instanceof Element && !!e.target.closest('.guide-card button');
        },
      });
      if (!shortcut) return;
      const { action, preventDefault } = shortcut;
      if (preventDefault && action.type !== 'altDown') e.preventDefault();
      switch (action.type) {
        case 'none': return;
        case 'openManual': guideHost.current.openManual(); return;
        case 'openSettings': setSettingsOpen(true); return;
        case 'setModule': setModuleMode(action.mode); return;
        case 'save': keyActionsRef.current.save(); return;
        case 'saveAll': keyActionsRef.current.saveAll(); return;
        case 'spaceDown':
          // 按住空格 = 抓手平移，同时阻止空格“点击”聚焦的按钮
          if (!spaceDownRef.current) {
            spaceDownRef.current = true;
            setSpaceDown(true);
          }
          return;
        case 'zoomIn':
          setZoom((z) => Math.min(maxZoom, z * 1.25));
          return;
        case 'zoomOut': {
          const v = viewRef.current;
          const nextZoom = Math.max(0.5, v.zoom / 1.25);
          setZoom(nextZoom);
          setPan((prev) => clampPan(prev, nextZoom, v.cssW, v.cssH, v.viewportSize));
          return;
        }
        case 'zoomReset':
          setZoom(1);
          setPan({ x: 0, y: 0 });
          return;
        case 'importPhotos': keyActionsRef.current.importPhotos(); return;
        case 'openExport': openExport(); return;
        case 'altDown':
          setAltDown(true);
          e.preventDefault();
          return;
        case 'undo': handleUndo(); return;
        case 'redo': handleRedo(); return;
        case 'copySettings': handleCopySettings(); return;
        case 'pasteSettings': handlePasteSettings(); return;
        case 'bypassPreview': setBypassPreview(true); return;
        case 'toggleSplit': setSplitCompare((v) => !v); return;
        case 'toggleClipping': setShowClipping((v) => !v); return;
        case 'toggleMaskOverlay': toggleMaskOverlay(); return;
        case 'toggleCrop': setActiveTool((t) => (t === 'crop' ? 'develop' : 'crop')); return;
        case 'toggleMask': setActiveTool((t) => (t === 'mask' ? 'develop' : 'mask')); return;
        case 'toggleWhiteBalance': setWbPickerActive((v) => !v); return;
        case 'zoomToggle100': {
          const v = viewRef.current;
          if (v.zoom > 1.01) {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            return;
          }
          const nextZoom = v.zoom100;
          const uv = v.cursorUvRef.current;
          const inBounds = uv && uv.u >= 0 && uv.u <= 1 && uv.v >= 0 && uv.v <= 1;
          const focus = inBounds
            ? {
                x: v.pan.x + (uv.u - 0.5) * v.cssW * v.zoom,
                y: v.pan.y + (uv.v - 0.5) * v.cssH * v.zoom,
              }
            : { x: 0, y: 0 };
          setZoom(nextZoom);
          setPan(zoomAroundPoint(focus, v.zoom, nextZoom, v.pan, v.cssW, v.cssH, v.viewportSize));
          return;
        }
        case 'brushSmaller':
          setBrush((b) => ({ ...b, radius: Math.max(0.003, b.radius / 1.15) }));
          return;
        case 'brushLarger':
          setBrush((b) => ({ ...b, radius: Math.min(0.3, b.radius * 1.15) }));
          return;
        case 'escape':
          setWbPickerActive(false);
          setSamplingColor(false);
          if (activeTool === 'crop') setActiveTool('develop');
          return;
        case 'exitCrop': setActiveTool('develop'); return;
        case 'rate':
          updatePhotoMeta(currentPhoto.id, { rating: action.stars });
          showToast(action.stars === 0 ? t('toast.ratingCleared') : t('toast.rated', { n: action.stars }));
          return;
        case 'flag': updatePhotoMeta(currentPhoto.id, { flag: action.flag }); return;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') setBypassPreview(false);
      if (e.key === 'Alt') setAltDown(false);
      if (e.key === ' ') {
        spaceDownRef.current = false;
        setSpaceDown(false);
      }
    };
    const onBlur = () => {
      setAltDown(false);
      spaceDownRef.current = false;
      setSpaceDown(false);
      setBypassPreview(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [currentPhoto.id, hasPhoto, handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast, activeTool, outDims.w, cssW, dpr, maxZoom, moduleMode, studioVisible, toggleMaskOverlay]);


  return { altDown, setAltDown, spaceDown, setSpaceDown, spaceDownRef };
}
