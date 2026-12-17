import React, { useState, useRef, useEffect } from 'react';
import { Button } from '@heroui/react';
import { CurvePoint, ToneCurveSettings } from '../types/editor';
import { evaluateCurveSpline } from '../engine/WebGLEngine';
import { ProSlider } from './ProSlider';
import { Segmented } from './ui';
import { DictKey, useT } from '../i18n';

const QUICK_CURVES = [
  { key: 'linear', label: 'curve.linear', path: 'M1 11 L13 1' },
  { key: 'softS', label: 'curve.medium', path: 'M1 11 C5 10.5 9 1.5 13 1' },
  { key: 'strongS', label: 'curve.strong', path: 'M1 11 C6.5 11 7.5 1 13 1' },
  { key: 'matte', label: 'curve.matte', path: 'M1 9 C4.5 8.5 9 2.5 13 1.5' },
] as const;

interface ToneCurveEditorProps {
  curve: ToneCurveSettings;
  onChange: (next: ToneCurveSettings) => void;
  onCommit: (label: string) => void;
}

type ChannelKey = 'rgb' | 'r' | 'g' | 'b';

const CHANNEL_META: Array<{ key: ChannelKey; label: DictKey | null; color: string }> = [
  { key: 'rgb', label: null, color: '#e8edf5' },
  { key: 'r', label: 'curve.red', color: '#ff5c5c' },
  { key: 'g', label: 'curve.green', color: '#3fcf74' },
  { key: 'b', label: 'curve.blue', color: '#4f9cff' },
];

const CANVAS_SIZE = 248;
const CANVAS_PAD = 8;
const MIN_POINT_GAP = 0.01;
const MAX_POINTS = 16;

function isLinearIdentity(pts: CurvePoint[]): boolean {
  return (
    pts.length === 2 &&
    Math.abs(pts[0].x) < 1e-4 &&
    Math.abs(pts[0].y) < 1e-4 &&
    Math.abs(pts[1].x - 1) < 1e-4 &&
    Math.abs(pts[1].y - 1) < 1e-4
  );
}

function findHitPoint(pts: CurvePoint[], pos: CurvePoint, radius: number): number {
  let bestIdx = -1;
  let bestDist = radius;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pos.x, pts[i].y - pos.y);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

const ToneCurveEditorImpl: React.FC<ToneCurveEditorProps> = ({
  curve,
  onChange,
  onCommit,
}) => {
  const t = useT();
  const [activeChannel, setActiveChannel] = useState<ChannelKey>('rgb');
  const chName = activeChannel.toUpperCase();
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const dirtyRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const points = curve[activeChannel];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const pad = CANVAS_PAD;
    const plotW = w - pad * 2;
    const plotH = h - pad * 2;
    const toX = (x: number) => pad + x * plotW;
    const toY = (y: number) => pad + (1 - y) * plotH;

    ctx.clearRect(0, 0, w, h);

    // Draw outer plot frame + 4x4 grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad + 0.5, pad + 0.5, plotW - 1, plotH - 1);
    for (let i = 1; i < 4; i++) {
      const gx = pad + (plotW / 4) * i;
      const gy = pad + (plotH / 4) * i;
      ctx.beginPath();
      ctx.moveTo(gx, pad);
      ctx.lineTo(gx, pad + plotH);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pad, gy);
      ctx.lineTo(pad + plotW, gy);
      ctx.stroke();
    }

    // Diagonal baseline reference
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(toX(0), toY(0));
    ctx.lineTo(toX(1), toY(1));
    ctx.stroke();
    ctx.setLineDash([]);

    const strokeSpline = (pts: CurvePoint[], step: number) => {
      ctx.beginPath();
      for (let px = 0; px <= plotW; px += step) {
        const xNorm = px / plotW;
        const yVal = evaluateCurveSpline(pts, xNorm);
        const cx = pad + px;
        const cy = toY(yVal);
        if (px === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      }
      if (plotW % step !== 0) {
        ctx.lineTo(toX(1), toY(evaluateCurveSpline(pts, 1)));
      }
      ctx.stroke();
    };

    // Draw inactive channels faintly in background
    for (const ch of CHANNEL_META) {
      if (ch.key === activeChannel) continue;
      const pts = curve[ch.key];
      if (isLinearIdentity(pts)) continue;
      ctx.strokeStyle = `${ch.color}55`;
      ctx.lineWidth = 1.25;
      strokeSpline(pts, 3);
    }

    // Draw active channel spline
    const activeColor = CHANNEL_META.find((c) => c.key === activeChannel)!.color;
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 2.2;
    strokeSpline(points, 2);

    // Draw control points
    points.forEach((pt, idx) => {
      const cx = toX(pt.x);
      const cy = toY(pt.y);
      ctx.fillStyle = idx === draggingIdx ? '#ffffff' : '#181a1f';
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    // Subtle Input / Output percentage readout while dragging
    if (draggingIdx !== null && points[draggingIdx]) {
      const pt = points[draggingIdx];
      const label = `${Math.round(pt.x * 100)}% / ${Math.round(pt.y * 100)}%`;
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      const textW = ctx.measureText(label).width;
      const boxW = textW + 10;
      const boxH = 18;
      const avoidTopLeft = pt.x < 0.45 && pt.y > 0.72;
      const bx = avoidTopLeft ? pad + plotW - boxW - 4 : pad + 4;
      const by = avoidTopLeft ? pad + plotH - boxH - 4 : pad + 4;
      ctx.fillStyle = 'rgba(18, 20, 26, 0.82)';
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 4);
      ctx.fill();
      ctx.fillStyle = 'rgba(232, 237, 245, 0.92)';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + 5, by + boxH / 2 + 0.5);
    }
  }, [curve, activeChannel, points, draggingIdx]);

  const getNormalizedCoords = (
    e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>
  ): CurvePoint => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    const cx = (e.clientX - rect.left) * scaleX;
    const cy = (e.clientY - rect.top) * scaleY;
    const plotW = canvas.width - CANVAS_PAD * 2;
    const plotH = canvas.height - CANVAS_PAD * 2;
    const x = Math.max(0, Math.min(1, (cx - CANVAS_PAD) / plotW));
    const y = Math.max(0, Math.min(1, 1 - (cy - CANVAS_PAD) / plotH));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = getNormalizedCoords(e);
    const hitIdx = findHitPoint(points, pos, 0.065);

    if (e.button === 2) {
      if (hitIdx > 0 && hitIdx < points.length - 1) {
        // Right-click deletes interior point
        const nextPts = points.filter((_, i) => i !== hitIdx);
        onChange({ ...curve, [activeChannel]: nextPts });
        onCommit(t('curve.histDelete', { ch: chName }));
      }
      return;
    }

    if (e.button !== 0) return;
    if (e.detail >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    if (hitIdx !== -1) {
      dirtyRef.current = false;
      setDraggingIdx(hitIdx);
      return;
    }

    // Avoid creating two points at the same X coordinate: adjust that point's Y instead
    const sameXIdx = points.findIndex((pt) => Math.abs(pt.x - pos.x) < MIN_POINT_GAP);
    if (sameXIdx !== -1) {
      const nextPts = points.map((pt, i) => (i === sameXIdx ? { x: pt.x, y: pos.y } : pt));
      dirtyRef.current = true;
      onChange({ ...curve, [activeChannel]: nextPts });
      setDraggingIdx(sameXIdx);
      return;
    }

    if (points.length >= MAX_POINTS) return;

    // Insert new point and sort
    const nextPts = [...points, pos].sort((a, b) => a.x - b.x);
    const newIdx = nextPts.findIndex((p) => p === pos);
    dirtyRef.current = true;
    onChange({ ...curve, [activeChannel]: nextPts });
    setDraggingIdx(newIdx);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingIdx === null) return;
    const pos = getNormalizedCoords(e);
    const nextPts = points.map((pt, idx) => {
      if (idx !== draggingIdx) return pt;
      const minX = idx === 0 ? 0 : points[idx - 1].x + MIN_POINT_GAP;
      const maxX = idx === points.length - 1 ? 1 : points[idx + 1].x - MIN_POINT_GAP;
      const clampedX = minX <= maxX ? Math.max(minX, Math.min(maxX, pos.x)) : pt.x;
      return {
        x: clampedX,
        y: pos.y,
      };
    });
    dirtyRef.current = true;
    onChange({ ...curve, [activeChannel]: nextPts });
  };

  const handlePointerUp = () => {
    if (draggingIdx !== null) {
      setDraggingIdx(null);
      if (dirtyRef.current) {
        dirtyRef.current = false;
        onCommit(t('curve.histAdjust', { ch: chName }));
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pos = getNormalizedCoords(e);
    const hitIdx = findHitPoint(points, pos, 0.075);
    if (hitIdx === -1) return;

    if (hitIdx > 0 && hitIdx < points.length - 1) {
      const nextPts = points.filter((_, i) => i !== hitIdx);
      onChange({ ...curve, [activeChannel]: nextPts });
      onCommit(t('curve.histDelete', { ch: chName }));
      return;
    }

    // Double-clicking a moved endpoint resets it to its default corner (0,0) or (1,1)
    const def = hitIdx === 0 ? { x: 0, y: 0 } : { x: 1, y: 1 };
    const pt = points[hitIdx];
    const canReset =
      hitIdx === 0
        ? points.length < 2 || points[1].x >= MIN_POINT_GAP
        : points.length < 2 || points[points.length - 2].x <= 1 - MIN_POINT_GAP;
    if (canReset && (Math.abs(pt.x - def.x) > 1e-4 || Math.abs(pt.y - def.y) > 1e-4)) {
      const nextPts = points.map((p, i) => (i === hitIdx ? def : p));
      onChange({ ...curve, [activeChannel]: nextPts });
      onCommit(t('curve.histAdjust', { ch: chName }));
    }
  };

  const applyQuickCurve = (preset: 'linear' | 'softS' | 'strongS' | 'matte') => {
    let nextPts: CurvePoint[];
    if (preset === 'linear') {
      nextPts = [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ];
    } else if (preset === 'softS') {
      nextPts = [
        { x: 0, y: 0 },
        { x: 0.25, y: 0.21 },
        { x: 0.75, y: 0.79 },
        { x: 1, y: 1 },
      ];
    } else if (preset === 'strongS') {
      nextPts = [
        { x: 0, y: 0 },
        { x: 0.24, y: 0.15 },
        { x: 0.76, y: 0.85 },
        { x: 1, y: 1 },
      ];
    } else {
      nextPts = [
        { x: 0, y: 0.08 },
        { x: 0.26, y: 0.24 },
        { x: 0.76, y: 0.81 },
        { x: 1, y: 0.96 },
      ];
    }
    onChange({ ...curve, [activeChannel]: nextPts });
    onCommit(t('curve.histPreset', { ch: chName }));
  };

  return (
    <div className="tone-curve-box">
      <Segmented<ChannelKey>
        ariaLabel={t('panel.curve')}
        value={activeChannel}
        onChange={(ch) => {
          setDraggingIdx(null);
          dirtyRef.current = false;
          setActiveChannel(ch);
        }}
        className="panel-segmented"
        options={CHANNEL_META.map((ch) => ({
          id: ch.key,
          icon: <span className="channel-dot" style={{ background: ch.color }} />,
          label: ch.label ? t(ch.label) : 'RGB',
        }))}
      />

      <div className="curve-canvas-container">
        <canvas
          ref={canvasRef}
          width={CANVAS_SIZE}
          height={CANVAS_SIZE}
          className="curve-canvas"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onLostPointerCapture={handlePointerUp}
          onDoubleClick={handleDoubleClick}
        />
        <div className="curve-hint">{t('curve.hint')}</div>
      </div>

      <div className="curve-quick-btns">
        {QUICK_CURVES.map(({ key, label, path }) => (
          <Button
            key={key}
            size="sm"
            variant="secondary"
            fullWidth
            className="vrcpa-chip-btn"
            onPress={() => applyQuickCurve(key)}
          >
            <svg className="vrcpa-curve-icon" viewBox="0 0 14 12" fill="none" aria-hidden="true">
              <path d={path} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span className="vrcpa-chip-btn-label">{t(label)}</span>
          </Button>
        ))}
      </div>

      <div className="parametric-sliders">
        <ProSlider
          label={t('curve.highlights')}
          value={curve.parametricHighlights}
          min={-100}
          max={100}
          onChange={(v) => onChange({ ...curve, parametricHighlights: v })}
          onCommit={(lbl) => onCommit(lbl)}
        />
        <ProSlider
          label={t('curve.lights')}
          value={curve.parametricLights}
          min={-100}
          max={100}
          onChange={(v) => onChange({ ...curve, parametricLights: v })}
          onCommit={(lbl) => onCommit(lbl)}
        />
        <ProSlider
          label={t('curve.darks')}
          value={curve.parametricDarks}
          min={-100}
          max={100}
          onChange={(v) => onChange({ ...curve, parametricDarks: v })}
          onCommit={(lbl) => onCommit(lbl)}
        />
        <ProSlider
          label={t('curve.shadows')}
          value={curve.parametricShadows}
          min={-100}
          max={100}
          onChange={(v) => onChange({ ...curve, parametricShadows: v })}
          onCommit={(lbl) => onCommit(lbl)}
        />
      </div>
    </div>
  );
};

export const ToneCurveEditor = React.memo(ToneCurveEditorImpl);
