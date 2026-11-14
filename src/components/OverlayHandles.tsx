import { rotationFromPointer } from '../engine/overlayTransform';
import { RotateCw } from 'lucide-react';
import React, { useRef } from 'react';
import type { OverlayLayer } from '../types/editor';
import { useT } from '../i18n';

export function OverlayHandles({ layers, selectedId, onSelect, width, height, zoom, panning, onChange, onCommit }: {
  layers: OverlayLayer[]; selectedId: string | null; onSelect: (id: string) => void;
  width: number; height: number; zoom: number; panning: boolean; onChange: (layers: OverlayLayer[]) => void; onCommit: () => void;
}) {
  const t = useT();
  const drag = useRef<{ id: string; x: number; y: number; layer: OverlayLayer; mode: 'move' | 'size' | 'rotate'; cx: number; cy: number; startAngle: number; changed: boolean } | null>(null);
  const patch = (id: string, data: Partial<OverlayLayer>) => onChange(layers.map(l => l.id === id ? { ...l, ...data } : l));
  return <div className="overlay-handles" style={{ '--handle-scale': 1 / zoom } as React.CSSProperties}>
    {layers.filter(l => l.visible && !l.locked).map(l => <div key={l.id}
      className={`overlay-handle-box ${selectedId === l.id ? 'is-selected' : ''}`}
      style={{ pointerEvents: panning ? 'none' : 'auto', left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%`, transform: `translate(-50%, -50%) rotate(${l.rotation}deg)` }}
      role="button" tabIndex={0} aria-label={l.name}
      onKeyDown={e => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        const step = e.shiftKey ? 10 : 1;
        patch(l.id, { x: l.x + (e.key === 'ArrowRight' ? step / width : e.key === 'ArrowLeft' ? -step / width : 0),
          y: l.y + (e.key === 'ArrowDown' ? step / height : e.key === 'ArrowUp' ? -step / height : 0) }); onCommit();
      }}
      onPointerDown={e => {
        if (e.button !== 0 || e.altKey) return;
        e.stopPropagation(); onSelect(l.id); e.currentTarget.setPointerCapture(e.pointerId);
        const box = e.currentTarget.getBoundingClientRect();
        const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
        drag.current = { cx, cy, startAngle: Math.atan2(e.clientY - cy, e.clientX - cx), id: l.id, x: e.clientX, y: e.clientY, layer: l,
          mode: (e.target as Element).closest('[data-rotate]') ? 'rotate' : (e.target as Element).closest('[data-resize]') ? 'size' : 'move', changed: false };
      }}
      onPointerMove={e => {
        const d = drag.current; if (!d || d.id !== l.id) return;
        e.stopPropagation();
        const dx = (e.clientX - d.x) / zoom, dy = (e.clientY - d.y) / zoom;
        d.changed = d.changed || Math.abs(dx) + Math.abs(dy) > 0;
        if (d.mode === 'move') patch(l.id, { x: Math.max(-1, Math.min(2, d.layer.x + dx / width)), y: Math.max(-1, Math.min(2, d.layer.y + dy / height)) });
        else if (d.mode === 'rotate') {
          patch(l.id, { rotation: rotationFromPointer(d.layer.rotation, d.startAngle, { x: d.cx, y: d.cy }, { x: e.clientX, y: e.clientY }, e.shiftKey) });
        } else {
          const a = d.layer.rotation * Math.PI / 180;
          const factor = Math.max(.05, Math.min(3 / Math.max(d.layer.w, d.layer.h), 1 + (Math.cos(a) * dx + Math.sin(a) * dy) * 2 / (width * d.layer.w)));
          patch(l.id, { w: Math.max(.01, d.layer.w * factor), h: Math.max(.01, d.layer.h * factor) });
        }
      }}
      onPointerUp={e => { if (!drag.current) return; e.stopPropagation(); const changed = drag.current.changed; drag.current = null; if (changed) onCommit(); }}
      onPointerCancel={() => { if (drag.current?.changed) onCommit(); drag.current = null; }}>
      {selectedId === l.id && <><span className="overlay-label">{l.name}</span><button type="button" className="overlay-rotate" data-rotate="true" aria-label={t('layers.rotateHandle')} title={t('layers.rotateHandle')}
        onKeyDown={e => {
          if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          const angle = l.rotation + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 15 : 1);
          patch(l.id, { rotation: ((angle + 180) % 360 + 360) % 360 - 180 }); onCommit();
        }}><RotateCw size={14} /></button><span className="overlay-resize" data-resize="true" title={t('layers.resize')} /></>}
    </div>)}
  </div>;
}
