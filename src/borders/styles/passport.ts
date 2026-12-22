/**
 * 旅行护照：安全扭索底纹、签证式照片框、双语标签字段表、44 字符机读码、默认盖纪念章。
 * MRZ 仅以 P<VPA 开头，不含任何真实国家代码或机构名。
 */
import { t, type DictKey } from '../../i18n';
import { withAlpha } from '../draw/color';
import { drawPhoto } from '../draw/photo';
import { hairline } from '../draw/shapes';
import { drawTextInBox } from '../draw/text';
import { FONT_MONO, FONT_SANS, font } from '../fonts';
import type { BorderLayout, BorderStyleDef, DrawContext, LayoutParams, Rect } from '../types';

const K = {
  pad: 4.5,          // 页边距
  headerH: 3.4,      // 顶部栏高
  headerGap: 2.2,    // 顶栏与照片间距
  sideGap: 3.2,      // 侧排模式照片与字段表间距
  belowGap: 2.6,     // 下排模式照片与字段表间距
  fieldLabel: 1.6,   // 字段标签字号（≥ 1.6u）
  fieldVal: 2.2,     // 字段正文字号
  fieldH: 5.4,       // 单字段总高
  fieldGapY: 1.4,    // 字段行距
  fieldGapX: 2.8,    // 两列间距
  mrzGap: 2.6,       // 字段区与机读码间距
  mrzH: 5.6,         // 两行机读码区高
  mrzBase: 2.1,      // 机读码基准字号
} as const;

interface PassportPaper {
  bg: string;
  ink: string;
  muted: string;
  guilloche: string;
  line: string;
}

const PAPERS: Record<string, PassportPaper> = {
  mint: { bg: '#edf4ee', ink: '#1f332c', muted: '#577066', guilloche: '#588c75', line: '#b4c9bd' },
  rose: { bg: '#f6ecef', ink: '#39242b', muted: '#7a5a64', guilloche: '#a96d7f', line: '#d5bdc4' },
  sand: { bg: '#f5efe0', ink: '#352e22', muted: '#746854', guilloche: '#a38d62', line: '#d2c6ac' },
};

type DynamicFieldId = 'world' | 'visitor' | 'date' | 'region';
const DYNAMIC_FIELDS: readonly { id: DynamicFieldId; labelKey: DictKey; fallback: string }[] = [
  { id: 'world', labelKey: 'border.passport.label.world', fallback: 'WORLD' },
  { id: 'visitor', labelKey: 'border.passport.label.visitor', fallback: 'VISITOR' },
  { id: 'date', labelKey: 'border.passport.label.date', fallback: 'DATE' },
  { id: 'region', labelKey: 'border.passport.label.region', fallback: 'REGION' },
];

function safeLabel(key: DictKey, fallback: string): string {
  try { return t(key); } catch { return fallback; }
}

function resolveMode(p: Pick<LayoutParams, 'aspect' | 'options'>): 'below' | 'side' {
  const opt = String(p.options.layout);
  if (opt === 'below' || opt === 'side') return opt;
  return (p.aspect === 'portrait' || p.aspect === 'ultraTall') ? 'side' : 'below';
}

function activeFields(texts: Readonly<Record<string, string>>): typeof DYNAMIC_FIELDS[number][] {
  return DYNAMIC_FIELDS.filter(f => Boolean(texts[f.id]));
}

function layout(p: LayoutParams): BorderLayout {
  const { photoW, photoH, u, texts } = p;
  const pad = Math.round(K.pad * u);
  const mode = resolveMode(p);
  const fields = activeFields(texts);

  const headerTop = pad;
  const headerH = K.headerH * u;
  const photoY = Math.round(headerTop + headerH + K.headerGap * u);
  const photo: Rect = { x: pad, y: photoY, w: photoW, h: photoH };

  const boxes: BorderLayout['boxes'] = {};
  let pageInnerW = photoW;
  let bodyBottom = photoY + photoH;

  if (mode === 'side') {
    const sideW = fields.length > 0 ? Math.round(Math.max(24 * u, Math.min(34 * u, photoW * 0.48))) : 0;
    const gap = fields.length > 0 ? K.sideGap * u : 0;
    pageInnerW = Math.round(photoW + gap + sideW);
    const fx = pad + photoW + gap;
    let fy = photoY + 0.6 * u;
    for (const f of fields) {
      boxes[`field_${f.id}`] = { x: fx, y: fy, w: sideW, h: K.fieldH * u };
      fy += K.fieldH * u + K.fieldGapY * u;
    }
    if (fields.length > 0) bodyBottom = Math.max(bodyBottom, fy - K.fieldGapY * u);
  } else {
    if (fields.length > 0) {
      const colGap = K.fieldGapX * u;
      const cols = fields.length === 1 ? 1 : 2;
      const colW = (photoW - colGap * (cols - 1)) / cols;
      const startY = photoY + photoH + K.belowGap * u;
      fields.forEach((f, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        boxes[`field_${f.id}`] = {
          x: pad + col * (colW + colGap),
          y: startY + row * (K.fieldH * u + K.fieldGapY * u),
          w: colW,
          h: K.fieldH * u,
        };
      });
      const rows = Math.ceil(fields.length / cols);
      bodyBottom = startY + rows * K.fieldH * u + (rows - 1) * K.fieldGapY * u;
    }
  }

  // 顶部标题与编号
  const noW = Math.min(pageInnerW * 0.36, 18 * u);
  boxes.headerTitle = { x: pad, y: headerTop, w: Math.max(1, pageInnerW - noW - 1.5 * u), h: headerH };
  boxes.no = { x: pad + pageInnerW - noW, y: headerTop, w: noW, h: headerH };

  // 底部 44 字符两行机读码
  const mrzTop = bodyBottom + K.mrzGap * u;
  const mrzHidden = Boolean(p.hiddenSlots?.mrz);
  if (!mrzHidden) {
    boxes.mrz = { x: pad, y: mrzTop, w: pageInnerW, h: K.mrzH * u };
  }

  const width = Math.round(pageInnerW + pad * 2);
  const height = Math.round((mrzHidden ? mrzTop - K.mrzGap * u : mrzTop + K.mrzH * u) + pad);
  return { width, height, photo, boxes, photoRadius: 0, stampAnchorRect: photo, tone: 'light' };
}

/** 程序化扭索安全底纹（多组正弦叠加细线，透明度 12%，只画在页面背景） */
function drawGuilloche(ctx: CanvasRenderingContext2D, canvas: Rect, u: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = withAlpha(color, 0.12);
  ctx.lineWidth = Math.max(0.75, 0.06 * u);
  const stepX = Math.max(4, 1.4 * u);
  const rowStep = 5.4 * u;
  const amp1 = 2.0 * u;
  const amp2 = 0.85 * u;
  const freq1 = (Math.PI * 2) / (28 * u);
  const freq2 = (Math.PI * 2) / (9.5 * u);

  for (let baseY = canvas.y - rowStep; baseY <= canvas.y + canvas.h + rowStep; baseY += rowStep) {
    for (let phaseIdx = 0; phaseIdx < 2; phaseIdx++) {
      const pShift = phaseIdx * Math.PI * 0.65;
      ctx.beginPath();
      let first = true;
      for (let x = canvas.x; x <= canvas.x + canvas.w + stepX; x += stepX) {
        const y = baseY + Math.sin(x * freq1 + pShift) * amp1 + Math.cos(x * freq2 - pShift * 1.4) * amp2;
        if (first) { ctx.moveTo(x, y); first = false; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // 居中微弱安全花环底纹
  const cx = canvas.x + canvas.w * 0.62;
  const cy = canvas.y + canvas.h * 0.56;
  const rBase = Math.min(canvas.w, canvas.h) * 0.24;
  ctx.strokeStyle = withAlpha(color, 0.09);
  for (let ring = 0; ring < 3; ring++) {
    const rr = rBase * (0.72 + ring * 0.14);
    ctx.beginPath();
    const steps = 160;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const mod = 1 + 0.07 * Math.sin(a * (14 + ring * 4));
      const x = cx + Math.cos(a) * rr * mod;
      const y = cy + Math.sin(a) * rr * mod;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function mrzClean(s: string): string {
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '<')
    .replace(/<+/g, '<')
    .replace(/^<+|<+$/g, '');
}

function extractYYMMDD(dateStr: string): string {
  const m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(dateStr);
  if (!m) return '000000';
  return m[1].slice(-2) + m[2].padStart(2, '0') + m[3].padStart(2, '0');
}

function fitMrzLine(s: string): string {
  const clean = s.toUpperCase().replace(/[^A-Z0-9<]/g, '<');
  return clean.slice(0, 44).padEnd(44, '<');
}

function formatSerial(seed: number): string {
  return String(seed % 1000000).padStart(6, '0');
}

function buildMrzLines(d: DrawContext): [string, string] {
  if (d.texts.mrz && d.texts.mrz.trim()) {
    const raw = d.texts.mrz.trim().split(/\r?\n/);
    if (raw.length >= 2) return [fitMrzLine(raw[0]), fitMrzLine(raw[1])];
    const joined = raw[0];
    return [fitMrzLine(joined.slice(0, 44)), fitMrzLine(joined.slice(44))];
  }
  const rawWorld = d.hiddenSlots?.world ? '' : (d.texts.world || d.meta.world || 'MEMORY');
  const wClean = mrzClean(rawWorld) || (d.hiddenSlots?.world ? '' : 'MEMORY');
  const rawVisitor = d.hiddenSlots?.visitor ? '' : (d.texts.visitor || d.meta.author || '');
  const vClean = mrzClean(rawVisitor);
  const line1 = fitMrzLine(`P<VPA${wClean}${vClean ? `<<${vClean}` : ''}`);
  const serial = formatSerial(d.seed);
  const rawDate = d.hiddenSlots?.date ? '' : (d.texts.date || d.meta.date || '');
  const yymmdd = extractYYMMDD(rawDate);
  const check = String((d.seed >>> 4) % 10);
  const line2 = fitMrzLine(`VPA${serial}<<${yymmdd}${check}<<MEM`);
  return [line1, line2];
}

function draw(ctx: CanvasRenderingContext2D, d: DrawContext): void {
  const u = d.u;
  const pal = PAPERS[String(d.options.paper)] ?? PAPERS.mint;
  const { photo, boxes } = d.layout;

  // 1. 纸底 + 扭索安全底纹（照片区由照片盖住，绝不压照片）
  ctx.fillStyle = pal.bg;
  ctx.fillRect(d.canvas.x, d.canvas.y, d.canvas.w, d.canvas.h);
  drawGuilloche(ctx, d.canvas, u, pal.guilloche);

  const lw = hairline(u);

  // 2. 顶部栏：标题 + 自动/自定义编号 + 底分隔线
  if (boxes.headerTitle) {
    const title = safeLabel('border.passport.header', 'TRAVEL LOG · PASSPORT');
    drawTextInBox(ctx, title, boxes.headerTitle, {
      size: 1.75 * u, weight: 700, family: FONT_SANS, color: pal.muted, align: 'left',
      letterSpacing: '0.12em', minScale: 1.6 / 1.75,
    });
  }
  if (boxes.no) {
    const noLabel = safeLabel('border.passport.label.no', 'No.');
    const serial = `${noLabel} ${formatSerial(d.seed)}`;
    const noText = d.texts.no || serial;
    drawTextInBox(ctx, noText, boxes.no, {
      size: 1.75 * u, weight: 600, family: FONT_MONO, color: pal.ink, align: 'right',
      minScale: 1.6 / 1.75,
    });
  }
  if (boxes.headerTitle) {
    const ruleY = boxes.headerTitle.y + boxes.headerTitle.h + 0.4 * u;
    ctx.save();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(boxes.headerTitle.x, ruleY);
    ctx.lineTo(boxes.mrz.x + boxes.mrz.w, ruleY);
    ctx.stroke();
    ctx.restore();
  }

  // 3. 签证照片 + 细外框
  drawPhoto(ctx, d.photo, photo);
  ctx.save();
  ctx.strokeStyle = withAlpha(pal.ink, 0.28);
  ctx.lineWidth = lw;
  ctx.strokeRect(photo.x - lw * 0.5, photo.y - lw * 0.5, photo.w + lw, photo.h + lw);
  ctx.restore();

  // 4. 动态字段表（仅显示非空字段）
  for (const f of DYNAMIC_FIELDS) {
    const box = boxes[`field_${f.id}`];
    const val = d.texts[f.id];
    if (!box || !val) continue;
    const labelH = K.fieldLabel * 1.25 * u;
    const valH = K.fieldVal * 1.35 * u;
    const labelText = safeLabel(f.labelKey, f.fallback);

    drawTextInBox(ctx, labelText, { x: box.x, y: box.y, w: box.w, h: labelH }, {
      size: K.fieldLabel * u, weight: 600, family: FONT_SANS, color: pal.muted, align: 'left',
      letterSpacing: '0.07em', minScale: 1,
    });
    drawTextInBox(ctx, val, { x: box.x, y: box.y + labelH + 0.35 * u, w: box.w, h: valH }, {
      size: K.fieldVal * u, weight: 600, family: FONT_SANS, color: pal.ink, align: 'left', minScale: 0.75,
    });

    // 字段底细线
    ctx.save();
    ctx.strokeStyle = withAlpha(pal.line, 0.85);
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(box.x, box.y + box.h);
    ctx.lineTo(box.x + box.w, box.y + box.h);
    ctx.stroke();
    ctx.restore();
  }

  // 5. 底部两行 44 字符机读码（字号自适应铺满可用宽度）
  if (boxes.mrz && !d.hiddenSlots?.mrz) {
    const mb = boxes.mrz;
    const [line1, line2] = buildMrzLines(d);

    // 机读区顶部分隔虚线
    ctx.save();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = lw;
    ctx.setLineDash([0.7 * u, 0.5 * u]);
    ctx.beginPath();
    ctx.moveTo(mb.x, mb.y - 0.8 * u);
    ctx.lineTo(mb.x + mb.w, mb.y - 0.8 * u);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    const refSize = K.mrzBase * u;
    ctx.font = font(refSize, 500, FONT_MONO);
    const refW = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width, 1);
    // 让 44 字符精准铺满可用宽度（超宽图时按字符等距排布，避免只占左半边）
    const fitSize = Math.min(mb.h * 0.44, refSize * (mb.w / refW));
    ctx.font = font(fitSize, 500, FONT_MONO);
    ctx.fillStyle = withAlpha(pal.ink, 0.78);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const rowH = mb.h / 2;
    const cellW = mb.w / 44;
    for (let i = 0; i < 44; i++) {
      const cx = mb.x + cellW * (i + 0.5);
      ctx.fillText(line1[i] ?? '<', cx, mb.y + rowH * 0.5);
      ctx.fillText(line2[i] ?? '<', cx, mb.y + rowH * 1.5);
    }
    ctx.restore();
  }
}

export const passportStyle: BorderStyleDef = {
  id: 'passport',
  category: 'memory',
  labelKey: 'border.style.passport',
  descKey: 'border.styleDesc.passport',
  slots: [
    { id: 'world', labelKey: 'border.slot.passport.world', defaultTemplate: '{world}' },
    { id: 'visitor', labelKey: 'border.slot.passport.visitor', defaultTemplate: '{author}' },
    { id: 'date', labelKey: 'border.slot.passport.date', defaultTemplate: '{date}' },
    { id: 'region', labelKey: 'border.slot.passport.region', defaultTemplate: '{region}' },
    { id: 'no', labelKey: 'border.slot.passport.no', defaultTemplate: '' },
    { id: 'mrz', labelKey: 'border.slot.passport.mrz', defaultTemplate: '' },
  ],
  options: [
    {
      kind: 'choice', id: 'paper', labelKey: 'border.opt.passport.paper', default: 'mint',
      choices: [
        { id: 'mint', labelKey: 'border.opt.passport.paper.mint' },
        { id: 'rose', labelKey: 'border.opt.passport.paper.rose' },
        { id: 'sand', labelKey: 'border.opt.passport.paper.sand' },
      ],
    },
    {
      kind: 'choice', id: 'layout', labelKey: 'border.opt.passport.layout', default: 'auto',
      choices: [
        { id: 'auto', labelKey: 'border.opt.passport.layout.auto' },
        { id: 'below', labelKey: 'border.opt.passport.layout.below' },
        { id: 'side', labelKey: 'border.opt.passport.layout.side' },
      ],
    },
  ],
  stamp: { defaultEnabled: true, defaultAnchor: 'br' },
  fonts: [font(20, 600, FONT_SANS), font(20, 700, FONT_SANS), font(20, 500, FONT_MONO)],
  layout,
  draw,
};
