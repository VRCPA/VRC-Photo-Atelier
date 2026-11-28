import { useEffect, useLayoutEffect, useRef } from 'react';

type LibraryAnchor = {
  key: string;
  index: number;
  offset: number;
  columns: number;
  stride: number;
  resetKey: string;
};

/** Preserve the first visible card when progressive filtering inserts earlier matches. */
export function useLibraryAnchor(container: React.RefObject<HTMLDivElement | null>, keys: string[], resetKey: string) {
  const previous = useRef<LibraryAnchor | null>(null);
  const latestKeys = useRef(keys);
  latestKeys.current = keys;
  const latestResetKey = useRef(resetKey);
  latestResetKey.current = resetKey;
  const scheduleIdle = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let frame = 0;
    let pending = false;
    const capture = () => {
      pending = false;
      const grid = el.querySelector<HTMLElement>('.virtual-library-grid');
      const top = el.getBoundingClientRect().top;
      if (!grid || el.scrollTop <= 0) { previous.current = null; return; }
      for (const wrapper of grid.children) {
        const node = wrapper as HTMLElement, rect = node.getBoundingClientRect();
        if (rect.bottom <= top || rect.top >= top + el.clientHeight) continue;
        const title = node.querySelector<HTMLElement>('.library-card-title,.library-folder-title')?.title;
        if (!title) continue;
        const index = latestKeys.current.indexOf(title);
        if (index < 0) continue;
        previous.current = {
          key: title,
          index,
          offset: rect.top - top,
          columns: Math.max(1, Math.round((grid.clientWidth + 16) / (rect.width + 16))),
          stride: parseFloat(node.style.height) + 22,
          resetKey: latestResetKey.current,
        };
        return;
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      pending = true;
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(capture); });
    };
    scheduleIdle.current = () => { if (!pending) schedule(); };
    schedule();
    el.addEventListener('scroll', schedule, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scheduleIdle.current = null;
      el.removeEventListener('scroll', schedule);
    };
  }, [container]);

  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const anchor = previous.current;
    if (anchor && anchor.resetKey === resetKey && el.scrollTop > 0) {
      const index = keys.indexOf(anchor.key);
      if (index >= 0 && index !== anchor.index) {
        el.scrollTop += (Math.floor(index / anchor.columns) - Math.floor(anchor.index / anchor.columns)) * anchor.stride;
        previous.current = { ...anchor, index };
      }
    }
    scheduleIdle.current?.();
  }, [keys, resetKey, container]);
}
