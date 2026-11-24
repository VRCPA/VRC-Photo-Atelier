import type { Dispatch, FC, RefObject, SetStateAction } from 'react';
import {
  Aperture,
  BookOpen,
  Columns,
  Download,
  Eye,
  Folder,
  FolderOpen,
  Grid,
  LayoutGrid,
  Redo2,
  Save,
  Settings2,
  Sliders,
  Undo2,
  Upload,
  Video,
  ZoomIn,
  ZoomOut,
  Bot,
} from 'lucide-react';
import { Button, Tabs } from '@heroui/react';
import { ManualHint } from '../components/guide/ManualHint';
import { IconButton, Tip } from '../components/ui';
import { guideAnchor } from '../guide/anchors';
import type { SettingsTabKey } from '../guide/types';
import { t } from '../i18n';
import { MCP_TERMS_VERSION, type AppSettings } from '../settings/settings';
import type { ModuleMode, PhotoItem } from '../types/editor';
import type { WorkspacePick } from '../workspace/bridge';
import { vrcpa } from '../workspace/workspace';
import { APP_NAME } from '../constants/brand';

export interface TopBarProps {
  workspace: string | null;
  wsBusy: boolean;
  loadWorkspace: (open: () => Promise<WorkspacePick | null>) => Promise<void>;
  manualTrigger: RefObject<HTMLButtonElement | null>;
  openManual: (topicId?: string) => void;
  moduleMode: ModuleMode;
  setModuleMode: Dispatch<SetStateAction<ModuleMode>>;
  liveCamEnabled: boolean;
  liveCamOn: boolean;
  currentPhoto: PhotoItem;
  handleUndo: () => void;
  handleRedo: () => void;
  splitCompare: boolean;
  setSplitCompare: Dispatch<SetStateAction<boolean>>;
  bypassPreview: boolean;
  setBypassPreview: Dispatch<SetStateAction<boolean>>;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  cssW: number;
  dpr: number;
  outDims: { w: number; h: number };
  maxZoom: number;
  lastAutoSave: string | null;
  settings: AppSettings;
  handleImportClick: () => Promise<void>;
  dirtyCount: number;
  currentDirty: boolean;
  handleSaveCurrent: () => void;
  hasPhoto: boolean;
  presetInputRef: RefObject<HTMLInputElement | null>;
  openExport: () => void;
  aiBusy: boolean;
  aiActivity: { tool: string; at: number } | null;
  setSettingsTab: Dispatch<SetStateAction<SettingsTabKey | undefined>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
}

export const TopBar: FC<TopBarProps> = ({
  workspace,
  wsBusy,
  loadWorkspace,
  manualTrigger,
  openManual,
  moduleMode,
  setModuleMode,
  liveCamEnabled,
  liveCamOn,
  currentPhoto,
  handleUndo,
  handleRedo,
  splitCompare,
  setSplitCompare,
  bypassPreview,
  setBypassPreview,
  zoom,
  setZoom,
  setPan,
  cssW,
  dpr,
  outDims,
  maxZoom,
  lastAutoSave,
  settings,
  handleImportClick,
  dirtyCount,
  currentDirty,
  handleSaveCurrent,
  hasPhoto,
  presetInputRef,
  openExport,
  aiBusy,
  aiActivity,
  setSettingsTab,
  setSettingsOpen,
}) => (
  <header className="topbar">
    <div className="topbar-brand">
      <div className="brand-logo">
        <Aperture size={17} />
      </div>
      <div className="brand-titles">
        <span className="brand-main">{APP_NAME}</span>
        {workspace ? (
          <Tip tip={t('top.workspaceTip', { path: workspace })}>
            <Button {...guideAnchor('top-workspace')} size="sm" variant="ghost" className="ws-switch-btn" isDisabled={wsBusy} onPress={() => loadWorkspace(() => vrcpa!.chooseWorkspace())}>
              <Folder size={12} />
              <span className="ws-name">{workspace.split(/[\\/]/).filter(Boolean).pop()}</span>
            </Button>
          </Tip>
        ) : (
          <span className="brand-sub">{t('top.webVersion')}</span>
        )}
      </div>
    </div>

    <Tip tip={t('guide.manualTip')}>
      <Button {...guideAnchor('top-manual')} size="sm" variant="ghost" className="guide-manual-button"
        ref={manualTrigger} aria-label={t('guide.manual')} onPress={() => openManual()}>
        <BookOpen size={14} />
        <span className="tb-label">{t('guide.manual')}</span>
      </Button>
    </Tip>
    <ManualHint onOpenManual={openManual} />

    <Tabs
      {...guideAnchor('top-modules')}
      selectedKey={moduleMode}
      onSelectionChange={(k) => { if (k === 'library' || k === 'develop' || k === 'livecam' || k === 'more') setModuleMode(k); }}
      className="module-tabs"
    >
      <Tabs.ListContainer>
        <Tabs.List
          aria-label={
            liveCamEnabled
              ? `${t('top.library')} / ${t('top.develop')} / ${t('top.livecam')} / ${t('top.more')}`
              : `${t('top.library')} / ${t('top.develop')} / ${t('top.more')}`
          }
        >
          <Tabs.Tab id="library">
            <Grid size={14} />
            {t('top.library')}
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="develop">
            <Sliders size={14} />
            {t('top.develop')}
            <Tabs.Indicator />
          </Tabs.Tab>
          {liveCamEnabled && (
            <Tabs.Tab id="livecam" {...guideAnchor('top-livecam')}>
              <Video size={14} />
              {t('top.livecam')}
              {liveCamOn && <span className="livecam-tab-dot" aria-label={t('top.livecamOnTip')} />}
              <Tabs.Indicator />
            </Tabs.Tab>
          )}
          <Tabs.Tab id="more">
            <LayoutGrid size={14} />
            {t('top.more')}
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>

    {moduleMode !== 'more' && moduleMode !== 'livecam' && <div className="topbar-center toolbar-pill">
      <span style={{ display: 'contents' }} {...guideAnchor('top-history')}>
        <IconButton icon={<Undo2 size={15} />} label={t('top.undo')} isDisabled={currentPhoto.historyIndex <= 0} onPress={handleUndo} />
        <IconButton
          icon={<Redo2 size={15} />}
          label={t('top.redo')}
          isDisabled={currentPhoto.historyIndex >= currentPhoto.history.length - 1}
          onPress={handleRedo}
        />
      </span>
      <span className="toolbar-sep" />
      <Tip tip={t('top.compareTip')}>
        <Button
          {...guideAnchor('top-compare')}
          size="sm"
          variant="ghost"
          aria-pressed={splitCompare}
          className={`vrcpa-toggle-btn ${splitCompare ? 'is-active' : ''}`}
          onPress={() => setSplitCompare((v) => !v)}
        >
          <Columns size={15} />
          <span className="tb-label">{t('top.compare')}</span>
        </Button>
      </Tip>
      <button
        {...guideAnchor('top-original')}
        type="button"
        className={`button button--sm button--ghost vrcpa-toggle-btn ${bypassPreview ? 'is-active' : ''}`}
        onPointerDown={() => setBypassPreview(true)}
        onPointerUp={() => setBypassPreview(false)}
        onPointerLeave={() => setBypassPreview(false)}
        title={t('top.originalTip')}
      >
        <Eye size={15} />
        <span className="tb-label">{t('top.original')}</span>
      </button>
      <span className="toolbar-sep" />
      <div className="zoom-controls" {...guideAnchor('top-zoom')}>
        <IconButton
          icon={<ZoomOut size={15} />}
          label={t('top.zoomOut')}
          onPress={() => {
            const next = Math.max(0.5, Number((zoom / 1.25).toFixed(2)));
            setZoom(next);
            if (next <= 1) setPan({ x: 0, y: 0 });
          }}
        />
        <Tip tip={t('top.zoomFit')}>
          <Button
            size="sm"
            variant="ghost"
            className="zoom-readout"
            onPress={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            {Math.round((cssW * dpr * zoom * 100) / Math.max(1, outDims.w))}%
          </Button>
        </Tip>
        <IconButton
          icon={<ZoomIn size={15} />}
          label={t('top.zoomIn')}
          onPress={() => setZoom((z) => Math.min(maxZoom, Number((z * 1.25).toFixed(3))))}
        />
      </div>
    </div>}

    <div className="topbar-actions">
      {moduleMode !== 'more' && moduleMode !== 'livecam' && <>
      {lastAutoSave && vrcpa && settings.autoSaveEnabled && (
        <span className="autosave-note" aria-live="polite">
          {t('top.autoSaved', { time: lastAutoSave })}
        </span>
      )}
      <Tip tip={t('top.importTip')}>
        <Button {...guideAnchor('top-import')} size="sm" variant="secondary" onPress={handleImportClick}>
          <FolderOpen size={14} />
          <span className="tb-label">{t('top.import')}</span>
        </Button>
      </Tip>
      <Tip tip={`${t('top.saveTip')}${dirtyCount ? `\n${t('top.unsavedCount', { count: dirtyCount })}` : ''}${lastAutoSave && vrcpa && settings.autoSaveEnabled ? `\n${t('top.autoSaved', { time: lastAutoSave })}` : ''}`}>
        <Button
          {...guideAnchor('top-save')}
          size="sm"
          variant="secondary"
          className={`save-btn ${currentDirty ? 'is-unsaved' : ''}`}
          onPress={handleSaveCurrent}
          isDisabled={!hasPhoto}
        >
          <Save size={14} />
          <span className="tb-label">{currentDirty ? t('top.save') : t('top.saved')}</span>
        </Button>
      </Tip>
      <span style={{ display: 'contents' }} {...guideAnchor('top-import-preset')}>
        <IconButton
          icon={<Upload size={15} />}
          label={t('top.importPresetTip')}
          variant="secondary"
          onPress={() => presetInputRef.current?.click()}
        />
      </span>
      <Tip tip={t('top.exportTip')}>
        <Button {...guideAnchor('top-export')} size="sm" variant="primary" onPress={openExport} isDisabled={!hasPhoto}>
          <Download size={14} />
          <span className="tb-label">{t('top.export')}</span>
        </Button>
      </Tip>
      </>}
      {vrcpa && settings.mcp.enabled && settings.mcp.consentVersion >= MCP_TERMS_VERSION && (
        <Tip tip={aiBusy ? t('mcp.busyTip', { tool: aiActivity!.tool }) : t('mcp.onTip')}>
          <Button
            {...guideAnchor('top-mcp')}
            size="sm"
            variant="ghost"
            className={`mcp-indicator ${aiBusy ? 'is-busy' : ''}`}
            onPress={() => {
              setSettingsTab('mcp');
              setSettingsOpen(true);
            }}
          >
            <Bot size={14} />
            <span className="tb-label">{aiBusy ? t('mcp.busy') : t('mcp.on')}</span>
          </Button>
        </Tip>
      )}
      <span style={{ display: 'contents' }} {...guideAnchor('top-settings')}>
        <IconButton
          icon={<Settings2 size={16} />}
          label={t('top.settings')}
          onPress={() => {
            setSettingsTab(undefined);
            setSettingsOpen(true);
          }}
        />
      </span>
    </div>
  </header>
);
