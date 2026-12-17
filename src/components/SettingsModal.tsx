import { ExtraFeaturesPanel } from './ExtraFeaturesPanel';
import React, { useEffect, useState } from 'react';
import { Button, Kbd, Modal, Tabs } from '@heroui/react';
import { Bot, HardDrive, Info, Keyboard, Plus, Save, Settings2, Share, SlidersHorizontal, Trash2 } from 'lucide-react';
import { AboutSettingsPanel } from './AboutSettingsPanel';
import { McpSettingsPanel } from './McpSettingsPanel';
import { VrcImportSettings } from './VrcImportSettings';
import { StorageSettingsPanel } from './StorageSettingsPanel';
import { vrcpa, type VrcImportState } from '../platform/bridge';
import {
  AUTO_SAVE_INTERVALS,
  HISTORY_LIMITS,
  LibraryMode,
  Locale,
  ThemeMode,
  TAG_COLORS,
  createTag,
  resetSettings,
  updateSettings,
  useSettings,
} from '../settings/settings';
import { SIDECAR_EXT } from '../workspace/workspace';
import { ExportSettingsForm } from './ExportSettingsForm';
import { ConfirmButton, ConfirmIconButton, Segmented, SelectField, SettingRow, Toggle } from './ui';
import { DictKey, LOCALES, useT } from '../i18n';
import type { SettingsTabKey } from '../guide/types';
import { getHardwareInfo } from '../ai/gpuSupport';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  isDesktop: boolean;
  workspace: string | null;
  vrcImportState?: VrcImportState | null;
  onBrowseDir: (current: string) => Promise<string | null>;
  onResetDone: () => void;
  /** 删除标签：App 同时清理照片上的标记 */
  onDeleteTag: (id: string) => void;
  /** 打开时直接显示的分页 */
  initialTab?: SettingsTabKey;
  hasUpdate?: boolean;
  onReplayOnboarding?: () => void;
}

const SHORTCUTS: Array<{ group: DictKey; items: Array<[string[], DictKey]> }> = [
  {
    group: 'keys.group.general',
    items: [
      [['Ctrl', 'S'], 'keys.save'],
      [['Ctrl', 'Shift', 'S'], 'keys.saveAll'],
      [['Ctrl', 'Shift', 'I'], 'keys.import'],
      [['Ctrl', 'Shift', 'E'], 'keys.export'],
      [['Ctrl', ','], 'keys.settings'],
      [['F1'], 'keys.manual'],
      [['Ctrl', 'Z'], 'keys.undo'],
      [['Ctrl', 'Y'], 'keys.redo'],
      [['Ctrl', 'Shift', 'C'], 'keys.copy'],
      [['Ctrl', 'Shift', 'V'], 'keys.paste'],
    ],
  },
  {
    group: 'keys.group.view',
    items: [
      [['G'], 'keys.library'],
      [['D'], 'keys.develop'],
      [['Ctrl', '=', '/', '-', '/', '0'], 'keys.zoom'],
      [['Z'], 'keys.zoom11'],
      [['Space'], 'keys.pan'],
      [['\\'], 'keys.before'],
      [['Y'], 'keys.compare'],
      [['J'], 'keys.clipping'],
    ],
  },
  {
    group: 'keys.group.develop',
    items: [
      [['R'], 'keys.crop'],
      [['M'], 'keys.mask'],
      [['O'], 'keys.overlay'],
      [['W'], 'keys.wb'],
      [['[', '/', ']'], 'keys.brushSize'],
    ],
  },
  {
    group: 'keys.group.library',
    items: [
      [['0', '–', '5'], 'keys.rate'],
      [['P'], 'keys.pick'],
      [['X'], 'keys.reject'],
      [['U'], 'keys.unflag'],
    ],
  },
];

const IS_MAC = vrcpa?.platform === 'darwin' || (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform));

const formatKey = (k: string) => {
  if (!IS_MAC) return k;
  if (k === 'Ctrl') return '⌘';
  if (k === 'Shift') return '⇧';
  if (k === 'Alt') return '⌥';
  return k;
};

const KeyCombo: React.FC<{ keys: string[] }> = ({ keys }) => (
  <span className="key-combo">
    {keys.map((k, i) =>
      k === '/' || k === '–' ? (
        <span key={i} className="key-sep">
          {k}
        </span>
      ) : (
        <Kbd key={i} className="vrcpa-kbd">
          {formatKey(k)}
        </Kbd>
      )
    )}
  </span>
);

/** 软件偏好设置：修改即时生效并保存 */
export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose, isDesktop, workspace, vrcImportState = null, onBrowseDir, onResetDone, onDeleteTag, initialTab, hasUpdate = false, onReplayOnboarding }) => {
  const t = useT();
  const s = useSettings();
  const [tab, setTab] = useState<SettingsTabKey>('general');
  const [memoryGB, setMemoryGB] = useState(0);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void getHardwareInfo().then(info => {
      if (alive) setMemoryGB((info?.totalMemoryMB ?? 0) / 1024);
    });
    return () => { alive = false; };
  }, [open]);
  useEffect(() => {
    if (open && initialTab) setTab(initialTab);
  }, [open, initialTab]);
  const [newTagName, setNewTagName] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setNewTagName('');
      setTagError(null);
    }
  }, [open]);
  const addTag = () => {
    const name = newTagName.trim();
    if (!name) {
      setTagError(t('settings.tagEmpty'));
      return;
    }
    if (s.tags.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      setTagError(t('settings.tagDuplicate'));
      return;
    }
    setTagError(null);
    updateSettings({ tags: [...s.tags, createTag(name, TAG_COLORS[s.tags.length % TAG_COLORS.length])] });
    setNewTagName('');
  };
  const renameTag = (id: string, raw: string) => {
    const name = raw.trim().slice(0, 24);
    if (!name) {
      setTagError(t('settings.tagEmpty'));
      return false;
    }
    if (s.tags.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) {
      setTagError(t('settings.tagDuplicate'));
      return false;
    }
    setTagError(null);
    if (s.tags.find((x) => x.id === id)?.name !== name) {
      updateSettings({ tags: s.tags.map((x) => (x.id === id ? { ...x, name } : x)) });
    }
    return true;
  };

  const fmtInterval = (n: number) => (n < 60 ? t('settings.sec', { n }) : t('settings.min', { n: n / 60 }));

  return (
    <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={(v) => !v && onClose()}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className="vrcpa-modal settings-modal">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="modal-icon">
              <Settings2 size={18} />
            </Modal.Icon>
            <Modal.Heading>{t('settings.title')}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="settings-body">
            <Tabs
              orientation="vertical"
              selectedKey={tab}
              onSelectionChange={(k) => setTab(String(k) as SettingsTabKey)}
              className="settings-tabs"
            >
              <Tabs.ListContainer className="settings-tab-list">
                <Tabs.List aria-label={t('settings.title')}>
                  <Tabs.Tab id="general">
                    <SlidersHorizontal size={14} /> {t('settings.general')}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="saving">
                    <Save size={14} /> {t('settings.saving')}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="storage">
                    <HardDrive size={14} /> {t('storage.title')}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="export">
                    <Share size={14} /> {t('settings.export')}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="extra"><Plus size={14} /> {t('extra.title')}<Tabs.Indicator /></Tabs.Tab>
                  <Tabs.Tab id="mcp">
                    <Bot size={14} /> {t('mcp.tab')}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="shortcuts">
                    <Keyboard size={14} /> {t('settings.shortcuts')}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="about">
                    <Info size={14} /> {t('settings.about')}
                    {hasUpdate && <span className="settings-tab-dot" aria-hidden="true" />}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>

              <Tabs.Panel id="extra" className="settings-panel"><ExtraFeaturesPanel /></Tabs.Panel>
              <Tabs.Panel id="storage" className="settings-panel"><StorageSettingsPanel workspace={workspace} /></Tabs.Panel>
              <Tabs.Panel id="general" className="settings-panel">
                <h4 className="settings-group-title">{t('settings.groupInterface')}</h4>
                <div className="settings-group">
                <SettingRow label={t('settings.language')} description={t('settings.languageDesc')}>
                  <SelectField<Locale>
                    ariaLabel={t('settings.language')}
                    value={s.language ?? 'en'}
                    onChange={(language) => updateSettings({ language })}
                    options={LOCALES.map((l) => ({ id: l.code, label: l.native }))}
                    className="setting-select"
                  />
                </SettingRow>
                <SettingRow label={t('settings.theme')} description={t('settings.themeDesc')}>
                  <Segmented<ThemeMode>
                    ariaLabel={t('settings.theme')}
                    value={s.theme}
                    onChange={(theme) => updateSettings({ theme })}
                    fullWidth={false}
                    options={[
                      { id: 'dark', label: t('settings.themeDark') },
                      { id: 'light', label: t('settings.themeLight') },
                      { id: 'system', label: t('settings.themeSystem') },
                    ]}
                  />
                </SettingRow>
                <SettingRow label={t('settings.ambient')} description={t('settings.ambientDesc')}>
                  <Toggle
                    ariaLabel={t('settings.ambient')}
                    isSelected={s.ambientBackground}
                    onChange={(ambientBackground) => updateSettings({ ambientBackground })}
                  />
                </SettingRow>
                </div>
                <h4 className="settings-group-title">{t('settings.groupMode')}</h4>
                <div className="settings-group">
                  <SettingRow label={t('settings.libraryMode')} description={t('settings.libraryModeDesc')}>
                    <Segmented<LibraryMode>
                      ariaLabel={t('settings.libraryMode')}
                      value={s.libraryMode}
                      onChange={(libraryMode) => updateSettings({ libraryMode })}
                      fullWidth={false}
                      options={[
                        { id: 'vrchat', label: t('settings.modeVrc') },
                        { id: 'standard', label: t('settings.modeStandard') },
                      ]}
                    />
                  </SettingRow>
                </div>
                {isDesktop && <VrcImportSettings key={workspace ?? ''} workspace={workspace} state={vrcImportState} />}
                <h4 className="settings-group-title">{t('top.develop')}</h4>
                <div className="settings-group">
                  <SettingRow label={t('settings.autoStyle')} description={t('settings.autoStyleDesc')}>
                    <Segmented<'vrchat' | 'standard'>
                      ariaLabel={t('settings.autoStyle')}
                      value={s.autoStyle}
                      onChange={(autoStyle) => updateSettings({ autoStyle })}
                      fullWidth={false}
                      options={[
                        { id: 'vrchat', label: t('settings.autoVrc') },
                        { id: 'standard', label: t('settings.autoStandard') },
                      ]}
                    />
                  </SettingRow>
                </div>
                <h4 className="settings-group-title">{t('settings.groupPerformance')}</h4>
                <div className="settings-group">
                  <SettingRow label={t('settings.lowMemoryMode')} description={t('settings.lowMemoryModeDesc')}>
                    <Toggle
                      ariaLabel={t('settings.lowMemoryMode')}
                      isSelected={s.lowMemoryMode}
                      onChange={(lowMemoryMode) => updateSettings({ lowMemoryMode })}
                    />
                  </SettingRow>
                  {memoryGB > 0 && memoryGB <= 16 && !s.lowMemoryMode && (
                    <p className="settings-group-hint">{t('settings.lowMemoryModeHint')}</p>
                  )}
                </div>
                <h4 className="settings-group-title">{t('settings.groupTags')}</h4>
                <div className="settings-group">
                  <p className="settings-group-hint">{t('settings.tagsDesc')}</p>
                  <div className="settings-tag-list">
                    {s.tags.map((tag) => (
                      <div key={tag.id} className="settings-tag-row">
                        <span className="settings-tag-dot" style={{ backgroundColor: `color-mix(in srgb, ${tag.color} 70%, transparent)` }} />
                        <input
                          className="vrcpa-input settings-tag-name"
                          defaultValue={tag.name}
                          key={`${tag.id}:${tag.name}`}
                          maxLength={24}
                          aria-label={t('settings.tagName')}
                          onChange={() => { if (tagError) setTagError(null); }}
                          onBlur={(e) => {
                            if (!renameTag(tag.id, e.currentTarget.value)) {
                              e.currentTarget.value = tag.name;
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              e.currentTarget.value = tag.name;
                              setTagError(null);
                              e.currentTarget.blur();
                            }
                          }}
                        />
                        <div className="settings-tag-colors" role="group" aria-label={t('settings.tagColor')}>
                          {TAG_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              className={`settings-tag-color ${tag.color === c ? 'is-active' : ''}`}
                              style={{ backgroundColor: c }}
                              aria-label={c}
                              aria-pressed={tag.color === c}
                              onClick={() => updateSettings({ tags: s.tags.map((x) => (x.id === tag.id ? { ...x, color: c } : x)) })}
                            />
                          ))}
                        </div>
                        <ConfirmIconButton
                          icon={<Trash2 size={13} />}
                          label={t('settings.deleteTag')}
                          confirmLabel={t('common.confirmAgain')}
                          className="danger-hover"
                          onPress={() => onDeleteTag(tag.id)}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="settings-tag-add">
                    <input
                      className="vrcpa-input"
                      value={newTagName}
                      maxLength={24}
                      placeholder={t('settings.tagNamePlaceholder')}
                      onChange={(e) => {
                        setNewTagName(e.target.value);
                        if (tagError) setTagError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') addTag();
                      }}
                    />
                    <Button size="sm" variant="secondary" isDisabled={!newTagName.trim()} onPress={addTag}>
                      <Plus size={13} /> {t('settings.addTag')}
                    </Button>
                  </div>
                  {tagError && <p className="form-hint is-error" role="alert">{tagError}</p>}
                </div>
                <h4 className="settings-group-title">{t('settings.groupStartup')}</h4>
                <div className="settings-group">
                <SettingRow
                  label={t('settings.openLast')}
                  description={isDesktop ? t('settings.openLastDesc') : t('settings.desktopOnly')}
                  disabled={!isDesktop}
                >
                  <Toggle
                    ariaLabel={t('settings.openLast')}
                    isSelected={s.openLastWorkspace}
                    isDisabled={!isDesktop}
                    onChange={(openLastWorkspace) => updateSettings({ openLastWorkspace })}
                  />
                </SettingRow>
                <SettingRow label={t('onboarding.replay')} description={t('onboarding.replayDesc')} disabled={!isDesktop || !workspace}>
                  <Button size="sm" variant="secondary" isDisabled={!isDesktop || !workspace} onPress={() => onReplayOnboarding?.()}>{t('onboarding.replayBtn')}</Button>
                </SettingRow>
                </div>
              </Tabs.Panel>

              <Tabs.Panel id="saving" className="settings-panel">
                {!isDesktop && <p className="form-hint">{t('settings.desktopOnly')}</p>}
                <h4 className="settings-group-title">{t('settings.groupAutoSave')}</h4>
                <div className="settings-group">
                <SettingRow
                  label={t('settings.autoSave')}
                  description={t('settings.autoSaveDesc', { ext: SIDECAR_EXT })}
                  disabled={!isDesktop}
                >
                  <Toggle
                    ariaLabel={t('settings.autoSave')}
                    isSelected={s.autoSaveEnabled}
                    isDisabled={!isDesktop}
                    onChange={(autoSaveEnabled) => updateSettings({ autoSaveEnabled })}
                  />
                </SettingRow>
                <SettingRow label={t('settings.autoSaveInterval')} disabled={!isDesktop || !s.autoSaveEnabled}>
                  <SelectField<number>
                    ariaLabel={t('settings.autoSaveInterval')}
                    value={AUTO_SAVE_INTERVALS.includes(s.autoSaveInterval) ? s.autoSaveInterval : 60}
                    isDisabled={!isDesktop || !s.autoSaveEnabled}
                    onChange={(autoSaveInterval) => updateSettings({ autoSaveInterval })}
                    options={AUTO_SAVE_INTERVALS.map((n) => ({ id: n, label: fmtInterval(n) }))}
                    className="setting-select"
                  />
                </SettingRow>
                </div>
                <h4 className="settings-group-title">{t('settings.groupFiles')}</h4>
                <div className="settings-group">
                <SettingRow label={t('settings.saveOnSwitch')} description={t('settings.saveOnSwitchDesc')} disabled={!isDesktop}>
                  <Toggle
                    ariaLabel={t('settings.saveOnSwitch')}
                    isSelected={s.saveOnSwitch}
                    isDisabled={!isDesktop}
                    onChange={(saveOnSwitch) => updateSettings({ saveOnSwitch })}
                  />
                </SettingRow>
                <SettingRow
                  label={t('settings.historyLimit')}
                  description={t('settings.historyLimitDesc', { ext: SIDECAR_EXT })}
                  disabled={!isDesktop}
                >
                  <SelectField<number>
                    ariaLabel={t('settings.historyLimit')}
                    value={HISTORY_LIMITS.includes(s.historyLimit) ? s.historyLimit : 60}
                    isDisabled={!isDesktop}
                    onChange={(historyLimit) => updateSettings({ historyLimit })}
                    options={HISTORY_LIMITS.map((n) => ({ id: n, label: String(n) }))}
                    className="setting-select"
                  />
                </SettingRow>
                </div>
              </Tabs.Panel>

              <Tabs.Panel id="export" className="settings-panel">
                <p className="form-hint">{t('settings.exportDesc')}</p>
                <ExportSettingsForm
                  value={s.export}
                  onChange={(patch) => updateSettings({ export: patch })}
                  isDesktop={isDesktop}
                  workspace={workspace}
                  onBrowseDir={async () => {
                    const dir = await onBrowseDir(s.export.customDir);
                    if (dir) updateSettings({ export: { customDir: dir } });
                  }}
                />
              </Tabs.Panel>

              <Tabs.Panel id="mcp" className="settings-panel">
                <McpSettingsPanel isDesktop={isDesktop} onOpenExtra={() => setTab('extra')} />
              </Tabs.Panel>

              <Tabs.Panel id="shortcuts" className="settings-panel">
                {SHORTCUTS.map((g) => (
                  <React.Fragment key={g.group}>
                    <h4 className="settings-group-title">{t(g.group)}</h4>
                    <div className="settings-group">
                      {g.items.map(([keys, label]) => (
                        <div key={label} className="shortcut-row">
                          <span>{t(label)}</span>
                          <KeyCombo keys={keys} />
                        </div>
                      ))}
                    </div>
                  </React.Fragment>
                ))}
              </Tabs.Panel>

              <Tabs.Panel id="about" className="settings-panel">
                <AboutSettingsPanel />
              </Tabs.Panel>
            </Tabs>
          </Modal.Body>
          <Modal.Footer>
            <ConfirmButton
              variant="ghost"
              size="sm"
              className="settings-reset-btn danger-hover"
              confirmLabel={t('common.confirmResetAll')}
              onConfirm={() => {
                resetSettings();
                onResetDone();
              }}
            >
              {t('settings.reset')}
            </ConfirmButton>
            <Button slot="close" variant="primary">
              {t('common.done')}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
