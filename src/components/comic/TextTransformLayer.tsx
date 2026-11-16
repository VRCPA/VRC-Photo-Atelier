import { useRef } from 'react';
import { Button } from '@heroui/react';
import { RotateCw } from 'lucide-react';
import { useT } from '../../i18n';
import type { ComicTextItem, Vec2 } from '../../comic/types';
import { textItemLocalBounds } from '../../comic/text/draw';
import { HANDLE_AXES, TEXT_HANDLES, moveTextItem, resizeTextItem, rotateTextItem, type TextHandle } from '../../comic/text/transform';
import { Tip } from '../ui';

export interface TextTransformLayerProps {
  item: ComicTextItem;
  scale: number;
  origin: Vec2;
  screenToPage: (point: Vec2) => Vec2;
  onChange: (item: ComicTextItem) => void;
  onCommit: (item: ComicTextItem) => void;
  onEdit: () => void;
}

/** Eight fixed-screen handles, rotation and page-space tail editing. Pointer drags commit once. */
export function TextTransformLayer({ item, scale, origin, screenToPage, onChange, onCommit, onEdit }: TextTransformLayerProps) {
  const t = useT(), drag = useRef<{ item: ComicTextItem; start: Vec2; mode: TextHandle | 'move' | 'rotate' | 'tail'; next: ComicTextItem; changed: boolean } | null>(null);
  const box = textItemLocalBounds(item), c = Math.cos(item.rotation), s = Math.sin(item.rotation);
  const toScreen = (x: number, y: number): Vec2 => {
    if (item.kind === 'sfx') { x = (x + Math.tan(item.skewX) * y) * item.scale.x; y *= item.scale.y; }
    return { x: origin.x + (item.center.x + x * c - y * s) * scale, y: origin.y + (item.center.y + x * s + y * c) * scale };
  };
  const points = TEXT_HANDLES.map(handle => { const a = HANDLE_AXES[handle]; return toScreen(box.x + box.width * (a.x + 1) / 2, box.y + box.height * (a.y + 1) / 2); });
  const rotate = { x: points[1].x + s * 30, y: points[1].y - c * 30 };
  const start = (event: React.PointerEvent, mode: TextHandle | 'move' | 'rotate' | 'tail') => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { item: structuredClone(item), start: screenToPage({ x: event.clientX, y: event.clientY }), mode, next: item, changed: false };
  };
  const move = (event: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    event.stopPropagation(); const p = screenToPage({ x: event.clientX, y: event.clientY }), delta = { x: p.x - d.start.x, y: p.y - d.start.y };
    if (Math.abs(delta.x) + Math.abs(delta.y) < .01) return;
    d.changed = true;
    if (d.mode === 'move') d.next = moveTextItem(d.item, delta, event.altKey);
    else if (d.mode === 'rotate') d.next = rotateTextItem(d.item, d.start, p, event.shiftKey);
    else if (d.mode === 'tail') d.next = d.item.kind === 'bubble' && d.item.tail ? { ...d.item, tail: { ...d.item.tail, tip: p } } : d.item;
    else d.next = resizeTextItem(d.item, d.mode, delta, event.shiftKey);
    onChange(d.next);
  };
  const end = (cancel = false) => { const d = drag.current; drag.current = null; if (!d) return; if (cancel) onChange(d.item); else if (d.changed) onCommit(d.next); };
  const events = { onPointerMove: move, onPointerUp: () => end(), onPointerCancel: () => end(true), onLostPointerCapture: () => end() };
  return <div className="comic-text-transform">
    <svg className="comic-text-outline" aria-hidden>
      <polygon points={[points[0], points[2], points[4], points[6]].map(p => `${p.x},${p.y}`).join(' ')} onPointerDown={e => start(e, 'move')} onDoubleClick={onEdit} {...events} />
      <line x1={points[1].x} y1={points[1].y} x2={rotate.x} y2={rotate.y} />
    </svg>
    {TEXT_HANDLES.map((handle, i) => <Tip key={handle} tip={t('comic.resizeHandle', { handle })}><Button isIconOnly variant="ghost" className="comic-text-handle" aria-label={t('comic.resizeHandle', { handle })}
      style={{ left: points[i].x - 14, top: points[i].y - 14 }} onPointerDown={e => start(e, handle)} {...events}
      onKeyDown={e => { if (e.key.startsWith('Arrow')) { e.preventDefault(); e.stopPropagation(); const step = e.shiftKey ? 10 : 1;
        const next = resizeTextItem(item, handle, { x: e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0, y: e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0 }, e.shiftKey); onChange(next); onCommit(next); } }} /></Tip>)}
    <Tip tip={t('comic.rotateHandle')}><Button isIconOnly variant="ghost" className="comic-text-handle comic-rotate-handle" aria-label={t('comic.rotateHandle')} style={{ left: rotate.x - 14, top: rotate.y - 14 }}
      onPointerDown={e => start(e, 'rotate')} {...events} onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); const next = { ...item, rotation: item.rotation + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 15 : 1) * Math.PI / 180 }; onChange(next); onCommit(next); } }}><RotateCw size={14} /></Button></Tip>
    {item.kind === 'bubble' && item.tail && <Tip tip={t('comic.tailHandle')}><Button isIconOnly variant="ghost" className="comic-text-handle comic-tail-handle" aria-label={t('comic.tailHandle')}
      style={{ left: origin.x + item.tail.tip.x * scale - 14, top: origin.y + item.tail.tip.y * scale - 14 }} onPointerDown={e => start(e, 'tail')} {...events}
      onKeyDown={e => { if (e.key.startsWith('Arrow') && item.tail) { e.preventDefault(); e.stopPropagation(); const step = e.shiftKey ? 10 : 1, tip = item.tail.tip;
        const next = { ...item, tail: { ...item.tail, tip: { x: tip.x + (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0), y: tip.y + (e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0) } } }; onChange(next); onCommit(next); } }} /></Tip>}
  </div>;
}
