/**
 * VL2 设置的本地状态：写入后先显示新值，等 OSCQuery 读回确认（或 8 秒超时）再跟随远端。
 * 连续拖动的数值（对焦距离）按 50ms 节流发送。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { liveCamActions } from './session';
import type { LiveCamErrorCode, Vl2SettingName, Vl2Settings } from './types';

const ACK_TIMEOUT_MS = 8000;
const SEND_THROTTLE_MS = 50;

type Value = boolean | number;
const same = (a: Value | null | undefined, b: Value) =>
  typeof b === 'boolean' ? a === b : typeof a === 'number' && Math.abs(a - b) < 0.004;

export function useVl2Settings(remote: Vl2Settings | null, onError: (code: LiveCamErrorCode) => void): {
  settings: Vl2Settings | null;
  setVl2: (name: Vl2SettingName, value: Value) => void;
} {
  const [pending, setPending] = useState<Partial<Record<Vl2SettingName, { value: Value; expires: number }>>>({});
  const timers = useRef(new Map<Vl2SettingName, { timer: ReturnType<typeof setTimeout> | null; last: number; value: Value }>());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // 读回确认或超时后清掉本地值
  useEffect(() => {
    const now = Date.now();
    setPending((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of Object.keys(prev) as Vl2SettingName[]) {
        const p = prev[key]!;
        if (p.expires <= now || (remote && same(remote[key], p.value))) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [remote]);

  useEffect(() => () => {
    for (const t of timers.current.values()) if (t.timer) clearTimeout(t.timer);
  }, []);

  const send = useCallback((name: Vl2SettingName, value: Value) => {
    void liveCamActions.setVl2(name, value).then((res) => {
      if (!res.ok && res.error) {
        setPending((prev) => {
          const next = { ...prev };
          delete next[name];
          return next;
        });
        onErrorRef.current(res.error);
      }
    });
  }, []);

  const setVl2 = useCallback((name: Vl2SettingName, value: Value) => {
    setPending((prev) => ({ ...prev, [name]: { value, expires: Date.now() + ACK_TIMEOUT_MS } }));
    const entry = timers.current.get(name) ?? { timer: null, last: -Infinity, value };
    entry.value = value;
    timers.current.set(name, entry);
    const now = performance.now();
    if (now - entry.last >= SEND_THROTTLE_MS) {
      entry.last = now;
      send(name, value);
    } else if (!entry.timer) {
      entry.timer = setTimeout(() => {
        entry.timer = null;
        entry.last = performance.now();
        send(name, entry.value);
      }, SEND_THROTTLE_MS - (now - entry.last));
    }
  }, [send]);

  const settings = useMemo(() => {
    if (!remote) return null;
    const merged = { ...remote };
    for (const key of Object.keys(pending) as Vl2SettingName[]) {
      if (merged[key] === null) continue;
      (merged as Record<Vl2SettingName, Value | null>)[key] = pending[key]!.value;
    }
    return merged;
  }, [remote, pending]);

  return { settings, setVl2 };
}
