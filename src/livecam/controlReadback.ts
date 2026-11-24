const ACK_EPSILON = 0.004;
const ACK_TIMEOUT_MS = 8000;

/** Hold each locally edited field until OSCQuery reflects it or the write times out. */
export function createControlReadback<T extends Record<keyof T, number>>() {
  const pending = new Map<keyof T, { value: number; expires: number }>();
  return {
    remember(patch: Partial<T>, now = performance.now()) {
      for (const key of Object.keys(patch) as (keyof T)[]) {
        const value = patch[key];
        if (typeof value === 'number') pending.set(key, { value, expires: now + ACK_TIMEOUT_MS });
      }
    },
    merge(local: T, remote: T, now = performance.now()): T {
      const next = { ...remote };
      for (const [key, write] of pending) {
        const acknowledged = Math.abs(remote[key] - write.value) <= ACK_EPSILON;
        if (acknowledged || now < write.expires) next[key] = local[key];
        if (acknowledged || now >= write.expires) pending.delete(key);
      }
      return next;
    },
    clear() {
      pending.clear();
    },
  };
}
