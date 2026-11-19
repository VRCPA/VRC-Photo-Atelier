/** 裁剪框的移动与 8 个缩放手柄（不含旋转） */
export type CropHandle =
  | 'crop-move'
  | 'crop-nw'
  | 'crop-ne'
  | 'crop-sw'
  | 'crop-se'
  | 'crop-n'
  | 'crop-s'
  | 'crop-e'
  | 'crop-w';

/** 线性 / 径向蒙版的形状手柄 */
export type MaskHandle = 'linear-p1' | 'linear-p2' | 'linear-move' | 'radial-center' | 'radial-rx' | 'radial-ry';

/** 画布上的拖拽模式（与 App.tsx 原来的 DragMode 取值完全相同） */
export type DragMode = null | MaskHandle | 'brush' | 'brush-line' | CropHandle | 'crop-rotate';

export interface Point { x: number; y: number }
