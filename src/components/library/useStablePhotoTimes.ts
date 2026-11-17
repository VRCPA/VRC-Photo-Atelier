import { useEffect, useRef, useState } from 'react';
import type { PhotoItem } from '../../types/editor';

export function captureTimestamp(photo: PhotoItem): number {
  const captured = photo.vrc?.takenAt ? Date.parse(photo.vrc.takenAt) : NaN;
  return Number.isFinite(captured) ? captured : photo.mtime ?? 0;
}

/** Freeze existing date keys while scrolling; publish all changed keys together after 500ms idle. */
export function useStablePhotoTimes(photos: PhotoItem[], container: React.RefObject<HTMLDivElement | null>, workspace: string | null, enabled = true) {
  const [times, setTimes] = useState<ReadonlyMap<string, number>>(() => new Map());
  const latest = useRef(photos); latest.current = photos;
  const lastScroll = useRef(-Infinity), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const flush = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        setTimes(previous => {
          const next = new Map(latest.current.map(photo => [photo.id, captureTimestamp(photo)]));
          return next.size === previous.size && [...next].every(([id, time]) => previous.get(id) === time) ? previous : next;
        });
      }, Math.max(0, 500 - (performance.now() - lastScroll.current)));
    };
    const scroll = () => { lastScroll.current = performance.now(); flush(); };
    const el = container.current;
    el?.addEventListener('scroll', scroll, { passive: true }); flush();
    return () => { el?.removeEventListener('scroll', scroll); if (timer.current) clearTimeout(timer.current); };
  }, [photos, container, workspace, enabled]);
  return times;
}
