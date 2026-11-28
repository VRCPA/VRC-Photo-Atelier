export type ExportTaskKind = 'image' | 'compare' | 'timelapse';
export type ExportTaskStage = 'prepare' | 'render' | 'encode' | 'write';

export interface ExportTaskState {
  id: string;
  kind: ExportTaskKind;
  status: 'running' | 'failed';
  stage: ExportTaskStage;
  progress: number;
  photoName: string;
  error?: string;
}

export interface ExportTaskMeta {
  kind: ExportTaskKind;
  photoName: string;
}

export interface ExportTaskContext {
  signal: AbortSignal;
  setStage: (stage: ExportTaskStage, progress: number) => void;
}

export type ExportTaskExecutor = (ctx: ExportTaskContext) => Promise<'done' | 'canceled'>;
export type ExportTaskRunResult =
  | { started: false }
  | { started: true; status: 'done' | 'canceled' | 'failed' };

export interface ExportTaskRunner {
  getState: () => ExportTaskState | null;
  subscribe: (listener: (state: ExportTaskState | null) => void) => () => void;
  isBusy: () => boolean;
  run: (meta: ExportTaskMeta, executor: ExportTaskExecutor) => Promise<ExportTaskRunResult>;
  cancel: () => void;
  retry: () => Promise<ExportTaskRunResult>;
  dismiss: () => void;
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return String(error);
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

/** A single export owns the slot until its executor has finished releasing resources. */
export function createExportTaskRunner(): ExportTaskRunner {
  let state: ExportTaskState | null = null;
  let controller: AbortController | null = null;
  let retryFn: (() => Promise<ExportTaskRunResult>) | null = null;
  let nextId = 0;
  const listeners = new Set<(state: ExportTaskState | null) => void>();

  const publish = (next: ExportTaskState | null) => {
    state = next === null ? null : Object.freeze(next);
    for (const listener of [...listeners]) {
      // Observers cannot turn a successful write into a failed/retryable export.
      try { listener(state); } catch { /* observer errors do not change task ownership */ }
    }
  };

  const isBusy = () => state?.status === 'running';

  const run = async (meta: ExportTaskMeta, executor: ExportTaskExecutor): Promise<ExportTaskRunResult> => {
    if (isBusy()) return { started: false };
    const snapshot = { ...meta };
    const active = new AbortController();
    const initial: ExportTaskState = {
      ...snapshot,
      id: `export-${++nextId}`,
      status: 'running',
      stage: 'prepare',
      progress: 0.05,
    };
    controller = active;
    retryFn = null;
    publish(initial);

    try {
      active.signal.throwIfAborted();
      const result = await executor({
        signal: active.signal,
        setStage: (stage, progress) => {
          if (controller !== active || active.signal.aborted || state?.id !== initial.id || state.status !== 'running') return;
          publish({
            ...state,
            stage,
            progress: Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : state.progress,
          });
        },
      });
      const status = active.signal.aborted || result === 'canceled' ? 'canceled' : 'done';
      controller = null;
      retryFn = null;
      publish(null);
      return { started: true, status };
    } catch (error) {
      controller = null;
      if (active.signal.aborted || isAbortError(error)) {
        retryFn = null;
        publish(null);
        return { started: true, status: 'canceled' };
      }
      // Capture the original metadata and executor, including its export-option snapshot.
      retryFn = () => run(snapshot, executor);
      publish({ ...(state ?? initial), status: 'failed', error: errorMessage(error) });
      return { started: true, status: 'failed' };
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    isBusy,
    run,
    cancel: () => { controller?.abort(); },
    retry: () => retryFn && !isBusy() ? retryFn() : Promise.resolve({ started: false }),
    dismiss() {
      if (isBusy()) return;
      retryFn = null;
      publish(null);
    },
  };
}
