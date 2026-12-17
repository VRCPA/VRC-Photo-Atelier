import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button, Input, ScrollShadow } from '@heroui/react';
import { BookmarkPlus, Clock, FileDown, History, Plus, Sparkles, Trash2 } from 'lucide-react';
import { HistoryEntry, PresetItem, SnapshotItem } from '../types/editor';
import { presetDesc, presetName } from '../constants/defaults';
import { ProSlider } from './ProSlider';
import { ConfirmIconButton, IconButton, PanelSection } from './ui';
import { DictKey, useT } from '../i18n';
import { guideAnchor } from '../guide/anchors';

type LeftSectionKey = 'presets' | 'snapshots' | 'history';

interface LeftSidebarProps {
  visibleSections?: LeftSectionKey[];
  openSections?: Record<string, boolean>;
  onChangeOpenSections?: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  activeCategory: string;
  setActiveCategory: (category: string) => void;
  presets: PresetItem[];
  activePresetId: string | null;
  presetIntensity: number;
  onApplyPreset: (preset: PresetItem) => void;
  onChangePresetIntensity: (val: number) => void;
  onCommitPresetIntensity?: (label: string) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeleteCustomPreset?: (id: string) => void;
  hasPhoto?: boolean;
  snapshots?: SnapshotItem[];
  onCreateSnapshot?: () => void;
  onApplySnapshot?: (snap: SnapshotItem) => void;
  onDeleteSnapshot?: (id: string) => void;
  history?: HistoryEntry[];
  historyIndex?: number;
  onJumpHistory?: (index: number) => void;
  onResetAll?: () => void;
  onImportLutFiles: (files: File[], opts: { apply: boolean }) => Promise<unknown>;
  onDeleteLutPreset: (id: string) => void;
  missingLut: { name: string } | null;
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
  { key: 'lut', label: 'left.cat.lut' },
];

export const DEFAULT_LEFT_SECTIONS: Record<string, boolean> = { presets: true, snapshots: true, history: true };

const LeftSidebarImpl: React.FC<LeftSidebarProps> = ({
  visibleSections,
  openSections,
  onChangeOpenSections,
  activeCategory,
  setActiveCategory,
  presets,
  activePresetId,
  presetIntensity,
  onApplyPreset,
  onChangePresetIntensity,
  onCommitPresetIntensity,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  hasPhoto = true,
  snapshots = [],
  onCreateSnapshot,
  onApplySnapshot,
  onDeleteSnapshot,
  history = [],
  historyIndex = 0,
  onJumpHistory,
  onResetAll,
  onImportLutFiles,
  onDeleteLutPreset,
  missingLut,
}) => {
  const showSection = (k: LeftSectionKey) => !visibleSections || visibleSections.includes(k);
  const t = useT();
  const asideRef = useRef<HTMLElement>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);
  const pendingDelete = useRef<{ id: string; index: number } | null>(null);
  const [localOpen, setLocalOpen] = useState(DEFAULT_LEFT_SECTIONS);
  const open = openSections ?? localOpen;
  const setOpen = onChangeOpenSections ?? setLocalOpen;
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

  const handleDeleteLut = (id: string, index: number) => {
    pendingDelete.current = { id, index };
    onDeleteLutPreset(id);
  };

  useLayoutEffect(() => {
    const pending = pendingDelete.current;
    if (!pending) return;
    if (activeCategory !== 'lut') {
      pendingDelete.current = null;
      return;
    }
    if (presets.some(preset => preset.id === pending.id)) return;
    pendingDelete.current = null;
    const frame = requestAnimationFrame(() => {
      const root = asideRef.current;
      if (!root || ![document.body, root.ownerDocument.documentElement].includes(document.activeElement as HTMLElement)) return;
      const buttons = root.querySelectorAll<HTMLButtonElement>('.preset-row-del');
      const target = buttons[Math.min(pending.index, buttons.length - 1)] ?? root.querySelector<HTMLButtonElement>('.lut-import-btn');
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [activeCategory, presets]);

  return (
    <aside ref={asideRef} className="side-panel left-panel" aria-label={t('left.presets')} {...guideAnchor('left-panel')}>
      <input
        ref={lutInputRef}
        type="file"
        accept=".cube"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void onImportLutFiles(files, { apply: false });
        }}
      />
      {showSection('presets') && <PanelSection
        guideId="left-presets"
        title={t('left.presets')}
        icon={<Sparkles size={14} className="accent-icon" />}
        open={open.presets}
        onToggle={() => toggle('presets')}
        className="left-sec-presets"
        bodyClassName="left-sec-body"
        action={
          <span style={{ display: 'contents' }} {...guideAnchor('left-preset-new')}>
            <IconButton
              icon={<Plus size={14} />}
              label={t('left.savePresetTip')}
              isActive={showPresetInput}
              isDisabled={!hasPhoto}
              onPress={() => setShowPresetInput((v) => !v)}
            />
          </span>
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
              className="vrcpa-input"
            />
            <Button size="sm" variant="primary" type="submit" isDisabled={!newPresetName.trim()}>
              {t('common.save')}
            </Button>
          </form>
        )}

        <div style={{ display: 'contents' }} {...guideAnchor('left-preset-intensity')}>
          <ProSlider
            label={t('left.intensity')}
            value={presetIntensity}
            min={0}
            max={150}
            defaultValue={100}
            unit="%"
            disabled={!hasPhoto}
            onChange={onChangePresetIntensity}
            onCommit={onCommitPresetIntensity}
          />
        </div>
        {missingLut && <p className="form-hint is-wrap" role="status">{t('lut.missing', { name: missingLut.name })}</p>}

        <div className="category-chips" role="tablist" aria-label={t('left.presets')} {...guideAnchor('left-preset-cats')}>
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
          {activeCategory === 'lut' && (
            <>
              <Button
                {...guideAnchor('left-lut-import')}
                size="sm"
                variant="secondary"
                fullWidth
                className="lut-import-btn"
                onPress={() => lutInputRef.current?.click()}
              >
                <FileDown size={14} />
                {t('lut.importTip')}
              </Button>
              {visiblePresets.length === 0 && <p className="form-hint is-wrap">{t('lut.emptyHint')}</p>}
            </>
          )}
          {visiblePresets.map((preset, idx) =>
            preset.category === 'lut' && activeCategory === 'lut' ? (
              <div key={preset.id} className="preset-row">
                <button
                  type="button"
                  className={`preset-card ${preset.id === activePresetId ? 'is-selected' : ''}`}
                  aria-pressed={preset.id === activePresetId}
                  disabled={!hasPhoto}
                  onClick={() => onApplyPreset(preset)}
                  title={presetName(preset)}
                >
                  <span className="preset-name">{presetName(preset)}</span>
                  <span className="preset-desc">{presetDesc(preset)}</span>
                </button>
                <ConfirmIconButton
                  icon={<Trash2 size={13} />}
                  label={t('lut.deleteTip')}
                  confirmLabel={t('common.confirmAgain')}
                  className="preset-row-del danger-hover"
                  onPress={() => handleDeleteLut(preset.id, idx)}
                />
              </div>
            ) : preset.category === 'custom' && onDeleteCustomPreset ? (
              <div key={preset.id} className="preset-row">
                <button
                  type="button"
                  className={`preset-card ${preset.id === activePresetId ? 'is-selected' : ''}`}
                  aria-pressed={preset.id === activePresetId}
                  disabled={!hasPhoto}
                  onClick={() => onApplyPreset(preset)}
                >
                  <span className="preset-name">{presetName(preset)}</span>
                  <span className="preset-desc">{t('preset.userDesc')}</span>
                </button>
                <ConfirmIconButton
                  icon={<Trash2 size={13} />}
                  label={t('preset.delete')}
                  confirmLabel={t('common.confirmAgain')}
                  className="preset-row-del danger-hover"
                  onPress={() => onDeleteCustomPreset(preset.id)}
                />
              </div>
            ) : (
              <button
                key={preset.id}
                type="button"
                className={`preset-card ${preset.id === activePresetId ? 'is-selected' : ''}`}
                aria-pressed={preset.id === activePresetId}
                disabled={!hasPhoto}
                onClick={() => onApplyPreset(preset)}
                title={preset.category === 'custom' ? undefined : presetDesc(preset)}
              >
                <span className="preset-name">{presetName(preset)}</span>
                <span className="preset-desc">{preset.category === 'custom' ? t('preset.userDesc') : presetDesc(preset)}</span>
              </button>
            ),
          )}
        </ScrollShadow>
      </PanelSection>}

      {showSection('snapshots') && <PanelSection
        guideId="left-snapshots"
        title={t('left.snapshots')}
        icon={<BookmarkPlus size={14} />}
        badge={snapshots.length > 0 && <span className="count-pill">{snapshots.length}</span>}
        open={open.snapshots}
        onToggle={() => toggle('snapshots')}
        className="left-sec-snapshots"
        bodyClassName="left-sec-body"
        action={<IconButton icon={<Plus size={14} />} label={t('left.newSnapshotTip')} isDisabled={!hasPhoto} onPress={() => onCreateSnapshot?.()} />}
      >
        {snapshots.length === 0 ? (
          <div className="empty-hint">{t('left.noSnapshots')}</div>
        ) : (
          <ScrollShadow size={24} className="snapshot-list">
            {snapshots.map((snap) => (
              <div key={snap.id} className="list-row snapshot-row">
                <button type="button" className="list-row-main" disabled={!hasPhoto} onClick={() => onApplySnapshot?.(snap)}>
                  {snap.name}
                </button>
                <ConfirmIconButton
                  icon={<Trash2 size={13} />}
                  label={t('left.deleteSnapshot')}
                  confirmLabel={t('common.confirmAgain')}
                  className="danger-hover"
                  onPress={() => onDeleteSnapshot?.(snap.id)}
                />
              </div>
            ))}
          </ScrollShadow>
        )}
      </PanelSection>}

      {showSection('history') && (() => {
        const visibleHistory = hasPhoto ? history : [];
        return <PanelSection
        guideId="left-history"
        title={t('left.history')}
        icon={<History size={14} />}
        badge={visibleHistory.length > 0 ? <span className="count-pill">{visibleHistory.length}</span> : undefined}
        open={open.history}
        onToggle={() => toggle('history')}
        onReset={hasPhoto ? onResetAll : undefined}
        resetLabel={t('left.resetTip')}
        className="left-sec-history"
        bodyClassName="left-sec-body left-sec-history-body"
      >
        <ScrollShadow size={28} className="history-scroll">
          {[...visibleHistory].reverse().map((entry, revIdx) => {
            const realIdx = visibleHistory.length - 1 - revIdx;
            const isCurrent = realIdx === historyIndex;
            return (
              <button
                key={entry.id}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                className={`history-item ${isCurrent ? 'is-current' : ''} ${realIdx > historyIndex ? 'is-future' : ''}`}
                onClick={() => onJumpHistory?.(realIdx)}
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
      </PanelSection>;
      })()}
    </aside>
  );
};

/** Memoized: App passes stable handlers, so develop slider ticks do not re-render the preset list. */
export const LeftSidebar = React.memo(LeftSidebarImpl);
