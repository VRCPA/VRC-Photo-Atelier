/**
 * 文字测量、折行与「放进框里」。
 * wrapWith 是纯函数（Node 测试用 createApproxMeasure 驱动），canvas 版本只是换了测宽函数。
 */
import { font } from '../fonts';
import type { MeasureFn, Rect } from '../types';

let segmenter: Intl.Segmenter | null | undefined;
export function graphemes(text: string): string[] {
  if (segmenter === undefined) {
    try { segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' }); } catch { segmenter = null; }
  }
  return segmenter ? Array.from(segmenter.segment(text), s => s.segment) : Array.from(text);
}

const CJK = /[⺀-鿿가-힯豈-﫿＀-￯　-〿]/;
const ELLIPSIS = '…';

/** 折行单位：CJK 每字一个；拉丁单词连同后面的空格一个；超长单位在折行时再按字素拆 */
function tokens(line: string): string[] {
  const out: string[] = [];
  let word = '';
  for (const g of graphemes(line)) {
    if (CJK.test(g)) {
      if (word) { out.push(word); word = ''; }
      out.push(g);
    } else if (/\s/.test(g)) {
      word += g; out.push(word); word = '';
    } else word += g;
  }
  if (word) out.push(word);
  return out;
}

/** 截断到 maxWidth 以内并加 …（按字素，不切开 emoji） */
export function ellipsize(width: (s: string) => number, text: string, maxWidth: number): string {
  if (width(text) <= maxWidth) return text;
  const gs = graphemes(text.trimEnd());
  let lo = 0, hi = gs.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (width(gs.slice(0, mid).join('').trimEnd() + ELLIPSIS) <= maxWidth) lo = mid; else hi = mid - 1;
  }
  return lo ? gs.slice(0, lo).join('').trimEnd() + ELLIPSIS : '';
}

/** 为支持该属性的 Canvas 2D 上下文启用等宽数字（tabular-nums） */
export function setTabularNums(ctx: CanvasRenderingContext2D): void {
  const c = ctx as CanvasRenderingContext2D & { fontVariantNumeric?: string };
  if ('fontVariantNumeric' in c) c.fontVariantNumeric = 'tabular-nums';
}

function wrapWith(width: (s: string) => number, text: string, maxWidth: number, maxLines: number): string[] {
  if (!text || maxLines < 1 || maxWidth <= 0) return [];
  const lines: string[] = [];
  let overflow = false;
  outer: for (const para of text.split('\n')) {
    let line = '';
    for (const tok of tokens(para)) {
      if (width((line + tok).trimEnd()) <= maxWidth) { line += tok; continue; }
      if (line) {
        lines.push(line.trimEnd());
        if (lines.length >= maxLines) { overflow = true; break outer; }
        line = '';
      }
      // 单个单位放不下：按字素硬拆
      if (width(tok.trimEnd()) > maxWidth) {
        for (const g of graphemes(tok)) {
          if (line && width((line + g).trimEnd()) > maxWidth) {
            lines.push(line.trimEnd());
            if (lines.length >= maxLines) { overflow = true; break outer; }
            line = '';
          }
          line += g;
        }
      } else line = tok;
    }
    lines.push(line.trimEnd());
    if (lines.length >= maxLines) { overflow = true; break; }
  }
  // 是否真的还有内容没放下
  const consumed = lines.join('').replace(/\s/g, '').length;
  const total = text.replace(/\s/g, '').length;
  if (overflow && consumed < total) {
    lines[lines.length - 1] = ellipsize(width, lines[lines.length - 1] + ELLIPSIS, maxWidth);
  }
  while (lines.length && !lines[lines.length - 1] && lines.length > 1) lines.pop();
  return lines;
}

function fontSize(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 16;
}

/** Node 测试用的近似测量：CJK/emoji 1em，其余 0.55em */
export function createApproxMeasure(): MeasureFn {
  const width = (text: string, font: string) => {
    const size = fontSize(font);
    let w = 0;
    for (const g of graphemes(text)) w += CJK.test(g) || g.length > 1 ? size : size * 0.55;
    return w;
  };
  return { width, wrap: (text, font, maxWidth, maxLines) => wrapWith(s => width(s, font), text, maxWidth, maxLines) };
}

let measureCtx: CanvasRenderingContext2D | null = null;
export function createCanvasMeasure(): MeasureFn {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  const ctx = measureCtx!;
  const width = (text: string, font: string) => {
    if (ctx.font !== font) ctx.font = font;
    return ctx.measureText(text).width;
  };
  return { width, wrap: (text, font, maxWidth, maxLines) => wrapWith(s => width(s, font), text, maxWidth, maxLines) };
}

export interface TextStyle {
  size: number;
  weight?: number;
  family?: string;
  italic?: boolean;
  color: string;
  align?: 'left' | 'center' | 'right';
  baseline?: 'middle' | 'top' | 'alphabetic';
  /** 放不下时最多缩到 size × minScale，再不行省略号；默认 0.75 */
  minScale?: number;
  /** CSS 长度，如 '0.1em' */
  letterSpacing?: string;
}

type SpacingCtx = CanvasRenderingContext2D & { letterSpacing?: string };

function fontOf(s: TextStyle, size: number): string {
  return s.family ? font(size, s.weight ?? 400, s.family, s.italic) : font(size, s.weight ?? 400, undefined, s.italic);
}

/** 返回能放进 maxW 的字体与文字（先缩字，再省略号） */
export function fitText(
  ctx: CanvasRenderingContext2D, text: string, style: TextStyle, maxW: number): { font: string; text: string; size: number; width: number } {
  const c = ctx as SpacingCtx;
  if (style.letterSpacing !== undefined && 'letterSpacing' in c) c.letterSpacing = style.letterSpacing;
  const measure = (f: string, s: string) => { ctx.font = f; return ctx.measureText(s).width; };
  let size = style.size;
  let f = fontOf(style, size);
  let w = measure(f, text);
  if (w > maxW) {
    size = Math.max(style.size * (style.minScale ?? 0.75), style.size * maxW / w);
    f = fontOf(style, size);
    w = measure(f, text);
  }
  if (w > maxW + 0.01) {
    text = ellipsize(s => measure(f, s), text, maxW);
    w = measure(f, text);
  }
  return { font: f, text, size, width: w };
}

/** 在框内画单行文字；返回实际宽度（空文字返回 0 且不画） */
export function drawTextInBox(
  ctx: CanvasRenderingContext2D, text: string, box: Rect, style: TextStyle): number {
  if (!text || box.w <= 0) return 0;
  ctx.save();
  const fit = fitText(ctx, text, style, box.w);
  ctx.font = fit.font;
  ctx.fillStyle = style.color;
  const align = style.align ?? 'left';
  ctx.textAlign = align;
  const baseline = style.baseline ?? 'middle';
  ctx.textBaseline = baseline;
  const x = align === 'left' ? box.x : align === 'right' ? box.x + box.w : box.x + box.w / 2;
  const y = baseline === 'middle' ? box.y + box.h / 2 : baseline === 'top' ? box.y : box.y + box.h;
  ctx.fillText(fit.text, x, y);
  ctx.restore();
  return fit.width;
}

/** 多行文字：按行高从 box 顶部开始画（已由 MeasureFn.wrap 折好的行） */
export function drawLines(
  ctx: CanvasRenderingContext2D, lines: readonly string[], box: Rect, lineHeight: number,
  fontStr: string, color: string, align: 'left' | 'center' | 'right' = 'left',
): void {
  if (!lines.length) return;
  ctx.save();
  ctx.font = fontStr;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const x = align === 'left' ? box.x : align === 'right' ? box.x + box.w : box.x + box.w / 2;
  lines.forEach((line, i) => ctx.fillText(line, x, box.y + lineHeight * (i + 0.5), box.w));
  ctx.restore();
}
