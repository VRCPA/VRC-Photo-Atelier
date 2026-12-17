import { useMemo, useRef, useState } from 'react';
import { Button } from '@heroui/react';
import { Plus } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { lensDisplay } from '../../livecam/lens';
import { sampleLensTrack, type LensCurveChannel, type LensKey } from '../../livecam/path';
import { retimeWithSpans, snapTime, type EaseSpan, type TimeView } from '../../livecam/timeline';
import type { LiveLensRanges } from '../../livecam/types';

/**
 * 镜头通道数值曲线图（光圈 / 曝光 / 焦距）：
 * 横轴为可见时间视野（秒），纵轴为实际光学量程（如 f/1.4–f/22、±EV、mm 或百分比）。
 * 0 帧时依然展示真实光学坐标系与当前相机基线，可直接双击插帧或一键创建起止关键帧；
 * 有帧后支持直接拖拽节点修改数值与时间（按住 Shift 锁定时间），并实时同步播放头。
 */

const GW = 460;
const GH = 276;
const PAD_L = 50;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 24;
const PLOT_W = GW - PAD_L - PAD_R;
const PLOT_H = GH - PAD_T - PAD_B;
const SAMPLES = 96;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const fmtSec = (v: number) => `${Number.isInteger(round2(v)) ? round2(v) : round2(v).toFixed(1)}s`;

export interface LiveCamLensGraphProps {
  channel: LensCurveChannel;
  duration: number;
  keys: LensKey[];
  spans: EaseSpan[];
  selected: number[];
  view: TimeView;
  snap: boolean;
  playhead: number;
  currentValue: number;
  ranges: LiveLensRanges | null;
  onSelect: (indices: number[]) => void;
  onFocus: (index: number) => void;
  onChange: (next: { keys: LensKey[]; spans: EaseSpan[] }) => void;
  onCommit: () => void;
  onInsertAt: (t: number, value: number) => void;
  onInitPair: () => void;
  onPreviewValue?: (value: number) => void;
}

interface NodeDrag {
  pointerId: number;
  rect: DOMRect;
  index: number;
  baseKeys: LensKey[];
  baseSpans: EaseSpan[];
  keep: number[];
  moved: boolean;
}

export function LiveCamLensGraph({
  channel,
  duration,
  keys,
  spans,
  selected,
  view,
  snap,
  playhead,
  currentValue,
  ranges,
  onSelect,
  onFocus,
  onChange,
  onCommit,
  onInsertAt,
  onInitPair,
  onPreviewValue,
}: LiveCamLensGraphProps) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<NodeDrag | null>(null);
  const [activeTip, setActiveTip] = useState<{ x: number; y: number; text: string } | null>(null);

  const viewSpan = Math.max(1e-6, view.end - view.start);
  const xOf = (sec: number) => PAD_L + ((sec - view.start) / viewSpan) * PLOT_W;
  const yOf = (val: number) => PAD_T + (1 - clamp(val, 0, 1)) * PLOT_H;

  const coordFromEvent = (e: React.PointerEvent | React.MouseEvent, rect: DOMRect) => {
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * GW;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * GH;
    const sec = clamp(view.start + ((sx - PAD_L) / PLOT_W) * viewSpan, 0, duration);
    const val = clamp(1 - (sy - PAD_T) / PLOT_H, 0, 1);
    return { sec, val };
  };

  // 采样整段曲线与首尾保持虚线
  const { curvePath, areaPath, holdBefore, holdAfter } = useMemo(() => {
    if (keys.length === 0) return { curvePath: '', areaPath: '', holdBefore: null, holdAfter: null };
    const firstT = keys[0].t;
    const lastT = keys[keys.length - 1].t;
    const visStart = Math.max(view.start, firstT);
    const visEnd = Math.min(view.end, lastT);

    let line = '';
    let area = '';
    if (keys.length >= 2 && visEnd >= visStart) {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= SAMPLES; i++) {
        const sec = visStart + ((visEnd - visStart) * i) / SAMPLES;
        const val = sampleLensTrack(keys, sec) ?? keys[0].value;
        pts.push([xOf(sec), yOf(val)]);
      }
      line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
      const baseY = yOf(0).toFixed(1);
      area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${baseY} L${pts[0][0].toFixed(1)} ${baseY} Z`;
    }

    const before = firstT > view.start + 1e-4
      ? { x1: xOf(view.start), x2: xOf(Math.min(view.end, firstT)), y: yOf(keys[0].value) }
      : null;
    const after = lastT < view.end - 1e-4
      ? { x1: xOf(Math.max(view.start, lastT)), x2: xOf(view.end), y: yOf(keys[keys.length - 1].value) }
      : null;

    return { curvePath: line, areaPath: area, holdBefore: before, holdAfter: after };
  }, [keys, view.start, view.end]);

  const selSet = new Set(selected);
  const yTicks = [0, 0.5, 1];
  const xTicks = [view.start, (view.start + view.end) / 2, view.end];
  const playVisible = playhead >= view.start - 1e-6 && playhead <= view.end + 1e-6;
  const playX = xOf(clamp(playhead, 0, duration));
  const playVal = sampleLensTrack(keys, playhead);
  const chName = t(`livecam.curve.ch.${channel}` as DictKey);
  const baselineY = yOf(currentValue);

  const beginNodeDrag = (e: React.PointerEvent, index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = svgRef.current!.getBoundingClientRect();
    const nextSel = e.shiftKey
      ? (selSet.has(index) ? selected : [...selected, index].sort((a, b) => a - b))
      : [index];
    onSelect(nextSel);
    onFocus(index);
    dragRef.current = {
      pointerId: e.pointerId,
      rect,
      index,
      baseKeys: keys,
      baseSpans: spans,
      keep: keys.filter((_, i) => i !== index).map((k) => k.t),
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.moved = true;
    const { sec, val } = coordFromEvent(e, d.rect);
    const nextVal = round2(val);
    const snapOn = snap && !e.altKey;
    const targetSec = e.shiftKey ? d.baseKeys[d.index].t : snapTime(sec, d.keep, duration, snapOn);
    const retimed = retimeWithSpans(d.baseKeys, d.baseSpans, d.index, targetSec, duration);
    const nextKeys = retimed.keys.map((k, idx) => (idx === d.index ? { ...k, value: nextVal } : k));
    const movedKey = nextKeys[d.index];
    onChange({ keys: nextKeys, spans: retimed.spans });
    onPreviewValue?.(nextVal);
    setActiveTip({
      x: xOf(movedKey.t),
      y: yOf(nextVal) - 10,
      text: `${lensDisplay(channel, nextVal, ranges)} · ${fmtSec(movedKey.t)}`,
    });
  };

  const endNodeDrag = (e: React.PointerEvent, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setActiveTip(null);
    if (!cancelled && d.moved) onCommit();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as Element).closest('.livecam-lens-node')) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.preventDefault();
    const { sec, val } = coordFromEvent(e, rect);
    const snapped = snapTime(sec, keys.map((k) => k.t), duration, snap && !e.altKey);
    onInsertAt(snapped, round2(val));
  };

  return (
    <div className="livecam-lens-stage">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${GW} ${GH}`}
        role="img"
        aria-label={t('livecam.curve.graph')}
        className="livecam-curve-svg livecam-lens-svg"
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endNodeDrag(e, false)}
        onPointerCancel={(e) => endNodeDrag(e, true)}
        onLostPointerCapture={(e) => endNodeDrag(e, true)}
        onDoubleClick={onDoubleClick}
      >
        <rect x={PAD_L} y={PAD_T} width={PLOT_W} height={PLOT_H} className="livecam-curve-plot" />

        {/* 网格与光学刻度 */}
        {[0.25, 0.5, 0.75].map((v) => (
          <g key={v}>
            <line x1={PAD_L} x2={PAD_L + PLOT_W} y1={yOf(v)} y2={yOf(v)} className="livecam-curve-grid" />
            <line x1={PAD_L + v * PLOT_W} x2={PAD_L + v * PLOT_W} y1={PAD_T} y2={PAD_T + PLOT_H} className="livecam-curve-grid" />
          </g>
        ))}
        <line x1={PAD_L} x2={PAD_L + PLOT_W} y1={yOf(0)} y2={yOf(0)} className="livecam-curve-axis" />
        <line x1={PAD_L} x2={PAD_L + PLOT_W} y1={yOf(1)} y2={yOf(1)} className="livecam-curve-axis" />

        {yTicks.map((v) => (
          <text key={v} x={PAD_L - 6} y={yOf(v) + 3} textAnchor="end" className="livecam-curve-tick">
            {lensDisplay(channel, v, ranges)}
          </text>
        ))}
        {xTicks.map((sec, i) => (
          <text key={i} x={xOf(sec)} y={GH - 6} textAnchor="middle" className="livecam-curve-tick">
            {fmtSec(sec)}
          </text>
        ))}

        {/* 0 帧时显示当前镜头值参考基线 */}
        {keys.length === 0 && (
          <line x1={PAD_L} x2={PAD_L + PLOT_W} y1={baselineY} y2={baselineY} className="livecam-lens-baseline" />
        )}

        {/* 首尾保持参考虚线 */}
        {holdBefore && (
          <line x1={holdBefore.x1} x2={holdBefore.x2} y1={holdBefore.y} y2={holdBefore.y} className="livecam-lens-holdline" />
        )}
        {holdAfter && (
          <line x1={holdAfter.x1} x2={holdAfter.x2} y1={holdAfter.y} y2={holdAfter.y} className="livecam-lens-holdline" />
        )}

        {/* 数值曲线与轻柔填充 */}
        {areaPath && <path d={areaPath} className="livecam-lens-area" />}
        {curvePath && <path d={curvePath} className="livecam-curve-line" />}

        {/* 播放头同步线 */}
        {playVisible && (
          <g aria-hidden>
            <line x1={playX} x2={playX} y1={PAD_T} y2={PAD_T + PLOT_H} className="livecam-lens-playhead" />
            {playVal !== undefined && <circle cx={playX} cy={yOf(playVal)} r={3.5} className="livecam-lens-playdot" />}
          </g>
        )}

        {/* 可拖拽关键帧节点 */}
        {keys.map((key, index) => {
          if (key.t < view.start - 1e-6 || key.t > view.end + 1e-6) return null;
          const cx = xOf(key.t);
          const cy = yOf(key.value);
          const isSel = selSet.has(index);
          const isHold = Boolean(key.ease?.hold);
          const label = `${lensDisplay(channel, key.value, ranges)} · ${fmtSec(key.t)}`;
          return (
            <g
              key={index}
              className={`livecam-lens-node${isSel ? ' is-sel' : ''}${isHold ? ' is-hold' : ''}`}
              role="slider"
              tabIndex={0}
              aria-label={t('livecam.curve.select', { n: index + 1 })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(key.value * 100)}
              aria-valuetext={label}
              onPointerDown={(e) => beginNodeDrag(e, index)}
              onPointerEnter={() => { if (!dragRef.current) setActiveTip({ x: cx, y: cy - 10, text: `#${index + 1} · ${label}` }); }}
              onPointerLeave={() => { if (!dragRef.current) setActiveTip(null); }}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.05 : 0.01;
                if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  const nextVal = round2(clamp(key.value + (e.key === 'ArrowUp' ? step : -step), 0, 1));
                  onChange({ keys: keys.map((k, j) => (j === index ? { ...k, value: nextVal } : k)), spans });
                  onPreviewValue?.(nextVal);
                  onCommit();
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  const dt = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 0.5 : 0.1);
                  onChange(retimeWithSpans(keys, spans, index, key.t + dt, duration));
                  onCommit();
                }
              }}
            >
              <circle cx={cx} cy={cy} r={11} className="livecam-curve-hit" />
              {isHold ? (
                <rect x={cx - 4.5} y={cy - 4.5} width={9} height={9} rx={1.5} className="livecam-lens-dot" />
              ) : (
                <circle cx={cx} cy={cy} r={isSel ? 5.2 : 4.2} className="livecam-lens-dot" />
              )}
              <title>{`#${index + 1} · ${label}`}</title>
            </g>
          );
        })}

        {/* 悬浮/拖拽实时读数胶囊 */}
        {activeTip && (() => {
          const tipW = Math.max(48, activeTip.text.length * 6 + 14);
          const cx = clamp(activeTip.x, PAD_L + tipW / 2, PAD_L + PLOT_W - tipW / 2);
          const top = Math.max(2, activeTip.y - 18);
          return (
            <g aria-hidden>
              <rect x={cx - tipW / 2} y={top} width={tipW} height={17} rx={8.5} className="lc-tl-tip-bg" />
              <text x={cx} y={top + 12} textAnchor="middle" className="lc-tl-tip-text">{activeTip.text}</text>
            </g>
          );
        })()}
      </svg>

      {/* 0 帧时在坐标图上叠加轻量玻璃浮层，不遮挡光学网格且支持直接双击画布插帧 */}
      {keys.length === 0 && (
        <div className="livecam-lens-empty">
          <div className="livecam-lens-empty-card">
            <p>{t('livecam.curve.lensEmptyDesc', { ch: chName })}</p>
            <div className="livecam-lens-empty-actions">
              <Button size="sm" variant="primary" className="livecam-mini-btn" onPress={onInitPair}>
                <Plus size={12} />{t('livecam.curve.initPair')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
