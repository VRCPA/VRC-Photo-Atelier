import { useCallback, useEffect, useRef, useState } from 'react';
import { createControlReadback } from './controlReadback';
import { liveCamActions } from './session';
import type { LiveLens } from './types';

const DEFAULT_LENS: LiveLens = { zoom: 0, aperture: 0, exposure: 0.5 };
const SEND_THROTTLE_MS = 33;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function useLiveLens(remoteLens: LiveLens | null, context: string | null, version: number): {
  lens: LiveLens;
  setLens: (patch: Partial<LiveLens>) => void;
} {
  const [lens, setLensState] = useState<LiveLens>(() => (remoteLens ? { ...remoteLens } : { ...DEFAULT_LENS }));
  const [readback] = useState(createControlReadback<LiveLens>);
  const contextRef = useRef(context);
  const remoteReadVersion = useRef(-1);
  const lensRef = useRef(lens);
  const lastSentAtRef = useRef<number>(-Infinity);
  const pendingPatchRef = useRef<Partial<LiveLens> | null>(null);
  const sendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showLens = useCallback((next: LiveLens) => {
    const previous = lensRef.current;
    if (next.zoom === previous.zoom && next.aperture === previous.aperture && next.exposure === previous.exposure) return;
    lensRef.current = next;
    setLensState(next);
  }, []);

  const flushSend = useCallback(() => {
    if (sendTimerRef.current !== null) {
      clearTimeout(sendTimerRef.current);
      sendTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    if (!patch) return;
    pendingPatchRef.current = null;
    lastSentAtRef.current = performance.now();
    liveCamActions.sendLens(patch);
  }, []);

  useEffect(() => {
    if (context !== contextRef.current) {
      contextRef.current = context;
      remoteReadVersion.current = -1;
      readback.clear();
      if (sendTimerRef.current !== null) clearTimeout(sendTimerRef.current);
      sendTimerRef.current = null;
      pendingPatchRef.current = null;
      lastSentAtRef.current = -Infinity;
    }
    if (!remoteLens || context === null || version === remoteReadVersion.current) return;
    remoteReadVersion.current = version;
    showLens(readback.merge(lensRef.current, remoteLens));
  }, [remoteLens, context, version, readback, showLens]);

  useEffect(() => () => flushSend(), [flushSend]);

  const setLens = useCallback(
    (patch: Partial<LiveLens>) => {
      const clean: Partial<LiveLens> = {};
      let hasAny = false;
      for (const k of ['zoom', 'aperture', 'exposure'] as const) {
        const val = patch[k];
        if (typeof val === 'number' && Number.isFinite(val)) {
          clean[k] = clamp01(val);
          hasAny = true;
        }
      }
      if (!hasAny) return;

      const now = performance.now();
      readback.remember(clean, now);
      showLens({ ...lensRef.current, ...clean });

      pendingPatchRef.current = { ...(pendingPatchRef.current ?? {}), ...clean };
      const elapsed = now - lastSentAtRef.current;
      if (elapsed >= SEND_THROTTLE_MS) {
        flushSend();
      } else if (sendTimerRef.current === null) {
        sendTimerRef.current = setTimeout(flushSend, Math.max(1, Math.ceil(SEND_THROTTLE_MS - elapsed)));
      }
    },
    [flushSend, readback, showLens],
  );

  return { lens, setLens };
}
