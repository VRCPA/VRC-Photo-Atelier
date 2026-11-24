import { cloneParams, createDefaultParams, sanitizeParams } from '../constants/defaults';
import type { DevelopParams, PresetItem } from '../types/editor';

/** 把预设套到当前参数上：保留当前的 crop / masks / overlays / presetIntensity。与 App.tsx 原逻辑逐字节等价。 */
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
