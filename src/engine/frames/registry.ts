/**
 * Original VRCPA procedural frame artwork registry. Distributed under the repository license.
 * No downloaded assets, logos, game UI copies, or third-party illustrations.
 *
 * Single source of truth for frame metadata, palettes, categories,
 * customizable fields/focus/glass schemas, and renderer dispatch.
 */
import type { FrameCategory, FrameStyle, OverlayLayer } from '../../types/editor';
import type { DictKey } from '../../i18n/en';
import { computeFrameMetrics, type FrameRenderer } from './primitives';
import type { FrameFieldSchema, FrameFocusSchema, FrameGlassSchema } from './config';
import {
  drawCamcorderFrame,
  drawCinemaFrame,
  drawMirrorlessFrame,
  drawRangefinderFrame,
} from './cameraFrames';
import { drawPhoneProFrame, drawPhoneVideoFrame } from './phoneFrames';
import {
  drawFrostedPolaroidFrame,
  drawGlassCardFrame,
  drawSimpleFrame,
} from './glassFrames';
import {
  drawHudFrame,
  drawKawaiiFrame,
  drawNeonFrame,
  drawSakuraFrame,
  drawScrapbookFrame,
  drawStageFrame,
} from './decorativeFrames';

export type FramePreviewTone = 'dark' | 'glass' | 'light';

export interface FrameCategoryMeta {
  readonly id: FrameCategory;
  readonly labelKey: DictKey;
}

export interface FrameDefinition {
  readonly id: FrameStyle;
  readonly category: FrameCategory;
  readonly labelKey: DictKey;
  readonly palette: Readonly<{ stroke: string; fill: string }>;
  readonly previewTone: FramePreviewTone;
  readonly fields?: readonly FrameFieldSchema[];
  readonly focus?: FrameFocusSchema;
  readonly glass?: FrameGlassSchema;
}

export const FRAME_CATEGORIES: readonly FrameCategoryMeta[] = [
  { id: 'camera', labelKey: 'layers.framesCamera' },
  { id: 'glass', labelKey: 'layers.framesGlass' },
  { id: 'portrait', labelKey: 'layers.framesPortraitTab' },
  { id: 'night', labelKey: 'layers.framesNightTab' },
];

export const FRAME_DEFINITIONS: readonly FrameDefinition[] = [
  // Translucent Camera & Smartphone Viewfinder UI
  {
    id: 'mirrorless',
    category: 'camera',
    labelKey: 'layers.frame.mirrorless',
    palette: { stroke: '#f5f8fc', fill: '#ff5247' },
    previewTone: 'dark',
    glass: { defaultOpacity: 28, labelKey: 'layers.frameGlassOpacity' },
    focus: { defaultX: 0.5, defaultY: 0.5, minX: 0.14, maxX: 0.86, minY: 0.2, maxY: 0.8 },
    fields: [
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'M' },
      { id: 'af', labelKey: 'layers.frameField.af', defaultText: 'AF-C' },
      { id: 'format', labelKey: 'layers.frameField.format', defaultText: 'RAW', suggestedMeta: ['camera'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
      { id: 'shutter', labelKey: 'layers.frameField.shutter', defaultText: '1/250', suggestedMeta: ['shutter', 'time'] },
      { id: 'aperture', labelKey: 'layers.frameField.aperture', defaultText: 'F1.8', suggestedMeta: ['aperture', 'date'] },
      { id: 'iso', labelKey: 'layers.frameField.iso', defaultText: 'ISO 200', suggestedMeta: ['iso', 'author'] },
    ],
  },
  {
    id: 'phonePro',
    category: 'camera',
    labelKey: 'layers.frame.phonePro',
    palette: { stroke: '#ffffff', fill: '#ffd60a' },
    previewTone: 'dark',
    glass: { defaultOpacity: 30, labelKey: 'layers.frameGlassOpacity' },
    focus: {
      defaultX: 0.56,
      defaultY: 0.35,
      portraitX: 0.64,
      portraitY: 0.38,
      minX: 0.14,
      maxX: 0.78,
      minY: 0.18,
      maxY: 0.82,
    },
    fields: [
      { id: 'badgeLeft', labelKey: 'layers.frameField.badgeLeft', defaultText: 'RAW', suggestedMeta: ['camera'] },
      { id: 'badgeMid', labelKey: 'layers.frameField.badgeMid', defaultText: 'HDR' },
      { id: 'badgeRight', labelKey: 'layers.frameField.badgeRight', defaultText: '48MP', suggestedMeta: ['lens', 'date'] },
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'PHOTO' },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
    ],
  },
  {
    id: 'phoneVideo',
    category: 'camera',
    labelKey: 'layers.frame.phoneVideo',
    palette: { stroke: '#ffffff', fill: '#ff3b30' },
    previewTone: 'dark',
    glass: { defaultOpacity: 30, labelKey: 'layers.frameGlassOpacity' },
    focus: {
      defaultX: 0.5,
      defaultY: 0.5,
      defaultVisible: false,
      minX: 0.14,
      maxX: 0.78,
      minY: 0.18,
      maxY: 0.82,
    },
    fields: [
      { id: 'timer', labelKey: 'layers.frameField.timer', defaultText: '00:18', suggestedMeta: ['time', 'date'] },
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '4K · 60', suggestedMeta: ['world', 'camera'] },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'EIS', suggestedMeta: ['author'] },
      { id: 'zoom', labelKey: 'layers.frameField.zoom', defaultText: '1.0×', suggestedMeta: ['lens'] },
    ],
  },
  {
    id: 'cinema',
    category: 'camera',
    labelKey: 'layers.frame.cinema',
    palette: { stroke: '#eef4ff', fill: '#ff453a' },
    previewTone: 'dark',
    glass: { defaultOpacity: 36, labelKey: 'layers.frameGlassOpacity' },
    focus: { defaultX: 0.5, defaultY: 0.5, minX: 0.14, maxX: 0.86, minY: 0.2, maxY: 0.8 },
    fields: [
      { id: 'rec', labelKey: 'layers.frameField.rec', defaultText: 'REC' },
      { id: 'timecode', labelKey: 'layers.frameField.timecode', defaultText: '01:08:24:12', suggestedMeta: ['datetime', 'time', 'date'] },
      { id: 'format', labelKey: 'layers.frameField.format', defaultText: '4K · 24FPS · LOG', suggestedMeta: ['world', 'camera'] },
      { id: 'optics', labelKey: 'layers.frameField.optics', defaultText: '180° · T1.4 · EI 800', suggestedMeta: ['lens', 'shutter', 'aperture'] },
      { id: 'wb', labelKey: 'layers.frameField.wb', defaultText: '5600K', suggestedMeta: ['author', 'iso'] },
    ],
  },
  {
    id: 'rangefinder',
    category: 'camera',
    labelKey: 'layers.frame.rangefinder',
    palette: { stroke: '#f7faff', fill: '#7dd3fc' },
    previewTone: 'dark',
    glass: { defaultOpacity: 26, labelKey: 'layers.frameGlassOpacity' },
    focus: { defaultX: 0.5, defaultY: 0.5, minX: 0.18, maxX: 0.82, minY: 0.22, maxY: 0.78 },
    fields: [
      { id: 'lens', labelKey: 'layers.frameField.lens', defaultText: '35mm · F1.4', suggestedMeta: ['world', 'lens', 'camera'] },
      { id: 'meter', labelKey: 'layers.frameField.meter', defaultText: '1/500   ◀ ● ▶   +0.3', suggestedMeta: ['datetime', 'date', 'shutter', 'author'] },
    ],
  },
  {
    id: 'camcorder',
    category: 'camera',
    labelKey: 'layers.frame.camcorder',
    palette: { stroke: '#e8fff4', fill: '#ff5c5c' },
    previewTone: 'dark',
    glass: { defaultOpacity: 28, labelKey: 'layers.frameGlassOpacity' },
    focus: { defaultX: 0.5, defaultY: 0.5, minX: 0.16, maxX: 0.84, minY: 0.22, maxY: 0.78 },
    fields: [
      { id: 'rec', labelKey: 'layers.frameField.rec', defaultText: 'REC' },
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'SP', suggestedMeta: ['world'] },
      { id: 'timecode', labelKey: 'layers.frameField.timecode', defaultText: '00:12:48', suggestedMeta: ['time'] },
      { id: 'date', labelKey: 'layers.frameField.date', defaultText: '2026·11·20', suggestedMeta: ['date', 'datetime'] },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'DV · 16B', suggestedMeta: ['author', 'camera'] },
    ],
  },

  // Translucent Optical Glass & Minimal
  {
    id: 'glassCard',
    category: 'glass',
    labelKey: 'layers.frame.glassCard',
    palette: { stroke: '#ffffff', fill: '#dff1ff' },
    previewTone: 'glass',
    glass: { defaultOpacity: 58, labelKey: 'layers.frameBorderOpacity' },
    fields: [
      { id: 'bottomCenter', labelKey: 'layers.frameField.bottomCenter', defaultText: '35mm · F1.8 · 1/250s', suggestedMeta: ['world', 'lens', 'camera'] },
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: '', defaultEnabled: false, suggestedMeta: ['author', 'world'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: '', defaultEnabled: false, suggestedMeta: ['datetime', 'date', 'time'] },
    ],
  },
  {
    id: 'frostedPolaroid',
    category: 'glass',
    labelKey: 'layers.frame.frostedPolaroid',
    palette: { stroke: '#ffffff', fill: '#f2f6ff' },
    previewTone: 'glass',
    glass: { defaultOpacity: 74, labelKey: 'layers.frameBorderOpacity' },
    fields: [
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: 'NO. 01', suggestedMeta: ['world', 'author', 'camera'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: 'GLASS INSTANT', suggestedMeta: ['datetime', 'date', 'time', 'lens'] },
    ],
  },
  {
    id: 'simple',
    category: 'glass',
    labelKey: 'layers.frame.simple',
    palette: { stroke: '#ffffff', fill: '#ffffff' },
    previewTone: 'glass',
  },

  // Portrait & Journal (classic styles)
  {
    id: 'kawaii',
    category: 'portrait',
    labelKey: 'layers.frame.kawaii',
    palette: { stroke: '#a48cce', fill: '#fff0b8' },
    previewTone: 'light',
  },
  {
    id: 'scrapbook',
    category: 'portrait',
    labelKey: 'layers.frame.scrapbook',
    palette: { stroke: '#829da8', fill: '#fff4dc' },
    previewTone: 'light',
  },
  {
    id: 'sakura',
    category: 'portrait',
    labelKey: 'layers.frame.sakura',
    palette: { stroke: '#cf8da5', fill: '#ffe3ed' },
    previewTone: 'light',
  },

  // Nightlife & Stage (classic styles)
  {
    id: 'neon',
    category: 'night',
    labelKey: 'layers.frame.neon',
    palette: { stroke: '#64e4ef', fill: '#ec8adf' },
    previewTone: 'dark',
  },
  {
    id: 'hud',
    category: 'night',
    labelKey: 'layers.frame.hud',
    palette: { stroke: '#99eddf', fill: '#e1fff8' },
    previewTone: 'dark',
  },
  {
    id: 'stage',
    category: 'night',
    labelKey: 'layers.frame.stage',
    palette: { stroke: '#b8a2ff', fill: '#ffe4a5' },
    previewTone: 'dark',
  },
];

export const DEFAULT_FRAME_STYLE: FrameStyle = 'mirrorless';

export const FRAME_STYLES: FrameStyle[] = FRAME_DEFINITIONS.map((def) => def.id);

export const FRAME_PALETTES: Record<FrameStyle, { stroke: string; fill: string }> = Object.fromEntries(
  FRAME_DEFINITIONS.map((def) => [def.id, { ...def.palette }]),
) as Record<FrameStyle, { stroke: string; fill: string }>;

const FRAME_BY_ID: Record<FrameStyle, FrameDefinition> = Object.fromEntries(
  FRAME_DEFINITIONS.map((def) => [def.id, def]),
) as Record<FrameStyle, FrameDefinition>;

const FRAME_RENDERERS: Record<FrameStyle, FrameRenderer> = {
  mirrorless: drawMirrorlessFrame,
  phonePro: drawPhoneProFrame,
  phoneVideo: drawPhoneVideoFrame,
  cinema: drawCinemaFrame,
  rangefinder: drawRangefinderFrame,
  camcorder: drawCamcorderFrame,
  glassCard: drawGlassCardFrame,
  frostedPolaroid: drawFrostedPolaroidFrame,
  simple: drawSimpleFrame,
  kawaii: drawKawaiiFrame,
  scrapbook: drawScrapbookFrame,
  sakura: drawSakuraFrame,
  neon: drawNeonFrame,
  hud: drawHudFrame,
  stage: drawStageFrame,
};

export function getFrameDefinition(style: FrameStyle | undefined): FrameDefinition {
  return FRAME_BY_ID[style ?? 'simple'] ?? FRAME_BY_ID.simple;
}

export function getFramesByCategory(category: FrameCategory | 'all'): readonly FrameDefinition[] {
  return category === 'all'
    ? FRAME_DEFINITIONS
    : FRAME_DEFINITIONS.filter((def) => def.category === category);
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  layer: OverlayLayer,
  line: number,
): void {
  const style: FrameStyle = layer.frameStyle && styleExists(layer.frameStyle) ? layer.frameStyle : 'simple';
  const metrics = computeFrameMetrics(W, H, line);
  ctx.save();
  ctx.strokeStyle = layer.stroke;
  ctx.fillStyle = layer.fill;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  FRAME_RENDERERS[style](ctx, metrics, layer);
  ctx.restore();
}

function styleExists(style: FrameStyle): boolean {
  return Object.prototype.hasOwnProperty.call(FRAME_RENDERERS, style);
}
