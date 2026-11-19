import { drawFrame, FRAME_STYLES, sanitizeFrameConfig } from './frames';
import { MAX_LIQUIFY, GLSL_SOURCE_WARP } from './shaders';
import type { OverlayLayer } from '../types/editor';

export function createOverlay(kind: OverlayLayer['kind'], name: string): OverlayLayer {
  return { id: crypto.randomUUID(), name, kind, visible: true, locked: false,
    x: .5, y: .5, w: kind === 'frame' ? 1 : .32, h: kind === 'frame' ? 1 : .24,
    rotation: 0, opacity: 100, behindMaskId: null, text: '', fontFamily: 'sans-serif',
    fontSize: 4, bold: false, vertical: false, align: 'center', color: '#202024',
    fill: '#ffffff', stroke: kind === 'anger' ? '#ef4444' : '#202024', strokeWidth: kind === 'frame' ? 2 : .35 };
}

export function sanitizeOverlays(value: unknown): OverlayLayer[] {
  if (!Array.isArray(value)) return [];
  const kinds = ['image', 'text', 'bubble', 'burst', 'surprise', 'anger', 'frame'];
  return value.filter(v => v && kinds.includes(v.kind)).slice(0, 64).map(v => {
    const base = createOverlay(v.kind, typeof v.name === 'string' ? v.name.slice(0, 160) : v.kind);
    const num = (key: keyof OverlayLayer, min: number, max: number) =>
      typeof v[key] === 'number' && Number.isFinite(v[key]) ? Math.max(min, Math.min(max, v[key])) : base[key];
    const frameConfig = v.kind === 'frame' ? sanitizeFrameConfig(v.frameConfig) : undefined;
    return { ...base, frameStyle: FRAME_STYLES.includes(v.frameStyle) ? v.frameStyle : 'simple', ...(frameConfig ? { frameConfig } : {}), id: typeof v.id === 'string' ? v.id : base.id,
      visible: v.visible !== false, locked: v.locked === true,
      x: num('x', -1, 2), y: num('y', -1, 2), w: num('w', .01, 3), h: num('h', .01, 3),
      rotation: num('rotation', -180, 180), opacity: num('opacity', 0, 100),
      fontSize: num('fontSize', .2, 50), strokeWidth: num('strokeWidth', 0, 20),
      behindMaskId: typeof v.behindMaskId === 'string' ? v.behindMaskId : null,
      src: typeof v.src === 'string' && /^data:image\/png;base64,/.test(v.src) ? v.src : undefined,
      text: typeof v.text === 'string' ? v.text.slice(0, 4000) : '',
      fontFamily: typeof v.fontFamily === 'string' ? v.fontFamily.slice(0, 200) : base.fontFamily,
      bold: v.bold === true, vertical: v.vertical === true,
      align: ['left', 'center', 'right'].includes(v.align) ? v.align : 'center',
      ...Object.fromEntries(['color', 'fill', 'stroke'].map(k => [k, /^#[0-9a-f]{6}$/i.test(v[k]) ? v[k] : base[k as keyof OverlayLayer]])),
    } as OverlayLayer;
  });
}

export const cssFontFamily = (family: string) => ['serif', 'sans-serif', 'monospace', 'system-ui'].includes(family) ? family : JSON.stringify(family);

const images = new Map<string, { image: HTMLImageElement; ready: Promise<void>; loaded: boolean }>();
function imageAsset(src: string) {
  let entry = images.get(src);
  if (!entry) {
    const image = new Image();
    const item = { image, loaded: false, ready: Promise.resolve() };
    item.ready = new Promise<void>((resolve, reject) => {
      image.onload = () => { item.loaded = true; resolve(); };
      image.onerror = () => reject(new Error('PNG could not be decoded'));
    });
    image.src = src;
    entry = item;
    images.set(src, entry);
    // Bound decoded assets; serialized sources remain in history for undo.
    if (images.size > 64) images.delete(images.keys().next().value!);
  }
  return entry;
}
export async function loadOverlayAssets(layers: OverlayLayer[] = []) {
  await Promise.all(layers.filter(l => l.visible).map(async l => {
    if (l.kind === 'image' && l.src) await imageAsset(l.src).ready;
    if (l.text) await document.fonts.load(`${l.bold ? 'bold ' : ''}16px ${cssFontFamily(l.fontFamily)}`);
  }));
}

export function assertOverlayAssets(layers: OverlayLayer[] = []) {
  for (const l of layers) if (l.visible && l.kind === 'image' && (!l.src || !imageAsset(l.src).loaded)) {
    throw new Error('PNG layer is not ready. Wait for the image to load before exporting.');
  }
}

/** Rasterize only layer-local artwork. GPU handles placement, rotation and mask occlusion. */
export function rasterOverlay(l: OverlayLayer, outW: number, outH: number, maxSize: number): HTMLCanvasElement | null {
  const img = l.src ? imageAsset(l.src) : null;
  if (l.kind === 'image' && !img?.loaded) return null;
  const scale = Math.min(1, maxSize / Math.max(outW * l.w, outH * l.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(outW * l.w * scale));
  c.height = Math.max(1, Math.round(outH * l.h * scale));
  const ctx = c.getContext('2d')!;
  const W = c.width, H = c.height, unit = Math.min(outW, outH) * scale / 100;
  const line = Math.max(.5, l.strokeWidth * unit);
  ctx.fillStyle = l.fill; ctx.strokeStyle = l.stroke; ctx.lineWidth = line; ctx.lineJoin = 'round';
  const pad = Math.max(line / 2, 1);
  if (l.kind === 'image') ctx.drawImage(img!.image, 0, 0, W, H);
  if (l.kind === 'frame') {
    drawFrame(ctx, W, H, l, line);
  }
  if (l.kind === 'bubble') {
    ctx.beginPath(); ctx.roundRect(pad, pad, W - pad * 2, H * .76 - pad, Math.min(W, H) * .16);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(W * .25, H * .76 - line); ctx.lineTo(W * .2, H - pad); ctx.lineTo(W * .43, H * .76 - line);
    ctx.fill(); ctx.stroke();
    ctx.fillRect(W * .25, H * .76 - line * 1.5, W * .18, line * 2);
  }
  if (l.kind === 'burst') {
    ctx.beginPath();
    for (let i = 0; i < 32; i++) {
      const a = i * Math.PI / 16, r = i % 2 ? .37 : .49;
      const x = W / 2 + Math.cos(a) * (W - line * 2) * r, y = H / 2 + Math.sin(a) * (H - line * 2) * r;
      if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  if (l.kind === 'surprise') {
    ctx.font = `bold ${H * .8}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeText('!!', W / 2, H / 2, W * .9); ctx.fillText('!!', W / 2, H / 2, W * .9);
  }
  if (l.kind === 'anger') {
    ctx.lineWidth = Math.max(line, Math.min(W, H) * .065); ctx.lineCap = 'round';
    ctx.translate(W / 2, H / 2);
    for (let i = 0; i < 4; i++) {
      ctx.save(); ctx.rotate(i * Math.PI / 2); ctx.beginPath();
      ctx.moveTo(-W * .32, -H * .12); ctx.quadraticCurveTo(-W * .1, -H * .1, -W * .12, -H * .32); ctx.stroke(); ctx.restore();
    }
    ctx.resetTransform();
  }
  if (l.text && ['text', 'bubble', 'burst'].includes(l.kind)) {
    const inset = l.kind === 'burst' ? .24 : .12;
    const x = W * inset, y = H * inset, width = W * (1 - inset * 2), height = H * (l.kind === 'bubble' ? .62 : 1 - inset * 2);
    const fs = Math.max(1, l.fontSize * unit), step = fs * 1.25;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip();
    ctx.fillStyle = l.color; ctx.font = `${l.bold ? 'bold ' : ''}${fs}px ${cssFontFamily(l.fontFamily)}, sans-serif`;
    ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    if (l.vertical) {
      let cx = x + width - fs, cy = y;
      for (const ch of l.text) {
        if (ch === '\n' || cy + fs > y + height) { cx -= step; cy = y; }
        if (ch !== '\n') { ctx.fillText(ch, cx, cy); cy += step; }
      }
    } else {
      let cy = y;
      const draw = (lineText: string) => {
        const tw = ctx.measureText(lineText).width;
        ctx.fillText(lineText, x + (l.align === 'center' ? (width - tw) / 2 : l.align === 'right' ? width - tw : 0), cy);
        cy += step;
      };
      for (const paragraph of l.text.split('\n')) {
        let row = '';
        for (const ch of paragraph) {
          if (row && ctx.measureText(row + ch).width > width) { draw(row); row = ''; }
          row += ch;
        }
        draw(row);
      }
    }
    ctx.restore();
  }
  return c;
}

export const FS_OVERLAY = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 v_uv;
out vec4 color;
uniform sampler2D u_art;
uniform sampler2DArray u_masks;
uniform vec4 u_view;
uniform vec4 u_rect;
uniform vec2 u_outputSize;
uniform mat3 u_source;
uniform mat3 u_composition;
uniform float u_angle;
uniform float u_opacity;
uniform float u_split;
uniform int u_mask;
uniform vec2 u_srcSize;
uniform float u_lensK;
uniform int u_liqCount;
uniform vec4 u_liq[${MAX_LIQUIFY}];
uniform float u_liqR;
vec2 maskSource(vec2 uv) {
  vec2 su = (u_source * vec3(uv, 1)).xy;
  ${GLSL_SOURCE_WARP}
  return clamp(su, vec2(0), vec2(1));
}
void main() {
  vec2 uv = u_view.xy + v_uv * u_view.zw;
  if (uv.x < u_split || any(lessThan(uv, vec2(0))) || any(greaterThan(uv, vec2(1)))) discard;
  vec2 pos = (u_composition * vec3(uv, 1)).xy;
  vec2 delta = (pos - u_rect.xy) * u_outputSize;
  float c = cos(u_angle), s = sin(u_angle);
  vec2 p = vec2(c * delta.x + s * delta.y, -s * delta.x + c * delta.y) / (u_rect.zw * u_outputSize) + .5;
  if (any(lessThan(p, vec2(0))) || any(greaterThan(p, vec2(1)))) discard;
  color = texture(u_art, p);
  float cover = u_mask < 0 ? 0.0 : texture(u_masks, vec3(maskSource(uv), float(u_mask))).r;
  color.a *= u_opacity * (1.0 - cover);
}`;
