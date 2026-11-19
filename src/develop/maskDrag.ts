import type { MaskComponent } from '../types/editor';
import type { MaskHandle, Point } from './dragMode';

/** 拖动线性 / 径向蒙版手柄时要写入组件的字段；返回 null 表示这次不更新。 */
export function dragMaskShape(
  mode: MaskHandle,
  s: Point,
  startSrc: Point | null,
  startComp: MaskComponent | undefined,
  active: MaskComponent | null | undefined,
): Partial<MaskComponent> | null {
  switch (mode) {
    case 'linear-p1': return { x1: s.x, y1: s.y };
    case 'linear-p2': return { x2: s.x, y2: s.y };
    case 'linear-move': {
      if (!startSrc || !startComp) return null;
      const c0 = startComp;
      const dx = s.x - startSrc.x;
      const dy = s.y - startSrc.y;
      return { x1: c0.x1 + dx, y1: c0.y1 + dy, x2: c0.x2 + dx, y2: c0.y2 + dy };
    }
    case 'radial-center': return { cx: s.x, cy: s.y };
    case 'radial-rx': return active ? { rx: Math.max(0.01, Math.abs(s.x - active.cx)) } : null;
    case 'radial-ry': return active ? { ry: Math.max(0.01, Math.abs(s.y - active.cy)) } : null;
    default: return null;
  }
}

/** 给最后一笔追加点；直线只保留起点和当前点。 */
export function extendBrushStroke(c: MaskComponent, s: Point, line: boolean): Partial<MaskComponent> | null {
  const last = c.strokes[c.strokes.length - 1];
  if (!last?.points.length) return null;
  const lp = last.points[last.points.length - 1];
  const distance = Math.hypot(lp.x - s.x, lp.y - s.y);
  if (line ? distance === 0 : distance < last.radius * 0.08) return null;
  const points = line ? [last.points[0], s] : [...last.points, s];
  return { strokes: [...c.strokes.slice(0, -1), { ...last, points }] };
}
