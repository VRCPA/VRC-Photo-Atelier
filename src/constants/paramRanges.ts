/** Shared numeric limits. Import sanitization clamps without rounding; MCP keeps its own strict validation and steps. */
export type NumberRange = readonly [number, number];
export type NumericRanges = Readonly<Record<string, NumberRange>>;

export const GLOBAL_RANGES: NumericRanges = {
  temp: [-100, 100],
  tint: [-100, 100],
  exposure: [-5, 5],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  whites: [-100, 100],
  blacks: [-100, 100],
  texture: [-100, 100],
  clarity: [-100, 100],
  dehaze: [-100, 100],
  vibrance: [-100, 100],
  saturation: [-100, 100],
  skinSmooth: [0, 100],
  skinUnify: [0, 100],
  skinWhiten: [0, 100],
  skinRuddy: [-50, 50],
  faceSlim: [0, 100],
  eyeBrighten: [0, 100],
  teethWhiten: [0, 100],
  sharpenAmount: [0, 150],
  sharpenRadius: [0.5, 3],
  sharpenDetail: [0, 100],
  sharpenMasking: [0, 100],
  noiseLuminance: [0, 100],
  noiseLumDetail: [0, 100],
  noiseColor: [0, 100],
  vignetteAmount: [-100, 100],
  vignetteMidpoint: [0, 100],
  vignetteRoundness: [-100, 100],
  vignetteFeather: [0, 100],
  vignetteHighlights: [0, 100],
  grainAmount: [0, 100],
  grainSize: [0, 100],
  grainRoughness: [0, 100],
  lensDistortion: [-100, 100],
  lensVignette: [-100, 100],
  chromaticAberration: [-100, 100],
  bgBlur: [0, 100],
  glowSoft: [0, 100],
  glowBloom: [0, 100],
  glowSize: [0, 100],
  lightX: [-0.5, 1.5],
  lightY: [-0.5, 1.5],
  flareAmount: [0, 100],
  flareRainbow: [0, 100],
  flareGhosts: [0, 100],
  flareSize: [0, 100],
  flareDust: [0, 100],
  leakAmount: [0, 100],
  leakHue: [0, 360],
  raysAmount: [0, 100],
  raysLength: [0, 100],
  raysThreshold: [0, 100],
  starAmount: [0, 100],
  starLength: [0, 100],
  starAngle: [0, 180],
  starRainbow: [0, 100],
  streakAmount: [0, 100],
  streakLength: [0, 100],
  streakHue: [0, 360],
  glintThreshold: [0, 100],
  bokehHighlights: [0, 100],
  rimAmount: [0, 100],
  rimAngle: [0, 360],
  rimWidth: [0, 100],
  rimFeather: [0, 100],
  rimHue: [0, 360],
  rimSat: [0, 100],
  antialias: [0, 100],
  deband: [0, 100],
  presetIntensity: [0, 150],
};

export const LOCAL_RANGES: NumericRanges = {
  blur: [0, 100],
  blurFeather: [0, 100],
  exposure: [-4, 4],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  whites: [-100, 100],
  blacks: [-100, 100],
  temp: [-100, 100],
  tint: [-100, 100],
  hue: [-100, 100],
  saturation: [-100, 100],
  vibrance: [-100, 100],
  texture: [-100, 100],
  clarity: [-100, 100],
  dehaze: [-100, 100],
  sharpness: [-100, 100],
  noise: [-100, 100],
  noiseColor: [0, 100],
  skinSmooth: [0, 100],
  skinUnify: [0, 100],
  skinWhiten: [0, 100],
  skinRuddy: [-50, 50],
  glowSoft: [0, 100],
  glowBloom: [0, 100],
  grain: [0, 100],
  rimAmount: [0, 100],
  rimAngle: [0, 360],
  rimWidth: [0, 100],
  rimFeather: [0, 100],
  rimHue: [0, 360],
  rimSat: [0, 100],
  colorHue: [0, 360],
  colorSat: [0, 100],
};

export const HSL_RANGES: NumericRanges = {
  hue: [-100, 100],
  sat: [-100, 100],
  lum: [-100, 100],
};

export const CG_WHEELS = ['shadows', 'midtones', 'highlights', 'global'] as const;
export const COLOR_WHEEL_RANGES: NumericRanges = {
  hue: [0, 360],
  sat: [0, 100],
  lum: [-100, 100],
};
export const COLOR_GRADING_RANGES: NumericRanges = {
  blending: [0, 100],
  balance: [-100, 100],
};

export const CURVE_PARAMS = ['parametricHighlights', 'parametricLights', 'parametricDarks', 'parametricShadows'] as const;
export const CURVE_CHANNELS = ['rgb', 'r', 'g', 'b'] as const;
export const TONE_CURVE_RANGES: NumericRanges = {
  parametricHighlights: [-100, 100],
  parametricLights: [-100, 100],
  parametricDarks: [-100, 100],
  parametricShadows: [-100, 100],
  splitShadows: [0, 1],
  splitMidtones: [0, 1],
  splitHighlights: [0, 1],
};
export const CURVE_POINT_RANGES: NumericRanges = { x: [0, 1], y: [0, 1] };
export const CURVE_POINT_COUNT: NumberRange = [2, 16];

export const CROP_RANGES: NumericRanges = {
  rotate90: [0, 270],
  straighten: [-45, 45],
  x: [0, 1],
  y: [0, 1],
  w: [0, 1],
  h: [0, 1],
};
export const CROP_ROTATIONS = [0, 90, 180, 270] as const;
export const CROP_ASPECT_RATIOS = ['original', 'free', '1:1', '4:3', '3:2', '16:9', '4:5', '9:16', 'x'] as const;
export const X_SPLIT_COUNT_RANGE: NumberRange = [2, 20];
