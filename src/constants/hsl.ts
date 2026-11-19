import type { HSLColorBand, HSLSettings } from '../types/editor';

export const HSL_BANDS: Array<{
  key: HSLColorBand;
  short: string;
  color: string;
  hueCenter: number;
}> = [
  { key: 'red', short: 'R', color: '#ff4d4f', hueCenter: 0 },
  { key: 'orange', short: 'O', color: '#ff8c38', hueCenter: 30 },
  { key: 'yellow', short: 'Y', color: '#fadb14', hueCenter: 60 },
  { key: 'green', short: 'G', color: '#52c41a', hueCenter: 120 },
  { key: 'aqua', short: 'A', color: '#13c2c2', hueCenter: 180 },
  { key: 'blue', short: 'B', color: '#1677ff', hueCenter: 240 },
  { key: 'purple', short: 'P', color: '#9254de', hueCenter: 270 },
  { key: 'magenta', short: 'M', color: '#eb2f96', hueCenter: 300 },
];

export function createDefaultHSL(): HSLSettings {
  return {
    red: { hue: 0, sat: 0, lum: 0 },
    orange: { hue: 0, sat: 0, lum: 0 },
    yellow: { hue: 0, sat: 0, lum: 0 },
    green: { hue: 0, sat: 0, lum: 0 },
    aqua: { hue: 0, sat: 0, lum: 0 },
    blue: { hue: 0, sat: 0, lum: 0 },
    purple: { hue: 0, sat: 0, lum: 0 },
    magenta: { hue: 0, sat: 0, lum: 0 },
  };
}
