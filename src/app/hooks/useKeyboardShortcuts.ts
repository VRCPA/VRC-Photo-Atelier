import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { BrushSettings } from '../../components/MaskingPanel';
import type { GuideHost } from '../../guide/bridge';
import { isGuideActive } from '../../guide/store';
import { t } from '../../i18n';
import type { ModuleMode, PhotoItem } from '../../types/editor';
import { resolveShortcut, type ShortcutContext } from '../shortcuts';

interface KeyboardActions {
  save: () => void;
  saveAll: () => void;
  importPhotos: () => void;
  exportX: () => void;
}

interface KeyboardShortcutsOptions {
  actions: KeyboardActions;
  currentPhoto: Pick<PhotoItem, 'id'>;
  studioVisible: boolean;
  moduleMode: ModuleMode;
  activeTool: ShortcutContext['activeTool'];
  guideHost: RefObject<GuideHost>;
  outDims: { w: number };
  cssW: number;
  dpr: number;
  maxZoom: number;
  zoom100: number;
  setZoom: Dispatch<SetStateAction<number>>;
  setPan: (point: { x: number; y: number }) => void;
  setBrush: Dispatch<SetStateAction<BrushSettings>>;
  setActiveTool: Dispatch<SetStateAction<ShortcutContext['activeTool']>>;
  setModuleMode: (mode: ModuleMode) => void;
  setSettingsOpen: (open: boolean) => void;
  setBypassPreview: (bypass: boolean) => void;
  setSplitCompare: Dispatch<SetStateAction<boolean>>;
  setShowClipping: Dispatch<SetStateAction<boolean>>;
  setWbPickerActive: Dispatch<SetStateAction<boolean>>;
  setSamplingColor: (active: boolean) => void;
  openExport: (forX: boolean) => void;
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
  actions, currentPhoto, studioVisible, moduleMode, activeTool, guideHost, outDims, cssW, dpr, maxZoom, zoom100,
  setZoom, setPan, setBrush, setActiveTool, setModuleMode, setSettingsOpen, setBypassPreview, setSplitCompare,
  setShowClipping, setWbPickerActive, setSamplingColor, openExport, toggleMaskOverlay,
  handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast,
}: KeyboardShortcutsOptions): KeyboardShortcuts {
  const [altDown, setAltDown] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const spaceDownRef = useRef(false);
  const keyActionsRef = useRef(actions);
  keyActionsRef.current = actions;

  useEffect(() => {
    const isTextField = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
      if (el.tagName !== 'INPUT') return false;
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      // 滑块 / 复选框 / 按钮获得焦点时快捷键照常生效（之前拖完滑块必须点一下界面才能撤销）
      return !['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(type);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const shortcut = resolveShortcut(e, {
        studioVisible, moduleMode, activeTool,
        get guideActive() { return isGuideActive(); },
        get dialogOpen() { return !!document.querySelector('.modal__backdrop [role="dialog"]'); },
        get targetIsTextField() { return isTextField(e.target); },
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
        case 'zoomOut':
          setZoom((z) => {
            const n = Math.max(0.5, z / 1.25);
            if (n <= 1) setPan({ x: 0, y: 0 });
            return n;
          });
          return;
        case 'zoomReset':
          setZoom(1);
          setPan({ x: 0, y: 0 });
          return;
        case 'importPhotos': keyActionsRef.current.importPhotos(); return;
        case 'openExport': openExport(false); return;
        case 'exportX': keyActionsRef.current.exportX(); return;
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
        case 'zoomToggle100':
          setZoom((z) => (z > 1.01 ? 1 : zoom100));
          setPan({ x: 0, y: 0 });
          return;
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
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [currentPhoto.id, handleUndo, handleRedo, handleCopySettings, handlePasteSettings, updatePhotoMeta, showToast, activeTool, outDims.w, cssW, dpr, maxZoom, moduleMode, studioVisible, toggleMaskOverlay]);


  return { altDown, setAltDown, spaceDown, setSpaceDown, spaceDownRef };
}
