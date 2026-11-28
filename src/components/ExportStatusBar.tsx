import { Button } from '@heroui/react';
import { AlertCircle, Download, RotateCw, X } from 'lucide-react';
import type { ExportTaskState } from '../export/exportTask';
import { useT, type DictKey } from '../i18n';
import { Tip, TipTrigger } from './ui';

interface ExportStatusBarProps {
  task: ExportTaskState | null;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

const STAGE_KEYS: Record<ExportTaskState['stage'], DictKey> = {
  prepare: 'export.task.stage.prepare',
  render: 'export.task.stage.render',
  encode: 'export.task.stage.encode',
  write: 'export.task.stage.write',
};

const KIND_KEYS: Record<ExportTaskState['kind'], DictKey> = {
  image: 'export.task.kind.image',
  compare: 'export.task.kind.compare',
  timelapse: 'export.task.kind.timelapse',
};

/** 导出在弹窗关闭、切图后仍持续显示；任务控制留在应用级 runner。 */
export function ExportStatusBar({ task, onCancel, onRetry, onDismiss }: ExportStatusBarProps) {
  const t = useT();
  if (!task) return null;
  const failed = task.status === 'failed';
  const percent = Math.round(Math.min(1, Math.max(0, task.progress)) * 100);
  const label = failed ? t('export.task.failed') : t(STAGE_KEYS[task.stage]);

  return (
    <section className={`export-status-bar${failed ? ' is-failed' : ''}`} aria-label={t(KIND_KEYS[task.kind])}>
      <div className="export-status-heading">
        {failed ? <AlertCircle size={16} aria-hidden /> : <Download size={16} aria-hidden />}
        <div className="export-status-copy">
          <span className="export-status-kind">{t(KIND_KEYS[task.kind])}</span>
          <Tip tip={task.photoName}>
            <TipTrigger as="div" className="export-status-name" tabIndex={0}>{task.photoName}</TipTrigger>
          </Tip>
        </div>
      </div>
      {failed ? (
        <p className="export-status-error" role="alert">{task.error || label}</p>
      ) : (
        <>
          <div className="export-status-stage" role="status" aria-live="polite">
            <span>{label}</span>
            <span className="mono">{percent}%</span>
          </div>
          <div
            className="export-status-track"
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span className="export-status-fill" style={{ width: `${percent}%` }} />
          </div>
        </>
      )}
      <div className="export-status-actions">
        {failed ? (
          <>
            <Button size="sm" variant="tertiary" onPress={onDismiss}>
              <X size={14} aria-hidden />{t('export.task.close')}
            </Button>
            <Button size="sm" variant="secondary" onPress={onRetry}>
              <RotateCw size={14} aria-hidden />{t('export.task.retry')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="tertiary" onPress={onCancel}>
            <X size={14} aria-hidden />{t('export.task.cancel')}
          </Button>
        )}
      </div>
    </section>
  );
}
