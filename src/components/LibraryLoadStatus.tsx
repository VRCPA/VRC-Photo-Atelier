import React from 'react';
import { Button, ProgressBar } from '@heroui/react';
import { CircleAlert, CircleCheck, FolderSearch, Pause, RotateCcw } from 'lucide-react';
import type { WorkspaceLoadState } from '../workspace/bridge';
import { useT } from '../i18n';

/** Inline feedback only: never covers photos or traps focus while the scan runs. */
export function LibraryLoadStatus({ state, centered, onStop, onRetry }: {
  state: WorkspaceLoadState;
  centered: boolean;
  onStop?: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  const loading = state.status === 'loading';
  const complete = state.status === 'done' && !state.limited && !state.skipped;
  const title = state.status === 'error' ? t('lib.loadError')
    : state.status === 'stopped' ? t('lib.loadStopped')
      : state.limited ? t('lib.loadLimit')
        : complete ? t('lib.loadComplete')
          : state.status === 'done' ? t('lib.loadSkipped', { count: state.skipped })
          : t(centered ? 'lib.loading' : 'lib.loadingMore');
  const hint = state.status === 'error' ? state.error
    : state.status === 'stopped' ? t('lib.loadStoppedHint')
      : state.limited ? t('lib.loadLimitHint')
        : complete ? t('lib.loadCompleteHint')
          : state.status === 'done' ? t('lib.loadSkippedHint')
          : t(centered ? 'lib.loadingHint' : 'lib.loadingMoreHint');

  return <section className={`library-load-status ${centered ? 'is-centered' : 'is-inline'} ${complete ? 'is-complete' : ''}`} data-state={state.status} aria-label={title}>
    <div className="library-load-content">
      <span className="library-load-icon" aria-hidden="true">
        {complete ? <CircleCheck size={22} /> : state.status === 'error' ? <CircleAlert size={22} /> : state.status === 'stopped' ? <Pause size={22} /> : <FolderSearch size={22} />}
      </span>
      <div className="library-load-copy">
        <h3>{title}</h3>
        <p>{hint}</p>
      </div>
      <span className="library-load-count" role="status" aria-live="polite" aria-atomic="true">
        {t('lib.loadedCount', { count: state.loaded })}
      </span>
      {loading ? <Button size="sm" variant="ghost" onPress={onStop}>{t('lib.stopLoading')}</Button>
        : !state.limited && !complete && <Button size="sm" variant="secondary" onPress={onRetry}>
          <RotateCcw size={13} />{t('lib.retryLoading')}
        </Button>}
    </div>
    {loading && <ProgressBar isIndeterminate size="sm" color="accent" aria-label={t('lib.loading')} className="library-load-progress">
      <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
    </ProgressBar>}
  </section>;
}
