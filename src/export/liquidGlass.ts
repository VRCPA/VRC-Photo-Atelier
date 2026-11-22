/**
 * Apple Liquid Glass 视觉绘制工具（对比图分割线/角标 & 过程视频步骤胶囊共享）。
 *  - 所有尺寸以输出画面短边 u = min(W, H) / 100 计量，保证预览与 4K/8K 导出像素一致。
 *  - 采用真实局部背景采样 + 边缘拉伸防暗晕 + 高斯模糊提饱和 + 菲涅尔对角高光描边 + 自感知明暗对比度。
 */

export const GLASS_FONT_SANS =
  '"SF Pro Display", "SF Pro Text", "Inter Variable", -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans SC Variable", "Yu Gothic UI", "Microsoft YaHei UI", system-ui, sans-serif';

export type GlassRect = { x: number; y: number; w: number; h: number };

/** 角标与步骤提示框的表面材质风格 */
export type BadgeSurfaceStyle = 'glass' | 'frosted-dark' | 'frosted-light';

export interface GlassScratch {
  src: HTMLCanvasElement;
  sctx: CanvasRenderingContext2D | null;
  out: HTMLCanvasElement;
  octx: CanvasRenderingContext2D | null;
  lumaCanvas: HTMLCanvasElement;
  lumaCtx: CanvasRenderingContext2D | null;
}

export function createGlassScratch(): GlassScratch {
  const src = document.createElement('canvas');
  const out = document.createElement('canvas');
  const lumaCanvas = document.createElement('canvas');
  lumaCanvas.width = 16;
  lumaCanvas.height = 8;
  return {
    src,
    sctx: src.getContext('2d'),
    out,
    octx: out.getContext('2d'),
    lumaCanvas,
    lumaCtx: lumaCanvas.getContext('2d', { willReadFrequently: true }),
  };
}

export function disposeGlassScratch(scratch: GlassScratch | null | undefined): void {
  if (!scratch) return;
  scratch.src.width = scratch.src.height = 0;
  scratch.out.width = scratch.out.height = 0;
  scratch.lumaCanvas.width = scratch.lumaCanvas.height = 0;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** 采样主画布某矩形区域的平均感知亮度（0..1） */
export function sampleBackdropLuma(
  ctx: CanvasRenderingContext2D,
  rect: GlassRect,
  scratch?: GlassScratch,
): number {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const px = Math.max(0, Math.floor(rect.x));
  const py = Math.max(0, Math.floor(rect.y));
  const pw = Math.min(cw - px, Math.ceil(rect.w));
  const ph = Math.min(ch - py, Math.ceil(rect.h));
  if (pw < 1 || ph < 1) return 0.25;
  const lc = scratch?.lumaCanvas ?? (() => {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 8;
    return c;
  })();
  const lctx = scratch?.lumaCtx ?? lc.getContext('2d', { willReadFrequently: true });
  if (!lctx) return 0.25;
  try {
    lctx.clearRect(0, 0, 16, 8);
    lctx.drawImage(ctx.canvas, px, py, pw, ph, 0, 0, 16, 8);
    const data = lctx.getImageData(0, 0, 16, 8).data;
    let sum = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    }
    return count > 0 ? sum / count : 0.25;
  } catch {
    return 0.25;
  } finally {
    if (!scratch) lc.width = lc.height = 0;
  }
}

export interface LiquidGlassSurfaceOptions {
  radius: number;
  u: number;
  quality: 'preview' | 'export';
  /** 表面材质：液态玻璃 / HeroUI 深色平面磨砂 / 白色简约平面磨砂 */
  style?: BadgeSurfaceStyle;
  /** 0..1 外部阻尼亮度（用于视频防临界闪烁）；省略时自动采样 */
  luma?: number;
  /** 整体透明度（用于淡入淡出） */
  alpha?: number;
  scratch?: GlassScratch;
}

/** 从主画布局部裁切并做无黑边高斯磨砂模糊，绘制到当前已 clip 的路径内 */
function drawBackdropFrostedBlur(
  ctx: CanvasRenderingContext2D,
  rect: GlassRect,
  u: number,
  quality: 'preview' | 'export',
  blurScale: number,
  filterExtra: string,
  scratch?: GlassScratch,
): void {
  const px = Math.max(0, Math.floor(rect.x));
  const py = Math.max(0, Math.floor(rect.y));
  const pw = Math.min(ctx.canvas.width - px, Math.ceil(rect.w));
  const ph = Math.min(ctx.canvas.height - py, Math.ceil(rect.h));
  if (pw <= 1 || ph <= 1) return;

  const cap = quality === 'preview' ? 112 : 180;
  const k = Math.min(1, cap / Math.max(pw, ph));
  const sw = Math.max(2, Math.round(pw * k));
  const sh = Math.max(2, Math.round(ph * k));
  const blurPx = Math.max(2.2, blurScale * u * k);
  const pad = Math.ceil(blurPx * 2.2);
  const ow = sw + pad * 2;
  const oh = sh + pad * 2;

  const own = !scratch;
  const src = scratch?.src ?? document.createElement('canvas');
  const out = scratch?.out ?? document.createElement('canvas');
  if (src.width !== ow || src.height !== oh) {
    src.width = ow;
    src.height = oh;
  }
  if (out.width !== ow || out.height !== oh) {
    out.width = ow;
    out.height = oh;
  }
  const sctx = scratch?.sctx ?? src.getContext('2d');
  const octx = scratch?.octx ?? out.getContext('2d');
  if (sctx && octx) {
    sctx.imageSmoothingEnabled = true;
    sctx.clearRect(0, 0, ow, oh);
    // 先铺满以延展边缘色，再精确贴入中心区，杜绝边缘透明漏黑
    sctx.drawImage(ctx.canvas, px, py, pw, ph, 0, 0, ow, oh);
    sctx.drawImage(ctx.canvas, px, py, pw, ph, pad, pad, sw, sh);

    octx.save();
    octx.clearRect(0, 0, ow, oh);
    octx.filter = `blur(${blurPx.toFixed(1)}px) ${filterExtra}`.trim();
    octx.drawImage(src, 0, 0);
    octx.restore();

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(out, pad, pad, sw, sh, rect.x, rect.y, rect.w, rect.h);
  }
  if (own) {
    src.width = src.height = out.width = out.height = 0;
  }
}

/**
 * 绘制材质表面：
 *  - 'glass'：Apple Liquid Glass（强折射高饱和磨砂 + 顶部/底部曲面高光带 + 菲涅尔对角亮描边 + 背景亮度自适应）
 *  - 'frosted-dark'：HeroUI 简约深色平面磨砂（扁平深色半透磨砂 + 均匀 1px 微描边 + 无曲面反光）
 *  - 'frosted-light'：简约白色平面磨砂（扁平纯净白半透磨砂 + 均匀极细暗描边 + 深石墨文字）
 */
export function drawLiquidGlassSurface(
  ctx: CanvasRenderingContext2D,
  rect: GlassRect,
  opts: LiquidGlassSurfaceOptions,
): { luma: number; lightFactor: number; isFlat: boolean } {
  const { radius, u, quality, scratch } = opts;
  const surfaceStyle: BadgeSurfaceStyle = opts.style ?? 'glass';
  const alpha = clamp01(opts.alpha ?? 1);

  if (surfaceStyle === 'frosted-dark' || surfaceStyle === 'frosted-light') {
    const isLight = surfaceStyle === 'frosted-light';
    const lightFactor = isLight ? 1 : 0;
    const luma = isLight ? 0.9 : 0.1;
    if (alpha <= 0.005 || rect.w < 2 || rect.h < 2) return { luma, lightFactor, isFlat: true };

    const r = Math.max(0, Math.min(radius, rect.w / 2, rect.h / 2));
    ctx.save();
    ctx.globalAlpha *= alpha;

    // 1. HeroUI 克制柔和扁平投影
    ctx.save();
    ctx.shadowColor = isLight ? 'rgba(0, 0, 0, 0.11)' : 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = Math.max(3, (isLight ? 1.25 : 1.55) * u);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, 0.34 * u);
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.55)' : 'rgba(24, 24, 27, 0.55)';
    ctx.fill();
    ctx.restore();

    // 2. 平滑背景磨砂模糊（低饱和微柔焦，保持扁平高级质感）
    ctx.save();
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
    ctx.clip();
    drawBackdropFrostedBlur(
      ctx,
      rect,
      u,
      quality,
      1.15,
      isLight ? 'saturate(1.18) brightness(1.04)' : 'saturate(1.15)',
      scratch,
    );

    // 3. HeroUI 纯净半透明平面磨砂基底（无高光带、无反光渐变）
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.78)' : 'rgba(24, 24, 27, 0.74)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();

    // 4. 均匀极细 1px 平面描边（与 HeroUI --border / --hairline 令牌一致）
    const lw = Math.max(1, 0.08 * u);
    roundRectPath(ctx, rect.x + lw / 2, rect.y + lw / 2, rect.w - lw, rect.h - lw, Math.max(0, r - lw / 2));
    ctx.strokeStyle = isLight ? 'rgba(15, 20, 30, 0.10)' : 'rgba(255, 255, 255, 0.13)';
    ctx.lineWidth = lw;
    ctx.stroke();

    ctx.restore();
    return { luma, lightFactor, isFlat: true };
  }

  // 默认 'glass'：Apple Liquid Glass 光学材质
  const luma = opts.luma ?? sampleBackdropLuma(ctx, rect, scratch);
  const lightFactor = smoothstep(0.56, 0.74, luma);
  if (alpha <= 0.005 || rect.w < 2 || rect.h < 2) return { luma, lightFactor, isFlat: false };

  const r = Math.max(0, Math.min(radius, rect.w / 2, rect.h / 2));

  ctx.save();
  ctx.globalAlpha *= alpha;

  // 1. 双层柔和环境阴影（大弥散 + 微接触影，避免脏黑边）
  ctx.save();
  ctx.shadowColor = `rgba(0, 0, 0, ${lerp(0.30, 0.16, lightFactor).toFixed(3)})`;
  ctx.shadowBlur = Math.max(4, 1.9 * u);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.max(1, 0.48 * u);
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
  ctx.fillStyle = lightFactor > 0.5 ? 'rgba(255, 255, 255, 0.18)' : 'rgba(16, 18, 24, 0.22)';
  ctx.fill();
  ctx.restore();

  // 2. 真实背景裁切采样 + 边缘延展防黑晕 + 高斯模糊 + 色彩提饱和
  ctx.save();
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
  ctx.clip();
  const bright = lerp(1.04, 1.07, lightFactor).toFixed(2);
  drawBackdropFrostedBlur(ctx, rect, u, quality, 1.35, `saturate(1.65) brightness(${bright})`, scratch);

  // 3. 自感知明暗基底着色层（亮底清透冷白 / 暗底幽透石墨）
  const baseR = Math.round(lerp(18, 250, lightFactor));
  const baseG = Math.round(lerp(20, 252, lightFactor));
  const baseB = Math.round(lerp(26, 255, lightFactor));
  const baseA = lerp(0.30, 0.42, lightFactor);
  ctx.fillStyle = `rgba(${baseR}, ${baseG}, ${baseB}, ${baseA.toFixed(3)})`;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  // 4. 顶部内部柔光镜面高光（Liquid Glass 标志性曲面光泽）
  const topH = rect.h * 0.48;
  const topGrad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + topH);
  topGrad.addColorStop(0, `rgba(255, 255, 255, ${lerp(0.24, 0.56, lightFactor).toFixed(3)})`);
  topGrad.addColorStop(0.55, `rgba(255, 255, 255, ${lerp(0.06, 0.16, lightFactor).toFixed(3)})`);
  topGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(rect.x, rect.y, rect.w, topH);

  // 底部微折射反光带
  const botH = rect.h * 0.24;
  const botGrad = ctx.createLinearGradient(rect.x, rect.y + rect.h - botH, rect.x, rect.y + rect.h);
  botGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  botGrad.addColorStop(1, `rgba(255, 255, 255, ${lerp(0.11, 0.24, lightFactor).toFixed(3)})`);
  ctx.fillStyle = botGrad;
  ctx.fillRect(rect.x, rect.y + rect.h - botH, rect.w, botH);
  ctx.restore();

  // 5. 菲涅尔对角高光细描边（左上强高光 → 侧面柔和 → 右下折射反光）
  const lw = Math.max(1, 0.09 * u);
  const rimGrad = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
  rimGrad.addColorStop(0, `rgba(255, 255, 255, ${lerp(0.60, 0.84, lightFactor).toFixed(3)})`);
  rimGrad.addColorStop(0.45, `rgba(255, 255, 255, ${lerp(0.16, 0.34, lightFactor).toFixed(3)})`);
  rimGrad.addColorStop(1, `rgba(255, 255, 255, ${lerp(0.36, 0.58, lightFactor).toFixed(3)})`);
  roundRectPath(ctx, rect.x + lw / 2, rect.y + lw / 2, rect.w - lw, rect.h - lw, Math.max(0, r - lw / 2));
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = lw;
  ctx.stroke();

  // 顶缘极纤细镜面光弧
  if (rect.w > r * 2.1) {
    ctx.beginPath();
    ctx.moveTo(rect.x + r, rect.y + lw);
    ctx.lineTo(rect.x + rect.w - r, rect.y + lw);
    ctx.strokeStyle = `rgba(255, 255, 255, ${lerp(0.42, 0.72, lightFactor).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.75, lw * 0.75);
    ctx.stroke();
  }

  // 亮背景下增加一条极浅外缘细线，保证白底照片上仍有精致玻璃轮廓
  if (lightFactor > 0.35) {
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
    ctx.strokeStyle = `rgba(15, 20, 30, ${(0.12 * lightFactor).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.75, lw * 0.65);
    ctx.stroke();
  }

  ctx.restore();
  return { luma, lightFactor, isFlat: false };
}

/** 材质文字配色（平面磨砂去掉阴影更利落，液态玻璃保留微衬托） */
export function glassTextStyle(lightFactor: number, isFlat = false) {
  if (isFlat) {
    const isLight = lightFactor > 0.5;
    return {
      primary: isLight ? 'rgba(29, 29, 31, 0.94)' : 'rgba(245, 245, 247, 0.96)',
      secondary: isLight ? 'rgba(29, 29, 31, 0.54)' : 'rgba(245, 245, 247, 0.58)',
      shadow: 'transparent',
    };
  }
  const c = Math.round(lerp(255, 18, lightFactor));
  const subA = lerp(0.68, 0.58, lightFactor);
  return {
    primary: `rgba(${c}, ${c}, ${c}, ${lerp(0.96, 0.92, lightFactor).toFixed(3)})`,
    secondary: `rgba(${c}, ${c}, ${c}, ${subA.toFixed(3)})`,
    shadow: lightFactor < 0.5
      ? `rgba(0, 0, 0, ${(0.34 * (1 - lightFactor)).toFixed(3)})`
      : 'rgba(255, 255, 255, 0.25)',
  };
}

export interface CompareChromeOptions {
  splitPos: number; // 0..1
  lineWidth: 'none' | 'thin' | 'medium' | 'thick';
  lineStyle: 'white' | 'glass' | 'dark';
  badgeStyle?: BadgeSurfaceStyle;
  showHandle: boolean;
  showLabels: boolean;
  labelPosition: 'top' | 'bottom';
  beforeText: string;
  afterText: string;
  quality: 'preview' | 'export';
  scratch?: GlassScratch;
}

export interface CompareLabelLayout {
  beforeRect: GlassRect | null;
  afterRect: GlassRect | null;
  fontSize: number;
  padX: number;
}

/** 纯函数：计算对比图两侧角标位置与防压线自动避让（单测可直接覆盖） */
export function computeCompareLabelLayout(
  width: number,
  height: number,
  splitPos: number,
  labelPosition: 'top' | 'bottom',
  beforeTextWidth: number,
  afterTextWidth: number,
): CompareLabelLayout {
  const u = Math.min(width, height) / 100;
  const fontSize = Math.max(12, Math.round(2.65 * u));
  const pillH = Math.max(28, Math.round(5.0 * u));
  const padX = Math.max(12, Math.round(2.1 * u));
  const margin = Math.max(14, Math.round(2.8 * u));
  const splitX = width * clamp01(splitPos);
  const gap = Math.max(10, Math.round(1.6 * u));
  const y = labelPosition === 'top' ? margin : height - margin - pillH;

  const bw = Math.round(beforeTextWidth + padX * 2);
  const aw = Math.round(afterTextWidth + padX * 2);

  const beforeFits = margin + bw + gap <= splitX;
  const afterFits = width - margin - aw - gap >= splitX;

  return {
    beforeRect: beforeFits ? { x: margin, y, w: bw, h: pillH } : null,
    afterRect: afterFits ? { x: width - margin - aw, y, w: aw, h: pillH } : null,
    fontSize,
    padX,
  };
}

/** 绘制对比图分割线、苹果液态玻璃手柄与「修改前 / 修改后」液态玻璃角标 */
export function drawCompareChrome(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: CompareChromeOptions,
): void {
  const u = Math.min(width, height) / 100;
  const splitX = Math.round(width * clamp01(opts.splitPos));

  // 1. 分割线
  const widthMap = { none: 0, thin: 0.16, medium: 0.28, thick: 0.44 } as const;
  const lw = opts.lineWidth === 'none' ? 0 : Math.max(1, Math.round(widthMap[opts.lineWidth] * u));
  if (lw > 0) {
    ctx.save();
    if (opts.lineStyle === 'white') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = Math.max(3, 0.85 * u);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fillRect(splitX - lw / 2, 0, lw, height);
    } else if (opts.lineStyle === 'dark') {
      ctx.shadowColor = 'rgba(255, 255, 255, 0.35)';
      ctx.shadowBlur = Math.max(3, 0.7 * u);
      ctx.fillStyle = 'rgba(18, 20, 24, 0.88)';
      ctx.fillRect(splitX - lw / 2, 0, lw, height);
    } else {
      // 液态磨砂白线：柔光核 + 双侧极细玻璃边缘
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = Math.max(4, 1.1 * u);
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
      grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.92)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0.55)');
      ctx.fillStyle = grad;
      ctx.fillRect(splitX - lw / 2, 0, lw, height);
    }
    ctx.restore();
  }

  // 2. 中心圆胶囊手柄（跟随角标材质风格）
  const badgeStyle: BadgeSurfaceStyle = opts.badgeStyle ?? 'glass';
  if (opts.showHandle) {
    const hw = Math.max(42, Math.round(7.0 * u));
    const hh = Math.max(30, Math.round(4.8 * u));
    const hr: GlassRect = {
      x: Math.round(splitX - hw / 2),
      y: Math.round(height / 2 - hh / 2),
      w: hw,
      h: hh,
    };
    const { lightFactor, isFlat } = drawLiquidGlassSurface(ctx, hr, {
      radius: hh / 2,
      u,
      quality: opts.quality,
      style: badgeStyle,
      scratch: opts.scratch,
    });
    const style = glassTextStyle(lightFactor, isFlat);
    const cy = hr.y + hr.h / 2;
    const arm = Math.max(3.8, 0.7 * u);
    const offset = Math.max(5.5, 1.1 * u);
    ctx.save();
    ctx.strokeStyle = style.primary;
    ctx.lineWidth = Math.max(1.6, 0.28 * u);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 左尖角 ‹
    ctx.beginPath();
    ctx.moveTo(splitX - offset + arm * 0.65, cy - arm);
    ctx.lineTo(splitX - offset - arm * 0.35, cy);
    ctx.lineTo(splitX - offset + arm * 0.65, cy + arm);
    // 右尖角 ›
    ctx.moveTo(splitX + offset - arm * 0.65, cy - arm);
    ctx.lineTo(splitX + offset + arm * 0.35, cy);
    ctx.lineTo(splitX + offset - arm * 0.65, cy + arm);
    ctx.stroke();
    ctx.restore();
  }

  // 3. 「修改前 / 修改后」角标
  if (opts.showLabels) {
    const fontSize = Math.max(12, Math.round(2.65 * u));
    ctx.save();
    ctx.font = `600 ${fontSize}px ${GLASS_FONT_SANS}`;
    const bw = ctx.measureText(opts.beforeText).width;
    const aw = ctx.measureText(opts.afterText).width;
    ctx.restore();

    const layout = computeCompareLabelLayout(width, height, opts.splitPos, opts.labelPosition, bw, aw);
    const drawTag = (rect: GlassRect | null, text: string) => {
      if (!rect) return;
      const { lightFactor, isFlat } = drawLiquidGlassSurface(ctx, rect, {
        radius: rect.h / 2,
        u,
        quality: opts.quality,
        style: badgeStyle,
        scratch: opts.scratch,
      });
      const style = glassTextStyle(lightFactor, isFlat);
      ctx.save();
      ctx.font = `600 ${layout.fontSize}px ${GLASS_FONT_SANS}`;
      ctx.fillStyle = style.primary;
      if (!isFlat) {
        ctx.shadowColor = style.shadow;
        ctx.shadowBlur = Math.max(2, 0.3 * u);
        ctx.shadowOffsetY = Math.max(0.5, 0.08 * u);
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, rect.x + rect.w / 2, rect.y + rect.h / 2 + layout.fontSize * 0.03);
      ctx.restore();
    };
    drawTag(layout.beforeRect, opts.beforeText);
    drawTag(layout.afterRect, opts.afterText);
  }
}

export type BadgePosition = 'bottom-left' | 'top-left' | 'bottom-right' | 'bottom-center';

export interface TimelapseBadgeFrame {
  /** 当前步骤主文案 */
  label: string;
  /** 过渡前的旧步骤文案（有值且 transition < 1 时执行 Apple 纵向平滑交叉淡入淡出） */
  prevLabel?: string;
  /** 步骤切换过渡进度 0..1 */
  transition: number;
  /** 步骤编号，如 "03 / 07"（空字符串表示不显示序号） */
  counter?: string;
  /** 整段视频总进度 0..1（用于底部极细光轨） */
  overallProgress: number;
  /** 当前步骤进度 0..1（用于指示点柔光呼吸） */
  stageProgress: number;
  /** 整体显隐透明度 0..1 */
  alpha?: number;
  position: BadgePosition;
  style?: BadgeSurfaceStyle;
  quality: 'preview' | 'export';
  /** 外部平滑阻尼亮度（防止视频逐帧采样在阈值处跳变） */
  luma?: number;
  scratch?: GlassScratch;
}

/**
 * 绘制过程视频角落的 Apple Liquid Glass 动态步骤悬浮块：
 *  - 真实背景二次模糊提饱和 + 菲涅尔对角描边 + 自感知明暗
 *  - 胶囊宽度随文案平滑伸缩（Width Morphing）
 *  - 文字纵向微距位移 + 交叉淡入淡出
 *  - 紧贴底缘内弧的极细液态光带进度条
 */
export function drawTimelapseBadge(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: TimelapseBadgeFrame,
): number {
  const alpha = clamp01(frame.alpha ?? 1);
  if (alpha <= 0.005) return frame.luma ?? 0.25;

  const u = Math.min(width, height) / 100;
  const fontSize = Math.max(13, Math.round(2.65 * u));
  const counterSize = Math.max(11, Math.round(2.05 * u));
  const pillH = Math.max(34, Math.round(5.45 * u));
  const padX = Math.max(16, Math.round(2.4 * u));
  const margin = Math.max(16, Math.round(3.2 * u));
  const dotR = Math.max(3.0, 0.44 * u);
  const dotGap = Math.max(9, 1.3 * u);
  const counterGap = Math.max(12, 1.65 * u);

  ctx.save();
  ctx.font = `600 ${fontSize}px ${GLASS_FONT_SANS}`;
  const curTextW = ctx.measureText(frame.label).width;
  const prevTextW = frame.prevLabel ? ctx.measureText(frame.prevLabel).width : curTextW;
  ctx.font = `500 ${counterSize}px ${GLASS_FONT_SANS}`;
  const counterW = frame.counter ? ctx.measureText(frame.counter).width : 0;
  ctx.restore();

  const tr = clamp01(frame.transition);
  const morphT = tr * tr * (3 - 2 * tr);
  const labelW = lerp(prevTextW, curTextW, morphT);
  const counterBlockW = frame.counter ? counterGap + counterW : 0;
  const maxPillW = Math.max(120, width - margin * 2);
  const pillW = Math.min(maxPillW, Math.round(padX * 2 + dotR * 2 + dotGap + labelW + counterBlockW));

  let x = margin;
  let y = height - margin - pillH;
  if (frame.position === 'top-left') {
    x = margin;
    y = margin;
  } else if (frame.position === 'bottom-right') {
    x = width - margin - pillW;
    y = height - margin - pillH;
  } else if (frame.position === 'bottom-center') {
    x = Math.round((width - pillW) / 2);
    y = height - margin - pillH;
  }

  const rect: GlassRect = { x, y, w: pillW, h: pillH };
  const surfaceStyle: BadgeSurfaceStyle = frame.style ?? 'glass';
  const measuredLuma = surfaceStyle === 'glass' ? sampleBackdropLuma(ctx, rect, frame.scratch) : (surfaceStyle === 'frosted-light' ? 0.9 : 0.1);
  const effectiveLuma = frame.luma !== undefined ? frame.luma : measuredLuma;

  const { lightFactor, isFlat } = drawLiquidGlassSurface(ctx, rect, {
    radius: pillH / 2,
    u,
    quality: frame.quality,
    style: surfaceStyle,
    luma: effectiveLuma,
    alpha,
    scratch: frame.scratch,
  });

  const style = glassTextStyle(lightFactor, isFlat);
  const cy = rect.y + rect.h * 0.48;

  ctx.save();
  ctx.globalAlpha *= alpha;
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, pillH / 2);
  ctx.clip();

  // 左侧指示点（液态玻璃带柔和呼吸光晕；HeroUI 平面磨砂采用干净克制的微光点）
  const dotX = rect.x + padX + dotR;
  const pulse = 0.72 + 0.28 * Math.sin(frame.stageProgress * Math.PI);
  ctx.save();
  if (!isFlat) {
    ctx.beginPath();
    ctx.arc(dotX, cy, dotR * 1.9, 0, Math.PI * 2);
    ctx.fillStyle = lightFactor > 0.5
      ? `rgba(10, 132, 255, ${(0.22 * pulse).toFixed(3)})`
      : `rgba(125, 211, 252, ${(0.28 * pulse).toFixed(3)})`;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(dotX, cy, dotR, 0, Math.PI * 2);
  ctx.fillStyle = isFlat
    ? (lightFactor > 0.5 ? '#0071e3' : '#0a84ff')
    : (lightFactor > 0.5 ? 'rgba(0, 113, 227, 0.95)' : 'rgba(255, 255, 255, 0.96)');
  ctx.fill();
  ctx.restore();

  // 中间步骤文字（纵向平滑位移 + 交叉淡化）
  const textX = dotX + dotR + dotGap;
  const slideDist = Math.max(4, fontSize * 0.42);
  ctx.font = `600 ${fontSize}px ${GLASS_FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (!isFlat) {
    ctx.shadowColor = style.shadow;
    ctx.shadowBlur = Math.max(2, 0.28 * u);
    ctx.shadowOffsetY = Math.max(0.5, 0.08 * u);
  }

  if (frame.prevLabel && frame.prevLabel !== frame.label && tr < 0.999) {
    ctx.save();
    ctx.globalAlpha *= (1 - morphT);
    ctx.fillStyle = style.primary;
    ctx.fillText(frame.prevLabel, textX, cy - slideDist * morphT + fontSize * 0.03);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha *= morphT;
    ctx.fillStyle = style.primary;
    ctx.fillText(frame.label, textX, cy + slideDist * (1 - morphT) + fontSize * 0.03);
    ctx.restore();
  } else {
    ctx.fillStyle = style.primary;
    ctx.fillText(frame.label, textX, cy + fontSize * 0.03);
  }

  // 右侧微分隔竖线 + 步骤序号
  if (frame.counter) {
    const sepX = rect.x + rect.w - padX - counterW - counterGap * 0.5;
    const sepH = pillH * 0.36;
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = lightFactor > 0.5 ? 'rgba(18, 20, 26, 0.14)' : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = Math.max(1, 0.08 * u);
    ctx.beginPath();
    ctx.moveTo(sepX, cy - sepH / 2);
    ctx.lineTo(sepX, cy + sepH / 2);
    ctx.stroke();

    ctx.font = `500 ${counterSize}px ${GLASS_FONT_SANS}`;
    ctx.fillStyle = style.secondary;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(frame.counter, rect.x + rect.w - padX, cy + counterSize * 0.03);
    ctx.restore();
  }

  // 底缘极细进度条（稳居底边直线段内，与边缘留出呼吸缝隙）
  const barInset = pillH * 0.56;
  const barTrackW = Math.max(0, rect.w - barInset * 2);
  if (barTrackW > 8) {
    const barH = Math.max(1.5, 0.17 * u);
    const barY = rect.y + rect.h - barH - Math.max(2.6, 0.36 * u);
    const fillW = barTrackW * clamp01(frame.overallProgress);
    ctx.save();
    ctx.shadowColor = 'transparent';
    roundRectPath(ctx, rect.x + barInset, barY, barTrackW, barH, barH / 2);
    ctx.fillStyle = lightFactor > 0.5 ? 'rgba(29, 29, 31, 0.10)' : 'rgba(255, 255, 255, 0.13)';
    ctx.fill();
    if (fillW > 1) {
      roundRectPath(ctx, rect.x + barInset, barY, fillW, barH, barH / 2);
      if (isFlat) {
        ctx.fillStyle = lightFactor > 0.5 ? 'rgba(0, 113, 227, 0.86)' : 'rgba(245, 245, 247, 0.84)';
      } else {
        const barGrad = ctx.createLinearGradient(rect.x + barInset, barY, rect.x + barInset + fillW, barY);
        if (lightFactor > 0.5) {
          barGrad.addColorStop(0, 'rgba(0, 113, 227, 0.55)');
          barGrad.addColorStop(1, 'rgba(0, 113, 227, 0.95)');
        } else {
          barGrad.addColorStop(0, 'rgba(255, 255, 255, 0.50)');
          barGrad.addColorStop(1, 'rgba(255, 255, 255, 0.96)');
        }
        ctx.fillStyle = barGrad;
      }
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();
  return measuredLuma;
}
