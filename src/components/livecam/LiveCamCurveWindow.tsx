import { useEffect, useRef, useState } from 'react';
import { Button, ButtonGroup, Tabs, ToggleButton } from '@heroui/react';
import { Aperture, Focus, LineChart, Magnet, Play, RotateCcw, SlidersHorizontal, Square, SunMedium, Video, X } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { lensDisplay } from '../../livecam/lens';
import {
  CURVE_CHANNELS, EASE_PRESETS, cubicBezierEase, easePreset, sampleLensTrack,
  type CurveChannelId, type EaseCurve, type EaseHandle, type EasePresetId,
  type LensCurveChannel, type LensKey, type PathPreset,
} from '../../livecam/path';
import {
  DEFAULT_LENS_VALUES, clampLensTracksDuration, clampTimedTrackDuration, commitPathDraft, draftDuration,
  getPathDraft, redoPathDraft, setLensTrack, setPathDraft, undoPathDraft,
  usePathDraft, type DraftKey,
} from '../../livecam/pathDraft';
import {
  adjustSpansAfterInsert, applySpan, curveIsSpanable, fitView, insertLensKeyAt,
  monotoneCurve, nextInsertTime, reapplySpan, resetSpan, spanAt, zoomView,
  type TimeView,
} from '../../livecam/timeline';
import type { LiveLens, LiveLensRanges } from '../../livecam/types';
import { Segmented, Tip } from '../ui';
import { LiveCamCurveKeyList } from './LiveCamCurveKeyList';
import { LiveCamCurveTimeline } from './LiveCamCurveTimeline';
import { LiveCamEaseGraph } from './LiveCamEaseGraph';
import { LiveCamLensGraph } from './LiveCamLensGraph';

/**
 * 运镜曲线窗口（AE 式时间轴 + 机位 / 光圈 / 曝光 / 焦距四通道 + 数值/缓动曲线 + 关键帧列表）：
 * 机位通道支持预设整段曲线与自定义多点 EaseSpan；光圈 / 曝光 / 焦距支持独立关键帧轨道、
 * 数值可视化拖拽与整段/逐段缓动曲线，并随播放与 scrub 实时写入 VirtualLens2。
 */

const SMOOTH_CURVE: EaseCurve = { out: [1 / 3, 0], in: [2 / 3, 1] };
const LINEAR_CURVE: EaseCurve = { out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3] };
const ZERO_POSE = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };

const CHANNEL_ICON: Record<CurveChannelId, typeof Video> = {
  pose: Video,
  aperture: Aperture,
  exposure: SunMedium,
  zoom: Focus,
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const sameHandle = (a: EaseHandle, b: EaseHandle) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
const fmtSec = (v: number) => `${Number.isInteger(Math.round(v * 100) / 100) ? Math.round(v * 100) / 100 : (Math.round(v * 100) / 100).toFixed(1)}s`;

function presetOf(curve: EaseCurve) {
  return EASE_PRESETS.find((preset) => preset.hold !== true
    && sameHandle(preset.out, curve.out) && sameHandle(preset.in, curve.in));
}

function MiniCurve({ curve }: { curve: EaseCurve }) {
  const fn = cubicBezierEase(curve.out, curve.in);
  const points = Array.from({ length: 17 }, (_, i) => {
    const x = i / 16;
    return `${(5 + x * 38).toFixed(1)},${(26 - clamp(fn(x), -0.25, 1.25) * 20).toFixed(1)}`;
  }).join(' ');
  return <svg className="livecam-curve-mini" viewBox="0 0 48 32" aria-hidden><polyline points={points} /></svg>;
}

export interface LiveCamCurveWindowProps {
  open: boolean;
  onClose: () => void;
  onAddKey: () => void;
  onAddKeyAt?: (t: number) => void;
  onScrub?: (t: number) => void;
  onPlay: () => void;
  onStop: () => void;
  canPlay?: boolean;
  problem?: string | null;
  playing: boolean;
  /** 播放头时间（秒），时间轴与镜头曲线同步显示 */
  playhead: number;
  /** 当前相机实时镜头值，插入新关键帧或采集当前值时使用 */
  lens?: LiveLens;
  lensRanges?: LiveLensRanges | null;
  vl2Ok?: boolean;
  onPreviewLens?: (patch: Partial<LiveLens>) => void;
}

export function LiveCamCurveWindow(p: LiveCamCurveWindowProps) {
  const t = useT();
  const d = usePathDraft();
  const duration = draftDuration(d);

  const [channel, setChannel] = useState<CurveChannelId>('pose');
  const [lensGraphMode, setLensGraphMode] = useState<'value' | 'ease'>('value');
  const [selected, setSelected] = useState<number[]>([0]);
  const [focus, setFocus] = useState(0);
  const [view, setView] = useState<TimeView>(() => fitView(draftDuration(getPathDraft())));
  const [snap, setSnap] = useState(true);
  const [scrub, setScrub] = useState(0);
  const [dockHeight, setDockHeight] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  const dockRef = useRef<HTMLElement | null>(null);
  const resizeDrag = useRef<{ pointerId: number; startY: number; startH: number } | null>(null);

  const custom = d.preset === 'custom';
  const presetId = custom ? null : (d.preset as Exclude<PathPreset, 'custom'>);
  const isPose = channel === 'pose';
  const lensChannel: LensCurveChannel | null = isPose ? null : channel;
  const lensTrack = lensChannel ? d.lensTracks[lensChannel] : null;

  // 打开窗口时重置通道、选区与视野
  useEffect(() => {
    if (!p.open) return;
    setChannel('pose');
    setLensGraphMode('value');
    setSelected([0]);
    setFocus(0);
    setView(fitView(draftDuration(getPathDraft())));
    setScrub(0);
  }, [p.open]);

  // 总时长变化时适配一次视野
  useEffect(() => {
    if (p.open) setView(fitView(duration));
  }, [p.open, duration]);

  const [durationText, setDurationText] = useState(() => String(Number(d.customDuration.toFixed(1))));
  useEffect(() => {
    setDurationText(String(Number(d.customDuration.toFixed(1))));
  }, [d.customDuration]);

  const commitDurationText = () => {
    const raw = durationText.trim();
    const value = Number(raw);
    if (!raw || !Number.isFinite(value)) {
      setDurationText(String(Number(d.customDuration.toFixed(1))));
      return;
    }
    const customDuration = clamp(Math.round(value * 10) / 10, 1, 120);
    setDurationText(String(Number(customDuration.toFixed(1))));
    if (Math.abs(customDuration - d.customDuration) < 1e-6) return;
    const current = getPathDraft();
    const clampedPose = clampTimedTrackDuration(current.keys, current.spans, customDuration);
    commitPathDraft({
      customDuration,
      keys: clampedPose.keys,
      spans: clampedPose.spans,
      lensTracks: clampLensTracksDuration(current.lensTracks, customDuration),
      shots: current.shots.filter((s) => s <= customDuration),
    });
  };

  // 窗口级键盘：Esc 关闭（未被时间轴/输入框/弹窗截停时）、Ctrl+Z / Ctrl+Y 撤销重做
  useEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (document.querySelector('.modal__backdrop:not([data-exiting="true"]) :is([role="dialog"], [role="alertdialog"])')) return;
      const target = e.target as HTMLElement | null;
      const inField = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        if (inField) {
          target?.blur();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        p.onClose();
        return;
      }
      if (inField) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          undoPathDraft();
        } else if ((lower === 'z' && e.shiftKey) || lower === 'y') {
          e.preventDefault();
          redoPathDraft();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.open, p.onClose]);

  if (!p.open) return null;

  const currentLensVal = (ch: LensCurveChannel): number =>
    p.vl2Ok && p.lens ? p.lens[ch] : DEFAULT_LENS_VALUES[ch];

  const switchChannel = (next: CurveChannelId) => {
    if (next === channel) return;
    setChannel(next);
    const nextLen = next === 'pose' ? d.keys.length : d.lensTracks[next].keys.length;
    setSelected(nextLen > 0 ? [0] : []);
    setFocus(0);
  };

  /* ---------------- 当前通道统一视图模型 ---------------- */

  const activeKeys = isPose ? d.keys : lensTrack!.keys;
  const activeSpans = isPose ? d.spans : lensTrack!.spans;
  const spanMode = isPose ? custom : true;
  const n = activeKeys.length;
  const validSel = selected.filter((i) => i >= 0 && i < n);
  const selLo = validSel.length ? Math.min(...validSel) : 0;
  const selHi = validSel.length ? Math.max(...validSel) : 0;
  const hasSpan = n >= 2;
  const spanFrom = hasSpan ? (selHi - selLo >= 1 ? selLo : Math.max(0, Math.min(n - 2, selLo))) : 0;
  const spanTo = hasSpan ? (selHi - selLo >= 1 ? selHi : Math.max(0, Math.min(n - 1, spanFrom + 1))) : 0;

  const span = spanMode && hasSpan
    ? (activeSpans.find((s) => s.from === spanFrom && s.to === spanTo) ?? spanAt(activeSpans, spanFrom))
    : null;
  const baseCurve: EaseCurve = !spanMode
    ? ((presetId && d.options[presetId].curve) || SMOOTH_CURVE)
    : (span ? span.curve : LINEAR_CURVE);

  const activePreset: EasePresetId | null = !spanMode
    ? (presetOf(baseCurve)?.id ?? null)
    : (span ? (span.preset === 'custom' ? null : span.preset) : null);

  /* ---------------- 曲线预设与手柄提交 ---------------- */

  const commitCurve = (next: EaseCurve) => {
    const clean = monotoneCurve(next);
    if (!spanMode) {
      if (!presetId) return;
      commitPathDraft({ options: { ...d.options, [presetId]: { ...d.options[presetId], curve: clean } } });
      return;
    }
    if (!hasSpan) return;
    if (isPose) {
      const applied = span
        ? reapplySpan(d.keys, span, clean, 'custom', d.spans)
        : applySpan(d.keys, d.spans, spanFrom, spanTo, 'custom', clean);
      commitPathDraft(applied);
      return;
    }
    const ch = lensChannel!;
    const applied = span
      ? reapplySpan(lensTrack!.keys, span, clean, 'custom', lensTrack!.spans)
      : applySpan(lensTrack!.keys, lensTrack!.spans, spanFrom, spanTo, 'custom', clean);
    setLensTrack(ch, applied, true);
  };

  const applyPreset = (id: EasePresetId) => {
    const preset = easePreset(id);
    if (!spanMode) {
      if (!presetId || preset.hold) return;
      commitPathDraft({ options: { ...d.options, [presetId]: { ...d.options[presetId], curve: { out: preset.out, in: preset.in } } } });
      return;
    }
    if (!hasSpan) return;
    const curve = { out: preset.out, in: preset.in };
    if (isPose) {
      const applied = span
        ? reapplySpan(d.keys, span, curve, id, d.spans)
        : applySpan(d.keys, d.spans, spanFrom, spanTo, id);
      commitPathDraft(applied);
      return;
    }
    const ch = lensChannel!;
    const applied = span
      ? reapplySpan(lensTrack!.keys, span, curve, id, lensTrack!.spans)
      : applySpan(lensTrack!.keys, lensTrack!.spans, spanFrom, spanTo, id);
    setLensTrack(ch, applied, true);
  };

  const resetCurve = () => {
    if (!spanMode) {
      if (!presetId) return;
      commitPathDraft({ options: { ...d.options, [presetId]: { ...d.options[presetId], curve: undefined } } });
      return;
    }
    if (!span) return;
    if (isPose) {
      commitPathDraft(resetSpan(d.keys, d.spans, span.id));
      return;
    }
    setLensTrack(lensChannel!, resetSpan(lensTrack!.keys, lensTrack!.spans, span.id), true);
  };

  /* ---------------- 镜头轨道增删与快捷创建 ---------------- */

  const insertLensKey = (sec: number, explicitValue?: number) => {
    if (!lensChannel) return;
    const track = getPathDraft().lensTracks[lensChannel];
    const value = explicitValue !== undefined
      ? explicitValue
      : p.vl2Ok && p.lens
        ? p.lens[lensChannel]
        : (sampleLensTrack(track.keys, sec) ?? DEFAULT_LENS_VALUES[lensChannel]);
    const nextKeys: LensKey[] = track.keys.map((k) => ({ ...k }));
    const idx = insertLensKeyAt(nextKeys, sec, value, duration);
    if (idx === null) return;
    const nextSpans = adjustSpansAfterInsert(track.spans, idx);
    setLensTrack(lensChannel, { keys: nextKeys, spans: nextSpans }, true);
    setSelected([idx]);
    setFocus(idx);
  };

  const handleAddLensKey = () => {
    if (!lensChannel) return;
    const track = getPathDraft().lensTracks[lensChannel];
    insertLensKey(nextInsertTime(track.keys, duration));
  };

  const handleInitLensPair = () => {
    if (!lensChannel) return;
    const val = currentLensVal(lensChannel);
    const nextKeys: LensKey[] = [
      { t: 0, value: val },
      { t: Math.round(duration * 100) / 100, value: val },
    ];
    setLensTrack(lensChannel, { keys: nextKeys, spans: [] }, true);
    setSelected([0, 1]);
    setFocus(1);
  };

  const handleClearLensChannel = () => {
    if (!lensChannel) return;
    setLensTrack(lensChannel, { keys: [], spans: [] }, true);
    setSelected([]);
    setFocus(0);
  };

  const previewLensChannel = (value: number) => {
    if (lensChannel) p.onPreviewLens?.({ [lensChannel]: value });
  };

  const placeholderKeys: DraftKey[] = [
    { t: 0, pose: ZERO_POSE },
    { t: duration, pose: ZERO_POSE },
  ];

  const activePlayhead = p.playing ? p.playhead : scrub;
  const chName = t(`livecam.curve.ch.${channel}` as DictKey);
  const easeSummary = !spanMode
    ? (activePreset ? t(`livecam.curve.preset.${activePreset}` as DictKey) : t('livecam.curve.custom'))
    : span
      ? (span.preset === 'custom' ? t('livecam.curve.custom') : t(`livecam.curve.preset.${span.preset}` as DictKey))
      : hasSpan ? t('livecam.curve.preset.linear') : '';

  const minDockH = 236;
  const maxDockH = () => Math.max(300, Math.round(window.innerHeight * 0.65));

  const onResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startH = dockRef.current?.getBoundingClientRect().height ?? 316;
    resizeDrag.current = { pointerId: e.pointerId, startY: e.clientY, startH };
    setResizing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeDrag.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = Math.round(clamp(drag.startH + (drag.startY - e.clientY), minDockH, maxDockH()));
    setDockHeight(next);
  };
  const onResizeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizeDrag.current?.pointerId !== e.pointerId) return;
    resizeDrag.current = null;
    setResizing(false);
  };

  return (
    <section
      ref={dockRef}
      role="region"
      aria-label={t('livecam.curve.title')}
      className={`livecam-curve-win is-docked${resizing ? ' is-resizing' : ''}`}
      style={dockHeight !== null ? { height: `${dockHeight}px` } : undefined}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('livecam.curve.resizeHandle')}
        tabIndex={0}
        className="livecam-curve-resizer"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeEnd}
        onPointerCancel={onResizeEnd}
        onLostPointerCapture={onResizeEnd}
        onDoubleClick={() => setDockHeight(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const cur = dockHeight ?? Math.round(dockRef.current?.getBoundingClientRect().height ?? 316);
          setDockHeight(Math.round(clamp(cur + (e.key === 'ArrowUp' ? 24 : -24), minDockH, maxDockH())));
        }}
      >
        <span className="livecam-curve-resizer-pill" aria-hidden />
      </div>

      <header className="livecam-curve-head">
        <div className="livecam-curve-head-brand">
          <LineChart size={14} className="livecam-curve-head-icon" aria-hidden />
          <h3>{t('livecam.curve.title')}</h3>
        </div>

        <div className="livecam-curve-channels">
          <Tabs
            selectedKey={channel}
            onSelectionChange={(k) => switchChannel(String(k) as CurveChannelId)}
            className="livecam-curve-tabs"
          >
            <Tabs.ListContainer>
              <Tabs.List aria-label={t('livecam.curve.channel')}>
                {CURVE_CHANNELS.map((ch) => {
                  const Icon = CHANNEL_ICON[ch.id];
                  const count = ch.id === 'pose'
                    ? (custom ? d.keys.length : 0)
                    : d.lensTracks[ch.id].keys.length;
                  return (
                    <Tabs.Tab key={ch.id} id={ch.id} isDisabled={!ch.enabled}>
                      <Icon size={12.5} aria-hidden />
                      <span>{t(`livecam.curve.ch.${ch.id}` as DictKey)}</span>
                      {count > 0 && <span className="livecam-curve-ch-count">{count}</span>}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  );
                })}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        <div className="livecam-curve-head-actions">
          {p.problem && (
            <span className="livecam-curve-problem" role="alert" title={p.problem}>
              {p.problem}
            </span>
          )}
          {p.playing ? (
            <Button size="sm" variant="secondary" className="livecam-mini-btn livecam-curve-preview" onPress={p.onStop}>
              <Square size={11} />{t('livecam.curve.stop')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" className="livecam-mini-btn livecam-curve-preview" isDisabled={p.canPlay === false} onPress={p.onPlay}>
              <Play size={11} />{t('livecam.curve.preview')}
            </Button>
          )}
          <span className="livecam-curve-total">
            {isPose
              ? (custom ? `${d.keys.length} ${t('livecam.curve.keys')} · ${d.customDuration.toFixed(1)} s` : `${duration} s`)
              : `${chName} · ${lensTrack!.keys.length} ${t('livecam.curve.keys')} · ${duration.toFixed(1)} s`}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="livecam-mini-btn livecam-curve-deck-btn"
            onPress={p.onClose}
          >
            <SlidersHorizontal size={11.5} />
            <span>{t('livecam.curve.backToDeck')}</span>
          </Button>
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            className="livecam-curve-close"
            aria-label={t('livecam.curve.close')}
            onPress={p.onClose}
          >
            <X size={14} />
          </Button>
        </div>
      </header>

      <div className="livecam-curve-workspace">
        <div className="livecam-curve-main">
          <div className="livecam-curve-toolbar" role="toolbar" aria-label={t('livecam.curve.timeline')}>
            <ButtonGroup size="sm" variant="ghost" className="livecam-curve-zoom-group">
              <Button className="livecam-curve-tb-btn" onPress={() => setView(fitView(duration))}>
                {t('livecam.curve.fit')}
              </Button>
              <Tip tip={t('livecam.curve.zoomOut')} placement="bottom">
                <Button className="livecam-curve-tb-btn" aria-label={t('livecam.curve.zoomOut')}
                  onPress={() => setView(zoomView(view, duration, 1.25, (view.start + view.end) / 2))}>−</Button>
              </Tip>
              <Tip tip={t('livecam.curve.zoomIn')} placement="bottom">
                <Button className="livecam-curve-tb-btn" aria-label={t('livecam.curve.zoomIn')}
                  onPress={() => setView(zoomView(view, duration, 1 / 1.25, (view.start + view.end) / 2))}>+</Button>
              </Tip>
            </ButtonGroup>
            <ToggleButton size="sm" className="livecam-curve-tb-btn livecam-curve-snap-btn" isSelected={snap} onChange={setSnap}>
              <Magnet size={11} />
              {t('livecam.curve.snap')}
            </ToggleButton>
            {easeSummary && <span className="livecam-curve-ease">{easeSummary}</span>}
            <span className="livecam-curve-toolbar-gap" />
            {custom ? (
              <label className="livecam-curve-duration">
                <span>{t('livecam.curve.duration')}</span>
                <input
                  className="vrcpa-input"
                  type="number"
                  step={0.5}
                  min={1}
                  max={120}
                  value={durationText}
                  onChange={(e) => setDurationText(e.currentTarget.value)}
                  onBlur={commitDurationText}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitDurationText();
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setDurationText(String(Number(d.customDuration.toFixed(1))));
                      e.currentTarget.blur();
                    }
                  }}
                />
              </label>
            ) : (
              <span className="livecam-curve-dur-pill">{duration.toFixed(1)} s</span>
            )}
          </div>

          <div className="livecam-curve-timeline-row">
            {isPose ? (
              <LiveCamCurveTimeline<DraftKey>
                duration={duration}
                keys={custom ? d.keys : placeholderKeys}
                spans={custom ? d.spans : []}
                shots={custom ? d.shots : []}
                selected={custom ? validSel : [0, 1]}
                playhead={activePlayhead}
                playing={p.playing}
                editable={custom && d.keys.length >= 2}
                minKeys={2}
                view={view}
                snap={snap}
                onView={setView}
                onSelect={setSelected}
                onChange={(next) => { if (custom) setPathDraft(next); }}
                onCommit={() => commitPathDraft({})}
                onInsertAt={(sec) => { if (p.onAddKeyAt) p.onAddKeyAt(sec); else p.onAddKey(); }}
                onScrub={(sec) => { setScrub(sec); p.onScrub?.(sec); }}
                onFocus={setFocus}
              />
            ) : (
              <LiveCamCurveTimeline<LensKey>
                duration={duration}
                keys={lensTrack!.keys}
                spans={lensTrack!.spans}
                shots={d.shots}
                selected={validSel}
                playhead={activePlayhead}
                playing={p.playing}
                editable
                minKeys={0}
                formatKeyTip={(k, idx) => `#${idx + 1} · ${fmtSec(k.t)} · ${lensDisplay(lensChannel!, k.value, p.lensRanges ?? null)}`}
                view={view}
                snap={snap}
                onView={setView}
                onSelect={setSelected}
                onChange={(next) => setLensTrack(lensChannel!, next, false)}
                onCommit={() => commitPathDraft({})}
                onInsertAt={(sec) => insertLensKey(sec)}
                onScrub={(sec) => { setScrub(sec); p.onScrub?.(sec); }}
                onFocus={setFocus}
              />
            )}
            <p className="livecam-curve-hint">{t('livecam.curve.timeHint')}</p>
          </div>

          <aside className="livecam-curve-presets">
            <div className="livecam-curve-presets-head">
              <h4>{t('livecam.curve.presets')}</h4>
              <span className="livecam-curve-apply">
                {!spanMode
                  ? t('livecam.curve.speedNote')
                  : hasSpan
                    ? t('livecam.curve.applySpan', { a: (span ? span.from : spanFrom) + 1, b: (span ? span.to : spanTo) + 1 })
                    : t('livecam.curve.needKeys')}
              </span>
              <Button
                size="sm"
                variant="secondary"
                className="livecam-mini-btn livecam-curve-reset-btn"
                isDisabled={spanMode && !span}
                onPress={resetCurve}
              >
                <RotateCcw size={11} />{t('livecam.curve.reset')}
              </Button>
            </div>
            <div className="livecam-curve-preset-list">
              {EASE_PRESETS.map((preset) => {
                const spanable = curveIsSpanable({ out: preset.out, in: preset.in });
                const disabled = !spanMode
                  ? preset.hold === true
                  : (!hasSpan || !spanable);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className="livecam-curve-preset"
                    aria-pressed={activePreset === preset.id}
                    disabled={disabled}
                    title={disabled ? t(spanMode && !hasSpan ? 'livecam.curve.needKeys' : 'livecam.curve.backOutNote') : undefined}
                    onClick={() => applyPreset(preset.id)}
                  >
                    <MiniCurve curve={{ out: preset.out, in: preset.in }} />
                    <span>{t(`livecam.curve.preset.${preset.id}` as DictKey)}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>

        <div className="livecam-curve-graph">
            {!isPose && (
              <div className="livecam-curve-graph-head">
                <span className="livecam-curve-graph-title">
                  {chName}
                  {!p.vl2Ok && <small>{t('livecam.curve.lensOffline')}</small>}
                </span>
                {lensTrack!.keys.length >= 2 && (
                  <Segmented<'value' | 'ease'>
                    ariaLabel={t('livecam.curve.graphMode')}
                    value={lensGraphMode}
                    onChange={setLensGraphMode}
                    fullWidth={false}
                    className="livecam-curve-mode-seg"
                    options={[
                      { id: 'value', label: t('livecam.curve.modeValue') },
                      { id: 'ease', label: t('livecam.curve.modeEase') },
                    ]}
                  />
                )}
              </div>
            )}

            {isPose ? (
              <>
                <LiveCamEaseGraph curve={baseCurve} onCommit={commitCurve} />
                <p className="livecam-curve-hint">
                  {custom ? t('livecam.curve.hint', { a: spanFrom + 1, b: spanTo + 1 }) : t('livecam.curve.speedNote')}
                </p>
              </>
            ) : lensGraphMode === 'ease' && lensTrack!.keys.length >= 2 ? (
              <>
                <LiveCamEaseGraph curve={baseCurve} onCommit={commitCurve} />
                <p className="livecam-curve-hint">
                  {t('livecam.curve.hint', { a: spanFrom + 1, b: spanTo + 1 })}
                </p>
              </>
            ) : (
              <>
                <LiveCamLensGraph
                  channel={lensChannel!}
                  duration={duration}
                  keys={lensTrack!.keys}
                  spans={lensTrack!.spans}
                  selected={validSel}
                  view={view}
                  snap={snap}
                  playhead={activePlayhead}
                  currentValue={currentLensVal(lensChannel!)}
                  ranges={p.lensRanges ?? null}
                  onSelect={setSelected}
                  onFocus={setFocus}
                  onChange={(next) => setLensTrack(lensChannel!, next, false)}
                  onCommit={() => commitPathDraft({})}
                  onInsertAt={(sec, val) => insertLensKey(sec, val)}
                  onInitPair={handleInitLensPair}
                  onPreviewValue={previewLensChannel}
                />
                <p className="livecam-curve-hint">{t('livecam.curve.lensGraphHint')}</p>
              </>
            )}
          </div>

          {isPose ? (
            custom ? (
              <LiveCamCurveKeyList<DraftKey>
                duration={duration}
                keys={d.keys}
                spans={d.spans}
                selected={validSel}
                focus={focus}
                minKeys={2}
                onSelect={(i) => { setSelected([i]); setFocus(i); }}
                onChange={(next) => {
                  commitPathDraft(next);
                  setSelected((prev) => prev.filter((idx) => idx < next.keys.length));
                }}
                onAddKey={p.onAddKey}
              />
            ) : (
              <div className="livecam-curve-keys">
                <h4>{t('livecam.curve.speedNote')}</h4>
                <p className="livecam-curve-hint">{t('livecam.curve.scrubHint')}</p>
              </div>
            )
          ) : (
            <LiveCamCurveKeyList<LensKey>
              duration={duration}
              keys={lensTrack!.keys}
              spans={lensTrack!.spans}
              selected={validSel}
              focus={focus}
              minKeys={0}
              lens={{
                channel: lensChannel!,
                ranges: p.lensRanges ?? null,
                currentValue: currentLensVal(lensChannel!),
                vl2Ok: p.vl2Ok === true,
                onPreviewValue: previewLensChannel,
              }}
              onSelect={(i) => { setSelected([i]); setFocus(i); }}
              onDraftChange={(next) => setLensTrack(lensChannel!, next, false)}
              onChange={(next) => {
                setLensTrack(lensChannel!, next, true);
                setSelected((prev) => prev.filter((idx) => idx < next.keys.length));
                setFocus((prev) => Math.min(prev, Math.max(0, next.keys.length - 1)));
              }}
              onAddKey={handleAddLensKey}
              onClear={handleClearLensChannel}
            />
          )}
        </div>
      </section>
  );
}
