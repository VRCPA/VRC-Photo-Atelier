import '../../styles/livecam-curve-keys.css';
import { useEffect, useRef, useState } from 'react';
import { Button, Slider } from '@heroui/react';
import { ChevronDown, ChevronUp, Crosshair, Eraser, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { lensDisplay, lensFromSlider, lensToSlider } from '../../livecam/lens';
import type { KeyEase, LensCurveChannel, LensKey } from '../../livecam/path';
import { DEFAULT_LENS_VALUES, evenTimedKeys } from '../../livecam/pathDraft';
import {
  adjustSpansAfterDelete, deleteKeys, reorderKeys, retimeWithSpans, spanAt, type EaseSpan,
} from '../../livecam/timeline';
import type { LiveLensRanges } from '../../livecam/types';
import { IconButton } from '../ui';

export interface KeyListItem {
  t: number;
  ease?: KeyEase;
  value?: number;
}

function KeyTimeInput({ value, max, ariaLabel, onCommit }: {
  value: number;
  max: number;
  ariaLabel: string;
  onCommit: (next: number) => void;
}) {
  const formatted = String(Number(value.toFixed(2)));
  const [text, setText] = useState(formatted);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setText(formatted);
  }, [formatted]);

  const commit = () => {
    const raw = text.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed)) {
      setText(formatted);
      return;
    }
    const clamped = Math.max(0, Math.min(max, parsed));
    setText(String(Number(clamped.toFixed(2))));
    if (Math.abs(clamped - value) > 1e-6) onCommit(clamped);
  };

  return (
    <input
      className="vrcpa-input"
      type="number"
      step={0.1}
      min={0}
      max={max}
      value={text}
      aria-label={ariaLabel}
      onFocus={() => { focusedRef.current = true; }}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={() => { focusedRef.current = false; commit(); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setText(formatted);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export interface LiveCamCurveKeyListProps<K extends KeyListItem = KeyListItem> {
  duration: number;
  keys: K[];
  spans: EaseSpan[];
  selected: number[];
  /** 当前聚焦帧下标（用于镜头数值滑块） */
  focus?: number;
  /** 允许删除后保留的最少帧数：机位 2，镜头 0 */
  minKeys?: number;
  /** 镜头通道配置；传入时展示每帧光学值、选中帧 HeroUI 滑块与采集按钮 */
  lens?: {
    channel: LensCurveChannel;
    ranges: LiveLensRanges | null;
    currentValue: number;
    vl2Ok: boolean;
    onPreviewValue?: (value: number) => void;
  };
  onSelect: (i: number) => void;
  /** 实时更新（如拖动数值滑块，不立刻写撤销栈） */
  onDraftChange?: (next: { keys: K[]; spans: EaseSpan[] }) => void;
  /** 提交改动（写入撤销栈） */
  onChange: (next: { keys: K[]; spans: EaseSpan[] }) => void;
  onAddKey: () => void;
  onClear?: () => void;
}

export function LiveCamCurveKeyList<K extends KeyListItem = KeyListItem>({
  duration,
  keys,
  spans,
  selected,
  focus,
  minKeys = 2,
  lens,
  onSelect,
  onDraftChange,
  onChange,
  onAddKey,
  onClear,
}: LiveCamCurveKeyListProps<K>) {
  const t = useT();
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{ index: number; after: boolean } | null>(null);
  const focusIdx = focus !== undefined && focus >= 0 && focus < keys.length
    ? focus
    : selected.length > 0 && selected[selected.length - 1] < keys.length
      ? selected[selected.length - 1]
      : keys.length > 0 ? 0 : -1;
  const focusedKey = focusIdx >= 0 ? keys[focusIdx] : null;

  const setKeyValue = (index: number, value: number, commit: boolean) => {
    const nextKeys = keys.map((k, j) => (j === index ? { ...k, value } : k));
    lens?.onPreviewValue?.(value);
    if (commit || !onDraftChange) onChange({ keys: nextKeys, spans });
    else onDraftChange({ keys: nextKeys, spans });
  };

  const moveKey = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= keys.length || toIndex < 0 || toIndex >= keys.length) return;
    onChange(reorderKeys(keys, spans, fromIndex, toIndex));
    onSelect(toIndex);
  };

  const canReorder = keys.length >= 2;

  return (
    <div className="livecam-curve-keys">
      <h4>{t('livecam.curve.keys')}</h4>
      {keys.length === 0 ? (
        <p className="livecam-curve-hint">{t('livecam.curve.noKeysYet')}</p>
      ) : (
        <ol className="lc-key-list">
          {keys.map((key, i) => {
            const inSpan = spanAt(spans, i) !== null;
            const isLast = i >= keys.length - 1;
            const isHold = Boolean(key.ease?.hold) && !isLast;
            const on = selected.includes(i);
            const valText = lens && typeof key.value === 'number'
              ? lensDisplay(lens.channel, key.value, lens.ranges)
              : null;
            const isDragging = dragIdx === i;
            const dropClass = dropTarget && dropTarget.index === i && dragIdx !== i
              ? (dropTarget.after ? ' is-drop-after' : ' is-drop-before')
              : '';
            return (
              <li
                key={i}
                className={`lc-key-row${on ? ' is-sel' : ''}${canReorder ? ' is-draggable' : ''}${isDragging ? ' is-dragging' : ''}${dropClass}`}
                draggable={canReorder}
                onDragStart={(e) => {
                  if (!canReorder || (e.target as HTMLElement | null)?.closest('input, button')) {
                    e.preventDefault();
                    return;
                  }
                  setDragIdx(i);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(i));
                }}
                onDragOver={(e) => {
                  if (dragIdx === null || dragIdx === i) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const rect = e.currentTarget.getBoundingClientRect();
                  const after = e.clientY > rect.top + rect.height / 2;
                  setDropTarget((prev) => (prev && prev.index === i && prev.after === after ? prev : { index: i, after }));
                }}
                onDrop={(e) => {
                  if (dragIdx === null) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const after = e.clientY > rect.top + rect.height / 2;
                  const slot = after ? i + 1 : i;
                  const toIndex = Math.max(0, Math.min(keys.length - 1, dragIdx < slot ? slot - 1 : slot));
                  setDragIdx(null);
                  setDropTarget(null);
                  moveKey(dragIdx, toIndex);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setDropTarget(null);
                }}
              >
                <button
                  type="button"
                  className="lc-key-dot"
                  aria-pressed={on}
                  aria-label={t('livecam.curve.select', { n: i + 1 })}
                  onClick={() => onSelect(i)}
                >
                  <span>{i + 1}</span>
                </button>
                <label className="lc-key-time">
                  <KeyTimeInput
                    value={key.t}
                    max={duration}
                    ariaLabel={t('livecam.curve.keySeconds', { n: i + 1 })}
                    onCommit={(value) => onChange(retimeWithSpans(keys, spans, i, value, duration))}
                  />
                  <span className="lc-key-unit">s</span>
                </label>
                {valText !== null && (
                  <span className="lc-key-val" title={valText}>{valText}</span>
                )}
                {canReorder && (
                  <div className="lc-key-move">
                    <button
                      type="button"
                      className="lc-key-move-btn"
                      data-move="up"
                      aria-label={t('livecam.curve.moveUp', { n: i + 1 })}
                      disabled={i === 0}
                      onClick={() => moveKey(i, i - 1)}
                    >
                      <ChevronUp size={10} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="lc-key-move-btn"
                      data-move="down"
                      aria-label={t('livecam.curve.moveDown', { n: i + 1 })}
                      disabled={isLast}
                      onClick={() => moveKey(i, i + 1)}
                    >
                      <ChevronDown size={10} aria-hidden />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="lc-key-hold"
                  aria-pressed={isHold}
                  aria-label={t('livecam.curve.holdKey', { n: i + 1 })}
                  disabled={inSpan || isLast}
                  title={inSpan ? t('livecam.curve.holdInSpan') : undefined}
                  onClick={() => onChange({
                    keys: keys.map((k, j) => (j === i ? { ...k, ease: { ...k.ease, hold: !isHold || undefined } } : k)),
                    spans,
                  })}
                >
                  {t('livecam.curve.hold')}
                </button>
                <button
                  type="button"
                  className="lc-key-del"
                  aria-label={t('livecam.curve.delete', { n: i + 1 })}
                  disabled={keys.length <= minKeys}
                  onClick={() => {
                    const next = deleteKeys(keys, [i], minKeys);
                    if (next === keys) return;
                    onChange({ keys: next, spans: adjustSpansAfterDelete(spans, [i]) });
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {/* 镜头通道：选中关键帧的 HeroUI 数值编辑条 */}
      {lens && focusedKey && typeof focusedKey.value === 'number' && (
        <div className="lc-lens-editor">
          <div className="lc-lens-editor-head">
            <span className="lc-lens-editor-label">
              #{focusIdx + 1} · {t(`livecam.curve.ch.${lens.channel}` as DictKey)}
            </span>
            <strong className="lc-lens-editor-val">
              {lensDisplay(lens.channel, focusedKey.value, lens.ranges)}
            </strong>
            <div className="lc-lens-editor-btns">
              {lens.vl2Ok && (
                <IconButton
                  icon={<Crosshair size={11} />}
                  label={t('livecam.curve.captureCurrent')}
                  onPress={() => setKeyValue(focusIdx, lens.currentValue, true)}
                  className="lc-lens-icon-btn"
                />
              )}
              <IconButton
                icon={<RotateCcw size={11} />}
                label={t('livecam.curve.resetValue')}
                onPress={() => setKeyValue(focusIdx, DEFAULT_LENS_VALUES[lens.channel], true)}
                className="lc-lens-icon-btn"
              />
            </div>
          </div>
          <Slider
            className="lc-lens-slider"
            aria-label={t('livecam.curve.keyValue', { n: focusIdx + 1 })}
            value={lensToSlider((focusedKey as LensKey).value)}
            minValue={0}
            maxValue={100}
            step={1}
            onChange={(next) => {
              const raw = typeof next === 'number' ? next : next[0];
              setKeyValue(focusIdx, lensFromSlider(raw), false);
            }}
            onChangeEnd={(next) => {
              const raw = typeof next === 'number' ? next : next[0];
              setKeyValue(focusIdx, lensFromSlider(raw), true);
            }}
          >
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>
        </div>
      )}

      <div className="lc-key-actions">
        <Button size="sm" variant="secondary" className="livecam-mini-btn" onPress={onAddKey}>
          <Plus size={11} />{t(lens ? 'livecam.curve.addLens' : 'livecam.curve.add')}
        </Button>
        {keys.length >= 2 && (
          <Button
            size="sm"
            variant="ghost"
            className="livecam-mini-btn"
            onPress={() => onChange({ keys: evenTimedKeys(keys, duration), spans: [] })}
          >
            {t('livecam.curve.spread')}
          </Button>
        )}
        {lens && onClear && keys.length > 0 && (
          <Button size="sm" variant="ghost" className="livecam-mini-btn danger-hover" onPress={onClear}>
            <Eraser size={11} />{t('livecam.curve.clearChannel')}
          </Button>
        )}
      </div>
    </div>
  );
}
