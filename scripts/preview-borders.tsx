/**
 * 纪念边框对照页（todo-71）：样式 × 10 种测试尺寸 × 文字长短 × 画布比例。
 * 打开：npm run dev 后访问 /scripts/preview-borders.html
 * 假照片四周有 2px 红框 + 角标，被裁切时一眼可见；格子下方红字 = validateLayout 问题。
 */
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/noto-sans-sc';
import { listBorderStyles } from '../src/borders/registry';
import { composeBorder, registerStampDrawer, renderBorder } from '../src/borders/render';
import { drawStamp } from '../src/borders/stamp';
import { DEFAULT_STAMP } from '../src/borders/draft';
import type { BorderMetaValues, BorderStyleDef, CanvasRatio } from '../src/borders/types';

registerStampDrawer(drawStamp);

const SIZES: [number, number][] = [
  [1920, 1080], [3000, 2000], [2048, 2048], [1080, 1350], [1080, 1920],
  [2560, 1080], [7680, 2160], [1000, 3000], [320, 240], [8000, 4500],
];
const SHORT: BorderMetaValues = {
  world: 'Midnight Rooftop', author: 'Your name', date: '2026.11.21', time: '21:30', datetime: '2026.11.21 21:30',
  players: 'Alice、Bob、Carol', playerCount: '3', region: 'JP', resolution: '3840 × 2160', fileName: 'photo',
  exposure: '35mm  f/1.8  1/250s  ISO 200', focal: '35mm', aperture: 'f/1.8', shutter: '1/250s', iso: 'ISO 200',
};
const LONG: BorderMetaValues = {
  ...SHORT,
  world: '这是一个名字特别特别长的世界用于测试边框文字是否会溢出或者与其他元素重叠的情况🌙✨',
  author: 'A very very long display name with emoji 🐱🐱🐱 and more words',
  players: 'Player one、Player two、プレイヤー三、玩家四号、Player five +25',
  camera: 'Model A Super Long Camera Name Edition', lens: 'Lens 24-70mm f/2.8 Long Name',
};
/** ?big：单列大图，用来检查字体排版 */
const BIG = new URLSearchParams(location.search).has('big');
const RATIOS: CanvasRatio[] = ['auto', '1:1', '4:5', '3:4', '9:16', '16:9'];

/** 程序生成的假照片：长边 ≤ 1200（布局仍按真实尺寸） */
function fakePhoto(w: number, h: number): HTMLCanvasElement {
  const k = Math.min(1, 1200 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w * k)); c.height = Math.max(2, Math.round(h * k));
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, c.width, c.height);
  g.addColorStop(0, '#2b3f72'); g.addColorStop(0.55, '#9a6ab4'); g.addColorStop(1, '#f2b6a0');
  ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1;
  const step = Math.max(12, Math.min(c.width, c.height) / 8);
  for (let x = step; x < c.width; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, c.height); ctx.stroke(); }
  for (let y = step; y < c.height; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(c.width, y); ctx.stroke(); }
  ctx.strokeStyle = '#ff2a2a'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, c.width - 2, c.height - 2);
  const m = Math.min(c.width, c.height) * 0.12;
  ctx.fillStyle = '#ff2a2a';
  for (const [x, y] of [[0, 0], [c.width - m, 0], [0, c.height - m], [c.width - m, c.height - m]]) ctx.fillRect(x, y, m, m);
  ctx.fillStyle = '#fff'; ctx.font = `600 ${Math.max(10, c.height / 10)}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`${w}×${h}`, c.width / 2, c.height / 2);
  return c;
}

const photos = new Map<string, HTMLCanvasElement>();
const photoFor = (w: number, h: number) => {
  const key = `${w}x${h}`;
  if (!photos.has(key)) photos.set(key, fakePhoto(w, h));
  return photos.get(key)!;
};

document.body.style.cssText = 'margin:0;font:13px system-ui,sans-serif;background:#e8eaee;color:#1b1f24';
const bar = document.createElement('div');
bar.style.cssText = 'position:sticky;top:0;z-index:1;display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:10px 16px;background:#fff;border-bottom:1px solid #d5d9df';
const grid = document.createElement('div');
grid.style.cssText = `display:grid;grid-template-columns:${BIG ? '1fr' : 'repeat(auto-fill,minmax(300px,1fr))'};gap:16px;padding:16px`;
document.body.append(bar, grid);

function select<T extends string>(label: string, options: readonly T[], value: T, onChange: (v: T) => void) {
  const wrap = document.createElement('label');
  wrap.textContent = `${label} `;
  const s = document.createElement('select');
  for (const o of options) s.add(new Option(o, o));
  s.value = value;
  s.onchange = () => onChange(s.value as T);
  wrap.append(s);
  bar.append(wrap);
}

const styles = listBorderStyles();
const state = { style: styles[0]?.id ?? 'minimal', text: 'short' as 'short' | 'long' | 'empty', ratio: 'auto' as CanvasRatio, bg: 'light' as 'light' | 'dark', stamp: 'off' as 'off' | 'on' };
select('样式', styles.map(s => s.id), state.style, v => { state.style = v; void draw(); });
select('文字', ['short', 'long', 'empty'] as const, state.text, v => { state.text = v; void draw(); });
select('比例', RATIOS, state.ratio, v => { state.ratio = v; void draw(); });
select('纪念章', ['off', 'on'] as const, state.stamp, v => { state.stamp = v; void draw(); });
select('页面', ['light', 'dark'] as const, state.bg, v => { state.bg = v; document.body.style.background = v === 'dark' ? '#15181d' : '#e8eaee'; document.body.style.color = v === 'dark' ? '#eef1f4' : '#1b1f24'; });
const summary = document.createElement('strong');
bar.append(summary);

let generation = 0;
async function draw() {
  const gen = ++generation;
  grid.textContent = '';
  const style = styles.find(s => s.id === state.style) as BorderStyleDef | undefined;
  if (!style) { summary.textContent = '没有已注册的样式'; return; }
  const meta = state.text === 'short' ? SHORT : state.text === 'long' ? LONG : {};
  let bad = 0;
  for (const [w, h] of SIZES) {
    const cell = document.createElement('figure');
    cell.style.cssText = 'margin:0;display:flex;flex-direction:column;gap:6px';
    const holder = document.createElement('div');
    holder.style.cssText = `height:${BIG ? 900 : 280}px;` + 'display:flex;align-items:center;justify-content:center;background:repeating-conic-gradient(#0001 0 25%,#0000 0 50%) 0/16px 16px;border-radius:8px';
    const cap = document.createElement('figcaption');
    cell.append(holder, cap);
    grid.append(cell);
    const req = {
      style, photo: photoFor(w, h), photoW: w, photoH: h, photoId: `${w}x${h}`, meta,
      state: { slots: {}, options: {} }, ratio: state.ratio,
      stamp: { ...DEFAULT_STAMP, enabled: state.stamp === 'on' ? true : false }, quality: 'preview' as const,
    };
    const comp = composeBorder(req);
    const t0 = performance.now();
    const out = await renderBorder({ ...req, longEdge: BIG ? 1400 : 560 });
    if (gen !== generation) return;
    out.canvas.style.cssText = 'max-width:100%;max-height:100%;box-shadow:0 2px 10px #0003';
    holder.append(out.canvas);
    const ms = (performance.now() - t0).toFixed(0);
    cap.innerHTML = `<b>${w}×${h}</b> · ${comp.aspect} · 画布 ${Math.round(comp.canvas.w)}×${Math.round(comp.canvas.h)} · ${ms}ms`;
    if (comp.issues.length) {
      bad++;
      const ul = document.createElement('ul');
      ul.style.cssText = 'margin:0;padding-left:18px;color:#d22';
      for (const issue of comp.issues) { const li = document.createElement('li'); li.textContent = issue; ul.append(li); }
      cell.append(ul);
    }
  }
  summary.textContent = bad ? `⚠ ${bad} 个尺寸有问题` : '✓ 10 个尺寸全部通过';
  summary.style.color = bad ? '#d22' : '#2a8a4a';
}
void draw();
