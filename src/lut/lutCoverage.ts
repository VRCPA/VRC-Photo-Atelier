import { createDefaultParams } from '../constants/defaults';
import type { DictKey } from '../i18n';
import type { DevelopParams } from '../types/editor';

export function getLutExclusions(params: DevelopParams): DictKey[] {
  const defaults = createDefaultParams();
  const changed = (...keys: Array<keyof DevelopParams>) => keys.some(key => params[key] !== defaults[key]);
  const exclusions: DictKey[] = [];
  if (changed('dehaze')) exclusions.push('lutExport.ex.dehaze');
  if (changed('clarity', 'texture')) exclusions.push('lutExport.ex.clarity');
  if (changed('sharpenAmount', 'sharpenRadius', 'sharpenDetail', 'sharpenMasking', 'noiseLuminance', 'noiseLumDetail', 'noiseColor')) {
    exclusions.push('lutExport.ex.detail');
  }
  if (changed('skinSmooth', 'skinUnify', 'skinWhiten', 'skinRuddy', 'faceSlim', 'eyeBrighten', 'teethWhiten')) {
    exclusions.push('lutExport.ex.portrait');
  }
  if (changed('glowSoft', 'glowBloom', 'glowSize', 'bgBlur')) exclusions.push('lutExport.ex.glow');
  if (changed('flareAmount', 'flareDust', 'leakAmount', 'raysAmount', 'starAmount', 'streakAmount', 'bokehHighlights', 'rimAmount')) {
    exclusions.push('lutExport.ex.light');
  }
  if (changed('antialias', 'deband')) exclusions.push('lutExport.ex.quality');
  if (params.masks.some(mask => mask.enabled)) exclusions.push('lutExport.ex.masks');
  if (changed('lensDistortion', 'lensVignette', 'chromaticAberration', 'vignetteAmount', 'vignetteMidpoint', 'vignetteRoundness',
    'vignetteFeather', 'vignetteHighlights', 'grainAmount', 'grainSize', 'grainRoughness')) {
    exclusions.push('lutExport.ex.optics');
  }
  return exclusions;
}

export function hasApproximation(params: DevelopParams): boolean {
  return params.highlights !== 0 || params.shadows !== 0;
}
