import type { ComicFont, TextStyle } from '../types';

export const COMIC_FONTS: Record<ComicFont, string> = {
  gothic: '"Yu Gothic UI", "Yu Gothic", Meiryo, "Microsoft YaHei", "Hiragino Sans", "YuGothic", "PingFang SC", "Noto Sans CJK JP", sans-serif',
  mincho: '"Yu Mincho", "MS Mincho", SimSun, "Hiragino Mincho ProN", "YuMincho", "Songti SC", "Noto Serif CJK JP", serif',
  rounded: '"BIZ UDPGothic", "Yu Gothic UI", Meiryo, "Hiragino Maru Gothic ProN", "YuGothic", sans-serif',
  heavy: '"Yu Gothic UI", "Yu Gothic", Meiryo, "Microsoft YaHei", "Hiragino Sans", "YuGothic", "PingFang SC", "Noto Sans CJK JP", sans-serif',
};
export interface TextBox { x: number; y: number; width: number; height: number }
export interface ComicGlyph { text: string; x: number; y: number; rotation: number; scaleX: number; centered: boolean; column?: number }
export interface ComicTextLayout { glyphs: ComicGlyph[]; overflow: boolean; box: TextBox }
const forbidden = /^[、。，．！？!?ー〜～…‥」』）】〕〉》)]/u;
const smallKana = /^[ぁぃぅぇぉゃゅょっァィゥェォャュョッヮヵヶ]/u;
const rotated = /^[ー〜～「」『』（）：；〈〉《》【】〔〕]$/u;
const align = (available: number, used: number, value: TextStyle['align']) => value === 'center' ? (available - used) / 2 : value === 'end' ? available - used : 0;
let segmenter: Intl.Segmenter | null | undefined;
export function graphemes(text: string): string[] {
  if (segmenter === undefined) {
    try { segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' }); } catch { segmenter = null; }
  }
  return segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text);
}
const normalizedLines = (text: string) => text.replace(/\r\n?/g, '\n');
/** Two or fewer ASCII digits share one vertical cell; longer runs remain one digit per cell. */
export function verticalTokens(text: string): string[] {
  const chars = graphemes(normalizedLines(text)), tokens: string[] = [];
  for (let i = 0; i < chars.length;) {
    if (/^\d$/.test(chars[i])) {
      let end = i + 1;
      while (end < chars.length && /^\d$/.test(chars[end])) end++;
      const run = chars.slice(i, end);
      if (run.length <= 2) tokens.push(run.join('')); else tokens.push(...run);
      i = end;
      continue;
    }
    tokens.push(chars[i]); i++;
  }
  return tokens;
}
const asciiWord = /^[A-Za-z0-9]$/;
const wordJoin = /^['’-]$/;
const horizontalSpace = /^[^\S\n]$/;
/** ASCII words and whitespace stay grouped; every other unit is already one grapheme cluster. */
export function horizontalTokens(text: string): string[] {
  const chars = graphemes(normalizedLines(text)), tokens: string[] = [];
  for (let i = 0; i < chars.length;) {
    const char = chars[i];
    if (char === '\n') { tokens.push(char); i++; continue; }
    if (asciiWord.test(char)) {
      let end = i + 1;
      while (end < chars.length && asciiWord.test(chars[end])) end++;
      while (end < chars.length && wordJoin.test(chars[end])) {
        let next = end + 1;
        if (next >= chars.length || !asciiWord.test(chars[next])) break;
        while (next < chars.length && asciiWord.test(chars[next])) next++;
        end = next;
      }
      tokens.push(chars.slice(i, end).join('')); i = end; continue;
    }
    if (char.length === 1 && horizontalSpace.test(char)) {
      let end = i + 1;
      while (end < chars.length && chars[end].length === 1 && horizontalSpace.test(chars[end])) end++;
      tokens.push(chars.slice(i, end).join('')); i = end; continue;
    }
    tokens.push(char); i++;
  }
  return tokens;
}

/** Quote a system family so spaces stay one name in canvas and CSS font shorthand. */
export function quoteFamily(name: string): string {
  return `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r\f]/g, ' ')}"`;
}

/** Preset stack, or the installed family chosen for this text. */
export function comicFontFamily(style: TextStyle): string {
  const family = style.family?.trim();
  const fallback = COMIC_FONTS[style.font] ?? COMIC_FONTS.gothic;
  return family ? `${quoteFamily(family)}, ${fallback}` : fallback;
}

/** System fonts only; font weight is part of the font-loading and measurement key. */
export function comicFont(style: TextStyle): string {
  return `${style.font === 'heavy' ? 900 : style.bold ? 700 : 400} ${Math.max(1, style.size)}px ${comicFontFamily(style)}`;
}
const fontLoads = new Map<string, Promise<void>>();
/** Await before painting the first frame or exporting to avoid a fallback-font frame. */
export function loadComicFonts(styles: readonly TextStyle[]): Promise<void> {
  return Promise.all(styles.map(style => {
    const font = comicFont(style);
    if (!fontLoads.has(font)) fontLoads.set(font, document.fonts.load(font).then(() => {}));
    return fontLoads.get(font)!;
  })).then(() => {});
}

/** Measured word wrapping for horizontal text, and explicit Japanese vertical typography. */
export function layoutText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle, box: TextBox): ComicTextLayout {
  ctx.save(); ctx.font = comicFont(style);
  try {
    const size = Math.max(1, style.size), spacing = style.letterSpacing, step = Math.max(1, size + spacing), line = Math.max(1, size * style.lineHeight);
    const glyphs: ComicGlyph[] = [];
    let overflow = box.width <= 0 || box.height <= 0;
    if (style.vertical) {
      const tokens = verticalTokens(text);
      const capacity = Math.max(1, Math.floor((box.height + spacing) / step));
      const columns: string[][] = [[]];
      for (const token of tokens) {
        let current = columns[columns.length - 1];
        if (token === '\n') { columns.push([]); continue; }
        if (current.length >= capacity) {
          if (forbidden.test(token) && current.length === 1) { current.push(token); overflow = true; continue; }
          const carried = forbidden.test(token) && current.length > 1 ? current.pop()! : null;
          current = carried ? [carried] : []; columns.push(current);
        }
        current.push(token);
      }
      overflow ||= columns.length * line > box.width + 1e-6 || columns.some(col => col.length * step - spacing > box.height + 1e-6);
      columns.forEach((column, i) => {
        const top = box.y + align(box.height, column.length * step - spacing, style.align);
        column.forEach((token, j) => {
          let x = box.x + box.width - line * (i + .5), y = top + j * step + size / 2;
          if (/^[、。]$/u.test(token)) { x += size * .25; y -= size * .25; }
          if (smallKana.test(token)) { x += size * .12; y -= size * .12; }
          glyphs.push({ text: token, x, y, column: i, rotation: rotated.test(token) ? Math.PI / 2 : 0,
            scaleX: /^\d{2}$/.test(token) ? Math.min(1, size / Math.max(1, ctx.measureText(token).width)) : 1, centered: true });
        });
      });
    } else {
      const width = (value: string) => ctx.measureText(value).width + Math.max(0, graphemes(value).length - 1) * spacing;
      const lines: string[] = [''];
      const words = horizontalTokens(text);
      for (const word of words) {
        if (word === '\n') { lines.push(''); continue; }
        const parts = width(word) > box.width ? graphemes(word) : [word];
        for (const part of parts) {
          let i = lines.length - 1;
          if (lines[i] && width(lines[i] + part) > box.width && !forbidden.test(part)) { lines.push(''); i++; }
          lines[i] += lines[i] ? part : part.trimStart();
        }
      }
      overflow ||= lines.length * line > box.height + 1e-6 || lines.some(value => width(value) > box.width + 1e-6);
      lines.forEach((value, i) => {
        let x = box.x + align(box.width, width(value), style.align);
        for (const char of graphemes(value)) {
          glyphs.push({ text: char, x, y: box.y + i * line + size / 2, rotation: 0, scaleX: 1, centered: false });
          x += ctx.measureText(char).width + spacing;
        }
      });
    }
    return { glyphs, overflow, box };
  } finally { ctx.restore(); }
}
