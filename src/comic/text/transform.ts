import { rotationFromPointer } from '../../engine/overlayTransform';
import type { ComicTextItem, Vec2 } from '../types';
import { bubbleContentFactor, textItemLocalBounds } from './draw';

export const TEXT_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type TextHandle = typeof TEXT_HANDLES[number];
export const HANDLE_AXES: Record<TextHandle, Vec2> = { nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, e: { x: 1, y: 0 }, se: { x: 1, y: 1 }, s: { x: 0, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 } };

/** Move the body while keeping a bubble's tail anchored, unless Alt is held. */
export function moveTextItem(item: ComicTextItem, delta: Vec2, moveTail = false): ComicTextItem {
  const next = structuredClone(item); next.center.x += delta.x; next.center.y += delta.y;
  if (moveTail && next.kind === 'bubble' && next.tail) { next.tail.tip.x += delta.x; next.tail.tip.y += delta.y; }
  return next;
}

/** Resize from the opposite edge/corner; Shift preserves the original aspect ratio. */
export function resizeTextItem(item: ComicTextItem, handle: TextHandle, delta: Vec2, proportional: boolean): ComicTextItem {
  const next = structuredClone(item), axes = HANDLE_AXES[handle], b = textItemLocalBounds(item);
  const c = Math.cos(item.rotation), s = Math.sin(item.rotation);
  const dx = delta.x * c + delta.y * s, dy = -delta.x * s + delta.y * c;
  const oldW = b.width * (item.kind === 'sfx' ? item.scale.x : 1), oldH = b.height * (item.kind === 'sfx' ? item.scale.y : 1);
  const min = item.kind === 'bubble'
    ? Math.max(48, Math.ceil((item.padding * 2 + Math.max(24, item.style.size)) / bubbleContentFactor(item.shape)))
    : 24;
  let w = Math.max(min, oldW + axes.x * dx), h = Math.max(min, oldH + axes.y * dy);
  if (proportional) {
    const ratio = axes.x === 0 ? h / oldH : axes.y === 0 ? w / oldW : Math.abs(w / oldW - 1) >= Math.abs(h / oldH - 1) ? w / oldW : h / oldH;
    w = oldW * ratio; h = oldH * ratio;
    if (item.kind === 'bubble' && w > 0 && h > 0) {
      const lift = Math.max(min / w, min / h, 1);
      w *= lift; h *= lift;
    }
  }
  if (next.kind === 'bubble') next.size = { w, h };
  else next.scale = { x: w / b.width, y: h / b.height };
  const anchor = (value: ComicTextItem) => {
    const bounds = textItemLocalBounds(value);
    let x = -axes.x * bounds.width / 2, y = -axes.y * bounds.height / 2;
    if (value.kind === 'sfx') { x = (x + Math.tan(value.skewX) * y) * value.scale.x; y *= value.scale.y; }
    return { x: x * c - y * s, y: x * s + y * c };
  };
  const before = anchor(item), after = anchor(next);
  next.center = { x: item.center.x + before.x - after.x, y: item.center.y + before.y - after.y };
  return next;
}

/** Reuse the existing overlay rotation/snap helper, converting the comic's radians at its boundary. */
export function rotateTextItem(item: ComicTextItem, start: Vec2, point: Vec2, snap: boolean): ComicTextItem {
  const startAngle = Math.atan2(start.y - item.center.y, start.x - item.center.x);
  return { ...item, rotation: rotationFromPointer(item.rotation * 180 / Math.PI, startAngle, item.center, point, snap) * Math.PI / 180 };
}
