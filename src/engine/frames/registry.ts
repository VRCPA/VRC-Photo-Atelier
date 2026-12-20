/**
 * Original VRCPA procedural frame artwork registry. Distributed under the repository license.
 * No downloaded assets, logos, game UI copies, or third-party illustrations.
 *
 * Single source of truth for frame metadata, palettes, categories,
 * customizable fields/focus/glass schemas, and renderer dispatch.
 */
import type { FrameCategory, FrameStyle, OverlayLayer } from '../../types/editor';
import type { DictKey } from '../../i18n';
import { computeFrameMetrics, type FrameRenderer } from './primitives';
import type {
  FrameFieldSchema,
  FrameFocusSchema,
  FrameGlassSchema,
  FrameParamSchema,
  FrameToggleSchema,
} from './config';
import {
  drawCamcorderFrame,
  drawCinemaFrame,
  drawMirrorlessFrame,
  drawRangefinderFrame,
} from './cameraFrames';
import { drawPhoneProFrame, drawPhoneVideoFrame } from './phoneFrames';
import {
  ACTION_360_FOCUS,
  ACTION_360_GLASS,
  ACTION_CAM_FOCUS,
  ACTION_CAM_GLASS,
  ACTION_TELEMETRY_FOCUS,
  ACTION_TELEMETRY_GLASS,
  DASH_BODY_FOCUS,
  DASH_BODY_GLASS,
  FPV_DRONE_FOCUS,
  FPV_DRONE_GLASS,
  POCKET_GIMBAL_FOCUS,
  POCKET_GIMBAL_GLASS,
  drawAction360Frame,
  drawActionCamFrame,
  drawActionTelemetryFrame,
  drawDashBodyCamFrame,
  drawFpvDroneFrame,
  drawPocketGimbalFrame,
} from './actionFrames';
import {
  BROADCAST_LIVE_FOCUS,
  BROADCAST_LIVE_GLASS,
  DIGICAM_Y2K_FOCUS,
  DIGICAM_Y2K_GLASS,
  FILM_35MM_GLASS,
  MEDIUM_FORMAT_FOCUS,
  MEDIUM_FORMAT_GLASS,
  SLR_OPTICAL_FOCUS,
  SLR_OPTICAL_GLASS,
  STREET_COMPACT_FOCUS,
  STREET_COMPACT_GLASS,
  drawBroadcastLiveFrame,
  drawDigicamY2KFrame,
  drawFilm35mmFrame,
  drawMediumFormatFrame,
  drawSlrOpticalFrame,
  drawStreetCompactFrame,
} from './classicCameraFrames';
import {
  FROSTED_CINEMA_GLASS,
  FROSTED_GALLERY_GLASS,
  FROSTED_SLIDE_GLASS,
  GLASS_SPLIT_DOCK_GLASS,
  drawFrostedCinemaCardFrame,
  drawFrostedGalleryFrame,
  drawFrostedPolaroidFrame,
  drawFrostedSlideFrame,
  drawGlassCardFrame,
  drawGlassSplitDockFrame,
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
  readonly toggles?: readonly FrameToggleSchema[];
  readonly params?: readonly FrameParamSchema[];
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
    toggles: [
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
      { id: 'evScale', labelKey: 'layers.frameToggle.evScale', defaultValue: true },
      { id: 'battery', labelKey: 'layers.frameToggle.battery', defaultValue: true },
    ],
    params: [
      { id: 'evOffset', labelKey: 'layers.frameParam.evOffset', min: -2, max: 2, step: 0.1, defaultValue: 0.3, unit: ' EV', dependsOnToggle: 'evScale' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 78, unit: '%', dependsOnToggle: 'battery' },
    ],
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
    toggles: [
      { id: 'grid', labelKey: 'layers.frameToggle.grid', defaultValue: true },
      { id: 'zoomBar', labelKey: 'layers.frameToggle.zoomBar', defaultValue: true },
    ],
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
    toggles: [
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
      { id: 'audioMeter', labelKey: 'layers.frameToggle.audioMeter', defaultValue: true },
    ],
    params: [
      { id: 'audioLevel', labelKey: 'layers.frameParam.audioLevel', min: 0, max: 100, step: 5, defaultValue: 70, unit: '%', dependsOnToggle: 'audioMeter' },
    ],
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
    toggles: [
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
      { id: 'audioMeter', labelKey: 'layers.frameToggle.audioMeter', defaultValue: true },
      { id: 'sideRuler', labelKey: 'layers.frameToggle.sideRuler', defaultValue: true },
    ],
    params: [
      { id: 'audioLevel', labelKey: 'layers.frameParam.audioLevel', min: 0, max: 100, step: 5, defaultValue: 70, unit: '%', dependsOnToggle: 'audioMeter' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 86, unit: '%' },
    ],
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
    toggles: [
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
      { id: 'zoomBar', labelKey: 'layers.frameToggle.zoomBar', defaultValue: true },
      { id: 'battery', labelKey: 'layers.frameToggle.battery', defaultValue: true },
    ],
    params: [
      { id: 'zoomPos', labelKey: 'layers.frameParam.zoomPos', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%', dependsOnToggle: 'zoomBar' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 72, unit: '%', dependsOnToggle: 'battery' },
    ],
    fields: [
      { id: 'rec', labelKey: 'layers.frameField.rec', defaultText: 'REC' },
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'SP', suggestedMeta: ['world'] },
      { id: 'timecode', labelKey: 'layers.frameField.timecode', defaultText: '00:12:48', suggestedMeta: ['time'] },
      { id: 'date', labelKey: 'layers.frameField.date', defaultText: '2026·11·20', suggestedMeta: ['date', 'datetime'] },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'DV · 16B', suggestedMeta: ['author', 'camera'] },
    ],
  },

  // Action Camera, 360°, Pocket Gimbal, Drone & POV HUDs
  {
    id: 'actionCam',
    category: 'camera',
    labelKey: 'layers.frame.actionCam',
    palette: { stroke: '#f8fbff', fill: '#38bdf8' },
    previewTone: 'dark',
    glass: ACTION_CAM_GLASS,
    focus: ACTION_CAM_FOCUS,
    toggles: [
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
      { id: 'horizon', labelKey: 'layers.frameToggle.horizon', defaultValue: true },
      { id: 'battery', labelKey: 'layers.frameToggle.battery', defaultValue: true },
    ],
    params: [
      { id: 'hudScale', labelKey: 'layers.frameParam.hudScale', min: 80, max: 125, step: 5, defaultValue: 100, unit: '%' },
      { id: 'tilt', labelKey: 'layers.frameParam.tilt', min: -25, max: 25, step: 1, defaultValue: -5, unit: '°', dependsOnToggle: 'horizon' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 88, unit: '%', dependsOnToggle: 'battery' },
    ],
    fields: [
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '4K · 60', suggestedMeta: ['camera'] },
      { id: 'fov', labelKey: 'layers.frameField.fov', defaultText: 'WIDE', suggestedMeta: ['lens'] },
      { id: 'stabilizer', labelKey: 'layers.frameField.stabilizer', defaultText: 'FLOW' },
      { id: 'timer', labelKey: 'layers.frameField.timer', defaultText: '00:24', suggestedMeta: ['time', 'date'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
    ],
  },
  {
    id: 'actionTelemetry',
    category: 'camera',
    labelKey: 'layers.frame.actionTelemetry',
    palette: { stroke: '#f5fbff', fill: '#ff6b2c' },
    previewTone: 'dark',
    glass: ACTION_TELEMETRY_GLASS,
    focus: ACTION_TELEMETRY_FOCUS,
    toggles: [
      { id: 'compass', labelKey: 'layers.frameToggle.compass', defaultValue: true },
      { id: 'sparkline', labelKey: 'layers.frameToggle.sparkline', defaultValue: true },
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
    ],
    params: [
      { id: 'gaugeScale', labelKey: 'layers.frameParam.gaugeScale', min: 70, max: 130, step: 5, defaultValue: 100, unit: '%' },
      { id: 'heading', labelKey: 'layers.frameParam.heading', min: 0, max: 360, step: 5, defaultValue: 0, unit: '°', dependsOnToggle: 'compass' },
      { id: 'gaugeFill', labelKey: 'layers.frameParam.gaugeFill', min: 5, max: 100, step: 1, defaultValue: 60, unit: '%', dependsOnField: 'speed' },
      { id: 'gAngle', labelKey: 'layers.frameParam.gAngle', min: -180, max: 180, step: 5, defaultValue: -37, unit: '°', dependsOnField: 'gforce' },
      { id: 'curveStyle', labelKey: 'layers.frameParam.curveStyle', min: 1, max: 5, step: 1, defaultValue: 1, dependsOnToggle: 'sparkline' },
    ],
    fields: [
      { id: 'timer', labelKey: 'layers.frameField.timer', defaultText: '01:14', suggestedMeta: ['time'] },
      { id: 'speed', labelKey: 'layers.frameField.speed', defaultText: '48 KM/H' },
      { id: 'altitude', labelKey: 'layers.frameField.altitude', defaultText: 'ALT 420m' },
      { id: 'gforce', labelKey: 'layers.frameField.gforce', defaultText: '1.4 G' },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'GPS · 120FPS', suggestedMeta: ['camera'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
    ],
  },
  {
    id: 'action360',
    category: 'camera',
    labelKey: 'layers.frame.action360',
    palette: { stroke: '#f4f8ff', fill: '#a78bfa' },
    previewTone: 'dark',
    glass: ACTION_360_GLASS,
    focus: ACTION_360_FOCUS,
    toggles: [
      { id: 'compass', labelKey: 'layers.frameToggle.compass', defaultValue: true },
      { id: 'sideArcs', labelKey: 'layers.frameToggle.sideArcs', defaultValue: true },
      { id: 'modeDock', labelKey: 'layers.frameToggle.modeDock', defaultValue: true },
    ],
    params: [
      { id: 'heading', labelKey: 'layers.frameParam.heading', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°', dependsOnToggle: 'compass' },
      { id: 'curveDepth', labelKey: 'layers.frameParam.curveDepth', min: 0, max: 100, step: 5, defaultValue: 50, unit: '%', dependsOnToggle: 'sideArcs' },
    ],
    fields: [
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: '360°' },
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '8K · 30', suggestedMeta: ['camera'] },
      { id: 'fov', labelKey: 'layers.frameField.fov', defaultText: 'WIDE', suggestedMeta: ['lens'] },
      { id: 'timer', labelKey: 'layers.frameField.timer', defaultText: '00:42', suggestedMeta: ['time', 'date'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
    ],
  },
  {
    id: 'pocketGimbal',
    category: 'camera',
    labelKey: 'layers.frame.pocketGimbal',
    palette: { stroke: '#ffffff', fill: '#f59e0b' },
    previewTone: 'dark',
    glass: POCKET_GIMBAL_GLASS,
    focus: POCKET_GIMBAL_FOCUS,
    toggles: [
      { id: 'audioMeter', labelKey: 'layers.frameToggle.audioMeter', defaultValue: true },
      { id: 'battery', labelKey: 'layers.frameToggle.battery', defaultValue: true },
      { id: 'trackBadge', labelKey: 'layers.frameToggle.trackBadge', defaultValue: true },
    ],
    params: [
      { id: 'zoomPos', labelKey: 'layers.frameParam.zoomPos', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%', dependsOnField: 'zoom' },
      { id: 'audioLevel', labelKey: 'layers.frameParam.audioLevel', min: 0, max: 100, step: 5, defaultValue: 70, unit: '%', dependsOnToggle: 'audioMeter' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 82, unit: '%', dependsOnToggle: 'battery' },
    ],
    fields: [
      { id: 'timer', labelKey: 'layers.frameField.timer', defaultText: '02:09', suggestedMeta: ['time', 'date'] },
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'FOLLOW' },
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '4K · 60', suggestedMeta: ['camera'] },
      { id: 'zoom', labelKey: 'layers.frameField.zoom', defaultText: '1.0×', suggestedMeta: ['lens'] },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'MIC · PRO', suggestedMeta: ['author'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime'] },
    ],
  },
  {
    id: 'fpvDrone',
    category: 'camera',
    labelKey: 'layers.frame.fpvDrone',
    palette: { stroke: '#f2f9ff', fill: '#34d399' },
    previewTone: 'dark',
    glass: FPV_DRONE_GLASS,
    focus: FPV_DRONE_FOCUS,
    toggles: [
      { id: 'horizon', labelKey: 'layers.frameToggle.horizon', defaultValue: true },
      { id: 'ladders', labelKey: 'layers.frameToggle.ladders', defaultValue: true },
      { id: 'signal', labelKey: 'layers.frameToggle.signal', defaultValue: true },
    ],
    params: [
      { id: 'tilt', labelKey: 'layers.frameParam.tilt', min: -25, max: 25, step: 1, defaultValue: -2, unit: '°', dependsOnToggle: 'horizon' },
      { id: 'pitch', labelKey: 'layers.frameParam.pitch', min: -90, max: 30, step: 5, defaultValue: -15, unit: '°', dependsOnToggle: 'ladders' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 84, unit: '%' },
    ],
    fields: [
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'CINE' },
      { id: 'altitude', labelKey: 'layers.frameField.altitude', defaultText: 'H 128m' },
      { id: 'distance', labelKey: 'layers.frameField.distance', defaultText: 'D 340m' },
      { id: 'speed', labelKey: 'layers.frameField.speed', defaultText: '12.4 m/s' },
      { id: 'format', labelKey: 'layers.frameField.format', defaultText: '4K60 · LOG', suggestedMeta: ['camera', 'lens'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
    ],
  },
  {
    id: 'dashBodyCam',
    category: 'camera',
    labelKey: 'layers.frame.dashBodyCam',
    palette: { stroke: '#eaf4ff', fill: '#ff453a' },
    previewTone: 'dark',
    glass: DASH_BODY_GLASS,
    focus: DASH_BODY_FOCUS,
    toggles: [
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
      { id: 'audioMeter', labelKey: 'layers.frameToggle.audioMeter', defaultValue: true },
      { id: 'sdIcon', labelKey: 'layers.frameToggle.sdIcon', defaultValue: true },
    ],
    params: [
      { id: 'audioLevel', labelKey: 'layers.frameParam.audioLevel', min: 0, max: 100, step: 5, defaultValue: 68, unit: '%', dependsOnToggle: 'audioMeter' },
    ],
    fields: [
      { id: 'rec', labelKey: 'layers.frameField.rec', defaultText: 'REC' },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'CAM-01 · POV', suggestedMeta: ['author', 'camera'] },
      { id: 'date', labelKey: 'layers.frameField.date', defaultText: '2026-11-20 21:42:08', suggestedMeta: ['datetime', 'date', 'time'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '35.68°N 139.76°E', suggestedMeta: ['world'] },
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '1080P · 60', suggestedMeta: ['lens'] },
    ],
  },

  // Classic & Pro Camera Viewfinders
  {
    id: 'mediumFormat',
    category: 'camera',
    labelKey: 'layers.frame.mediumFormat',
    palette: { stroke: '#f8f5ef', fill: '#e5b869' },
    previewTone: 'dark',
    glass: MEDIUM_FORMAT_GLASS,
    focus: MEDIUM_FORMAT_FOCUS,
    toggles: [
      { id: 'grid', labelKey: 'layers.frameToggle.grid', defaultValue: true },
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
    ],
    params: [
      { id: 'borderWidth', labelKey: 'layers.frameParam.borderWidth', min: 50, max: 140, step: 5, defaultValue: 100, unit: '%' },
    ],
    fields: [
      { id: 'format', labelKey: 'layers.frameField.format', defaultText: '6×7 · 120', suggestedMeta: ['camera'] },
      { id: 'counter', labelKey: 'layers.frameField.counter', defaultText: 'EXP 07/12', suggestedMeta: ['date'] },
      { id: 'shutter', labelKey: 'layers.frameField.shutter', defaultText: '1/125s', suggestedMeta: ['shutter', 'time'] },
      { id: 'lens', labelKey: 'layers.frameField.lens', defaultText: '80mm · F2.8', suggestedMeta: ['lens', 'aperture'] },
      { id: 'iso', labelKey: 'layers.frameField.iso', defaultText: 'ISO 400', suggestedMeta: ['iso', 'author'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime'] },
    ],
  },
  {
    id: 'slrOptical',
    category: 'camera',
    labelKey: 'layers.frame.slrOptical',
    palette: { stroke: '#e8fff0', fill: '#4ade80' },
    previewTone: 'dark',
    glass: SLR_OPTICAL_GLASS,
    focus: SLR_OPTICAL_FOCUS,
    toggles: [
      { id: 'afArray', labelKey: 'layers.frameToggle.afArray', defaultValue: true },
      { id: 'spotCircle', labelKey: 'layers.frameToggle.spotCircle', defaultValue: true },
      { id: 'evScale', labelKey: 'layers.frameToggle.evScale', defaultValue: true },
    ],
    params: [
      { id: 'evOffset', labelKey: 'layers.frameParam.evOffset', min: -2, max: 2, step: 0.1, defaultValue: 0, unit: ' EV', dependsOnToggle: 'evScale' },
    ],
    fields: [
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'Av · CH', suggestedMeta: ['camera'] },
      { id: 'shutter', labelKey: 'layers.frameField.shutter', defaultText: '1/500', suggestedMeta: ['shutter', 'time'] },
      { id: 'aperture', labelKey: 'layers.frameField.aperture', defaultText: 'F2.0', suggestedMeta: ['aperture', 'lens'] },
      { id: 'iso', labelKey: 'layers.frameField.iso', defaultText: 'ISO 400', suggestedMeta: ['iso'] },
      { id: 'counter', labelKey: 'layers.frameField.counter', defaultText: '[24]', suggestedMeta: ['date'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'datetime', 'author'] },
    ],
  },
  {
    id: 'film35mm',
    category: 'camera',
    labelKey: 'layers.frame.film35mm',
    palette: { stroke: '#ffcf86', fill: '#ff8a3d' },
    previewTone: 'dark',
    glass: FILM_35MM_GLASS,
    toggles: [
      { id: 'sprockets', labelKey: 'layers.frameToggle.sprockets', defaultValue: true },
      { id: 'edgeMarks', labelKey: 'layers.frameToggle.edgeMarks', defaultValue: true },
    ],
    params: [
      { id: 'borderWidth', labelKey: 'layers.frameParam.borderWidth', min: 70, max: 135, step: 5, defaultValue: 100, unit: '%' },
    ],
    fields: [
      { id: 'filmStock', labelKey: 'layers.frameField.filmStock', defaultText: '400 · 35MM', suggestedMeta: ['camera', 'iso'] },
      { id: 'counter', labelKey: 'layers.frameField.counter', defaultText: '24A' },
      { id: 'date', labelKey: 'layers.frameField.date', defaultText: "'26 11 20", suggestedMeta: ['date', 'datetime', 'time'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'author', 'lens'] },
    ],
  },
  {
    id: 'streetCompact',
    category: 'camera',
    labelKey: 'layers.frame.streetCompact',
    palette: { stroke: '#f5f7fa', fill: '#fbbf24' },
    previewTone: 'dark',
    glass: STREET_COMPACT_GLASS,
    focus: STREET_COMPACT_FOCUS,
    toggles: [
      { id: 'snapScale', labelKey: 'layers.frameToggle.snapScale', defaultValue: true },
      { id: 'horizon', labelKey: 'layers.frameToggle.horizon', defaultValue: true },
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
    ],
    params: [
      { id: 'snapStop', labelKey: 'layers.frameParam.snapStop', min: 1, max: 5, step: 1, defaultValue: 3, dependsOnToggle: 'snapScale' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 74, unit: '%' },
    ],
    fields: [
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'SNAP 2.5m' },
      { id: 'lens', labelKey: 'layers.frameField.lens', defaultText: '28mm', suggestedMeta: ['lens', 'camera'] },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'POSITIVE', suggestedMeta: ['world', 'author'] },
      { id: 'shutter', labelKey: 'layers.frameField.shutter', defaultText: '1/400', suggestedMeta: ['shutter', 'time'] },
      { id: 'aperture', labelKey: 'layers.frameField.aperture', defaultText: 'F4.0', suggestedMeta: ['aperture', 'date'] },
      { id: 'iso', labelKey: 'layers.frameField.iso', defaultText: 'ISO 800', suggestedMeta: ['iso'] },
    ],
  },
  {
    id: 'digicamY2K',
    category: 'camera',
    labelKey: 'layers.frame.digicamY2K',
    palette: { stroke: '#f2fff9', fill: '#4ade80' },
    previewTone: 'dark',
    glass: DIGICAM_Y2K_GLASS,
    focus: DIGICAM_Y2K_FOCUS,
    toggles: [
      { id: 'flashIcon', labelKey: 'layers.frameToggle.flashIcon', defaultValue: true },
      { id: 'zoomBar', labelKey: 'layers.frameToggle.zoomBar', defaultValue: true },
      { id: 'brackets', labelKey: 'layers.frameToggle.brackets', defaultValue: true },
    ],
    params: [
      { id: 'zoomStep', labelKey: 'layers.frameParam.zoomStep', min: 1, max: 6, step: 1, defaultValue: 4, dependsOnToggle: 'zoomBar' },
      { id: 'batteryLevel', labelKey: 'layers.frameParam.batteryLevel', min: 5, max: 100, step: 1, defaultValue: 76, unit: '%' },
    ],
    fields: [
      { id: 'mode', labelKey: 'layers.frameField.mode', defaultText: 'AUTO' },
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '6M · FINE', suggestedMeta: ['camera'] },
      { id: 'counter', labelKey: 'layers.frameField.counter', defaultText: '[128]' },
      { id: 'date', labelKey: 'layers.frameField.date', defaultText: '2026/11/20 21:40', suggestedMeta: ['datetime', 'date', 'time'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: '', defaultEnabled: false, suggestedMeta: ['world', 'author'] },
    ],
  },
  {
    id: 'broadcastLive',
    category: 'camera',
    labelKey: 'layers.frame.broadcastLive',
    palette: { stroke: '#f6f8ff', fill: '#ff375f' },
    previewTone: 'dark',
    glass: BROADCAST_LIVE_GLASS,
    focus: BROADCAST_LIVE_FOCUS,
    toggles: [
      { id: 'safeGuides', labelKey: 'layers.frameToggle.safeGuides', defaultValue: true },
      { id: 'audioMeter', labelKey: 'layers.frameToggle.audioMeter', defaultValue: true },
      { id: 'signal', labelKey: 'layers.frameToggle.signal', defaultValue: true },
    ],
    params: [
      { id: 'audioLevel', labelKey: 'layers.frameParam.audioLevel', min: 0, max: 100, step: 5, defaultValue: 72, unit: '%', dependsOnToggle: 'audioMeter' },
    ],
    fields: [
      { id: 'rec', labelKey: 'layers.frameField.rec', defaultText: 'LIVE' },
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'CAM A · PGM', suggestedMeta: ['camera'] },
      { id: 'quality', labelKey: 'layers.frameField.quality', defaultText: '1080P · 60', suggestedMeta: ['lens'] },
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: 'VRCPA LIVE STUDIO', suggestedMeta: ['world', 'author'] },
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: 'ON AIR · STEREO', suggestedMeta: ['datetime', 'author', 'date'] },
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
    params: [
      { id: 'borderWidth', labelKey: 'layers.frameParam.borderWidth', min: 60, max: 145, step: 5, defaultValue: 100, unit: '%' },
    ],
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
    params: [
      { id: 'borderWidth', labelKey: 'layers.frameParam.borderWidth', min: 60, max: 140, step: 5, defaultValue: 100, unit: '%' },
    ],
    fields: [
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: 'NO. 01', suggestedMeta: ['world', 'author', 'camera'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: 'GLASS INSTANT', suggestedMeta: ['datetime', 'date', 'time', 'lens'] },
    ],
  },
  {
    id: 'frostedGallery',
    category: 'glass',
    labelKey: 'layers.frame.frostedGallery',
    palette: { stroke: '#ffffff', fill: '#edf2fa' },
    previewTone: 'glass',
    glass: FROSTED_GALLERY_GLASS,
    params: [
      { id: 'borderWidth', labelKey: 'layers.frameParam.borderWidth', min: 60, max: 140, step: 5, defaultValue: 100, unit: '%' },
    ],
    fields: [
      { id: 'caption', labelKey: 'layers.frameField.caption', defaultText: 'EXHIBITION NO. 01', suggestedMeta: ['world', 'author'] },
      { id: 'bottomCenter', labelKey: 'layers.frameField.bottomCenter', defaultText: '35mm · F1.4 · 1/500s · ISO 100', suggestedMeta: ['lens', 'camera'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: '2026·11·20', suggestedMeta: ['date', 'datetime', 'time'] },
    ],
  },
  {
    id: 'frostedCinemaCard',
    category: 'glass',
    labelKey: 'layers.frame.frostedCinemaCard',
    palette: { stroke: '#ffffff', fill: '#101520' },
    previewTone: 'glass',
    glass: FROSTED_CINEMA_GLASS,
    params: [
      { id: 'barHeight', labelKey: 'layers.frameParam.barHeight', min: 60, max: 150, step: 5, defaultValue: 100, unit: '%' },
    ],
    fields: [
      { id: 'tag', labelKey: 'layers.frameField.tag', defaultText: 'SCENE 04 · TAKE 2', suggestedMeta: ['world', 'author'] },
      { id: 'bottomCenter', labelKey: 'layers.frameField.bottomCenter', defaultText: 'A quiet moment between worlds.', suggestedMeta: ['author', 'world'] },
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: '35mm ANAMORPHIC', suggestedMeta: ['lens', 'camera'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: '2026·11·20', suggestedMeta: ['date', 'datetime', 'time'] },
    ],
  },
  {
    id: 'frostedSlide',
    category: 'glass',
    labelKey: 'layers.frame.frostedSlide',
    palette: { stroke: '#ffffff', fill: '#e8eef7' },
    previewTone: 'glass',
    glass: FROSTED_SLIDE_GLASS,
    params: [
      { id: 'borderWidth', labelKey: 'layers.frameParam.borderWidth', min: 65, max: 135, step: 5, defaultValue: 100, unit: '%' },
    ],
    fields: [
      { id: 'counter', labelKey: 'layers.frameField.counter', defaultText: 'SLIDE 014', suggestedMeta: ['author'] },
      { id: 'iso', labelKey: 'layers.frameField.iso', defaultText: 'ISO 200', suggestedMeta: ['iso', 'camera'] },
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: 'COLOR REVERSAL', suggestedMeta: ['world', 'lens'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: '2026·11·20', suggestedMeta: ['date', 'datetime', 'time'] },
    ],
  },
  {
    id: 'glassSplitDock',
    category: 'glass',
    labelKey: 'layers.frame.glassSplitDock',
    palette: { stroke: '#ffffff', fill: '#0f141e' },
    previewTone: 'glass',
    glass: GLASS_SPLIT_DOCK_GLASS,
    toggles: [
      { id: 'outerRim', labelKey: 'layers.frameToggle.outerRim', defaultValue: true },
      { id: 'apertureIcon', labelKey: 'layers.frameToggle.apertureIcon', defaultValue: true },
    ],
    fields: [
      { id: 'bottomLeft', labelKey: 'layers.frameField.bottomLeft', defaultText: 'VRCPA STUDIO', suggestedMeta: ['world', 'author'] },
      { id: 'bottomCenter', labelKey: 'layers.frameField.bottomCenter', defaultText: '35mm · F1.8 · 1/250s · ISO 200', suggestedMeta: ['lens', 'camera'] },
      { id: 'bottomRight', labelKey: 'layers.frameField.bottomRight', defaultText: '2026·11·20', suggestedMeta: ['date', 'datetime', 'time'] },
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
  actionCam: drawActionCamFrame,
  actionTelemetry: drawActionTelemetryFrame,
  action360: drawAction360Frame,
  pocketGimbal: drawPocketGimbalFrame,
  fpvDrone: drawFpvDroneFrame,
  dashBodyCam: drawDashBodyCamFrame,
  mediumFormat: drawMediumFormatFrame,
  slrOptical: drawSlrOpticalFrame,
  film35mm: drawFilm35mmFrame,
  streetCompact: drawStreetCompactFrame,
  digicamY2K: drawDigicamY2KFrame,
  broadcastLive: drawBroadcastLiveFrame,
  glassCard: drawGlassCardFrame,
  frostedPolaroid: drawFrostedPolaroidFrame,
  frostedGallery: drawFrostedGalleryFrame,
  frostedCinemaCard: drawFrostedCinemaCardFrame,
  frostedSlide: drawFrostedSlideFrame,
  glassSplitDock: drawGlassSplitDockFrame,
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
