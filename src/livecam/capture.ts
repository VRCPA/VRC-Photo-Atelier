import { sanitizeParams } from '../constants/defaults';
import type { LiveGuideAspect } from '../settings/settings';
import type { CropSettings, DevelopParams } from '../types/editor';
import { restrictLiveParams } from './caps';
import { centerCrop } from './guides';

export function createShotSequencer() {
  let latest = 0;
  return {
    begin: () => ++latest,
    isLatest: (sequence: number) => sequence === latest,
  };
}

const CROP_ASPECT: Partial<Record<LiveGuideAspect, CropSettings['aspectRatio']>> = { '1:1': '1:1', '4:5': '4:5', '9:16': '9:16' };

/** 拍后按画幅居中裁切（保留旋转、翻转等其他裁切设置）；原始画幅或尺寸未知时不变 */
export function cropToAspect(params: DevelopParams, width: number, height: number, aspect: LiveGuideAspect): DevelopParams {
  const rect = centerCrop(width, height, aspect);
  if (!rect) return params;
  return { ...params, crop: { ...params.crop, aspectRatio: CROP_ASPECT[aspect] ?? 'free', ...rect } };
}

export function mergeLiveGrade(photoParams: DevelopParams, live: DevelopParams): DevelopParams {
  return sanitizeParams({
    ...restrictLiveParams(live),
    crop: photoParams.crop,
    masks: photoParams.masks,
    overlays: photoParams.overlays,
  });
}
