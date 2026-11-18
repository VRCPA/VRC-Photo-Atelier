/** Immutable snapshot history. Call push once at pointerup, not on pointermove. */
export interface ComicHistory<T> { readonly snapshots: readonly T[]; readonly index: number; readonly limit: number }

/** Start a history with a detached copy of the initial value. Limit includes the current state. */
export function createHistory<T>(initial: T, limit = 100): ComicHistory<T> {
  return { snapshots: [structuredClone(initial)], index: 0, limit: Math.max(1, Math.min(100, Math.floor(limit) || 100)) };
}
/** Commit a detached snapshot, discarding redo states after a divergent edit. */
export function push<T>(history: ComicHistory<T>, value: T): ComicHistory<T> {
  const snapshots = [...history.snapshots.slice(0, history.index + 1), structuredClone(value)].slice(-history.limit);
  return { ...history, snapshots, index: snapshots.length - 1 };
}
/** Whether a previous committed snapshot is available. */
export function canUndo<T>(history: ComicHistory<T>): boolean { return history.index > 0; }
/** Whether a later committed snapshot is available. */
export function canRedo<T>(history: ComicHistory<T>): boolean { return history.index + 1 < history.snapshots.length; }
/** Move the immutable history cursor one step backwards. */
export function undo<T>(history: ComicHistory<T>): ComicHistory<T> { return canUndo(history) ? { ...history, index: history.index - 1 } : history; }
/** Move the immutable history cursor one step forwards. */
export function redo<T>(history: ComicHistory<T>): ComicHistory<T> { return canRedo(history) ? { ...history, index: history.index + 1 } : history; }
/** Select a revision without removing either side of the timeline. */
export function jumpTo<T>(history: ComicHistory<T>, index: number): ComicHistory<T> {
  return Number.isInteger(index) && index >= 0 && index < history.snapshots.length && index !== history.index
    ? { ...history, index } : history;
}
/** Return a detached working value, protecting committed history from live drag mutations. */
export function current<T>(history: ComicHistory<T>): T { return structuredClone(history.snapshots[history.index]); }
