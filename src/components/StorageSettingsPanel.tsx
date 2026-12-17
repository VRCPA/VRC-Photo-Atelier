import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@heroui/react';
import { Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { clearComicHistory, clearUnusedComicImages, comicStorageUsage, type ComicStorageUsage } from '../comic/storage';
import { getLocale, LOCALE_TAG, useT, type DictKey } from '../i18n';
import { getComicController } from '../mcp/comicBridge';
import { vrcpa, type DiskCacheKind, type DiskStorageUsage, type StorageAmount } from '../platform/bridge';
import { SelectField, SettingRow } from './ui';

type Snapshot = { disk: DiskStorageUsage | null; comic: ComicStorageUsage | null };
type Confirmation = { kind: 'disk'; entries: { target: DiskCacheKind; amount: StorageAmount }[]; workspace: string | null }
  | { kind: 'history' } | { kind: 'images'; amount: StorageAmount };

const cacheLabels: Record<DiskCacheKind, DictKey> = { thumbnails: 'storage.thumbnails', metadata: 'storage.metadata' };
const chooseHistoryProject = '__choose_history_project__';
const empty = { count: 0, bytes: 0 };
const add = (a: StorageAmount, b: StorageAmount) => ({ count: a.count + b.count, bytes: a.bytes + b.bytes });

export function StorageSettingsPanel({ workspace }: { workspace: string | null }) {
  const t = useT();
  const [usage, setUsage] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [historyId, setHistoryId] = useState(chooseHistoryProject);
  const refreshId = useRef(0);
  const operation = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    setLoading(true);
    const [disk, comic] = await Promise.allSettled([vrcpa?.storageUsage?.() ?? Promise.resolve(null), comicStorageUsage()]);
    if (id !== refreshId.current) return;
    setUsage({ disk: disk.status === 'fulfilled' ? disk.value : null, comic: comic.status === 'fulfilled' ? comic.value : null });
    setLoading(false);
  }, []);
  useEffect(() => {
    void refresh();
    return () => { refreshId.current++; };
  }, [workspace, refresh]);

  const locale = LOCALE_TAG[getLocale()];
  const integer = new Intl.NumberFormat(locale);
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' });
  const formatSize = (bytes: number) => {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    const unit = bytes ? Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))) : 0;
    return `${decimal.format(bytes / 1024 ** unit)} ${units[unit]}`;
  };
  const format = (amount?: StorageAmount | null, key: DictKey = 'storage.amount') => amount
    ? t(key, { count: integer.format(amount.count), size: formatSize(amount.bytes) })
    : '—';

  const diskSupported = !!(vrcpa?.storageUsage && vrcpa.clearStorageCaches);
  const disk = usage?.disk, comic = usage?.comic, thumbs = disk?.thumbnails;
  const freshScope = disk?.workspace === workspace;
  const disabled = loading || running;
  const eligible: { target: DiskCacheKind; amount: StorageAmount }[] = [];
  if (freshScope && thumbs?.canClear && thumbs.outside.bytes > 0) eligible.push({ target: 'thumbnails', amount: thumbs.outside });
  if (disk?.metadata && !disk.metadataBusy && disk.metadata.bytes > 0) eligible.push({ target: 'metadata', amount: disk.metadata });
  const clearDisk = (target?: DiskCacheKind) => {
    const entries = target ? eligible.filter(row => row.target === target) : eligible;
    if (entries.length) setConfirmation({ kind: 'disk', entries, workspace: disk?.workspace ?? null });
  };
  const historyProjects = comic?.historyProjects ?? [];
  const selectedHistory = historyProjects.find(project => project.id === historyId);
  const projectLabel = (project: typeof historyProjects[number]) => {
    const name = project.name || t('comic.untitledProject');
    const time = Math.abs(project.updatedAt) <= 8.64e15 ? date.format(project.updatedAt) : '—';
    const duplicate = historyProjects.some(other => other.id !== project.id && other.name === project.name
      && Math.floor(other.updatedAt / 1000) === Math.floor(project.updatedAt / 1000));
    return duplicate ? `${name} · ${time} · ${project.id.slice(0, 8)}` : `${name} · ${time}`;
  };

  const execute = async () => {
    if (!confirmation || operation.current) return;
    operation.current = true;
    setRunning(true);
    setNotice(null);
    try {
      if (confirmation.kind === 'disk') {
        const result = await vrcpa!.clearStorageCaches!(confirmation.entries.map(row => row.target), confirmation.workspace);
        if (result.workspaceChanged) setNotice({ text: t('storage.scopeChanged'), error: true });
        else {
          const removed = result.results.reduce((sum, row) => row.status === 'done' ? add(sum, row) : sum, empty);
          const failed = result.results.some(row => row.status === 'failed' || (row.status === 'done' && row.failed > 0));
          const busy = result.results.some(row => row.status === 'busy');
          setNotice({
            text: [t('storage.cleaned', { amount: format(removed) }), failed && t('storage.partial'), busy && t('storage.scanBusy')].filter(Boolean).join(' '),
            error: failed || busy,
          });
        }
      } else if (confirmation.kind === 'history' && selectedHistory) {
        const controller = getComicController();
        if (controller) await controller.clearHistory(selectedHistory.id);
        else await clearComicHistory(selectedHistory.id);
        setNotice({ text: t('storage.historyDone'), error: false });
      } else if (confirmation.kind === 'images') {
        await getComicController()?.save();
        const removed = await clearUnusedComicImages();
        setNotice({ text: t('storage.cleaned', { amount: format(removed) }), error: false });
      }
    } catch { setNotice({ text: t('storage.clearError'), error: true }); }
    finally {
      setConfirmation(null);
      await refresh();
      operation.current = false;
      setRunning(false);
    }
  };
  const dialogTitle = confirmation?.kind === 'history' ? t('storage.clearHistory')
    : confirmation?.kind === 'images' ? t('storage.clearImages') : t('storage.clearCaches');
  const clearButton = (label: DictKey, unavailable: boolean, onPress: () => void) =>
    <Button size="sm" variant="secondary" isDisabled={disabled || unavailable} onPress={onPress}>{t(label)}</Button>;
  const diskButton = (target: DiskCacheKind) => <Button size="sm" variant="secondary"
    aria-label={t('storage.clearCategory', { category: t(cacheLabels[target]) })}
    isDisabled={disabled || !eligible.some(row => row.target === target)} onPress={() => clearDisk(target)}>{t('storage.clear')}</Button>;

  return <>
    <div className="storage-settings-toolbar">
      <Button size="sm" variant="ghost" isDisabled={disabled} onPress={() => void refresh()}>
        {loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}{t('storage.refresh')}
      </Button>
      {diskSupported && <Button size="sm" variant="secondary" isDisabled={disabled || !eligible.length} onPress={() => clearDisk()}>
        <Trash2 size={15} />{t('storage.clearCaches')}
      </Button>}
    </div>
    {notice && <p className={`storage-feedback${notice.error ? ' is-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {!loading && (!comic || (diskSupported && (!thumbs || !disk?.metadata))) && <p className="storage-feedback is-error" role="alert">{t('storage.statsError')}</p>}
    <h4 className="settings-group-title">{t('storage.disk')}</h4>
    {diskSupported ? <div className="settings-group">
      <SettingRow label={t('storage.thumbnails')} description={<>
        <span className="storage-amount">{format(thumbs && add(add(thumbs.current, thumbs.outside), thumbs.unknown))}</span>
        {thumbs?.canClear ? <span>{t('storage.thumbScope', {
          current: format(thumbs.current), outside: format(thumbs.outside), unknown: format(thumbs.unknown),
        })}</span> : <span>{t('storage.openWorkspace')}</span>}
      </>}>{diskButton('thumbnails')}</SettingRow>
      <SettingRow label={t('storage.metadata')} description={<>
        <span className="storage-amount">{format(disk?.metadata, 'storage.photoAmount')}</span>
        <span>{t(disk?.metadataBusy ? 'storage.scanBusy' : 'storage.metadataHint')}</span>
      </>}>{diskButton('metadata')}</SettingRow>
    </div> : <p className="settings-group-hint">{t('storage.desktopOnly')}</p>}

    <h4 className="settings-group-title">{t('storage.comic')}</h4>
    <div className="settings-group">
      <SettingRow label={t('storage.projects')} description={t('storage.estimate')}>
        <span className="storage-total">{format(comic?.projects, 'storage.projectAmount')}</span>
      </SettingRow>
      <SettingRow label={t('storage.history')} description={<>
        <span className="storage-amount">{format(comic?.history, 'storage.versionAmount')}</span><span>{t('storage.estimate')}</span>
      </>}>{clearButton('storage.clearHistory', !historyProjects.length, () => {
        setHistoryId(historyProjects.length === 1 ? historyProjects[0].id : chooseHistoryProject);
        setConfirmation({ kind: 'history' });
      })}</SettingRow>
      <SettingRow label={t('storage.images')} description={<>
        <span className="storage-amount">{format(comic?.images)}</span>
        {comic && <span>{t('storage.unused', { amount: format(comic.unusedImages) })}</span>}
      </>}>{clearButton('storage.clearImages', !comic?.unusedImages.count, () => {
        if (comic) setConfirmation({ kind: 'images', amount: comic.unusedImages });
      })}</SettingRow>
    </div>

    <Modal.Backdrop variant="blur" isOpen={confirmation !== null} isDismissable={!running} isKeyboardDismissDisabled={running}
      onOpenChange={open => { if (!open && !running) setConfirmation(null); }}>
      <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal storage-confirm">
        <Modal.Header><Modal.Heading>{dialogTitle}</Modal.Heading></Modal.Header>
        <Modal.Body>
          {confirmation?.kind === 'disk' && <>
            <ul className="storage-confirm-list">{confirmation.entries.map(row =>
              <li key={row.target}><span>{t(row.target === 'thumbnails' ? 'storage.outsideThumbnails' : 'storage.metadata')}</span><span>{format(row.amount)}</span></li>)}</ul>
            <p>{t('storage.diskConfirm')}</p>
          </>}
          {confirmation?.kind === 'history' && <>
            <SelectField label={t('comic.projectName')} value={historyId} onChange={setHistoryId} isDisabled={running}
              options={[{ id: chooseHistoryProject, label: t('storage.chooseProject') }, ...historyProjects.map(project => ({ id: project.id, label: projectLabel(project) }))]} />
            {selectedHistory && <p className="storage-amount">{format(selectedHistory.removable, 'storage.versionAmount')}</p>}
            <p>{t('storage.historyConfirm')}</p>
          </>}
          {confirmation?.kind === 'images' && <p>{t('storage.imagesConfirm', { amount: format(confirmation.amount) })}</p>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="ghost" isDisabled={running} onPress={() => setConfirmation(null)}>{t('common.cancel')}</Button>
          <Button variant={confirmation?.kind === 'history' ? 'danger' : 'primary'}
            isDisabled={running || (confirmation?.kind === 'history' && !selectedHistory)} onPress={() => void execute()}>
            {running && <Loader2 size={15} className="spin" />}{t(running ? 'storage.cleaning' : 'storage.clear')}
          </Button>
        </Modal.Footer>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
  </>;
}
