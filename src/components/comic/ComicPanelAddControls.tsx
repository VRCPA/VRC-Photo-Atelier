import { Button } from '@heroui/react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus } from 'lucide-react';
import { PANEL_SIDES } from '../../comic/panelAdd';
import type { PanelSide, Vec2 } from '../../comic/types';
import { useT } from '../../i18n';
import { Tip } from '../ui';

const SIDE_ICONS = { top: ArrowUp, right: ArrowRight, bottom: ArrowDown, left: ArrowLeft };

/** Cardinal ray intersections keep controls inside skewed convex panels. */
function sideAnchor(poly: readonly Vec2[], side: PanelSide, inset: number): Vec2 {
  const center = poly.reduce((sum, p) => ({ x: sum.x + p.x / poly.length, y: sum.y + p.y / poly.length }), { x: 0, y: 0 });
  const direction = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }[side];
  let distance = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], edge = { x: b.x - a.x, y: b.y - a.y };
    const normal = { x: edge.y, y: -edge.x }, denominator = direction.x * normal.x + direction.y * normal.y;
    if (denominator <= 1e-8) continue;
    distance = Math.min(distance, ((a.x - center.x) * normal.x + (a.y - center.y) * normal.y) / denominator);
  }
  const t = Number.isFinite(distance) ? Math.max(0, distance - inset) : 0;
  return { x: center.x + direction.x * t, y: center.y + direction.y * t };
}

export function ComicPanelAddControls({ allowed, onAdd, polygon, scale = 1, origin = { x: 0, y: 0 } }: {
  allowed: Record<PanelSide, boolean>; onAdd: (side: PanelSide) => void; polygon?: readonly Vec2[]; scale?: number; origin?: Vec2;
}) {
  const t = useT();
  return <div className={polygon ? 'comic-panel-add-overlay' : 'comic-panel-directions'} role="group" aria-label={t('comic.addPanel')}>
    {PANEL_SIDES.map(side => {
      const Icon = SIDE_ICONS[side], p = polygon ? sideAnchor(polygon, side, 20 / scale) : null;
      const label = t(`comic.addPanel.${side}`), tip = allowed[side] ? label : t('comic.addPanel.unavailable');
      return <Tip key={side} tip={tip}><Button isIconOnly={!!polygon} size="sm" variant="secondary" className={polygon ? 'comic-panel-add-button' : 'comic-panel-direction'}
        aria-label={label} isDisabled={!allowed[side]} data-add-side={side} style={p ? { left: origin.x + p.x * scale - 14, top: origin.y + p.y * scale - 14 } : undefined}
        onPress={() => onAdd(side)}>{polygon ? <Plus size={15} /> : <><Icon size={14} /><span>{t(`comic.side.${side}`)}</span></>}</Button></Tip>;
    })}
  </div>;
}
