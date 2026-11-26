import { useRef, useState } from 'react';
import { useT } from '../../i18n';
import {
  keyTimeAt, segmentIsEased, selectionSegments, shiftKeys, type DraftKey,
} from '../../livecam/pathDraft';

/**
 * 曲线窗口的时间轴（仿 AE / PR 的 Flow）：所有关键帧排在一条线上。
 * 拖动空白框选多个关键帧，拖关键帧改时间（选中多个时整组平移），
 * 点两个帧之间的条选中那一段。预设由窗口套到选中的全部段上。
 */

const W = 1000;
const H = 78;
const PAD = 14;
const NODE_Y = 22;
const NODE_H = 18;
const BAR_Y = 45;
const BAR_H = 12;
const RULER_Y = 66;

const xOf = (at: number) => PAD + at * (W - PAD * 2);
const atOfPx = (x: number) => Math.max(0, Math.min(1, (x - PAD) / (W - PAD * 2)));
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function tickStep(duration: number): number {
  const steps = [0.5, 1, 2, 5, 10, 15, 20, 30, 60];
  return steps.find((s) => duration / s <= 8) ?? 60;
}

const fmtSec = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}s`;

export interface LiveCamCurveTimelineProps {
  keys: DraftKey[];
  /** 整段时长（秒），只用于刻度 */
  duration: number;
  selected: number[];
  /** 预设运镜时不可拖动，只有一段 */
  editable: boolean;
  playing: boolean;
  /** 播放头时间（秒） */
  t: number;
  onSelect: (indices: number[]) => void;
  onKeys: (keys: DraftKey[]) => void;
  onFocus: (segment: number) => void;
}

export function LiveCamCurveTimeline(p: LiveCamCurveTimelineProps) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement>(null);
  const [band, setBand] = useState<{ from: number; to: number } | null>(null);
  /** 与 band 同步的 ref：pointerup 时读它，避免拿到上一帧的 state */
  const bandRef = useRef<{ from: number; to: number } | null>(null);
  const drag = useRef<
    | { mode: 'move'; base: DraftKey[]; sel: number[]; startAt: number; at: number; moved: boolean; pointerId: number }
    | { mode: 'band'; startAt: number; additive: boolean; pointerId: number }
    | null
  >(null);

  const n = p.keys.length;
  const sel = new Set(p.selected);
  const range = selectionSegments(p.selected, n);
  const step = tickStep(p.duration);
  const ticks: number[] = [];
  for (let s = 0; s <= p.duration + 1e-6; s += step) ticks.push(Math.round(s * 100) / 100);
  const playhead = p.playing && p.duration > 0 ? xOf(clamp01(p.t / p.duration)) : null;

  const pxOfEvent = (e: React.PointerEvent): number => {
    const rect = svgRef.current!.getBoundingClientRect();
    return atOfPx((((e.clientX - rect.left) / Math.max(1, rect.width)) * W));
  };

  const beginMove = (e: React.PointerEvent, index: number) => {
    if (!p.editable) return;
    e.preventDefault();
    e.stopPropagation();
    const additive = e.shiftKey;
    let next = p.selected;
    if (additive) next = p.selected.includes(index) ? p.selected : [...p.selected, index];
    else if (!p.selected.includes(index)) next = [index];
    if (next !== p.selected) p.onSelect(next);
    p.onFocus(Math.max(0, Math.min(n - 2, index)));
    drag.current = {
      mode: 'move', base: p.keys, sel: next, startAt: keyTimeAt(p.keys, index), at: pxOfEvent(e), moved: false,
      pointerId: e.pointerId,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const beginBand = (e: React.PointerEvent) => {
    e.preventDefault();
    const at = pxOfEvent(e);
    drag.current = { mode: 'band', startAt: at, additive: e.shiftKey, pointerId: e.pointerId };
    bandRef.current = { from: at, to: at };
    setBand(bandRef.current);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const at = pxOfEvent(e);
    if (d.mode === 'move') {
      d.moved = true;
      p.onKeys(shiftKeys(d.base, d.sel, at - d.at));
      return;
    }
    bandRef.current = { from: Math.min(d.startAt, at), to: Math.max(d.startAt, at) };
    setBand(bandRef.current);
  };

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    const box = bandRef.current;
    bandRef.current = null;
    setBand(null);
    if (d.mode !== 'band' || !box) return;
    const inside: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = xOf(keyTimeAt(p.keys, i));
      if (x >= xOf(box.from) - 6 && x <= xOf(box.to) + 6) inside.push(i);
    }
    if (box.to - box.from <= 0.008) { p.onSelect([]); return; }
    p.onSelect(d.additive ? [...new Set([...p.selected, ...inside])] : inside);
    if (inside.length > 0) p.onFocus(Math.max(0, Math.min(n - 2, Math.min(...inside))));
  };

  return (
    <svg
      ref={svgRef}
      className="livecam-curve-timeline"
      viewBox={`0 0 ${W} ${H}`}
      role="group"
      aria-label={t('livecam.curve.timeline')}
      onPointerDown={beginBand}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => { drag.current = null; setBand(null); }}
    >
      <rect x={0} y={0} width={W} height={H} className="livecam-curve-timeline-bg" />

      {ticks.map((s) => (
        <g key={s}>
          <line x1={xOf(p.duration > 0 ? s / p.duration : 0)} x2={xOf(p.duration > 0 ? s / p.duration : 0)} y1={RULER_Y - 6} y2={RULER_Y} className="livecam-curve-timeline-tick" />
          <text x={xOf(p.duration > 0 ? s / p.duration : 0)} y={RULER_Y + 10} className="livecam-curve-timeline-label" textAnchor="middle">{fmtSec(s)}</text>
        </g>
      ))}

      {p.keys.slice(0, -1).map((key, i) => {
        const x0 = xOf(keyTimeAt(p.keys, i));
        const x1 = xOf(keyTimeAt(p.keys, i + 1));
        const eased = segmentIsEased(p.keys, i);
        return (
          <rect
            key={`seg${i}`}
            x={x0 + 4}
            y={BAR_Y}
            width={Math.max(2, x1 - x0 - 8)}
            height={BAR_H}
            rx={5}
            className={`livecam-curve-timeline-seg${eased ? ' is-eased' : ''}${range && i >= range.from && i <= range.to ? ' is-sel' : ''}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              p.onFocus(i);
              p.onSelect([i, i + 1]);
            }}
          />
        );
      })}

      {p.keys.map((key, i) => {
        const x = xOf(keyTimeAt(p.keys, i));
        const on = sel.has(i);
        return (
          <g key={`key${i}`} className={`livecam-curve-timeline-key${on ? ' is-sel' : ''}`}
            role="button" tabIndex={0} aria-label={t('livecam.curve.select', { n: i + 1 })}
            onPointerDown={(e) => beginMove(e, i)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onSelect([i]); p.onFocus(Math.max(0, Math.min(n - 2, i))); }
            }}>
            <rect x={x - 5} y={NODE_Y} width={10} height={NODE_H} rx={3} />
            <circle cx={x} cy={NODE_Y + NODE_H / 2} r={1.6} className="livecam-curve-timeline-keypin" />
            <text x={x} y={NODE_Y - 5} textAnchor="middle" className="livecam-curve-timeline-keynum">{i + 1}</text>
          </g>
        );
      })}

      {band && (
        <rect x={xOf(band.from)} y={NODE_Y - 8} width={Math.max(1, xOf(band.to) - xOf(band.from))} height={BAR_Y + BAR_H - NODE_Y + 8}
          className="livecam-curve-timeline-band" />
      )}
      {playhead !== null && <line x1={playhead} x2={playhead} y1={NODE_Y - 10} y2={RULER_Y} className="livecam-curve-timeline-play" />}
      {!p.editable && (
        <text x={W - 2} y={NODE_Y - 6} textAnchor="end" className="livecam-curve-timeline-label">{t('livecam.curve.whole')}</text>
      )}
    </svg>
  );
}
