/** 字体栈与预加载。只用已打包的 Inter / Noto Sans SC 与系统字体。 */
import type { BorderStyleDef } from './types';

export const FONT_SANS = '"Inter Variable", "Noto Sans SC Variable", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Hiragino Sans", sans-serif';
export const FONT_SERIF = '"Noto Serif SC", "Source Han Serif SC", "Yu Mincho", "SimSun", "Songti SC", "Hiragino Mincho ProN", "YuMincho", Georgia, serif';
export const FONT_ROUND = '"Yu Gothic UI", "Microsoft YaHei UI", "Hiragino Maru Gothic ProN", "Noto Sans SC Variable", sans-serif';
export const FONT_MONO = '"Cascadia Mono", Consolas, "SF Mono", Menlo, ui-monospace, monospace, "Noto Sans SC Variable"';

/** CSS font 简写；size 为布局像素 */
export function font(size: number, weight = 400, family = FONT_SANS, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.round(size * 100) / 100}px ${family}`;
}

const loaded = new Set<string>();

/** 加载样式声明的字体；单个字体最多等 3 秒，失败时用回退字体继续 */
export async function ensureBorderFonts(style: BorderStyleDef): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const pending = style.fonts.filter(f => !loaded.has(f));
  if (!pending.length) return;
  const timeout = new Promise<void>(resolve => setTimeout(resolve, 3000));
  await Promise.race([
    Promise.all(pending.map(f => document.fonts.load(f).then(() => { loaded.add(f); }, () => {}))).then(() => document.fonts.ready),
    timeout,
  ]);
}
