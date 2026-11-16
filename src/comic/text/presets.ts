import type { ComicBubble, ComicSfx, ComicTextItem, TextStyle, Vec2 } from '../types';

const style = (): TextStyle => ({ font: 'gothic', size: 48, color: '#111111', vertical: true, lineHeight: 1.25, letterSpacing: 1, align: 'center', bold: false });
export const BUBBLE_PRESETS = ['oval', 'shout', 'thought', 'box', 'wavy', 'flash'] as const;
export const SFX_PRESETS = ['impact', 'pressure', 'burst', 'whisper'] as const;
export type TextPreset = typeof BUBBLE_PRESETS[number] | typeof SFX_PRESETS[number];

/** New-ID bubble factory. Content is supplied by the caller's localized UI. */
export function createBubble(shape: ComicBubble['shape'], center: Vec2, text = ''): ComicBubble {
  return { kind: 'bubble', id: crypto.randomUUID(), shape, center: { ...center }, size: { w: 360, h: 440 }, rotation: 0,
    tail: shape === 'box' || shape === 'flash' ? null : { tip: { x: center.x - 230, y: center.y + 270 }, baseWidth: 55 },
    fill: '#ffffff', stroke: '#111111', strokeWidth: shape === 'shout' ? 7 : 4, text,
    style: { ...style(), vertical: shape !== 'box', bold: shape === 'shout' }, padding: 18 };
}

/** New-ID effect factories, using system fonts and deterministic optional letter offsets. */
export function createSfx(preset: typeof SFX_PRESETS[number], center: Vec2, text?: string): ComicSfx {
  const item: ComicSfx = { kind: 'sfx', id: crypto.randomUUID(), center: { ...center }, text: text ?? (preset === 'pressure' ? 'ゴゴゴ' : preset === 'whisper' ? 'そっ…' : 'ドーン'),
    rotation: -.08, skewX: -.2, scale: { x: 1, y: 1 }, style: { ...style(), font: 'heavy', size: 110, vertical: false, bold: true },
    fill: '#111111', stroke: { color: '#111111', width: 3 }, outerStroke: { color: '#ffffff', width: 14 }, shadow: null, jitter: 0 };
  if (preset === 'pressure') { item.fill = '#483363'; item.jitter = 10; item.rotation = .08; }
  if (preset === 'burst') { item.fill = '#f4bd32'; item.stroke = { color: '#a72c20', width: 8 }; item.shadow = { color: '#111111', dx: 8, dy: 8 }; item.style.size = 140; }
  if (preset === 'whisper') { item.style = { ...item.style, font: 'gothic', bold: false, size: 42 }; item.skewX = 0; item.outerStroke = null; item.stroke.width = 0; }
  return item;
}

/** One factory for UI preset menus. */
export function createTextPreset(preset: TextPreset, center: Vec2, text?: string): ComicTextItem {
  return (BUBBLE_PRESETS as readonly string[]).includes(preset) ? createBubble(preset as ComicBubble['shape'], center, text) : createSfx(preset as typeof SFX_PRESETS[number], center, text);
}
