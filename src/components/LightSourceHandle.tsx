import { Sun } from 'lucide-react';
import React, { useRef } from 'react';
import { DEFAULT_LIGHT_POS } from '../constants/defaults';
import { useT } from '../i18n';

const SNAP_ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [0, 0.5],
  [0.5, 0.5],
  [1, 0.5],
  [0, 1],
  [0.5, 1],
  [1, 1],
];

const SNAP_DIST = 0.06;

const clampCoord = (v: number) => Math.max(-0.5, Math.min(1.5, v));

function snapToAnchor(x: number, y: number): [number, number] {
  let bestX = x;
  let bestY = y;
  let bestD = SNAP_DIST;
  for (const [ax, ay] of SNAP_ANCHORS) {
    const d = Math.hypot(x - ax, y - ay);
    if (d < bestD) {
      bestD = d;
      bestX = ax;
      bestY = ay;
    }
  }
  return [bestX, bestY];
}

interface DragState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  changed: boolean;
}

export interface LightSourceHandleProps {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
  panning: boolean;
  onChange: (pos: { lightX: number; lightY: number }) => void;
  onCommit: () => void;
}

export function LightSourceHandle({
  x,
  y,
  width,
  height,
  zoom,
  panning,
  onChange,
  onCommit,
}: LightSourceHandleProps) {
  const t = useT();
  const dragRef = useRef<DragState | null>(null);
  const keyMovedRef = useRef(false);
  const posRef = useRef({ x, y });
  posRef.current = { x, y };

  const clampedX = Math.max(0, Math.min(1, x));
  const clampedY = Math.max(0, Math.min(1, y));
  const outside = x < 0 || x > 1 || y < 0 || y > 1;
  const arrowDeg = outside
    ? (Math.atan2((y - clampedY) * Math.max(1, height), (x - clampedX) * Math.max(1, width)) * 180) / Math.PI
    : 0;

  return (
    <div className="light-handle-layer" style={{ '--handle-scale': 1 / zoom } as React.CSSProperties}>
      <button
        type="button"
        className={`light-handle ${outside ? 'is-outside' : ''}`}
        tabIndex={0}
        aria-label={t('light.handle')}
        style={{
          left: `${clampedX * 100}%`,
          top: `${clampedY * 100}%`,
          pointerEvents: panning ? 'none' : 'auto',
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.altKey || panning) return;
          e.stopPropagation();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Synthetic events without an active OS pointer
          }
          dragRef.current = {
            pointerId: e.pointerId,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startX: x,
            startY: y,
            changed: false,
          };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d || d.pointerId !== e.pointerId) return;
          e.stopPropagation();
          const dx = (e.clientX - d.startClientX) / Math.max(0.01, zoom);
          const dy = (e.clientY - d.startClientY) / Math.max(0.01, zoom);
          let nx = clampCoord(d.startX + dx / Math.max(1, width));
          let ny = clampCoord(d.startY + dy / Math.max(1, height));
          if (e.shiftKey) {
            [nx, ny] = snapToAnchor(nx, ny);
          }
          if (Math.abs(nx - d.startX) > 1e-5 || Math.abs(ny - d.startY) > 1e-5) {
            d.changed = true;
          }
          onChange({ lightX: nx, lightY: ny });
        }}
        onPointerUp={(e) => {
          const d = dragRef.current;
          if (!d || d.pointerId !== e.pointerId) return;
          e.stopPropagation();
          const changed = d.changed;
          dragRef.current = null;
          if (changed) onCommit();
        }}
        onPointerCancel={(e) => {
          const d = dragRef.current;
          if (!d || d.pointerId !== e.pointerId) return;
          const changed = d.changed;
          dragRef.current = null;
          if (changed) onCommit();
        }}
        onLostPointerCapture={() => {
          const d = dragRef.current;
          if (!d) return;
          const changed = d.changed;
          dragRef.current = null;
          if (changed) onCommit();
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (Math.abs(posRef.current.x - DEFAULT_LIGHT_POS.x) < 1e-4 && Math.abs(posRef.current.y - DEFAULT_LIGHT_POS.y) < 1e-4) return;
          posRef.current = { ...DEFAULT_LIGHT_POS };
          onChange({ lightX: DEFAULT_LIGHT_POS.x, lightY: DEFAULT_LIGHT_POS.y });
          onCommit();
        }}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          const step = e.shiftKey ? 0.05 : 0.01;
          const cur = posRef.current;
          const nx = clampCoord(cur.x + (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0));
          const ny = clampCoord(cur.y + (e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0));
          if (Math.abs(nx - cur.x) > 1e-6 || Math.abs(ny - cur.y) > 1e-6) {
            posRef.current = { x: nx, y: ny };
            keyMovedRef.current = true;
            onChange({ lightX: nx, lightY: ny });
          }
        }}
        onKeyUp={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
          if (keyMovedRef.current) {
            keyMovedRef.current = false;
            onCommit();
          }
        }}
        onBlur={() => {
          if (keyMovedRef.current) {
            keyMovedRef.current = false;
            onCommit();
          }
        }}
      >
        <Sun size={16} />
        {outside && <span className="light-handle-arrow" style={{ transform: `rotate(${arrowDeg}deg)` }} />}
      </button>
    </div>
  );
}
