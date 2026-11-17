import { useLayoutEffect, useRef } from 'react';

/** Preserve the first visible card when progressive filtering inserts earlier matches. */
export function useLibraryAnchor(container: React.RefObject<HTMLDivElement | null>, keys: string[], resetKey: string) {
  const previous = useRef<{ key: string; index: number; offset: number; columns: number; stride: number; resetKey: string } | null>(null);
  const latestKeys = useRef(keys); latestKeys.current = keys;
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    let frame = 0;
    const capture = () => {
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
        previous.current = { key: title, index, offset: rect.top - top,
          columns: Math.max(1, Math.round((grid.clientWidth + 16) / (rect.width + 16))),
          stride: parseFloat(node.style.height) + 22, resetKey };
        return;
      }
    };
    const anchor = previous.current;
    if (anchor && anchor.resetKey === resetKey && el.scrollTop > 0) {
      const index = keys.indexOf(anchor.key);
      if (index >= 0 && index !== anchor.index) {
        el.scrollTop += (Math.floor(index / anchor.columns) - Math.floor(anchor.index / anchor.columns)) * anchor.stride;
      }
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = requestAnimationFrame(capture); }); };
    schedule();
    el.addEventListener('scroll', schedule, { passive: true });
    return () => { cancelAnimationFrame(frame); el.removeEventListener('scroll', schedule); };
  }, [keys, resetKey, container]);
}
