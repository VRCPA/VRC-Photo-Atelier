import type { CropSettings } from '../types/editor';
import type { CropHandle } from './dragMode';

/** 拖拽点相对画面中心的角度（弧度）；cssW / cssH 为画布显示尺寸 */
export function dragAngle(u: number, v: number, cssW: number, cssH: number): number {
  return Math.atan2((v - 0.5) * cssH, (u - 0.5) * cssW);
}

/** 旋转拖拽后的拉直角度（度），范围 [-45, 45]，保留一位小数。 */
export function straightenFromDrag(startStraighten: number, startAngle: number, angle: number): number {
  let d = ((angle - startAngle) * 180) / Math.PI;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  const next = Math.max(-45, Math.min(45, Math.round((startStraighten - d) * 10) / 10));
  return next;
}

/** 移动 / 缩放裁剪框。du / dv 已乘过 cropK；锁定比例时超出 [0,1] 返回 null。 */
export function dragCropRect(mode: CropHandle, c0: CropSettings, du: number, dv: number): Pick<CropSettings, 'x' | 'y' | 'w' | 'h'> | null {
  // 裁剪参数在“拉直放大后的定向 UV”空间；裁剪视图未放大，故屏幕位移 × k
  let { x, y, w, h } = c0;
  const lockAspect = c0.aspectRatio !== 'free' && !(c0.aspectRatio === 'x' && c0.xSplit?.ratio === 'auto');
  const ar = (c0.w / c0.h) || 1;
  const minS = 0.05;
  if (mode === 'crop-move') {
    x = Math.max(0, Math.min(1 - w, x + du));
    y = Math.max(0, Math.min(1 - h, y + dv));
  } else {
    let l = x,
      t = y,
      r = x + w,
      b = y + h;
    if (mode.includes('w')) l = Math.max(0, Math.min(r - minS, l + du));
    if (mode.includes('e')) r = Math.min(1, Math.max(l + minS, r + du));
    if (mode === 'crop-n' || mode === 'crop-nw' || mode === 'crop-ne') t = Math.max(0, Math.min(b - minS, t + dv));
    if (mode === 'crop-s' || mode === 'crop-sw' || mode === 'crop-se') b = Math.min(1, Math.max(t + minS, b + dv));
    if (lockAspect) {
      if (mode === 'crop-n' || mode === 'crop-s') {
        const nw = (b - t) * ar;
        const cxm = (l + r) / 2;
        l = cxm - nw / 2;
        r = cxm + nw / 2;
      } else {
        const nh = (r - l) / ar;
        if (mode.includes('n')) t = b - nh;
        else if (mode.includes('s') || mode === 'crop-e' || mode === 'crop-w') {
          if (mode === 'crop-e' || mode === 'crop-w') {
            const cym = (t + b) / 2;
            t = cym - nh / 2;
            b = cym + nh / 2;
          } else b = t + nh;
        }
      }
      if (l < 0 || t < 0 || r > 1 || b > 1) return null;
    }
    x = l;
    y = t;
    w = r - l;
    h = b - t;
  }
  return { x, y, w, h };
}
