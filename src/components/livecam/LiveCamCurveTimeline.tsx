import '../../styles/livecam-curve-timeline.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT, type DictKey } from '../../i18n';
import { cubicBezierEase, type KeyEase } from '../../livecam/path';
import {
  adjustSpansAfterDelete, deleteKeys, fitView, keysInBand, moveSelection, nudgeSelection,
  panView, retimeWithSpans, snapTime, tickStep, zoomView,
  type EaseSpan, type TimeView,
} from '../../livecam/timeline';

/**
 * 运镜曲线 · AE 式时间轴组件（机位与光圈 / 曝光 / 焦距通道共用）：
 * 横轴为真实秒数，关键帧以独立点呈现（无帧间连线），另设曲线区间条与拍摄点两行。
 * 所有时间几何运算全部委托给 timeline.ts；本组件只做坐标系映射与指针/键盘交互。
 */

const W = 1000;
const H = 116;
const PAD = 18;
const PLOT_W = W - PAD * 2;

const RULER_TOP = 11;
const RULER_BOTTOM = 36;
const RULER_MAJOR_H = 6;
const RULER_MINOR_H = 3.5;
const RULER_LABEL_Y = 24;

const KEY_LANE_TOP = 40;
const KEY_LANE_BOTTOM = 70;
const KEY_Y = 55;
const KEY_NUM_Y = 46;
const KEY_DIAMOND_SIZE = 9;
const KEY_HOLD_SIZE = 8;
const KEY_HIT_R = 12;

const SPAN_Y = 74;
const SPAN_H = 8;
const SPAN_RX = 4;

const SHOT_Y = 93;
const SHOT_HALF_W = 4;
const SHOT_H = 6;
const SHOT_HIT_R = 9;

const PLAY_GRIP_TOP = 3;
const PLAY_GRIP_HALF_W = 4.5;
const PLAY_GRIP_H = 6.5;
const PLAY_TOP = RULER_BOTTOM;
const PLAY_BOTTOM = 106;

const BAND_DRAG_PX = 3;
const SNAP_PREVIEW_TOL = 0.05;
const ZOOM_FACTOR = 1.15;
const WHEEL_PAN_SCALE = 0.0012;
const NUDGE_STEP = 0.1;
const NUDGE_FAST = 1;
const TIP_PAD_X = 6;
const TIP_H = 16;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const roundSec = (v: number): number => {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? 0 : r;
};
const fmtSec = (v: number): string => {
  const r = Math.round(v * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}s`;
};

export interface TimelineKey {
  t: number;
  ease?: KeyEase;
}

export interface LiveCamCurveTimelineProps<K extends TimelineKey = TimelineKey> {
  duration: number;
  keys: K[];
  spans: EaseSpan[];
  shots: number[];
  selected: number[];
  playhead: number;
  playing: boolean;
  editable: boolean;
  /** 允许保留的最少关键帧数量：机位默认 2，镜头通道为 0 */
  minKeys?: number;
  /** 关键帧空轨道时的引导文字 */
  emptyHint?: string;
  /** 自定义关键帧悬浮提示（如附加光圈/曝光/焦距数值） */
  formatKeyTip?: (key: K, index: number) => string;
  view: TimeView;
  snap: boolean;
  onView: (v: TimeView) => void;
  onSelect: (indices: number[]) => void;
  onChange: (next: { keys: K[]; spans: EaseSpan[] }) => void;
  onCommit: () => void;
  onInsertAt: (t: number) => void;
  onScrub: (t: number) => void;
  onFocus: (index: number) => void;
}

type DragState<K extends TimelineKey> =
  | {
      mode: 'move';
      pointerId: number;
      rect: DOMRect;
      baseKeys: K[];
      baseSpans: EaseSpan[];
      sel: number[];
      anchorIndex: number;
      anchorBaseT: number;
      startSec: number;
      startClientX: number;
      keep: number[];
      moved: boolean;
      deselectOnClick: boolean;
    }
  | {
      mode: 'band';
      pointerId: number;
      rect: DOMRect;
      startClientX: number;
      startSec: number;
      additive: boolean;
      moved: boolean;
    }
  | {
      mode: 'scrub';
      pointerId: number;
      rect: DOMRect;
    }
  | {
      mode: 'pan';
      pointerId: number;
      rect: DOMRect;
      startView: TimeView;
      startClientX: number;
    };

/** 整组平移后同步每条 span 的基线：整段同移直接平移 base，局部移动按正向曲线反推 */
function syncSpansAfterGroupMove<K extends TimelineKey>(
  baseKeys: K[],
  nextKeys: K[],
  baseSpans: EaseSpan[],
): EaseSpan[] {
  return baseSpans.map((span) => {
    const startDelta = nextKeys[span.from].t - baseKeys[span.from].t;
    let uniform = true;
    for (let i = span.from + 1; i <= span.to; i++) {
      if (Math.abs((nextKeys[i].t - baseKeys[i].t) - startDelta) > 1e-6) {
        uniform = false;
        break;
      }
    }
    if (uniform) {
      if (Math.abs(startDelta) < 1e-9) return span;
      return { ...span, base: span.base.map((b) => roundSec(b + startDelta)) };
    }
    const t0 = nextKeys[span.from].t;
    const tEnd = nextKeys[span.to].t;
    const d = tEnd - t0;
    const fwd = cubicBezierEase(span.curve.out, span.curve.in);
    const nextBase = span.base.map((_, local) => {
      if (local === 0) return t0;
      if (local === span.base.length - 1) return tEnd;
      if (d <= 1e-6) return nextKeys[span.from + local].t;
      const u = clamp((nextKeys[span.from + local].t - t0) / d, 0, 1);
      return roundSec(t0 + d * clamp(fwd(u), 0, 1));
    });
    return { ...span, base: nextBase };
  });
}

/** 判断吸附结果是否命中了显式对齐目标（其他帧 / 拍摄点 / 0 / duration） */
function hitExplicitSnap(snapped: number, targets: number[]): boolean {
  return targets.some((target) => Math.abs(target - snapped) <= 1e-4);
}

export function LiveCamCurveTimeline<K extends TimelineKey = TimelineKey>(p: LiveCamCurveTimelineProps<K>) {
  const t = useT();
  const minKeys = p.minKeys ?? 2;
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState<K> | null>(null);
  const spaceRef = useRef(false);

  const [spaceActive, setSpaceActive] = useState(false);
  const [panning, setPanning] = useState(false);
  const [band, setBand] = useState<{ from: number; to: number } | null>(null);
  const bandRef = useRef<{ from: number; to: number } | null>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [hoverTip, setHoverTip] = useState<{ x: number; y: number; text: string } | null>(null);

  // 最新 props ref 供原生 non-passive wheel 监听读取，避免每次渲染反复解绑
  const propsRef = useRef(p);
  propsRef.current = p;

  const viewSpan = Math.max(1e-6, p.view.end - p.view.start);
  const xOf = (sec: number): number => PAD + ((sec - p.view.start) / viewSpan) * PLOT_W;
  const secFromClient = (clientX: number, rect: DOMRect, view: TimeView = p.view): number => {
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
    return view.start + ((svgX - PAD) / PLOT_W) * Math.max(1e-6, view.end - view.start);
  };

  // 原生 wheel 监听（passive: false 以拦截页面滚动）
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = propsRef.current;
      const rect = el.getBoundingClientRect();
      const span = Math.max(1e-6, cur.view.end - cur.view.start);
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        cur.onView(panView(cur.view, cur.duration, delta * span * WHEEL_PAN_SCALE));
        return;
      }
      const svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const anchor = cur.view.start + ((svgX - PAD) / PLOT_W) * span;
      const factor = e.deltaY < 0 ? 1 / ZOOM_FACTOR : ZOOM_FACTOR;
      cur.onView(zoomView(cur.view, cur.duration, factor, anchor));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 空格平移状态清理（焦点移出窗口时复位）
  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spaceRef.current) {
        spaceRef.current = false;
        setSpaceActive(false);
      }
    };
    const onBlur = () => {
      if (spaceRef.current) {
        spaceRef.current = false;
        setSpaceActive(false);
      }
    };
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const selSet = useMemo(() => new Set(p.selected), [p.selected]);
  const selectedRange = useMemo(() => {
    if (p.selected.length < 2) return null;
    return { lo: Math.min(...p.selected), hi: Math.max(...p.selected) };
  }, [p.selected]);

  // 刻度生成（最多 10 条主刻度 + 可选半步次刻度）
  const { majorTicks, minorTicks } = useMemo(() => {
    const step = tickStep(viewSpan);
    const first = Math.ceil((p.view.start - 1e-9) / step) * step;
    const majors: number[] = [];
    for (let s = first; s <= p.view.end + 1e-6; s += step) {
      const val = roundSec(s);
      if (val >= p.view.start - 1e-6 && val <= p.view.end + 1e-6) majors.push(val);
    }
    const minors: number[] = [];
    const half = step / 2;
    if (viewSpan / half <= 24) {
      const firstHalf = Math.ceil((p.view.start - 1e-9) / half) * half;
      for (let s = firstHalf; s <= p.view.end + 1e-6; s += half) {
        const val = roundSec(s);
        if (majors.some((m) => Math.abs(m - val) < 1e-4)) continue;
        if (val >= p.view.start - 1e-6 && val <= p.view.end + 1e-6) minors.push(val);
      }
    }
    return { majorTicks: majors, minorTicks: minors };
  }, [p.view.start, p.view.end, viewSpan]);

  const beginPan = (e: React.PointerEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      mode: 'pan',
      pointerId: e.pointerId,
      rect,
      startView: p.view,
      startClientX: e.clientX,
    };
    setPanning(true);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const beginScrub = (e: React.PointerEvent) => {
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      beginPan(e);
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = svgRef.current!.getBoundingClientRect();
    dragRef.current = { mode: 'scrub', pointerId: e.pointerId, rect };
    svgRef.current?.setPointerCapture(e.pointerId);
    const sec = clamp(secFromClient(e.clientX, rect), 0, p.duration);
    p.onScrub(roundSec(sec));
  };

  const beginKeyMove = (e: React.PointerEvent, index: number) => {
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      beginPan(e);
      return;
    }
    if (e.button !== 0 || !p.editable) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = svgRef.current!.getBoundingClientRect();
    const wasSelected = selSet.has(index);
    let nextSel = p.selected;
    let deselectOnClick = false;
    if (e.shiftKey) {
      if (wasSelected) {
        deselectOnClick = true;
      } else {
        nextSel = [...p.selected, index].sort((a, b) => a - b);
      }
    } else if (!wasSelected) {
      nextSel = [index];
    }
    if (nextSel !== p.selected) p.onSelect(nextSel);
    p.onFocus(index);

    const nextSelSet = new Set(nextSel);
    const keep: number[] = [];
    for (let i = 0; i < p.keys.length; i++) {
      if (!nextSelSet.has(i)) keep.push(p.keys[i].t);
    }
    for (const s of p.shots) keep.push(s);

    dragRef.current = {
      mode: 'move',
      pointerId: e.pointerId,
      rect,
      baseKeys: p.keys,
      baseSpans: p.spans,
      sel: nextSel,
      anchorIndex: index,
      anchorBaseT: p.keys[index].t,
      startSec: secFromClient(e.clientX, rect),
      startClientX: e.clientX,
      keep,
      moved: false,
      deselectOnClick,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const beginBlank = (e: React.PointerEvent) => {
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      beginPan(e);
      return;
    }
    if (e.button !== 0) return;
    const rect = svgRef.current!.getBoundingClientRect();
    const svgY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * H;
    if (svgY >= RULER_TOP && svgY <= RULER_BOTTOM) {
      beginScrub(e);
      return;
    }
    if (!p.editable) return;
    e.preventDefault();
    const startSec = secFromClient(e.clientX, rect);
    dragRef.current = {
      mode: 'band',
      pointerId: e.pointerId,
      rect,
      startClientX: e.clientX,
      startSec,
      additive: e.shiftKey,
      moved: false,
    };
    bandRef.current = null;
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;

    if (d.mode === 'pan') {
      const dxPx = e.clientX - d.startClientX;
      const startSpan = d.startView.end - d.startView.start;
      const deltaSec = -(dxPx / Math.max(1, d.rect.width)) * (W / PLOT_W) * startSpan;
      p.onView(panView(d.startView, p.duration, deltaSec));
      return;
    }

    if (d.mode === 'scrub') {
      const sec = clamp(secFromClient(e.clientX, d.rect), 0, p.duration);
      p.onScrub(roundSec(sec));
      return;
    }

    if (d.mode === 'move') {
      if (!d.moved && Math.abs(e.clientX - d.startClientX) >= 1.5) d.moved = true;
      if (!d.moved) return;
      const curSec = secFromClient(e.clientX, d.rect);
      const rawAnchorT = d.anchorBaseT + (curSec - d.startSec);
      const snapOn = p.snap && !e.altKey;
      const snappedT = snapTime(rawAnchorT, d.keep, p.duration, snapOn);
      const explicitTargets = [...d.keep, 0, p.duration];
      const showGuide = snapOn
        && Math.abs(snappedT - rawAnchorT) <= SNAP_PREVIEW_TOL + 1e-6
        && hitExplicitSnap(snappedT, explicitTargets);
      setSnapLine(showGuide ? snappedT : null);

      if (d.sel.length === 1) {
        p.onChange(retimeWithSpans(d.baseKeys, d.baseSpans, d.anchorIndex, snappedT, p.duration));
      } else {
        const deltaSec = snappedT - d.anchorBaseT;
        const nextKeys = moveSelection(d.baseKeys, d.sel, deltaSec, p.duration);
        const nextSpans = syncSpansAfterGroupMove(d.baseKeys, nextKeys, d.baseSpans);
        p.onChange({ keys: nextKeys, spans: nextSpans });
      }
      return;
    }

    if (d.mode === 'band') {
      if (!d.moved && Math.abs(e.clientX - d.startClientX) >= BAND_DRAG_PX) d.moved = true;
      if (!d.moved) return;
      const curSec = clamp(secFromClient(e.clientX, d.rect), p.view.start, p.view.end);
      const box = { from: Math.min(d.startSec, curSec), to: Math.max(d.startSec, curSec) };
      bandRef.current = box;
      setBand(box);
    }
  };

  const finishDrag = (e: React.PointerEvent, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (d.mode === 'pan') setPanning(false);
    if (d.mode === 'move') {
      setSnapLine(null);
      if (!cancelled) {
        if (d.moved) {
          p.onCommit();
        } else if (d.deselectOnClick) {
          p.onSelect(p.selected.filter((i) => i !== d.anchorIndex));
        }
      }
      return;
    }
    if (d.mode === 'band') {
      const box = bandRef.current;
      bandRef.current = null;
      setBand(null);
      if (cancelled) return;
      if (!d.moved || !box) {
        if (!d.additive) p.onSelect([]);
        return;
      }
      const hits = keysInBand(p.keys, p.view, box.from, box.to);
      const next = d.additive ? [...new Set([...p.selected, ...hits])].sort((a, b) => a - b) : hits;
      p.onSelect(next);
      if (hits.length > 0) p.onFocus(hits[0]);
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const svgY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * H;
    if (svgY >= RULER_TOP && svgY <= RULER_BOTTOM) {
      e.preventDefault();
      p.onView(fitView(p.duration));
      return;
    }
    if (!p.editable) return;
    if ((e.target as Element).closest('.lc-tl-key, .lc-tl-span')) return;
    e.preventDefault();
    const raw = clamp(secFromClient(e.clientX, rect), 0, p.duration);
    const keep = [...p.keys.map((k) => k.t), ...p.shots];
    const targetT = snapTime(raw, keep, p.duration, p.snap && !e.altKey);
    p.onInsertAt(targetT);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.code === 'Space' && !e.repeat && (e.target as Element) === svgRef.current) {
      e.preventDefault();
      spaceRef.current = true;
      setSpaceActive(true);
      return;
    }

    if (e.key === 'Escape') {
      if (p.selected.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        p.onSelect([]);
      }
      return;
    }

    if (!p.editable) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      p.onSelect(p.keys.map((_, i) => i));
      return;
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (p.selected.length === 0) return;
      e.preventDefault();
      const step = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? NUDGE_FAST : NUDGE_STEP);
      if (p.selected.length === 1) {
        const idx = p.selected[0];
        p.onChange(retimeWithSpans(p.keys, p.spans, idx, p.keys[idx].t + step, p.duration));
      } else {
        const nextKeys = nudgeSelection(p.keys, p.selected, step, p.duration);
        const nextSpans = syncSpansAfterGroupMove(p.keys, nextKeys, p.spans);
        p.onChange({ keys: nextKeys, spans: nextSpans });
      }
      p.onCommit();
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (p.selected.length === 0) return;
      e.preventDefault();
      const nextKeys = deleteKeys(p.keys, p.selected, minKeys);
      if (nextKeys === p.keys) return;
      const nextSpans = adjustSpansAfterDelete(p.spans, p.selected);
      p.onChange({ keys: nextKeys, spans: nextSpans });
      p.onSelect([]);
      p.onCommit();
    }
  };

  const canDeleteSelected = p.editable && p.selected.length > 0 && p.keys.length - p.selected.length >= minKeys;
  const playX = xOf(clamp(p.playhead, 0, p.duration));
  const playVisible = p.playhead >= p.view.start - 1e-6 && p.playhead <= p.view.end + 1e-6;
  const playheadRounded = roundSec(clamp(p.playhead, 0, p.duration));

  const spanLabel = (span: EaseSpan): string => (
    span.preset === 'custom'
      ? t('livecam.curve.custom')
      : t(`livecam.curve.preset.${span.preset}` as DictKey)
  );

  // 预设运镜（不可编辑）：只显示首末两点
  const renderKeys = useMemo(() => {
    if (p.editable) {
      return p.keys
        .map((key, index) => ({ key, index }))
        .filter(({ key }) => key.t >= p.view.start - 1e-6 && key.t <= p.view.end + 1e-6);
    }
    const endpoints: Array<{ key: K; index: number }> = [];
    if (p.keys.length > 0) endpoints.push({ key: p.keys[0], index: 0 });
    if (p.keys.length > 1) endpoints.push({ key: p.keys[p.keys.length - 1], index: p.keys.length - 1 });
    return endpoints.filter(({ key }) => key.t >= p.view.start - 1e-6 && key.t <= p.view.end + 1e-6);
  }, [p.editable, p.keys, p.view.start, p.view.end]);

  const visibleShots = useMemo(
    () => p.shots.filter((s) => s >= p.view.start - 1e-6 && s <= p.view.end + 1e-6),
    [p.shots, p.view.start, p.view.end],
  );

  const svgClass = `lc-tl${panning ? ' is-panning' : spaceActive ? ' is-space' : ''}`;

  return (
    <svg
      ref={svgRef}
      className={svgClass}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="group"
      tabIndex={0}
      aria-label={t('livecam.curve.timeline')}
      aria-disabled={!p.editable || undefined}
      data-can-delete={canDeleteSelected ? 'true' : 'false'}
      onPointerDown={beginBlank}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finishDrag(e, false)}
      onPointerCancel={(e) => finishDrag(e, true)}
      onLostPointerCapture={(e) => finishDrag(e, true)}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    >
      {/* 轨道底板 */}
      <rect x={0} y={0} width={W} height={H} className="lc-tl-bg" />

      {/* 标尺区（y=14..36）：支持拖动播放头、双击适配、键盘微调播放头 */}
      <g
        className="lc-tl-ruler"
        role="slider"
        tabIndex={0}
        aria-label={t('livecam.curve.timeline')}
        aria-valuemin={0}
        aria-valuemax={p.duration}
        aria-valuenow={playheadRounded}
        aria-valuetext={`${playheadRounded} s`}
        onPointerDown={beginScrub}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          e.stopPropagation();
          const step = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? NUDGE_FAST : NUDGE_STEP);
          p.onScrub(roundSec(clamp(p.playhead + step, 0, p.duration)));
        }}
      >
        <rect x={0} y={RULER_TOP} width={W} height={RULER_BOTTOM - RULER_TOP} className="lc-tl-ruler-bg" />
        {minorTicks.map((s) => {
          const x = xOf(s);
          return <line key={`m${s}`} x1={x} x2={x} y1={RULER_BOTTOM - RULER_MINOR_H} y2={RULER_BOTTOM} className="lc-tl-tick" />;
        })}
        {majorTicks.map((s) => {
          const x = xOf(s);
          return (
            <g key={`M${s}`}>
              <line x1={x} x2={x} y1={RULER_BOTTOM - RULER_MAJOR_H} y2={RULER_BOTTOM} className="lc-tl-tick is-major" />
              <text x={x} y={RULER_LABEL_Y} textAnchor="middle" className="lc-tl-label">{fmtSec(s)}</text>
            </g>
          );
        })}
      </g>

      {/* 轨道细分隔线 */}
      <line x1={0} x2={W} y1={RULER_BOTTOM} y2={RULER_BOTTOM} className="lc-tl-lane-sep" />
      <line x1={0} x2={W} y1={KEY_LANE_BOTTOM + 1} y2={KEY_LANE_BOTTOM + 1} className="lc-tl-lane-sep" />
      <line x1={0} x2={W} y1={SPAN_Y + SPAN_H + 2} y2={SPAN_Y + SPAN_H + 2} className="lc-tl-lane-sep" />

      {/* 曲线区间行（y=74..82） */}
      {p.editable && p.spans.map((span) => {
        const fromKey = p.keys[span.from];
        const toKey = p.keys[span.to];
        if (!fromKey || !toKey) return null;
        if (toKey.t < p.view.start - 1e-6 || fromKey.t > p.view.end + 1e-6) return null;
        const visStart = Math.max(p.view.start, fromKey.t);
        const visEnd = Math.min(p.view.end, toKey.t);
        const x0 = xOf(visStart);
        const x1 = xOf(visEnd);
        const label = spanLabel(span);
        const isActive = selectedRange !== null && selectedRange.lo === span.from && selectedRange.hi === span.to;
        return (
          <rect
            key={span.id}
            x={x0}
            y={SPAN_Y}
            width={Math.max(6, x1 - x0)}
            height={SPAN_H}
            rx={SPAN_RX}
            className={`lc-tl-span${isActive ? ' is-active' : ''}`}
            onPointerDown={(e) => {
              if (e.button !== 0 || spaceRef.current) return;
              e.stopPropagation();
              p.onSelect([span.from, span.to]);
              p.onFocus(span.from);
            }}
            onPointerEnter={() => setHoverTip({ x: (x0 + x1) / 2, y: SPAN_Y - 4, text: label })}
            onPointerLeave={() => setHoverTip(null)}
          >
            <title>{label}</title>
          </rect>
        );
      })}

      {/* 拍摄点行（y=86..100） */}
      {visibleShots.map((sec) => {
        const x = xOf(sec);
        const label = fmtSec(sec);
        const pts = `${x - SHOT_HALF_W},${SHOT_Y - SHOT_H / 2} ${x + SHOT_HALF_W},${SHOT_Y - SHOT_H / 2} ${x},${SHOT_Y + SHOT_H / 2}`;
        return (
          <g
            key={`shot-${sec}`}
            className="lc-tl-shot-group"
            onPointerEnter={() => setHoverTip({ x, y: SHOT_Y - 8, text: label })}
            onPointerLeave={() => setHoverTip(null)}
          >
            <circle cx={x} cy={SHOT_Y} r={SHOT_HIT_R} className="lc-tl-key-hit" />
            <polygon points={pts} className="lc-tl-shot" />
            <title>{label}</title>
          </g>
        );
      })}

      {/* 关键帧点行（y=40..70）：独立菱形 / 停留方形，无帧间连线 */}
      {renderKeys.map(({ key, index }) => {
        const x = xOf(key.t);
        const selected = selSet.has(index);
        const hold = Boolean(key.ease?.hold);
        const size = hold ? KEY_HOLD_SIZE : KEY_DIAMOND_SIZE;
        const half = size / 2;
        const keyClass = `lc-tl-key${selected ? ' is-sel' : ''}${hold ? ' is-hold' : ''}${!p.editable ? ' is-readonly' : ''}`;
        const tip = p.formatKeyTip ? p.formatKeyTip(key, index) : `#${index + 1} · ${fmtSec(key.t)}`;
        return (
          <g
            key={`k-${index}`}
            className={keyClass}
            role="button"
            tabIndex={0}
            aria-label={t('livecam.curve.select', { n: index + 1 })}
            aria-pressed={selected}
            aria-disabled={!p.editable || undefined}
            onPointerDown={(e) => beginKeyMove(e, index)}
            onPointerEnter={() => { if (p.formatKeyTip) setHoverTip({ x, y: KEY_Y - 11, text: tip }); }}
            onPointerLeave={() => setHoverTip(null)}
            onKeyDown={(e) => {
              if (!p.editable) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                const next = e.shiftKey
                  ? (selected ? p.selected.filter((i) => i !== index) : [...p.selected, index].sort((a, b) => a - b))
                  : [index];
                p.onSelect(next);
                p.onFocus(index);
              }
            }}
          >
            <circle cx={x} cy={KEY_Y} r={KEY_HIT_R} className="lc-tl-key-hit" />
            <g transform={hold ? undefined : `rotate(45 ${x} ${KEY_Y})`}>
              <rect
                x={x - half}
                y={KEY_Y - half}
                width={size}
                height={size}
                rx={hold ? 1.5 : 1.2}
                className="lc-tl-key-shape"
              />
            </g>
            <text x={x} y={KEY_NUM_Y} textAnchor="middle" className="lc-tl-key-num">{index + 1}</text>
            <title>{tip}</title>
          </g>
        );
      })}

      {/* 空轨道提示（镜头通道尚无关键帧时） */}
      {p.editable && p.keys.length === 0 && p.emptyHint && (
        <text x={W / 2} y={KEY_Y + 3} textAnchor="middle" className="lc-tl-label">{p.emptyHint}</text>
      )}

      {/* 预设运镜提示（只读模式） */}
      {!p.editable && (
        <text x={W - PAD} y={KEY_Y + 3} textAnchor="end" className="lc-tl-label">{t('livecam.curve.whole')}</text>
      )}

      {/* 框选虚线框 */}
      {band && (
        <rect
          x={xOf(band.from)}
          y={KEY_LANE_TOP}
          width={Math.max(1, xOf(band.to) - xOf(band.from))}
          height={KEY_LANE_BOTTOM - KEY_LANE_TOP}
          rx={3}
          className="lc-tl-band"
        />
      )}

      {/* 吸附对齐参考线 */}
      {snapLine !== null && (
        <line x1={xOf(snapLine)} x2={xOf(snapLine)} y1={PLAY_TOP} y2={PLAY_BOTTOM} className="lc-tl-snapline" />
      )}

      {/* 播放头（顶部三角抓手置于标尺上方，避免遮挡 0s 等刻度文字） */}
      {playVisible && (
        <g aria-hidden>
          <line x1={playX} x2={playX} y1={PLAY_GRIP_TOP + PLAY_GRIP_H} y2={RULER_BOTTOM} className="lc-tl-play lc-tl-play-ruler" />
          <line x1={playX} x2={playX} y1={PLAY_TOP} y2={PLAY_BOTTOM} className="lc-tl-play" />
          <polygon
            points={`${playX - PLAY_GRIP_HALF_W},${PLAY_GRIP_TOP} ${playX + PLAY_GRIP_HALF_W},${PLAY_GRIP_TOP} ${playX},${PLAY_GRIP_TOP + PLAY_GRIP_H}`}
            className="lc-tl-play-grip"
          />
        </g>
      )}

      {/* 轻量悬浮胶囊提示（区间曲线名 / 拍摄点时间 / 镜头关键帧读数） */}
      {hoverTip && (() => {
        const tipW = Math.max(32, hoverTip.text.length * 6.5 + TIP_PAD_X * 2);
        const cx = clamp(hoverTip.x, PAD + tipW / 2, W - PAD - tipW / 2);
        const top = Math.max(2, hoverTip.y - TIP_H);
        return (
          <g aria-hidden>
            <rect x={cx - tipW / 2} y={top} width={tipW} height={TIP_H} rx={TIP_H / 2} className="lc-tl-tip-bg" />
            <text x={cx} y={top + TIP_H - 4.5} textAnchor="middle" className="lc-tl-tip-text">{hoverTip.text}</text>
          </g>
        );
      })()}
    </svg>
  );
}
