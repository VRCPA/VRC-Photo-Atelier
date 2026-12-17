import React, { useLayoutEffect, useRef, useState } from 'react';

export interface GridRange { first: number; end: number; overscanEnd: number }

/** Keep DOM nodes and image requests proportional to the viewport, not the catalog. */
export function VirtualGrid<T>({ items, renderItem, getKey, minWidth = 200, imageRatio = 3 / 2, rowExtra = 122, onRangeChange }: {
  items: T[]; renderItem: (item: T) => React.ReactNode; getKey?: (item: T, index: number) => React.Key; minWidth?: number; imageRatio?: number; rowExtra?: number;
  onRangeChange?: (range: GridRange) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reported = useRef<GridRange | null>(null);
  const [view, setView] = useState({ width: 0, top: 0, height: 800 });
  useLayoutEffect(() => {
    const el = ref.current;
    const scroller = el?.closest('.library-grid-view') as HTMLElement | null;
    if (!el || !scroller) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const a = el.getBoundingClientRect(), b = scroller.getBoundingClientRect();
      setView({ width: el.clientWidth, top: Math.max(0, b.top - a.top), height: scroller.clientHeight });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(el); observer.observe(scroller);
    scroller.addEventListener('scroll', schedule, { passive: true });
    measure();
    return () => { observer.disconnect(); scroller.removeEventListener('scroll', schedule); cancelAnimationFrame(frame); };
  }, []);
  const columns = Math.max(1, Math.floor((view.width + 16) / (minWidth + 16)));
  const width = Math.max(0, (view.width - (columns - 1) * 16) / columns);
  const stride = width / imageRatio + rowExtra;
  const rows = Math.ceil(items.length / columns);
  const first = Math.min(Math.max(0, rows - 1), Math.max(0, Math.floor(view.top / stride) - 1));
  const end = Math.min(rows, Math.ceil((view.top + view.height) / stride) + 1);
  useLayoutEffect(() => {
    if (view.width <= 0) return;
    const visibleFirst = Math.min(Math.max(0, rows - 1), Math.floor(view.top / stride));
    const visibleEnd = Math.min(rows, Math.ceil((view.top + view.height) / stride));
    const range = { first: Math.min(items.length, visibleFirst * columns),
      end: Math.min(items.length, visibleEnd * columns), overscanEnd: Math.min(items.length, (visibleEnd + 2) * columns) };
    const previous = reported.current;
    if (previous && previous.first === range.first && previous.end === range.end && previous.overscanEnd === range.overscanEnd) return;
    reported.current = range;
    onRangeChange?.(range);
  }, [view, columns, stride, rows, items.length, onRangeChange]);
  return <div ref={ref} className="virtual-library-grid" style={{ position: 'relative', height: rows * stride }}>
    {view.width > 0 && items.slice(first * columns, end * columns).map((item, offset) => {
      const index = first * columns + offset;
      return <div key={getKey ? getKey(item, index) : index} style={{ position: 'absolute', top: Math.floor(index / columns) * stride,
        left: (index % columns) * (width + 16), width, height: stride - 22 }}>{renderItem(item)}</div>;
    })}
  </div>;
}
