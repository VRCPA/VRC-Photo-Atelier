import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Spinner } from '@heroui/react';
import { Bug, FolderOpen } from 'lucide-react';
import { useT } from '../../i18n';
import type { LiveCamDebugState } from '../../livecam/types';
import { vrcpa } from '../../platform/bridge';
import { Toggle } from '../ui';
import '../../styles/livecam-debug.css';

/** Closing the dialog keeps the main process writing the TXT log. */
export function LiveCamDebugWindow() {
  const t = useT();
  const api = vrcpa?.livecam;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LiveCamDebugState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'load' | 'reveal' | null>(null);
  const mounted = useRef(false);
  const changing = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; revision.current++; };
  }, []);

  useEffect(() => {
    if (!api) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (!changing.current) {
        const version = revision.current;
        try {
          const next = await api.getDebug();
          if (alive && revision.current === version) {
            setState(next);
            setError((previous) => previous === 'load' ? null : previous);
          }
        } catch {
          if (alive && revision.current === version) setError('load');
        }
      }
      if (alive && open) timer = setTimeout(refresh, 500);
    };
    void refresh();
    return () => { alive = false; clearTimeout(timer); };
  }, [api, open]);

  const change = async (run: () => Promise<LiveCamDebugState>) => {
    if (changing.current) return;
    changing.current = true;
    revision.current++;
    setBusy(true);
    setError(null);
    try {
      const next = await run();
      if (mounted.current) setState(next);
    } catch {
      if (mounted.current) setError('load');
    } finally {
      changing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const reveal = async () => {
    if (!api || changing.current) return;
    changing.current = true;
    setBusy(true);
    setError(null);
    try {
      const shown = await api.revealDebugLog();
      if (mounted.current && !shown) setError('reveal');
    } catch {
      if (mounted.current) setError('reveal');
    } finally {
      changing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" variant="ghost"
        className={`livecam-mini-btn livecam-debug-btn vrcpa-toggle-btn ${state?.enabled ? 'is-active' : ''}`}
        aria-haspopup="dialog" aria-expanded={open} aria-label={t('livecam.debug.title')}
        onPress={() => setOpen(true)}>
        <Bug size={12} />{t('livecam.debug.button')}
        {state?.enabled && <span className="livecam-debug-dot" aria-label={t('livecam.debug.recording')} />}
      </Button>
      <Modal.Backdrop variant="blur" isOpen={open} isDismissable={!busy} isKeyboardDismissDisabled={busy} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <Modal.Container size="lg" scroll="inside">
          <Modal.Dialog className="vrcpa-modal livecam-debug-window">
            <Modal.CloseTrigger aria-label={t('common.close')} isDisabled={busy} />
            <Modal.Header>
              <Modal.Icon className="modal-icon"><Bug size={18} /></Modal.Icon>
              <Modal.Heading>{t('livecam.debug.title')}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="livecam-debug-body">
              <div className="livecam-debug-toolbar">
                <Toggle label={t('livecam.debug.record')} ariaLabel={t('livecam.debug.record')}
                  isSelected={state?.enabled ?? false} isDisabled={!api || !state || busy}
                  onChange={(on) => { if (api) void change(() => api.setDebugRecording(on)); }} />
                <span className="livecam-debug-status" role="status">
                  {busy ? <Spinner size="sm" /> : state && t(state.enabled ? 'livecam.debug.recording' : 'livecam.debug.stopped')}
                </span>
              </div>
              <p className="livecam-debug-note">{t('livecam.debug.source')}</p>
              <Toggle label={t('livecam.debug.readback')} ariaLabel={t('livecam.debug.readback')}
                isSelected={state?.readbackEnabled ?? false} isDisabled={!api || !state?.enabled || busy}
                onChange={(on) => { if (api) void change(() => api.setDebugReadback(on)); }} />
              <p className="livecam-debug-note">{t('livecam.debug.readbackHint')}</p>
              {error && <p className="livecam-debug-error" role="alert">{t(error === 'reveal' ? 'livecam.debug.revealError' : 'livecam.debug.error')}</p>}
              {state?.error && <p className="livecam-debug-error" role="alert">{t('livecam.debug.writeError', { error: state.error })}</p>}
              {!api ? <p className="livecam-debug-empty">{t('livecam.err.unsupported')}</p>
                : !state ? <div className="livecam-debug-empty">{!error && <Spinner size="sm" />}</div>
                  : <div className="livecam-debug-file">
                    <span className="livecam-debug-note">{t('livecam.debug.file')}</span>
                    <p className="livecam-debug-path">{state.filePath || t('livecam.debug.noFile')}</p>
                    <p className="livecam-debug-note">{t('livecam.debug.count', { n: state.count })}</p>
                  </div>}
              <p className="livecam-debug-note">{t('livecam.debug.keepRecording')}</p>
            </Modal.Body>
            <Modal.Footer>
              <Button size="sm" variant="secondary" isDisabled={!api || !state?.filePath || busy} onPress={() => void reveal()}>
                <FolderOpen size={14} />{t('livecam.debug.reveal')}
              </Button>
              <Button size="sm" variant="primary" slot="close">{t('common.close')}</Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}
