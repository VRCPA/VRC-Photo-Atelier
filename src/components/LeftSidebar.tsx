import React, { useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  Layers,
  Palette,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { HistoryEntry, PresetItem, SnapshotItem } from '../types/editor';
import { ProSlider } from './ProSlider';

interface LeftSidebarProps {
  presets: PresetItem[];
  activePresetId: string | null;
  presetIntensity: number;
  onApplyPreset: (preset: PresetItem) => void;
  onChangePresetIntensity: (val: number) => void;
  onSaveCustomPreset: (name: string) => void;
  snapshots: SnapshotItem[];
  onCreateSnapshot: (name: string) => void;
  onApplySnapshot: (snap: SnapshotItem) => void;
  onDeleteSnapshot: (id: string) => void;
  history: HistoryEntry[];
  historyIndex: number;
  onJumpHistory: (index: number) => void;
  onResetAll: () => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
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
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    presets: true,
    snapshots: true,
    history: true,
  });

  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [newPresetName, setNewPresetName] = useState('');
  const [showPresetInput, setShowPresetInput] = useState(false);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const categories = [
    { key: 'all', label: '全部' },
    { key: 'portrait', label: '人像' },
    { key: 'filmsim', label: '胶片' },
    { key: 'film', label: '日系' },
    { key: 'cinematic', label: '电影' },
    { key: 'landscape', label: '风光' },
    { key: 'bw', label: '黑白' },
    { key: 'custom', label: '我的' },
  ];

  const visiblePresets =
    activeCategory === 'all'
      ? presets
      : presets.filter((p) => p.category === activeCategory);

  return (
    <aside className="left-sidebar">
      {/* 1. Presets & LUT Library */}
      <section className="dock-section">
        <header className="dock-section-header" onClick={() => toggleSection('presets')}>
          <div className="dock-header-left">
            {openSections.presets ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            <Sparkles size={15} className="accent-icon" />
            <span>预设与风格滤镜库 (Presets)</span>
          </div>
          <button
            type="button"
            className="mini-action-btn"
            onClick={(e) => {
              e.stopPropagation();
              setShowPresetInput((v) => !v);
            }}
            title="将当前修图参数保存为自定义预设"
          >
            + 存预设
          </button>
        </header>

        {openSections.presets && (
          <div className="dock-section-body">
            {showPresetInput && (
              <div className="inline-save-box">
                <input
                  type="text"
                  className="pro-text-input"
                  placeholder="输入自定义预设名称..."
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                />
                <button
                  type="button"
                  className="primary-btn compact"
                  onClick={() => {
                    if (newPresetName.trim()) {
                      onSaveCustomPreset(newPresetName.trim());
                      setNewPresetName('');
                      setShowPresetInput(false);
                      setActiveCategory('custom');
                    }
                  }}
                >
                  保存
                </button>
              </div>
            )}

            <div className="preset-intensity-bar">
              <ProSlider
                label="全局预设滤镜浓度"
                value={presetIntensity}
                min={0}
                max={150}
                defaultValue={100}
                unit="%"
                onChange={onChangePresetIntensity}
              />
            </div>

            <div className="category-tabs">
              {categories.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  className={`cat-tab ${activeCategory === cat.key ? 'is-active' : ''}`}
                  onClick={() => setActiveCategory(cat.key)}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="preset-list">
              {visiblePresets.map((preset) => {
                const isSelected = preset.id === activePresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-card ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => onApplyPreset(preset)}
                  >
                    <div className="preset-card-top">
                      <span className="preset-name">{preset.name}</span>
                      {preset.badge && (
                        <span className="preset-badge">{preset.badge}</span>
                      )}
                    </div>
                    <div className="preset-desc">{preset.description}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 2. Snapshots */}
      <section className="dock-section">
        <header
          className="dock-section-header"
          onClick={() => toggleSection('snapshots')}
        >
          <div className="dock-header-left">
            {openSections.snapshots ? (
              <ChevronDown size={15} />
            ) : (
              <ChevronRight size={15} />
            )}
            <BookmarkPlus size={15} />
            <span>调色快照对比 ({snapshots.length})</span>
          </div>
          <button
            type="button"
            className="mini-action-btn"
            onClick={(e) => {
              e.stopPropagation();
              const label = `快照 #${snapshots.length + 1} (${new Date().toLocaleTimeString('zh-CN', { hour12: false })})`;
              onCreateSnapshot(label);
            }}
            title="定格当前调色状态以便随时对比切换"
          >
            + 拍快照
          </button>
        </header>

        {openSections.snapshots && (
          <div className="dock-section-body">
            {snapshots.length === 0 ? (
              <div className="empty-sub-hint">
                暂无快照，点击右上角「+ 拍快照」记录不同调色版本
              </div>
            ) : (
              <div className="snapshot-list">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="snapshot-row"
                    onClick={() => onApplySnapshot(snap)}
                  >
                    <span className="snapshot-name">{snap.name}</span>
                    <button
                      type="button"
                      className="mini-icon-btn danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSnapshot(snap.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Non-destructive History Stack */}
      <section className="dock-section">
        <header className="dock-section-header" onClick={() => toggleSection('history')}>
          <div className="dock-header-left">
            {openSections.history ? (
              <ChevronDown size={15} />
            ) : (
              <ChevronRight size={15} />
            )}
            <History size={15} />
            <span>非破坏性历史记录 ({history.length})</span>
          </div>
          <button
            type="button"
            className="mini-action-btn"
            onClick={(e) => {
              e.stopPropagation();
              onResetAll();
            }}
            title="复位所有修图参数至原始底片"
          >
            <RotateCcw size={12} /> 复位
          </button>
        </header>

        {openSections.history && (
          <div className="dock-section-body history-scroll">
            {[...history].reverse().map((entry, revIdx) => {
              const realIdx = history.length - 1 - revIdx;
              const isCurrent = realIdx === historyIndex;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`history-item ${isCurrent ? 'is-current' : ''} ${
                    realIdx > historyIndex ? 'is-future' : ''
                  }`}
                  onClick={() => onJumpHistory(realIdx)}
                >
                  <span className="history-label">{entry.label}</span>
                  <span className="history-time">
                    <Clock size={10} /> {entry.timestamp}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

    </aside>
  );
};
