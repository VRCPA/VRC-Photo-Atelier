/**
 * Original VRCPA procedural frame artwork entry point.
 * Re-exports the modular frame registry, configuration helpers, and Canvas 2D renderer.
 */
export {
  DEFAULT_FRAME_STYLE,
  FRAME_CATEGORIES,
  FRAME_DEFINITIONS,
  FRAME_PALETTES,
  FRAME_STYLES,
  drawFrame,
  getFrameDefinition,
  getFramesByCategory,
  type FrameCategoryMeta,
  type FrameDefinition,
  type FramePreviewTone,
} from './frames/registry';

export {
  FRAME_META_ORDER,
  buildPhotoMetaFields,
  extractPhotoMeta,
  frameConfigCacheKey,
  listAvailablePhotoMeta,
  readFrameFieldInput,
  resolveFocusPosition,
  resolveFrameField,
  resolveFrameParam,
  resolveFrameToggle,
  resolveGlassOpacity,
  sanitizeFrameConfig,
  type FrameFieldSchema,
  type FrameFocusSchema,
  type FrameGlassSchema,
  type FrameParamSchema,
  type FrameToggleSchema,
  type PhotoMetaValues,
  type ResolvedFocusState,
  type ResolvedFrameField,
} from './frames/config';
