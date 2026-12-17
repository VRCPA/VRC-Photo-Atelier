import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { cubicBezierEase, type EaseCurve, type EaseHandle } from '../../livecam/path';
import { monotoneCurve } from '../../livecam/timeline';

/**
 * 0% → 100% 缓动曲线图（立方贝塞尔手柄拖拽预览，松手提交）。
 * 供「机位」通道与镜头通道的「速度曲线」模式共用。
 */

const GW = 460;
const GH = 300;
const GPAD = 24;
const Y_MIN = 0;
const Y_MAX = 1;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const px = (x: number) => GPAD + x * (GW - GPAD * 2);
const py = (y: number) => GH - GPAD - ((y - Y_MIN) / (Y_MAX - Y_MIN)) * (GH - GPAD * 2);

function buildMonotone(source: EaseCurve, side: 'out' | 'in', handle: EaseHandle): EaseCurve {
  const clean: EaseHandle = [clamp(handle[0], 0, 1), clamp(handle[1], Y_MIN, Y_MAX)];
  if (side === 'out') {
    return monotoneCurve({ out: [clean[0], Math.min(clean[1], source.in[1])], in: source.in });
  }
  return monotoneCurve({ out: source.out, in: [clean[0], Math.max(clean[1], source.out[1])] });
}

export interface LiveCamEaseGraphProps {
  curve: EaseCurve;
  disabled?: boolean;
  onCommit: (next: EaseCurve) => void;
}

export function LiveCamEaseGraph({ curve: baseCurve, disabled = false, onCommit }: LiveCamEaseGraphProps) {
  const t = useT();
  const [dragCurve, setDragCurve] = useState<EaseCurve | null>(null);
  const dragCurveRef = useRef<EaseCurve | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<'out' | 'in' | null>(null);

  useEffect(() => {
    drag.current = null;
    dragCurveRef.current = null;
    setDragCurve(null);
  }, [baseCurve.out[0], baseCurve.out[1], baseCurve.in[0], baseCurve.in[1]]);

  const curve = dragCurve ?? baseCurve;
  const easeFn = cubicBezierEase(curve.out, curve.in);
  const points = Array.from({ length: 41 }, (_, i) => {
    const x = i / 40;
    const y = clamp(easeFn(x), Y_MIN, Y_MAX);
    return `${i === 0 ? 'M' : 'L'}${px(x).toFixed(1)} ${py(y).toFixed(1)}`;
  }).join('');

  const handleFromEvent = (e: React.PointerEvent): EaseHandle => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * GW;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * GH;
    return [
      clamp((x - GPAD) / (GW - GPAD * 2), 0, 1),
      clamp(Y_MIN + ((GH - GPAD - y) / (GH - GPAD * 2)) * (Y_MAX - Y_MIN), Y_MIN, Y_MAX),
    ];
  };

  const pointerHandlers = (side: 'out' | 'in') => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (disabled) return;
      e.preventDefault();
      drag.current = side;
      dragCurveRef.current = baseCurve;
      setDragCurve(baseCurve);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag.current !== side) return;
      const next = buildMonotone(dragCurveRef.current ?? baseCurve, side, handleFromEvent(e));
      dragCurveRef.current = next;
      setDragCurve(next);
    },
    onPointerUp: () => {
      if (drag.current !== side) return;
      drag.current = null;
      const finalCurve = dragCurveRef.current;
      dragCurveRef.current = null;
      setDragCurve(null);
      if (finalCurve) onCommit(finalCurve);
    },
    onPointerCancel: () => {
      drag.current = null;
      dragCurveRef.current = null;
      setDragCurve(null);
    },
    onLostPointerCapture: () => {
      drag.current = null;
      dragCurveRef.current = null;
      setDragCurve(null);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (disabled) return;
      const step = e.shiftKey ? 0.05 : 0.01;
      const handle = side === 'out' ? curve.out : curve.in;
      const moves: Record<string, EaseHandle> = {
        ArrowLeft: [handle[0] - step, handle[1]],
        ArrowRight: [handle[0] + step, handle[1]],
        ArrowUp: [handle[0], handle[1] + step],
        ArrowDown: [handle[0], handle[1] - step],
      };
      const target = moves[e.key];
      if (!target) return;
      e.preventDefault();
      onCommit(buildMonotone(curve, side, target));
    },
  });

  return (
    <svg ref={svgRef} viewBox={`0 0 ${GW} ${GH}`} className="livecam-curve-svg" role="img" aria-label={t('livecam.curve.graph')}>
      <rect x={px(0)} y={py(1)} width={px(1) - px(0)} height={py(0) - py(1)} className="livecam-curve-plot" />
      {[0.25, 0.5, 0.75].map((v) => (
        <g key={v}>
          <line x1={px(0)} x2={px(1)} y1={py(v)} y2={py(v)} className="livecam-curve-grid" />
          <line x1={px(v)} x2={px(v)} y1={py(0)} y2={py(1)} className="livecam-curve-grid" />
        </g>
      ))}
      <line x1={px(0)} x2={px(1)} y1={py(0)} y2={py(0)} className="livecam-curve-axis" />
      <line x1={px(0)} x2={px(1)} y1={py(1)} y2={py(1)} className="livecam-curve-axis" />
      <line x1={px(0)} y1={py(0)} x2={px(curve.out[0])} y2={py(curve.out[1])} className="livecam-curve-tangent" />
      <line x1={px(1)} y1={py(1)} x2={px(curve.in[0])} y2={py(curve.in[1])} className="livecam-curve-tangent" />
      <path d={points} className="livecam-curve-line" />
      {!disabled && (
        <>
          <g className="livecam-curve-handle" {...pointerHandlers('out')} tabIndex={0} role="slider"
            aria-label={t('livecam.curve.handleOut')} aria-valuetext={`${curve.out[0].toFixed(2)}, ${curve.out[1].toFixed(2)}`}>
            <circle cx={px(curve.out[0])} cy={py(curve.out[1])} r={9} className="livecam-curve-hit" />
            <rect x={px(curve.out[0]) - 4} y={py(curve.out[1]) - 4} width={8} height={8} rx={2} />
          </g>
          <g className="livecam-curve-handle" {...pointerHandlers('in')} tabIndex={0} role="slider"
            aria-label={t('livecam.curve.handleIn')} aria-valuetext={`${curve.in[0].toFixed(2)}, ${curve.in[1].toFixed(2)}`}>
            <circle cx={px(curve.in[0])} cy={py(curve.in[1])} r={9} className="livecam-curve-hit" />
            <rect x={px(curve.in[0]) - 4} y={py(curve.in[1]) - 4} width={8} height={8} rx={2} />
          </g>
        </>
      )}
      {[0, 0.5, 1].map((v) => (
        <text key={v} x={px(v)} y={GH - 6} className="livecam-curve-tick" textAnchor="middle">{v * 100}%</text>
      ))}
    </svg>
  );
}
