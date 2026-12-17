import { rotationFromPointer } from '../engine/overlayTransform';
import { getFrameDefinition, resolveFocusPosition, type FrameFocusSchema } from '../engine/frames';
import { Crosshair, RotateCw } from 'lucide-react';
import React, { useRef } from 'react';
import type { OverlayLayer } from '../types/editor';
import { useT } from '../i18n';

interface DragState {
  id: string;
  x: number;
  y: number;
  layer: OverlayLayer;
  mode: 'move' | 'size' | 'rotate' | 'focus';
  cx: number;
  cy: number;
  startAngle: number;
  startDist: number;
  startFocusX: number;
  startFocusY: number;
  focusSpec: FrameFocusSchema | null;
  changed: boolean;
}

export function OverlayHandles({ layers, selectedId, onSelect, width, height, zoom, panning, onChange, onCommit }: {
  layers: OverlayLayer[]; selectedId: string | null; onSelect: (id: string) => void;
  width: number; height: number; zoom: number; panning: boolean; onChange: (layers: OverlayLayer[]) => void; onCommit: () => void;
}) {
  const t = useT();
  const drag = useRef<DragState | null>(null);
  const keyMovedRef = useRef(false);
  const flushKeyMove = () => {
    if (!keyMovedRef.current) return;
    keyMovedRef.current = false;
    onCommit();
  };
  const finishDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.changed) onCommit();
  };
  const patch = (id: string, data: Partial<OverlayLayer>) => onChange(layers.map(l => l.id === id ? { ...l, ...data } : l));

  return <div className="overlay-handles" style={{ '--handle-scale': 1 / zoom } as React.CSSProperties}>
    {layers.filter(l => l.visible && !l.locked).map(l => {
      const isSelected = selectedId === l.id;
      const focusSpec = isSelected && l.kind === 'frame' ? getFrameDefinition(l.frameStyle).focus ?? null : null;
      const isPortrait = height * l.h > width * l.w * 1.05;
      const focus = focusSpec ? resolveFocusPosition(focusSpec, l, isPortrait) : null;

      return <div key={l.id}
        className={`overlay-handle-box ${isSelected ? 'is-selected' : ''}`}
        style={{ pointerEvents: panning ? 'none' : 'auto', left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%`, transform: `translate(-50%, -50%) rotate(${l.rotation}deg)` }}
        role="button" tabIndex={0} aria-label={l.name}
        onKeyDown={e => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          const step = e.shiftKey ? 10 : 1;
          keyMovedRef.current = true;
          patch(l.id, {
            x: l.x + (e.key === 'ArrowRight' ? step / width : e.key === 'ArrowLeft' ? -step / width : 0),
            y: l.y + (e.key === 'ArrowDown' ? step / height : e.key === 'ArrowUp' ? -step / height : 0),
          });
        }}
        onKeyUp={e => {
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) flushKeyMove();
        }}
        onBlur={flushKeyMove}
        onPointerDown={e => {
          if (e.button !== 0 || e.altKey) return;
          e.stopPropagation(); onSelect(l.id); e.currentTarget.setPointerCapture(e.pointerId);
          const box = e.currentTarget.getBoundingClientRect();
          const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
          const target = e.target as Element;
          const mode: DragState['mode'] = target.closest('[data-focus]')
            ? 'focus'
            : target.closest('[data-rotate]')
              ? 'rotate'
              : target.closest('[data-resize]')
                ? 'size'
                : 'move';
          drag.current = {
            cx, cy,
            startAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
            startDist: Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)),
            startFocusX: focus?.x ?? 0.5,
            startFocusY: focus?.y ?? 0.5,
            focusSpec,
            id: l.id, x: e.clientX, y: e.clientY, layer: l, mode, changed: false,
          };
        }}
        onPointerMove={e => {
          const d = drag.current; if (!d || d.id !== l.id) return;
          e.stopPropagation();
          const dx = (e.clientX - d.x) / zoom, dy = (e.clientY - d.y) / zoom;
          d.changed = d.changed || Math.abs(dx) + Math.abs(dy) > 0;
          if (d.mode === 'focus' && d.focusSpec) {
            const a = -d.layer.rotation * Math.PI / 180;
            const localDx = Math.cos(a) * dx - Math.sin(a) * dy;
            const localDy = Math.sin(a) * dx + Math.cos(a) * dy;
            const lw = Math.max(1, width * d.layer.w);
            const lh = Math.max(1, height * d.layer.h);
            const nx = Math.max(d.focusSpec.minX, Math.min(d.focusSpec.maxX, d.startFocusX + localDx / lw));
            const ny = Math.max(d.focusSpec.minY, Math.min(d.focusSpec.maxY, d.startFocusY + localDy / lh));
            patch(l.id, {
              frameConfig: { ...d.layer.frameConfig, showFocus: true, focusX: nx, focusY: ny },
            });
          } else if (d.mode === 'move') {
            patch(l.id, { x: Math.max(-1, Math.min(2, d.layer.x + dx / width)), y: Math.max(-1, Math.min(2, d.layer.y + dy / height)) });
          } else if (d.mode === 'rotate') {
            patch(l.id, { rotation: rotationFromPointer(d.layer.rotation, d.startAngle, { x: d.cx, y: d.cy }, { x: e.clientX, y: e.clientY }, e.shiftKey) });
          } else {
            const currDist = Math.hypot(e.clientX - d.cx, e.clientY - d.cy);
            const factor = Math.max(.05, Math.min(3 / Math.max(d.layer.w, d.layer.h), currDist / d.startDist));
            patch(l.id, { w: Math.max(.01, d.layer.w * factor), h: Math.max(.01, d.layer.h * factor) });
          }
        }}
        onPointerUp={e => { if (!drag.current) return; e.stopPropagation(); finishDrag(); }}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}>
        {isSelected && <>
          <span className="overlay-label">{l.name}</span>
          <button type="button" className="overlay-rotate" data-rotate="true" aria-label={t('layers.rotateHandle')} title={t('layers.rotateHandle')}
            onKeyDown={e => {
              if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
              e.preventDefault(); e.stopPropagation();
              const angle = l.rotation + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 15 : 1);
              keyMovedRef.current = true;
              patch(l.id, { rotation: ((angle + 180) % 360 + 360) % 360 - 180 });
            }}
            onKeyUp={e => { if (['ArrowLeft', 'ArrowRight'].includes(e.key)) flushKeyMove(); }}
            onBlur={flushKeyMove}><RotateCw size={14} /></button>
          <span className="overlay-resize" data-resize="true" title={t('layers.resize')} />
          {focusSpec && focus?.visible && (
            <button
              type="button"
              className="overlay-focus-handle"
              data-focus="true"
              style={{ left: `${focus.x * 100}%`, top: `${focus.y * 100}%` }}
              aria-label={t('layers.frameFocusHandle')}
              title={t('layers.frameFocusHandle')}
              onKeyDown={e => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                e.preventDefault(); e.stopPropagation();
                const step = e.shiftKey ? 0.04 : 0.01;
                const nx = Math.max(focusSpec.minX, Math.min(focusSpec.maxX, focus.x + (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0)));
                const ny = Math.max(focusSpec.minY, Math.min(focusSpec.maxY, focus.y + (e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0)));
                keyMovedRef.current = true;
                patch(l.id, { frameConfig: { ...l.frameConfig, showFocus: true, focusX: nx, focusY: ny } });
              }}
              onKeyUp={e => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) flushKeyMove(); }}
              onBlur={flushKeyMove}
            >
              <Crosshair size={13} aria-hidden="true" />
            </button>
          )}
        </>}
      </div>;
    })}
  </div>;
}
