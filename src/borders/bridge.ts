/**
 * 纪念边框入口桥接（模式同 src/guide/bridge.ts）。
 * 仅管理「切到 border 页签 + 待打开的照片 id」；模块切换由调用方（如 81）通过引导桥完成。
 */
let opener: ((photoId: string) => void) | null = null;
let pendingPhotoId: string | null = null;
let pendingListener: (() => void) | null = null;

export function registerBorderOpener(fn: (photoId: string) => void): () => void {
  opener = fn;
  return () => { if (opener === fn) opener = null; };
}

export function openBorderEditor(photoId: string): void {
  pendingPhotoId = photoId;
  opener?.(photoId);
  pendingListener?.();
}

export function takePendingBorderPhoto(): string | null {
  const id = pendingPhotoId;
  pendingPhotoId = null;
  return id;
}

/** 面板已激活时收到新的 openBorderEditor 调用也能立即消费待处理照片。 */
export function subscribeBorderPendingPhoto(fn: () => void): () => void {
  pendingListener = fn;
  return () => { if (pendingListener === fn) pendingListener = null; };
}
