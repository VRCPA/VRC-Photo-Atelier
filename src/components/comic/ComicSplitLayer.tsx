import { Button } from '@heroui/react';
import { GripHorizontal, GripVertical } from 'lucide-react';
import type { SplitHandle, SplitPath } from '../../comic/geometry';
import { splitKey, type SplitDragPart } from '../../comic/layoutEdit';
import type { Vec2 } from '../../comic/types';
import { useT } from '../../i18n';
import { Tip } from '../ui';

export function ComicSplitLayer({ handles, selectedPath, polygons, origin, scale, onSelect, onNudge }: {
  handles: SplitHandle[]; selectedPath: SplitPath | null; polygons: ReadonlyMap<string, Vec2[]>; origin: Vec2; scale: number;
  onSelect: (path: SplitPath) => void; onNudge: (handle: SplitHandle, part: SplitDragPart, delta: Vec2) => void;
}) {
  const t = useT(), selected = selectedPath === null ? null : handles.find(handle => splitKey(handle.path) === splitKey(selectedPath));
  const screen = (p: Vec2) => ({ x: origin.x + p.x * scale, y: origin.y + p.y * scale });
  const keyboard = (event: React.KeyboardEvent, handle: SplitHandle, part: SplitDragPart) => {
    if (!event.key.startsWith('Arrow') || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    onNudge(handle, part, { x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0, y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0 });
  };
  return <div className="comic-split-layer">
    <svg className="comic-split-guides" aria-hidden>
      {selected?.panelIds.map(id => <polygon key={id} className="comic-split-affected" points={polygons.get(id)?.map(p => { const s = screen(p); return `${s.x},${s.y}`; }).join(' ')} />)}
      {handles.map(handle => {
        const a = screen(handle.start), b = screen(handle.end), chosen = selected && splitKey(selected.path) === splitKey(handle.path);
        return <g key={splitKey(handle.path)} className={chosen ? 'is-selected' : undefined}>
          <line className="comic-split-hit" data-split-path={splitKey(handle.path)} data-split-part="line" data-direction={handle.dir} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
          <line className="comic-split-guide" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
        </g>;
      })}
    </svg>
    {handles.map((handle, index) => {
      const center = screen({ x: (handle.start.x + handle.end.x) / 2, y: (handle.start.y + handle.end.y) / 2 });
      const chosen = selected && splitKey(selected.path) === splitKey(handle.path);
      return <Tip key={splitKey(handle.path)} tip={t('comic.layout.divider', { n: index + 1 })}>
        <Button isIconOnly size="sm" variant="ghost" className={`comic-split-grip${chosen ? ' is-selected' : ''}`} aria-label={t('comic.layout.divider', { n: index + 1 })} aria-pressed={!!chosen}
          data-split-path={splitKey(handle.path)} data-split-part="line" data-direction={handle.dir}
          style={{ left: center.x - 14, top: center.y - 14 }} onPress={() => onSelect(handle.path)} onKeyDown={event => keyboard(event, handle, 'line')}>
          {handle.dir === 'h' ? <GripHorizontal size={16} /> : <GripVertical size={16} />}
        </Button>
      </Tip>;
    })}
    {selected && (['start', 'end'] as const).map(part => {
      const p = screen(selected[part]);
      return <Tip key={part} tip={t(part === 'start' ? 'comic.layout.startHandle' : 'comic.layout.endHandle')}>
        <Button isIconOnly size="sm" variant="ghost" className="comic-split-endpoint" aria-label={t(part === 'start' ? 'comic.layout.startHandle' : 'comic.layout.endHandle')}
          data-split-path={splitKey(selected.path)} data-split-part={part} data-direction={selected.dir}
          style={{ left: p.x - 14, top: p.y - 14 }} onKeyDown={event => keyboard(event, selected, part)} />
      </Tip>;
    })}
    {selected && <span className="comic-split-ratio" aria-hidden style={{ left: screen({ x: (selected.start.x + selected.end.x) / 2, y: (selected.start.y + selected.end.y) / 2 }).x + 20,
      top: screen({ x: (selected.start.x + selected.end.x) / 2, y: (selected.start.y + selected.end.y) / 2 }).y + 18 }}>{Math.round(selected.ratio * 100)} / {Math.round((1 - selected.ratio) * 100)}</span>}
    <div className="comic-layout-hint">{t(handles.length ? 'comic.layout.canvasHint' : 'comic.addPanel.singleHint')}</div>
  </div>;
}
