import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@heroui/react';
import { isGuideActive, useGuideState } from '../../guide/store';
import { useT } from '../../i18n';

export interface ManualHintProps {
  onOpenManual?: (topicId?: string) => void;
}

const HINT_SEEN_KEY = 'vrcpa.guide.hintSeen';
const hintListeners = new Set<() => void>();
let hintSeen = false;

export function markManualHintSeen(): void {
  writeHintSeen();
  hintListeners.forEach((listener) => listener());
}
const SHOW_DELAY_MS = 1500;
const AUTO_HIDE_MS = 12000;
const MANUAL_BUTTON_SELECTOR = '[data-guide="top-manual"]';
const OPEN_MODAL_SELECTOR =
  '.modal__backdrop [role="dialog"]:not([data-exiting="true"]), .modal__backdrop [role="alertdialog"]:not([data-exiting="true"])';

function readHintSeen(): boolean {
  try {
    return hintSeen || localStorage.getItem(HINT_SEEN_KEY) === '1';
  } catch {
    return hintSeen;
  }
}

function writeHintSeen(): void {
  hintSeen = true;
  try {
    localStorage.setItem(HINT_SEEN_KEY, '1');
  } catch {
    /* Private storage may be unavailable. */
  }
}

function hasOpenDialog(): boolean {
  return !!document.querySelector(OPEN_MODAL_SELECTOR);
}

function measureManualAnchor(): { left: number; top: number } | null {
  const trigger = document.querySelector<HTMLElement>(MANUAL_BUTTON_SELECTOR);
  if (!trigger) return null;
  const rect = trigger.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const maxLeft = Math.max(8, document.documentElement.clientWidth - 308);
  return {
    left: Math.max(8, Math.min(Math.round(rect.left), maxLeft)),
    top: Math.round(rect.bottom + 8),
  };
}

export const ManualHint: React.FC<ManualHintProps> = ({ onOpenManual: _onOpenManual }) => {
  const t = useT();
  const guideState = useGuideState();
  const [visible, setVisible] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const hide = () => setVisible(false);
    hintListeners.add(hide);
    return () => { hintListeners.delete(hide); };
  }, []);

  const dismiss = useCallback(() => {
    writeHintSeen();
    setVisible(false);
  }, []);

  // 首次进入主界面 1500ms 后显示（未看过、无弹窗、无引导运行）
  useEffect(() => {
    if (readHintSeen()) return;
    let cancelled = false;
    const onEarlyManualClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(MANUAL_BUTTON_SELECTOR)) {
        cancelled = true;
        window.clearTimeout(timer);
        writeHintSeen();
      }
    };
    document.addEventListener('click', onEarlyManualClick, true);
    const timer = window.setTimeout(() => {
      if (cancelled || readHintSeen() || isGuideActive() || hasOpenDialog()) return;
      const anchor = measureManualAnchor();
      if (!anchor) return;
      setPos(anchor);
      setVisible(true);
    }, SHOW_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('click', onEarlyManualClick, true);
    };
  }, []);

  // 显示期间的消失条件与窗口 resize 重算位置
  useEffect(() => {
    if (!visible) return;
    const autoTimer = window.setTimeout(dismiss, AUTO_HIDE_MS);
    const onResize = () => {
      const anchor = measureManualAnchor();
      if (anchor) setPos(anchor);
      else setVisible(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      }
    };
    const onDocumentClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(MANUAL_BUTTON_SELECTOR)) dismiss();
    };
    const observer = new MutationObserver(() => {
      if (hasOpenDialog()) dismiss();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-exiting', 'role'],
    });
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocumentClick, true);
    return () => {
      window.clearTimeout(autoTimer);
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('click', onDocumentClick, true);
    };
  }, [visible, dismiss]);

  // 引导启动时立即收起提示
  useEffect(() => {
    if (visible && guideState.topicId !== null) dismiss();
  }, [visible, guideState.topicId, dismiss]);

  if (!visible || !pos) return null;

  return createPortal(
    <div className="guide-hint" role="status" style={{ left: pos.left, top: pos.top }}>
      <span className="guide-hint-text">{t('guide.hint')}</span>
      <Button size="sm" variant="ghost" className="guide-hint-btn" onPress={dismiss}>{t('guide.hintDismiss')}</Button>
    </div>,
    document.body,
  );
};
