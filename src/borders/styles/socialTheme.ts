/**
 * 社交类样式（todo-80）共用配色与首字母头像绘制。
 * 遵守 todo-70 §3 与 todo-80 红线：不使用平台专属色值或 Logo。
 */
import { drawIcon, roundRectPath } from '../draw/shapes';
import { graphemes } from '../draw/text';
import { FONT_SANS, font } from '../fonts';

export type SocialTheme = 'light' | 'dark';

export const SOCIAL_COLORS = {
  light: { outer: '#eef1f4', card: '#ffffff', fg: '#1b1f24', muted: '#6b7380', line: '#e3e6ea', soft: '#f3f4f6' },
  dark:  { outer: '#0c0e11', card: '#16191e', fg: '#eef1f4', muted: '#8b95a3', line: '#2a3038', soft: '#21252b' },
} as const;

export const SOCIAL_ACCENT_SWATCHES = ['#7c8cf8', '#f08a8a', '#5fbf9f', '#f2b45a', '#9aa5b1'] as const;

/** 圆形或圆角方形头像：底色 accent（可指定描边），中间是 name 首个字素（拉丁字母大写），白色 600；空名画白色星形 */
export function drawInitialAvatar(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, size: number,
  name: string, fill: string, shape: 'circle' | 'rounded', u: number,
  ring?: { color: string; width: number },
): void {
  ctx.save();
  if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(ctx, x, y, size, size, 0.8 * u);
  }
  ctx.fillStyle = fill;
  ctx.fill();
  if (ring) {
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = ring.width;
    ctx.stroke();
  }

  const first = graphemes(name.trim())[0];
  if (first) {
    const ch = /^[a-z]$/.test(first) ? first.toUpperCase() : first;
    ctx.font = font(size * 0.46, 600, FONT_SANS);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, x + size / 2, y + size / 2 + size * 0.02);
  } else {
    drawIcon(ctx, 'star', x + size * 0.25, y + size * 0.25, size * 0.5, '#ffffff', { fill: true });
  }
  ctx.restore();
}
