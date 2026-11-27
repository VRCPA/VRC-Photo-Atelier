import { cloneParams, createDefaultParams, sanitizeParams } from '../constants/defaults';
import type { DevelopParams, PresetItem } from '../types/editor';

/** 应用预设时保留当前的 crop / masks / overlays / presetIntensity。 */
export function mergePresetParams(current: DevelopParams, preset: PresetItem): DevelopParams {
  const merged = sanitizeParams({
    ...createDefaultParams(),
    ...cloneParams(preset.params),
    crop: cloneParams(current.crop),
    masks: current.masks,
    overlays: current.overlays,
    activePresetId: preset.id,
    presetIntensity: current.presetIntensity,
  });
  merged.masks = current.masks;
  return merged;
}
