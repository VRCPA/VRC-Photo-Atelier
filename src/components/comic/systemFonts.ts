import { quoteFamily } from '../../comic/text/layout';
import { vrcpa } from '../../workspace/bridge';

/** Families commonly installed with Windows, macOS, and CJK language packs. */
const CANDIDATES = [
  'Yu Gothic UI', 'Yu Gothic', 'Yu Mincho', 'Meiryo', 'MS Gothic', 'MS Mincho', 'BIZ UDPGothic', 'BIZ UDPMincho',
  'Microsoft YaHei UI', 'Microsoft YaHei', 'SimSun', 'NSimSun', 'SimHei', 'KaiTi', 'FangSong', 'DengXian',
  'PingFang SC', 'PingFang TC', 'Hiragino Sans', 'Hiragino Mincho ProN', 'Songti SC', 'Heiti SC',
  'Noto Sans CJK JP', 'Noto Sans CJK SC', 'Noto Serif CJK JP', 'Source Han Sans', 'Source Han Serif',
  'Malgun Gothic', 'Segoe UI', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Tahoma', 'Calibri', 'Cambria', 'Consolas', 'Cascadia Mono',
];

const sample = '漫画コマ割り字体Aa';

let detected: string[] | undefined;
/** Families this browser can paint, without asking for the full font list. */
export function detectSystemFonts(): string[] {
  if (typeof document === 'undefined') return [];
  if (detected) return detected;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return [];
  const fallbacks = ['monospace', 'serif', 'sans-serif'].map(family => {
    ctx.font = `72px ${family}`;
    return { family, width: ctx.measureText(sample).width };
  });
  detected = CANDIDATES.filter(family => fallbacks.some(fallback => {
    ctx.font = `72px ${quoteFamily(family)}, ${fallback.family}`;
    return Math.abs(ctx.measureText(sample).width - fallback.width) > 0.5;
  }));
  return detected;
}

type FontFaceInfo = { family: string };
type FontQuery = () => Promise<FontFaceInfo[]>;

const normalize = (names: string[]) => [...new Set(names.map(name => name.trim()).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b));

/** Prefer the desktop bridge; macOS and the web fall back to Local Font Access. */
export async function querySystemFonts(): Promise<string[]> {
  if (vrcpa?.listFonts) {
    try {
      const names = normalize(await vrcpa.listFonts());
      if (names.length) return names;
    } catch { /* An older or unavailable desktop bridge can still use browser font access. */ }
  }
  const query = (window as Window & { queryLocalFonts?: FontQuery }).queryLocalFonts;
  if (!query) throw new Error('unsupported');
  const names = normalize((await query.call(window)).map(face => face.family));
  if (!names.length) throw new Error('empty-font-list');
  return names;
}
