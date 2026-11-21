/**
 * 世界纪念章（todo-79 A）：圆形 / 椭圆 / 六边形橡皮印章，沿弧逐字素排布，确定性印泥缺墨质感。
 * 注意：不在此处自注册；由调用方（BorderPanel / preview-borders）通过 registerStampDrawer(drawStamp) 注入。
 */
import { mixHex } from './draw/color';
import { seededRandom } from './draw/shapes';
import { applyInkDistress, drawMiniStar, strokeHex, strokeJitteredEllipse, strokeJitteredHex } from './draw/stampInk';
import { graphemes, setTabularNums } from './draw/text';
import { FONT_SANS, font } from './fonts';
import type { Rect, StampDrawer, StampRenderInput } from './types';

type StampRectInput = Pick<StampRenderInput, 'anchorRect' | 'canvas' | 'anchor' | 'size' | 'u' | 'shape'>;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 纯函数：计算印章未旋转包围盒，严格保证落在 canvas 内部 */
export function stampRect(i: StampRectInput): Rect {
  const D = 18 * i.u * (i.size / 100);
  const rawW = i.shape === 'oval' ? 1.35 * D : D;
  const rawH = D;
  const w = Math.min(rawW, i.canvas.w);
  const h = Math.min(rawH, i.canvas.h);

  const inset = 0.28 * D;
  const a = i.anchorRect;
  const cx = (i.anchor === 'tl' || i.anchor === 'bl') ? a.x + inset : a.x + a.w - inset;
  const cy = (i.anchor === 'tl' || i.anchor === 'tr') ? a.y + inset : a.y + a.h - inset;

  const x = clamp(cx - w / 2, i.canvas.x, i.canvas.x + i.canvas.w - w);
  const y = clamp(cy - h / 2, i.canvas.y, i.canvas.y + i.canvas.h - h);
  return { x, y, w, h };
}

const ASCII_LATIN = /^[a-zA-Z]$/;

function normalizeGlyphs(text: string): { ch: string; latin: boolean }[] {
  return graphemes(text.trim()).map(g => {
    const latin = ASCII_LATIN.test(g);
    return { ch: latin ? g.toUpperCase() : g, latin };
  });
}

/** 计算椭圆在区间 [aStart, aEnd] 上的弧长表，便于按真实弧长均匀排布字素 */
function buildArcLut(rx: number, ry: number, aStart: number, aEnd: number, steps = 240): { angles: number[]; lens: number[]; total: number } {
  const angles: number[] = [];
  const lens: number[] = [];
  let acc = 0;
  let px = rx * Math.cos(aStart);
  let py = ry * Math.sin(aStart);
  angles.push(aStart);
  lens.push(0);
  for (let i = 1; i <= steps; i++) {
    const a = aStart + ((aEnd - aStart) * i) / steps;
    const x = rx * Math.cos(a);
    const y = ry * Math.sin(a);
    acc += Math.hypot(x - px, y - py);
    angles.push(a);
    lens.push(acc);
    px = x;
    py = y;
  }
  return { angles, lens, total: acc };
}

function angleAtArcLen(lut: { angles: number[]; lens: number[] }, target: number): number {
  const { angles, lens } = lut;
  let lo = 0, hi = lens.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lens[mid] < target) lo = mid + 1; else hi = mid;
  }
  if (lo === 0) return angles[0];
  const l0 = lens[lo - 1], l1 = lens[lo];
  const t = l1 > l0 ? (target - l0) / (l1 - l0) : 0;
  return angles[lo - 1] + (angles[lo] - angles[lo - 1]) * t;
}

/** 沿上半 210° 弧居中逐字素排布文字（圆/椭圆通用） */
function drawArcText(
  ctx: CanvasRenderingContext2D, text: string, rx: number, ry: number, D: number, color: string,
): void {
  let glyphs = normalizeGlyphs(text);
  if (!glyphs.length) return;

  const spanRad = (176 * Math.PI) / 180;
  const aStart = -Math.PI / 2 - spanRad / 2;
  const aEnd = -Math.PI / 2 + spanRad / 2;
  const lut = buildArcLut(rx, ry, aStart, aEnd);
  const maxArc = lut.total;

  const maxSize = 0.105 * D;
  const minSize = 0.075 * D;

  const measureAdvances = (gs: { ch: string; latin: boolean }[], size: number) => {
    ctx.font = font(size, 700, FONT_SANS);
    return gs.map((g, idx) => {
      const w = ctx.measureText(g.ch).width;
      const track = g.latin && idx < gs.length - 1 ? size * 0.08 : 0;
      return w + track;
    });
  };

  let size = maxSize;
  let advs = measureAdvances(glyphs, size);
  let totalW = advs.reduce((a, b) => a + b, 0);

  if (totalW > maxArc) {
    size = Math.max(minSize, size * (maxArc / totalW));
    advs = measureAdvances(glyphs, size);
    totalW = advs.reduce((a, b) => a + b, 0);
  }

  // 缩到下限仍放不下：按字素截断并加 …
  if (totalW > maxArc) {
    ctx.font = font(size, 700, FONT_SANS);
    const ellW = ctx.measureText('…').width;
    const kept: { ch: string; latin: boolean }[] = [];
    let acc = 0;
    for (let i = 0; i < glyphs.length; i++) {
      if (acc + advs[i] + ellW > maxArc) break;
      kept.push(glyphs[i]);
      acc += advs[i];
    }
    kept.push({ ch: '…', latin: false });
    glyphs = kept;
    advs = measureAdvances(glyphs, size);
    totalW = advs.reduce((a, b) => a + b, 0);
  }

  ctx.save();
  ctx.font = font(size, 700, FONT_SANS);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let cursor = (maxArc - totalW) / 2;
  for (let i = 0; i < glyphs.length; i++) {
    const mid = cursor + advs[i] / 2;
    cursor += advs[i];
    const a = angleAtArcLen(lut, mid);
    const x = rx * Math.cos(a);
    const y = ry * Math.sin(a);
    // 椭圆切线方向：(dx/da, dy/da) = (-rx sin a, ry cos a)
    const tangent = Math.atan2(ry * Math.cos(a), -rx * Math.sin(a));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tangent);
    ctx.fillText(glyphs[i].ch, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/** 水平逐字素排布（用于六边形顶部外圈文字） */
function drawHexTopText(
  ctx: CanvasRenderingContext2D, text: string, y: number, maxW: number, D: number, color: string,
): void {
  let glyphs = normalizeGlyphs(text);
  if (!glyphs.length) return;

  const maxSize = 0.105 * D;
  const minSize = 0.075 * D;

  const measureAdvs = (gs: { ch: string; latin: boolean }[], size: number) => {
    ctx.font = font(size, 700, FONT_SANS);
    return gs.map((g, idx) => ctx.measureText(g.ch).width + (g.latin && idx < gs.length - 1 ? size * 0.08 : 0));
  };

  let size = maxSize;
  let advs = measureAdvs(glyphs, size);
  let totalW = advs.reduce((a, b) => a + b, 0);

  if (totalW > maxW) {
    size = Math.max(minSize, size * (maxW / totalW));
    advs = measureAdvs(glyphs, size);
    totalW = advs.reduce((a, b) => a + b, 0);
  }
  if (totalW > maxW) {
    ctx.font = font(size, 700, FONT_SANS);
    const ellW = ctx.measureText('…').width;
    const kept: { ch: string; latin: boolean }[] = [];
    let acc = 0;
    for (let i = 0; i < glyphs.length; i++) {
      if (acc + advs[i] + ellW > maxW) break;
      kept.push(glyphs[i]);
      acc += advs[i];
    }
    kept.push({ ch: '…', latin: false });
    glyphs = kept;
    advs = measureAdvs(glyphs, size);
    totalW = advs.reduce((a, b) => a + b, 0);
  }

  ctx.save();
  ctx.font = font(size, 700, FONT_SANS);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let cx = -totalW / 2;
  for (let i = 0; i < glyphs.length; i++) {
    ctx.fillText(glyphs[i].ch, cx + advs[i] / 2, y);
    cx += advs[i];
  }
  ctx.restore();
}

function drawCenterBand(
  ctx: CanvasRenderingContext2D, text: string, maxW: number, D: number, color: string,
): void {
  const ruleW = Math.min(maxW * 0.90, maxW);
  const ruleY = 0.13 * D;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.012 * D;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-ruleW / 2, -ruleY);
  ctx.lineTo(ruleW / 2, -ruleY);
  ctx.moveTo(-ruleW / 2, ruleY);
  ctx.lineTo(ruleW / 2, ruleY);
  ctx.stroke();

  if (text.trim()) {
    setTabularNums(ctx);
    let size = 0.155 * D;
    ctx.font = font(size, 700, FONT_SANS);
    let w = ctx.measureText(text).width;
    if (w > maxW) {
      size = Math.max(0.072 * D, size * (maxW / w) * 0.96);
      ctx.font = font(size, 700, FONT_SANS);
      w = ctx.measureText(text).width;
    }
    let display = text;
    if (w > maxW) {
      const gs = graphemes(text);
      while (gs.length > 1 && ctx.measureText(gs.join('') + '…').width > maxW) gs.pop();
      display = gs.join('') + '…';
    }
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(display, 0, 0);
  }
  ctx.restore();
}

export const drawStamp: StampDrawer = (ctx, input) => {
  const rect = stampRect(input);
  const D = Math.min(rect.h, input.shape === 'oval' ? rect.w / 1.35 : rect.w);
  if (D < 4) return;

  const inkColor = input.tone === 'dark' ? mixHex(input.color, '#ffffff', 0.25) : input.color;
  const rx = rect.w / 2;
  const ry = rect.h / 2;
  const pad = 0.08 * D;
  const boxW = rect.w + pad * 2;
  const boxH = rect.h + pad * 2;

  // 离屏画布按输出设备像素尺寸绘制，避免逐笔旋转的锯齿与开销
  const t = ctx.getTransform();
  const k = Math.hypot(t.a, t.b) || 1;
  const maxPx = 1600;
  const pxScale = Math.min(k, maxPx / Math.max(boxW, boxH));
  const off = document.createElement('canvas');
  off.width = Math.max(8, Math.ceil(boxW * pxScale));
  off.height = Math.max(8, Math.ceil(boxH * pxScale));
  const octx = off.getContext('2d');
  if (!octx) return;

  octx.scale(off.width / boxW, off.height / boxH);
  octx.translate(boxW / 2, boxH / 2);

  const rand = seededRandom(input.seed ^ 0x51a3);
  const outerW = 0.035 * D;
  const innerW = 0.012 * D;
  const gap = 0.052 * D;

  if (input.shape === 'hex') {
    const rOuter = D / 2 - outerW / 2;
    const rInner = rOuter - gap;
    strokeJitteredHex(octx, rOuter, outerW, inkColor, rand);
    strokeHex(octx, rInner, innerW, inkColor);

    // 六边形顶部水平外圈文字
    const topY = -rInner * 0.54;
    const topMaxW = rInner * 1.36;
    if (input.ring) drawHexTopText(octx, input.ring, topY, topMaxW, D, inkColor);

    // 中心日期 + 上下细线
    drawCenterBand(octx, input.center, rInner * 1.44, D, inkColor);

    // 下方两颗小星 + 短横线
    const botY = rInner * 0.60;
    const starR = 0.036 * D;
    drawMiniStar(octx, -0.17 * D, botY, starR, inkColor);
    drawMiniStar(octx, 0.17 * D, botY, starR, inkColor);
    octx.save();
    octx.strokeStyle = inkColor;
    octx.lineWidth = innerW * 1.2;
    octx.lineCap = 'round';
    octx.beginPath();
    octx.moveTo(-0.08 * D, botY);
    octx.lineTo(0.08 * D, botY);
    octx.stroke();
    octx.restore();
  } else {
    const outerRx = rx - outerW / 2;
    const outerRy = ry - outerW / 2;
    const innerRx = outerRx - gap;
    const innerRy = outerRy - gap;

    strokeJitteredEllipse(octx, outerRx, outerRy, outerW, inkColor, rand);
    octx.save();
    octx.strokeStyle = inkColor;
    octx.lineWidth = innerW;
    octx.beginPath();
    octx.ellipse(0, 0, innerRx, innerRy, 0, 0, Math.PI * 2);
    octx.stroke();
    octx.restore();

    // 上半弧外圈文字（置于内圈再向内约 0.095D 的文字带上）
    const textRx = Math.max(outerW, innerRx - 0.095 * D);
    const textRy = Math.max(outerW, innerRy - 0.095 * D);
    if (input.ring) drawArcText(octx, input.ring, textRx, textRy, D, inkColor);

    // 下半弧两颗小星 + 中间短横弧线
    const starR = 0.034 * D;
    for (const deg of [62, 118]) {
      const a = (deg * Math.PI) / 180;
      drawMiniStar(octx, textRx * Math.cos(a), textRy * Math.sin(a), starR, inkColor);
    }
    octx.save();
    octx.strokeStyle = inkColor;
    octx.lineWidth = innerW * 1.3;
    octx.lineCap = 'round';
    octx.beginPath();
    octx.ellipse(0, 0, textRx, textRy, 0, (76 * Math.PI) / 180, (104 * Math.PI) / 180);
    octx.stroke();
    octx.restore();

    // 中心日期 + 上下细横线
    drawCenterBand(octx, input.center, innerRx * 1.44, D, inkColor);
  }

  // 低频缺墨镂空质感
  applyInkDistress(octx, rx, ry, D, input.seed);

  // 旋转后贴回主画布；对旋转后的外接框也做画布内钳制，避免边角被裁
  const rad = (input.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const rotHalfW = Math.min(input.canvas.w / 2, (rect.w * cos + rect.h * sin) / 2);
  const rotHalfH = Math.min(input.canvas.h / 2, (rect.w * sin + rect.h * cos) / 2);
  const cx = clamp(rect.x + rx, input.canvas.x + rotHalfW, input.canvas.x + input.canvas.w - rotHalfW);
  const cy = clamp(rect.y + ry, input.canvas.y + rotHalfH, input.canvas.y + input.canvas.h - rotHalfH);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rad);
  ctx.globalAlpha = 0.86;
  ctx.globalCompositeOperation = input.tone === 'dark' ? 'screen' : 'multiply';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(off, -boxW / 2, -boxH / 2, boxW, boxH);
  ctx.restore();

  off.width = off.height = 0;
};
