import React, { type Dispatch, type FC, type RefObject, type SetStateAction } from 'react';
import {
  BookOpen,
  Download,
  Folder,
  FolderOpen,
  Grid,
  LayoutGrid,
  Save,
  Settings2,
  Sliders,
  Upload,
  Video,
  Bot,
} from 'lucide-react';
import { Button, Tabs } from '@heroui/react';
import { AppLogo } from '../components/AppLogo';
import { ManualHint } from '../components/guide/ManualHint';
import { IconButton, Tip } from '../components/ui';
import { guideAnchor } from '../guide/anchors';
import type { SettingsTabKey } from '../guide/types';
import { t } from '../i18n';
import { MCP_TERMS_VERSION, type AppSettings } from '../settings/settings';
import type { ModuleMode } from '../types/editor';
import { vrcpa, type WorkspacePick } from '../platform/bridge';
import { APP_NAME } from '../constants/brand';
import { useModuleTabGlass } from './useModuleTabGlass';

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
  lastAutoSave: string | null;
  settings: AppSettings;
  handleImportClick: () => Promise<void>;
  dirtyCount: number;
  currentDirty: boolean;
  handleSaveCurrent: () => void;
  handleSaveAll: () => void;
  hasPhoto: boolean;
  presetInputRef: RefObject<HTMLInputElement | null>;
  openExport: () => void;
  aiBusy: boolean;
  aiActivity: { tool: string; at: number } | null;
  hasUpdate?: boolean;
  setSettingsTab: Dispatch<SetStateAction<SettingsTabKey | undefined>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
}

const TopBarImpl: FC<TopBarProps> = ({
  workspace,
  wsBusy,
  loadWorkspace,
  manualTrigger,
  openManual,
  moduleMode,
  setModuleMode,
  liveCamEnabled,
  liveCamOn,
  lastAutoSave,
  settings,
  handleImportClick,
  dirtyCount,
  currentDirty,
  handleSaveCurrent,
  handleSaveAll,
  hasPhoto,
  presetInputRef,
  openExport,
  aiBusy,
  aiActivity,
  hasUpdate = false,
  setSettingsTab,
  setSettingsOpen,
}) => {
  const moduleGlass = useModuleTabGlass(moduleMode, liveCamEnabled, setModuleMode);
  return (
  <header className="topbar">
    <div className="topbar-left">
      <div className="topbar-brand">
        <AppLogo />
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
    </div>

    <Tabs
      ref={moduleGlass.ref}
      {...guideAnchor('top-modules')}
      selectedKey={moduleMode}
      onSelectionChange={moduleGlass.onSelectionChange}
      className="module-tabs"
    >
      <svg className="module-glass-filter" aria-hidden="true" width="0" height="0">
        <defs>
          <filter id={moduleGlass.filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage ref={moduleGlass.mapRef} preserveAspectRatio="none" result="rim" />
            <feDisplacementMap in="SourceGraphic" in2="rim" scale="16.5" xChannelSelector="R" yChannelSelector="G" result="dispR" />
            <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
            <feDisplacementMap in="SourceGraphic" in2="rim" scale="14.5" xChannelSelector="R" yChannelSelector="G" result="dispG" />
            <feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
            <feDisplacementMap in="SourceGraphic" in2="rim" scale="12.5" xChannelSelector="R" yChannelSelector="G" result="dispB" />
            <feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
            <feBlend in="r" in2="g" mode="screen" result="rg" />
            <feBlend in="rg" in2="b" mode="screen" />
          </filter>
        </defs>
      </svg>
      <Tabs.ListContainer>
        <Tabs.List
          aria-label={
            liveCamEnabled
              ? `${t('top.library')} / ${t('top.develop')} / ${t('top.livecam')} / ${t('top.more')}`
              : `${t('top.library')} / ${t('top.develop')} / ${t('top.more')}`
          }
        >
          <Tabs.Tab id="library" data-module="library">
            <Grid size={14} />
            {t('top.library')}
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="develop" data-module="develop">
            <Sliders size={14} />
            {t('top.develop')}
            <Tabs.Indicator />
          </Tabs.Tab>
          {liveCamEnabled && (
            <Tabs.Tab id="livecam" data-module="livecam" {...guideAnchor('top-livecam')}>
              <Video size={14} />
              {t('top.livecam')}
              {liveCamOn && <span className="livecam-tab-dot" aria-label={t('top.livecamOnTip')} />}
              <Tabs.Indicator />
            </Tabs.Tab>
          )}
          <Tabs.Tab id="more" data-module="more">
            <LayoutGrid size={14} />
            {t('top.more')}
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>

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
      {vrcpa && (
        <Tip tip={`${t('top.saveTip')}${dirtyCount ? `\n${t('top.unsavedCount', { count: dirtyCount })}` : ''}${lastAutoSave && settings.autoSaveEnabled ? `\n${t('top.autoSaved', { time: lastAutoSave })}` : ''}`}>
          <Button
            {...guideAnchor('top-save')}
            size="sm"
            variant="secondary"
            className={`save-btn ${currentDirty || dirtyCount > 0 ? 'is-unsaved' : ''}`}
            onPress={currentDirty || dirtyCount === 0 ? handleSaveCurrent : handleSaveAll}
            isDisabled={!hasPhoto && dirtyCount === 0}
          >
            <Save size={14} />
            <span className="tb-label">
              {currentDirty ? t('top.save') : dirtyCount > 0 ? t('top.saveAll', { count: dirtyCount }) : t('top.saved')}
            </span>
          </Button>
        </Tip>
      )}
      <span style={{ display: 'contents' }} {...guideAnchor('top-import-preset')}>
        <IconButton
          icon={<Download size={15} />}
          label={t('top.importPresetTip')}
          variant="secondary"
          onPress={() => presetInputRef.current?.click()}
        />
      </span>
      <Tip tip={t('top.exportTip')}>
        <Button {...guideAnchor('top-export')} size="sm" variant="primary" onPress={openExport} isDisabled={!hasPhoto}>
          <Upload size={14} />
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
          tip={hasUpdate ? `${t('top.settings')} · ${t('about.badgeNew')}` : t('top.settings')}
          className={hasUpdate ? 'settings-btn has-update' : 'settings-btn'}
          onPress={() => {
            setSettingsTab(undefined);
            setSettingsOpen(true);
          }}
        />
      </span>
    </div>
  </header>
);
};

export const TopBar = React.memo(TopBarImpl);
