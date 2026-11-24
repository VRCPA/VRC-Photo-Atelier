import { sanitizeParams } from '../constants/defaults';
import type { DevelopParams } from '../types/editor';
import { restrictLiveParams } from './caps';

export function createShotSequencer() {
  let latest = 0;
  return {
    begin: () => ++latest,
    isLatest: (sequence: number) => sequence === latest,
  };
}

export function mergeLiveGrade(photoParams: DevelopParams, live: DevelopParams): DevelopParams {
  return sanitizeParams({
    ...restrictLiveParams(live),
    crop: photoParams.crop,
    masks: photoParams.masks,
    overlays: photoParams.overlays,
  });
}
