import React, { useRef, useEffect, useState } from 'react';
import { ColorGradingSettings, ColorWheelState } from '../types/editor';
import { ProSlider } from './ProSlider';

interface SingleWheelProps {
  title: string;
  state: ColorWheelState;
  onChange: (next: ColorWheelState) => void;
  onCommit: (label: string) => void;
}

const SingleColorWheel: React.FC<SingleWheelProps> = ({
  title,
  state,
  onChange,
  onCommit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const r = size / 2 - 6;
    const cx = size / 2;
    const cy = size / 2;

    ctx.clearRect(0, 0, size, size);

    // Draw smooth HSV color wheel using conic + radial gradients
    for (let deg = 0; deg < 360; deg += 3) {
      const startAngle = ((deg - 2) * Math.PI) / 180;
      const endAngle = ((deg + 2) * Math.PI) / 180;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, '#2a2d35');
      grad.addColorStop(1, `hsl(${deg}, 82%, 52%)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, startAngle, endAngle);
      ctx.closePath();
      ctx.fill();
    }

    // Outer ring border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Crosshair
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Active puck position
    const rad = (state.hue * Math.PI) / 180;
    const dist = (state.sat / 100) * r;
    const px = cx + Math.cos(rad) * dist;
    const py = cy + Math.sin(rad) * dist;

    // Line from center to puck
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, py);
    ctx.stroke();

    // Puck handle
    ctx.fillStyle = state.sat > 2 ? `hsl(${state.hue}, 85%, 58%)` : '#e2e8f0';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }, [state.hue, state.sat]);

  const updateFromPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const maxR = rect.width / 2 - 6;
    const dx = e.clientX - rect.left - cx;
    const dy = e.clientY - rect.top - cy;
    const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const sat = Math.min(100, Math.round((Math.hypot(dx, dy) / maxR) * 100));
    onChange({
      ...state,
      hue: Math.round(angle),
      sat,
    });
  };

  return (
    <div className="color-wheel-card">
      <div className="color-wheel-head">
        <span className="wheel-title">{title}</span>
        <span className="wheel-readout">
          H:{state.hue}° S:{state.sat}%
        </span>
      </div>
      <canvas
        ref={canvasRef}
        width={108}
        height={108}
        className="color-wheel-canvas"
        title="拖拽圆点调整色相与饱和度，双击圆盘归零"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          updateFromPointer(e);
        }}
        onPointerMove={(e) => {
          if (dragging) updateFromPointer(e);
        }}
        onPointerUp={() => {
          if (dragging) {
            setDragging(false);
            onCommit(`色彩分级: ${title}色轮`);
          }
        }}
        onDoubleClick={() => {
          onChange({ ...state, sat: 0, lum: 0 });
          onCommit(`色彩分级: ${title}复位`);
        }}
      />
      <div className="wheel-lum-slider">
        <ProSlider
          label={`${title}明度`}
          value={state.lum}
          min={-100}
          max={100}
          onChange={(v) => onChange({ ...state, lum: v })}
          onCommit={(lbl) => onCommit(lbl)}
        />
      </div>
    </div>
  );
};

interface ColorWheelsProps {
  grading: ColorGradingSettings;
  onChange: (next: ColorGradingSettings) => void;
  onCommit: (label: string) => void;
}

export const ColorWheels: React.FC<ColorWheelsProps> = ({
  grading,
  onChange,
  onCommit,
}) => {
  return (
    <div className="color-grading-panel">
      <div className="wheels-grid">
        <SingleColorWheel
          title="阴影"
          state={grading.shadows}
          onChange={(shadows) => onChange({ ...grading, shadows })}
          onCommit={onCommit}
        />
        <SingleColorWheel
          title="中间调"
          state={grading.midtones}
          onChange={(midtones) => onChange({ ...grading, midtones })}
          onCommit={onCommit}
        />
        <SingleColorWheel
          title="高光"
          state={grading.highlights}
          onChange={(highlights) => onChange({ ...grading, highlights })}
          onCommit={onCommit}
        />
        <SingleColorWheel
          title="全局"
          state={grading.global ?? { hue: 0, sat: 0, lum: 0 }}
          onChange={(global) => onChange({ ...grading, global })}
          onCommit={onCommit}
        />
      </div>
      <div className="grading-global-sliders">
        <ProSlider
          label="混合 (Blending)"
          value={grading.blending}
          min={0}
          max={100}
          defaultValue={50}
          onChange={(blending) => onChange({ ...grading, blending })}
          onCommit={onCommit}
        />
        <ProSlider
          label="平衡 (Balance)"
          value={grading.balance}
          min={-100}
          max={100}
          defaultValue={0}
          onChange={(balance) => onChange({ ...grading, balance })}
          onCommit={onCommit}
        />
      </div>
    </div>
  );
};
