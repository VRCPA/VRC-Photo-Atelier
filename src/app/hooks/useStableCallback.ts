import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Returns a function with a stable identity that always calls the latest `fn`.
 * Use it for handlers passed to memoized children so a parent re-render
 * (e.g. every slider tick) does not invalidate their props.
 * Do not call the returned function during render.
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/**
 * Stable per-key setters: `setter('toneCurve')` returns the same function on every render,
 * which calls the latest `update({ toneCurve: value })`.
 */
export function useFieldSetters<T extends object>(update: (patch: Partial<T>) => void) {
  const stableUpdate = useStableCallback(update);
  const cache = useRef(new Map<keyof T, (value: unknown) => void>());
  return useCallback(<K extends keyof T>(key: K): ((value: T[K]) => void) => {
    let fn = cache.current.get(key);
    if (!fn) {
      fn = (value: unknown) => stableUpdate({ [key]: value } as unknown as Partial<T>);
      cache.current.set(key, fn);
    }
    return fn as (value: T[K]) => void;
  }, [stableUpdate]);
}
