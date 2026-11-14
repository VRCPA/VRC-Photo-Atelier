/** Pointer positions are viewport coordinates, so zoom and pan cancel around the measured center. */
export function rotationFromPointer(startRotation: number, startAngle: number, center: { x: number; y: number }, pointer: { x: number; y: number }, snap: boolean): number {
  const delta = Math.atan2(pointer.y - center.y, pointer.x - center.x) - startAngle;
  let angle = startRotation + delta * 180 / Math.PI;
  if (snap) angle = Math.round(angle / 15) * 15;
  return ((angle + 180) % 360 + 360) % 360 - 180;
}
