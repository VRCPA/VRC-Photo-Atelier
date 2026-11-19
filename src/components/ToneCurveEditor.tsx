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

const ToneCurveEditorImpl: React.FC<ToneCurveEditorProps> = ({
  curve,
  onChange,
  onCommit,
}) => {
  const t = useT();
  const [activeChannel, setActiveChannel] = useState<ChannelKey>('rgb');
  const chName = activeChannel.toUpperCase();
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const points = curve[activeChannel];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Draw 4x4 grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const p = (w / 4) * i;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(w, p);
      ctx.stroke();
    }

    // Diagonal baseline reference
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw inactive channels faintly in background
    for (const ch of CHANNEL_META) {
      if (ch.key === activeChannel) continue;
      const pts = curve[ch.key];
      if (pts.length <= 2 && pts[0].y === 0 && pts[pts.length - 1].y === 1) continue;
      ctx.strokeStyle = `${ch.color}55`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (let px = 0; px <= w; px += 3) {
        const t = px / w;
        const yVal = evaluateCurveSpline(pts, t);
        const py = (1 - yVal) * h;
        if (px === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Draw active channel spline
    const activeColor = CHANNEL_META.find((c) => c.key === activeChannel)!.color;
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let px = 0; px <= w; px += 2) {
      const t = px / w;
      const yVal = evaluateCurveSpline(points, t);
      const py = (1 - yVal) * h;
      if (px === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Draw control points
    points.forEach((pt, idx) => {
      const cx = pt.x * w;
      const cy = (1 - pt.y) * h;
      ctx.fillStyle = idx === draggingIdx ? '#ffffff' : '#181a1f';
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }, [curve, activeChannel, points, draggingIdx]);

  const getNormalizedCoords = (e: React.PointerEvent<HTMLCanvasElement>): CurvePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pos = getNormalizedCoords(e);

    // Check if near existing point
    const hitIdx = points.findIndex(
      (pt) => Math.hypot(pt.x - pos.x, pt.y - pos.y) < 0.065
    );

    if (e.button === 2 && hitIdx > 0 && hitIdx < points.length - 1) {
      // Right-click deletes interior point
      const nextPts = points.filter((_, i) => i !== hitIdx);
      onChange({ ...curve, [activeChannel]: nextPts });
      onCommit(t('curve.histDelete', { ch: chName }));
      return;
    }

    if (hitIdx !== -1) {
      setDraggingIdx(hitIdx);
    } else {
      // Insert new point and sort
      const nextPts = [...points, pos].sort((a, b) => a.x - b.x);
      const newIdx = nextPts.findIndex((p) => p === pos);
      onChange({ ...curve, [activeChannel]: nextPts });
      setDraggingIdx(newIdx);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingIdx === null) return;
    const pos = getNormalizedCoords(e);
    const nextPts = points.map((pt, idx) => {
      if (idx !== draggingIdx) return pt;
      // Lock endpoints horizontally or constrain between neighbors
      if (idx === 0) return { x: 0, y: pos.y };
      if (idx === points.length - 1) return { x: 1, y: pos.y };
      const minX = points[idx - 1].x + 0.02;
      const maxX = points[idx + 1].x - 0.02;
      return {
        x: Math.max(minX, Math.min(maxX, pos.x)),
        y: pos.y,
      };
    });
    onChange({ ...curve, [activeChannel]: nextPts });
  };

  const handlePointerUp = () => {
    if (draggingIdx !== null) {
      setDraggingIdx(null);
      onCommit(t('curve.histAdjust', { ch: chName }));
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = 1 - (e.clientY - rect.top) / rect.height;
    const hitIdx = points.findIndex((pt) => Math.hypot(pt.x - x, pt.y - y) < 0.075);
    if (hitIdx > 0 && hitIdx < points.length - 1) {
      const nextPts = points.filter((_, i) => i !== hitIdx);
      onChange({ ...curve, [activeChannel]: nextPts });
      onCommit(t('curve.histDelete', { ch: chName }));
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
        onChange={setActiveChannel}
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
          width={248}
          height={220}
          className="curve-canvas"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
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
            className="rps-chip-btn"
            onPress={() => applyQuickCurve(key)}
          >
            <svg className="rps-curve-icon" viewBox="0 0 14 12" fill="none" aria-hidden="true">
              <path d={path} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span className="rps-chip-btn-label">{t(label)}</span>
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
