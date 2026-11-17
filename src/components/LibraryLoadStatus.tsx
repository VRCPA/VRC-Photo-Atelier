import React, { useEffect, useRef, useState } from 'react';
import { Button, ProgressBar } from '@heroui/react';
import { CircleAlert, CircleCheck, FolderSearch, Pause, RotateCcw } from 'lucide-react';
import type { MetaProgress, WorkspaceLoadState } from '../workspace/bridge';
import { LOCALE_TAG, getLocale, useT } from '../i18n';

/** Screen-reader text follows the latest value, but never more than once per second. */
export function useThrottledText(text: string, interval = 1000) {
  const [live, setLive] = useState(text);
  const latest = useRef(text);
  const lastCommit = useRef(0);
  latest.current = text;
  useEffect(() => {
    const now = Date.now();
    const due = lastCommit.current + interval;
    if (lastCommit.current === 0 || now >= due) {
      lastCommit.current = now;
      setLive(text);
      return;
    }
    const timer = window.setTimeout(() => {
      lastCommit.current = Date.now();
      setLive(latest.current);
    }, due - now);
    return () => window.clearTimeout(timer);
  }, [text, interval]);
  return live;
}

/** Inline feedback only: never covers photos or traps focus while the scan runs. */
export function LibraryLoadStatus({ state, centered, onStop, onRetry, meta: metaProp, metaProgress, onRetryMeta }: {
  state: WorkspaceLoadState;
  centered: boolean;
  onStop?: () => void;
  onRetry: () => void;
  /** From todo-18. Scan copy stays in place until the scan itself finishes. */
  meta?: MetaProgress | null;
  /** Same background progress prop as LibraryView; meta remains compatible with existing callers. */
  metaProgress?: MetaProgress | null;
  /** Unknown matches in the active range; LibraryView renders the filter hint. */
  pendingInFilter?: number;
  onRetryMeta?: () => void;
}) {
  const meta = metaProgress ?? metaProp;
  const t = useT();
  const format = (value: number) => value.toLocaleString(LOCALE_TAG[getLocale()]);
  const scanning = state.status === 'loading';
  const scanComplete = state.status === 'done' && !state.limited && !state.skipped;
  const metaReading = scanComplete && !!meta && meta.total > 0 && meta.done < meta.total;
  const metaFailed = scanComplete && !!meta && meta.total > 0 && meta.done >= meta.total && meta.errors > 0;
  const complete = scanComplete && !metaReading && !metaFailed;
  const title = metaFailed ? t('lib.meta.errors', { count: format(meta!.errors) })
    : metaReading ? t('lib.meta.title')
      : state.status === 'error' ? t('lib.loadError')
        : state.status === 'stopped' ? t('lib.loadStopped')
          : state.limited ? t('lib.loadLimit')
            : complete ? t('lib.loadComplete')
              : state.status === 'done' ? t('lib.loadSkipped', { count: state.skipped })
                : t(centered ? 'lib.loading' : 'lib.loadingMore');
  const hint = metaReading || metaFailed ? ''
    : state.status === 'error' ? state.error
      : state.status === 'stopped' ? t('lib.loadStoppedHint')
        : state.limited ? t('lib.loadLimitHint')
          : complete ? t('lib.loadCompleteHint')
            : state.status === 'done' ? t('lib.loadSkippedHint')
              : t(centered ? 'lib.loadingHint' : 'lib.loadingMoreHint');
  const visualCount = metaReading || metaFailed
    ? t('lib.meta.count', { done: format(meta!.done), total: format(meta!.total) })
    : t('lib.loadedCount', { count: state.loaded });
  const liveCount = useThrottledText(`${title} ${visualCount}`);
  const progressValue = meta && meta.total > 0 ? Math.min(100, (meta.done / meta.total) * 100) : 0;

  return <section className={`library-load-status ${centered ? 'is-centered' : 'is-inline'} ${complete ? 'is-complete' : ''} ${metaReading || metaFailed ? 'is-meta' : ''}`} data-state={metaFailed ? 'meta-error' : metaReading ? 'meta' : state.status} aria-label={title}>
    <div className="library-load-content">
      <span className="library-load-icon" aria-hidden="true">
        {complete ? <CircleCheck size={22} /> : state.status === 'error' || metaFailed ? <CircleAlert size={22} /> : state.status === 'stopped' ? <Pause size={22} /> : <FolderSearch size={22} />}
      </span>
      <div className="library-load-copy">
        <h3>{title}</h3>
        {hint ? <p>{hint}</p> : null}
      </div>
      <span className="library-load-count" aria-hidden="true">{visualCount}</span>
      <span className="library-sr-only" role="status" aria-live="polite" aria-atomic="true">{liveCount}</span>
      {scanning ? <Button size="sm" variant="ghost" onPress={onStop}>{t('lib.stopLoading')}</Button>
        : metaFailed ? <Button size="sm" variant="secondary" onPress={onRetryMeta}>{t('lib.meta.retry')}</Button>
          : !state.limited && !complete && <Button size="sm" variant="secondary" onPress={onRetry}>
            <RotateCcw size={13} />{t('lib.retryLoading')}
          </Button>}
    </div>
    {(scanning || metaReading) && <ProgressBar isIndeterminate={scanning} value={scanning ? undefined : progressValue} minValue={0} maxValue={100} size="sm" color="accent" aria-label={title} className="library-load-progress">
      <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
    </ProgressBar>}
  </section>;
}
