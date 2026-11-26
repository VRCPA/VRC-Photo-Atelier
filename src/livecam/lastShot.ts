/**
 * 上一张推流照片的尺寸（仅「拍后进入修图」追踪到的照片）。
 * 用于对比 VL2 内部分辨率：照片尺寸由 VRChat 相机决定，画面细节受 VL2 内部分辨率限制。
 */
import { useSyncExternalStore } from 'react';

export interface LastShotSize { width: number; height: number; at: number }

let last: LastShotSize | null = null;
const listeners = new Set<() => void>();

export function setLastShotSize(size: { width: number; height: number } | null | undefined): void {
  if (!size || !(size.width > 0) || !(size.height > 0)) return;
  last = { width: size.width, height: size.height, at: Date.now() };
  for (const l of listeners) l();
}

export function getLastShotSize(): LastShotSize | null {
  return last;
}

export function useLastShotSize(): LastShotSize | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => last, () => last);
}

/** VL2 Resolution 参数 → 内部渲染的长边像素 */
export const VL2_RESOLUTION_LONG = [1920, 2560, 3840, 7680] as const;
export const VL2_RESOLUTION_LABEL = ['FHD', 'QHD', '4K', '8K'] as const;

export type ResolutionMatch = 'match' | 'photoLarger' | 'photoSmaller';

/** 比较照片长边与 VL2 内部长边（允许 2% 误差） */
export function compareShotToVl2(shot: { width: number; height: number }, vl2Resolution: number): ResolutionMatch | null {
  const vl2 = VL2_RESOLUTION_LONG[vl2Resolution];
  if (!vl2) return null;
  const photo = Math.max(shot.width, shot.height);
  if (Math.abs(photo - vl2) <= vl2 * 0.02) return 'match';
  return photo > vl2 ? 'photoLarger' : 'photoSmaller';
}
