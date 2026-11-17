import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export type ThumbState = 'loading' | 'loaded' | 'error';

/** Also handles images completed from cache before React receives an onLoad event. */
export function useThumbState(src: string) {
  const ref = useRef<HTMLImageElement>(null);
  const [result, setResult] = useState<{ src: string; state: ThumbState }>({ src, state: 'loading' });
  const inspect = useCallback(() => {
    const img = ref.current;
    if (!img || img.getAttribute('src') !== src) return;
    const state = img.complete ? img.naturalWidth > 0 ? 'loaded' : 'error' : 'loading';
    setResult(previous => previous.src === src && previous.state === state ? previous : { src, state });
  }, [src]);
  useLayoutEffect(() => {
    const img = ref.current;
    // The previous source's cleanup can run after React updates the src attribute.
    if (img && img.getAttribute('src') !== src) img.setAttribute('src', src);
    inspect();
    return () => {
      // Explicitly release Chromium's request when virtualized cards leave the DOM.
      if (img) img.src = '';
    };
  }, [src, inspect]);
  return { ref, state: result.src === src ? result.state : 'loading' as ThumbState,
    onLoad: inspect, onError: inspect };
}
