import React, { useState } from 'react';
import { Button, Input, ScrollShadow } from '@heroui/react';
import { BookmarkPlus, Clock, History, Plus, Sparkles, Trash2 } from 'lucide-react';
import { HistoryEntry, PresetItem, SnapshotItem } from '../types/editor';
import { presetDesc, presetName } from '../constants/defaults';
import { ProSlider } from './ProSlider';
import { IconButton, PanelSection } from './ui';
import { DictKey, useT } from '../i18n';

interface LeftSidebarProps {
  openSections?: Record<string, boolean>;
  onChangeOpenSections?: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  presets: PresetItem[];
  activePresetId: string | null;
  presetIntensity: number;
  onApplyPreset: (preset: PresetItem) => void;
  onChangePresetIntensity: (val: number) => void;
  onSaveCustomPreset: (name: string) => void;
  snapshots: SnapshotItem[];
  onCreateSnapshot: () => void;
  onApplySnapshot: (snap: SnapshotItem) => void;
  onDeleteSnapshot: (id: string) => void;
  history: HistoryEntry[];
  historyIndex: number;
  onJumpHistory: (index: number) => void;
  onResetAll: () => void;
}

const CATEGORIES: Array<{ key: string; label: DictKey }> = [
  { key: 'all', label: 'left.cat.all' },
  { key: 'vrchat', label: 'left.cat.vrchat' },
  { key: 'portrait', label: 'left.cat.portrait' },
  { key: 'filmsim', label: 'left.cat.filmsim' },
  { key: 'film', label: 'left.cat.film' },
  { key: 'cinematic', label: 'left.cat.cinematic' },
  { key: 'landscape', label: 'left.cat.landscape' },
  { key: 'bw', label: 'left.cat.bw' },
  { key: 'custom', label: 'left.cat.custom' },
];

export const DEFAULT_LEFT_SECTIONS: Record<string, boolean> = { presets: true, snapshots: true, history: true };

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  openSections,
  onChangeOpenSections,
  presets,
  activePresetId,
  presetIntensity,
  onApplyPreset,
  onChangePresetIntensity,
  onSaveCustomPreset,
  snapshots,
  onCreateSnapshot,
  onApplySnapshot,
  onDeleteSnapshot,
  history,
  historyIndex,
  onJumpHistory,
  onResetAll,
}) => {
  const t = useT();
  const [localOpen, setLocalOpen] = useState(DEFAULT_LEFT_SECTIONS);
  const open = openSections ?? localOpen;
  const setOpen = onChangeOpenSections ?? setLocalOpen;
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [newPresetName, setNewPresetName] = useState('');
  const [showPresetInput, setShowPresetInput] = useState(false);
  const toggle = (k: string) => setOpen((p) => ({ ...p, [k]: !p[k] }));

  const visiblePresets = activeCategory === 'all' ? presets : presets.filter((p) => p.category === activeCategory);

  const submitPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    onSaveCustomPreset(name);
    setNewPresetName('');
    setShowPresetInput(false);
    setActiveCategory('custom');
  };

  return (
    <aside className="side-panel left-panel" aria-label={t('left.presets')}>
      <PanelSection
        title={t('left.presets')}
        icon={<Sparkles size={14} className="accent-icon" />}
        open={open.presets}
        onToggle={() => toggle('presets')}
        className="left-sec-presets"
        bodyClassName="left-sec-body"
        action={
          <IconButton
            icon={<Plus size={14} />}
            label={t('left.savePresetTip')}
            isActive={showPresetInput}
            onPress={() => setShowPresetInput((v) => !v)}
          />
        }
      >
        {showPresetInput && (
          <form
            className="inline-save-box"
            onSubmit={(e) => {
              e.preventDefault();
              submitPreset();
            }}
          >
            <Input
              autoFocus
              aria-label={t('left.presetPlaceholder')}
              placeholder={t('left.presetPlaceholder')}
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              className="rps-input"
            />
            <Button size="sm" variant="primary" type="submit" isDisabled={!newPresetName.trim()}>
              {t('common.save')}
            </Button>
          </form>
        )}

        <ProSlider
          label={t('left.intensity')}
          value={presetIntensity}
          min={0}
          max={150}
          defaultValue={100}
          unit="%"
          onChange={onChangePresetIntensity}
        />

        <div className="category-chips" role="tablist" aria-label={t('left.presets')}>
          {CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat.key}
              className={`cat-chip ${activeCategory === cat.key ? 'is-active' : ''}`}
              onClick={() => setActiveCategory(cat.key)}
            >
              {t(cat.label)}
            </button>
          ))}
        </div>

        <ScrollShadow size={28} className="preset-list">
          {visiblePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`preset-card ${preset.id === activePresetId ? 'is-selected' : ''}`}
              aria-pressed={preset.id === activePresetId}
              onClick={() => onApplyPreset(preset)}
              title={preset.category === 'custom' ? undefined : presetDesc(preset)}
            >
              <span className="preset-name">{presetName(preset)}</span>
              <span className="preset-desc">{preset.category === 'custom' ? t('preset.userDesc') : presetDesc(preset)}</span>
            </button>
          ))}
        </ScrollShadow>
      </PanelSection>

      <PanelSection
        title={t('left.snapshots')}
        icon={<BookmarkPlus size={14} />}
        badge={snapshots.length > 0 && <span className="count-pill">{snapshots.length}</span>}
        open={open.snapshots}
        onToggle={() => toggle('snapshots')}
        className="left-sec-snapshots"
        bodyClassName="left-sec-body"
        action={<IconButton icon={<Plus size={14} />} label={t('left.newSnapshotTip')} onPress={onCreateSnapshot} />}
      >
        {snapshots.length === 0 ? (
          <div className="empty-hint">{t('left.noSnapshots')}</div>
        ) : (
          <ScrollShadow size={24} className="snapshot-list">
            {snapshots.map((snap) => (
              <div key={snap.id} className="list-row snapshot-row">
                <button type="button" className="list-row-main" onClick={() => onApplySnapshot(snap)}>
                  {snap.name}
                </button>
                <IconButton
                  icon={<Trash2 size={13} />}
                  label={t('left.deleteSnapshot')}
                  className="danger-hover"
                  onPress={() => onDeleteSnapshot(snap.id)}
                />
              </div>
            ))}
          </ScrollShadow>
        )}
      </PanelSection>

      <PanelSection
        title={t('left.history')}
        icon={<History size={14} />}
        badge={<span className="count-pill">{history.length}</span>}
        open={open.history}
        onToggle={() => toggle('history')}
        onReset={onResetAll}
        resetLabel={t('left.resetTip')}
        className="left-sec-history"
        bodyClassName="left-sec-body left-sec-history-body"
      >
        <ScrollShadow size={28} className="history-scroll">
          {[...history].reverse().map((entry, revIdx) => {
            const realIdx = history.length - 1 - revIdx;
            const isCurrent = realIdx === historyIndex;
            return (
              <button
                key={entry.id}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                className={`history-item ${isCurrent ? 'is-current' : ''} ${realIdx > historyIndex ? 'is-future' : ''}`}
                onClick={() => onJumpHistory(realIdx)}
              >
                <span className="history-label">{entry.label}</span>
                {entry.timestamp && (
                  <span className="history-time">
                    <Clock size={10} /> {entry.timestamp}
                  </span>
                )}
              </button>
            );
          })}
        </ScrollShadow>
      </PanelSection>
    </aside>
  );
};
