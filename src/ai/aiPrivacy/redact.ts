/**
 * AI 隐私遮挡出图管线：
 *  - buildAiView：7 步固定决策顺序，失败默认安全（扣图），原 ImageData 永不被修改
 *  - renderPhotoOutput：离屏渲染任意照片当前编辑结果（供漫画与 AI 可见范围对话框使用）
 *  - aiViewContent：生成发给 MCP 客户端的 [text?, image?] 内容数组
 */
import type { CropSettings, PhotoAiPrivacy, PhotoItem } from '../../types/editor';
import type { AiPrivacySettings } from '../../settings/settings';
import type { McpContent } from '../../platform/bridge';
import type { AiViewReport, CensorBox, RatingResult } from './types';
import { getSettings } from '../../settings/settings';
import { ensureModels, modelInstalled } from '../optionalModels';
import { sourceToOutput } from '../../engine/geometry';
import { WebGLPhotoEngine } from '../../engine/WebGLEngine';
import { loadEditedPhoto, renderEditedPhoto } from '../../pipeline/editedPhoto';
import { detectCensors, classifyRating } from './detect';
import { AIP_PARAMS, imageStats, padBox, resolveAiPrivacyMode } from './pure';

export interface NormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BuildAiViewInput {
  image: ImageData;
  photo: { width: number; height: number; aiPrivacy?: PhotoAiPrivacy } | null;
  crop: CropSettings | null; // null = image 就是原图坐标
  region?: NormRect;         // image 是输出画面的哪一部分
  fullFrame?: () => ImageData; // 有 region 时提供整幅 1024px 渲染
}

export interface BuildAiViewDeps {
  getPrivacySettings: () => AiPrivacySettings;
  ensureModels: () => Promise<void>;
  isModelInstalled: () => boolean;
  detectCensors: (img: ImageData, threshold: number) => Promise<CensorBox[]>;
  classifyRating: (img: ImageData) => Promise<RatingResult>;
  onWarn?: (message: string) => void;
}

interface FillSpec {
  sample: NormRect;
  fill: NormRect;
  source: 'manual' | 'auto';
  fullSample?: NormRect;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const exceedsOrInvalid = (score: number, threshold: number) => !Number.isFinite(score) || score >= threshold;

function cloneImageData(img: ImageData): ImageData {
  const copy = new Uint8ClampedArray(img.data);
  return typeof ImageData === 'function'
    ? new ImageData(copy, img.width, img.height)
    : ({ data: copy, width: img.width, height: img.height } as ImageData);
}

/** 把输出画面中的归一化矩形换算到 region 子区域内的 0..1 坐标；完全落在外面时返回 null */
function mapIntoRegion(rect: NormRect, region?: NormRect): NormRect | null {
  let x1 = rect.x;
  let y1 = rect.y;
  let x2 = rect.x + rect.w;
  let y2 = rect.y + rect.h;
  if (region) {
    if (region.w <= 0 || region.h <= 0) return null;
    x1 = (x1 - region.x) / region.w;
    x2 = (x2 - region.x) / region.w;
    y1 = (y1 - region.y) / region.h;
    y2 = (y2 - region.y) / region.h;
  }
  const cx1 = clamp01(x1);
  const cy1 = clamp01(y1);
  const cx2 = clamp01(x2);
  const cy2 = clamp01(y2);
  if (cx2 <= cx1 || cy2 <= cy1) return null;
  return { x: cx1, y: cy1, w: cx2 - cx1, h: cy2 - cy1 };
}

/** 原图归一化手动框 → 输出坐标（四角 sourceToOutput 取外接矩形）→ region 坐标 */
function mapManualRect(
  rect: NormRect,
  srcW: number,
  srcH: number,
  crop: CropSettings | null,
): NormRect | null {
  let outRect: NormRect;
  if (crop) {
    const w = srcW > 0 ? srcW : 1;
    const h = srcH > 0 ? srcH : 1;
    const corners = [
      sourceToOutput({ x: rect.x, y: rect.y }, w, h, crop),
      sourceToOutput({ x: rect.x + rect.w, y: rect.y }, w, h, crop),
      sourceToOutput({ x: rect.x, y: rect.y + rect.h }, w, h, crop),
      sourceToOutput({ x: rect.x + rect.w, y: rect.y + rect.h }, w, h, crop),
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
    outRect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  } else {
    outRect = rect;
  }
  return mapIntoRegion(outRect);
}

function applyManual(
  photo: { width: number; height: number; aiPrivacy?: PhotoAiPrivacy } | null,
  fallbackW: number,
  fallbackH: number,
  crop: CropSettings | null,
  region?: NormRect,
): FillSpec[] {
  const rects = photo?.aiPrivacy?.rects;
  if (!rects || rects.length === 0) return [];
  const srcW = photo && photo.width > 0 ? photo.width : fallbackW;
  const srcH = photo && photo.height > 0 ? photo.height : fallbackH;
  const specs: FillSpec[] = [];
  for (const r of rects) {
    const fullSample = mapManualRect(r, srcW, srcH, crop);
    const mapped = fullSample && mapIntoRegion(fullSample, region);
    if (mapped) {
      specs.push({ sample: mapped, fill: mapped, source: 'manual', fullSample });
    }
  }
  return specs;
}

function meanColor(img: ImageData, rect: NormRect): [number, number, number] {
  const { width, height, data } = img;
  const x0 = Math.min(width - 1, Math.round(rect.x * width));
  const y0 = Math.min(height - 1, Math.round(rect.y * height));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.round((rect.x + rect.w) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.round((rect.y + rect.h) * height)));
  const area = (x1 - x0) * (y1 - y0);
  let r = 0;
  let g = 0;
  let b = 0;
  for (let y = y0; y < y1; y++) {
    let i = (y * width + x0) * 4;
    for (let x = x0; x < x1; x++, i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
  }
  return [Math.round(r / area), Math.round(g / area), Math.round(b / area)];
}

/** 手动框仅保留四块平均色并平滑过渡，局部预览沿用整图模糊结果。自动框使用纯色。 */
function fillRegions(
  orig: ImageData,
  target: ImageData,
  specs: readonly FillSpec[],
  fullFrame?: { image: ImageData; region: NormRect },
): AiViewReport['regions'] {
  const { width: w, height: h } = orig;
  const dstData = target.data;
  const out: AiViewReport['regions'] = [];

  for (const spec of specs) {
    const fullSample = spec.fullSample;
    const full = fullSample && fullFrame;
    const source = full ? full.image : orig;
    const sample = full ? fullSample : spec.sample;
    const [mr, mg, mb] = meanColor(source, sample);
    const meanLuma = Math.round(0.2126 * mr + 0.7152 * mg + 0.0722 * mb);
    const halfW = sample.w / 2;
    const halfH = sample.h / 2;
    const colors = spec.source === 'manual' ? [
      meanColor(source, { x: sample.x, y: sample.y, w: halfW, h: halfH }),
      meanColor(source, { x: sample.x + halfW, y: sample.y, w: halfW, h: halfH }),
      meanColor(source, { x: sample.x, y: sample.y + halfH, w: halfW, h: halfH }),
      meanColor(source, { x: sample.x + halfW, y: sample.y + halfH, w: halfW, h: halfH }),
    ] : null;
    const frame = full ? full.region : { x: 0, y: 0, w: 1, h: 1 };

    const dx0 = Math.max(0, Math.floor(spec.fill.x * w));
    const dy0 = Math.max(0, Math.floor(spec.fill.y * h));
    const dx1 = Math.min(w, Math.ceil((spec.fill.x + spec.fill.w) * w));
    const dy1 = Math.min(h, Math.ceil((spec.fill.y + spec.fill.h) * h));
    for (let y = dy0; y < dy1; y++) {
      let off = (y * w + dx0) * 4;
      const v = clamp01((frame.y + (y + 0.5) * frame.h / h - sample.y) / sample.h);
      for (let x = dx0; x < dx1; x++, off += 4) {
        if (colors) {
          const u = clamp01((frame.x + (x + 0.5) * frame.w / w - sample.x) / sample.w);
          for (let c = 0; c < 3; c++) {
            const top = colors[0][c] * (1 - u) + colors[1][c] * u;
            const bottom = colors[2][c] * (1 - u) + colors[3][c] * u;
            dstData[off + c] = top * (1 - v) + bottom * v;
          }
        } else {
          dstData[off] = mr;
          dstData[off + 1] = mg;
          dstData[off + 2] = mb;
        }
        dstData[off + 3] = 255;
      }
    }

    out.push({
      x: spec.fill.x,
      y: spec.fill.y,
      w: spec.fill.w,
      h: spec.fill.h,
      source: spec.source,
      meanRgb: [mr, mg, mb],
      meanLuma,
    });
  }
  return out;
}

/** 漫画中被扣下的照片使用整张照片的平均色占位。 */
export function averageColorImage(image: ImageData): ImageData {
  const copy = cloneImageData(image);
  const full: NormRect = { x: 0, y: 0, w: 1, h: 1 };
  fillRegions(image, copy, [{ sample: full, fill: full, source: 'auto' }]);
  return copy;
}

/**
 * 供漫画单格预处理使用：只应用该照片的手动隐私设置。
 * - 无手动设置时返回 null（调用方保留原图不做拷贝）
 * - block = true：整张图填为平均色
 * - rects 非空：按 crop 映射后模糊标记区域
 */
export function applyManualToImage(
  image: ImageData,
  photo: { width: number; height: number; aiPrivacy?: PhotoAiPrivacy },
  crop: CropSettings | null,
): ImageData | null {
  const ap = photo.aiPrivacy;
  if (ap?.block) return averageColorImage(image);
  const specs = applyManual(photo, image.width, image.height, crop);
  if (specs.length === 0) return null;
  const copy = cloneImageData(image);
  fillRegions(image, copy, specs);
  return copy;
}

/** 可注入依赖的 7 步隐私决策核心（方便 Node 单元测试覆盖所有分支） */
export async function buildAiViewWithDeps(
  input: BuildAiViewInput,
  deps: BuildAiViewDeps,
): Promise<AiViewReport> {
  const orig = input.image;
  const stats = imageStats(orig.data, orig.width, orig.height);

  // 1. 用户勾选「禁止发送图像」→ 直接扣图
  if (input.photo?.aiPrivacy?.block) {
    return {
      image: null,
      withheld: 'blocked_by_user',
      manualRegions: 0,
      autoRegions: 0,
      regions: [],
      stats,
    };
  }

  let working: ImageData = orig;
  const regions: AiViewReport['regions'] = [];
  let manualCount = 0;
  let fullImage: ImageData | undefined;

  try {
    // 2. 手动框（不外扩；无有效框时不拷贝原图）
    const manualSpecs = applyManual(input.photo, orig.width, orig.height, input.crop, input.region);
    if (manualSpecs.length > 0) {
      working = cloneImageData(orig);
      if (input.region && input.fullFrame) fullImage = input.fullFrame();
      const fullFrame = fullImage && input.region ? { image: fullImage, region: input.region } : undefined;
      regions.push(...fillRegions(orig, working, manualSpecs, fullFrame));
      manualCount = manualSpecs.length;
    }

    // 3. 自动遮挡关闭 → 结束，发图
    const privacy = deps.getPrivacySettings();
    if (resolveAiPrivacyMode(privacy, input.photo?.aiPrivacy) === 'manual') {
      return {
        image: working,
        withheld: null,
        manualRegions: manualCount,
        autoRegions: 0,
        regions,
        stats,
      };
    }

    // 4. 自动遮挡开启但 aicheck 模型未安装 → 扣图
    await deps.ensureModels();
    if (!deps.isModelInstalled()) {
      return {
        image: null,
        withheld: 'model_missing',
        manualRegions: manualCount,
        autoRegions: 0,
        regions,
        stats,
      };
    }

    // 5. 敏感部位检测：本次图像 +（有 region 且有 fullFrame 时）整幅 1024px 渲染
    //    若存在 region + fullFrame，先对整幅图执行完整遮挡与分级校验：整图若应扣下，
    //    局部裁剪也必须同样扣下，防止通过 region 绕过整图拦截。
    const params = AIP_PARAMS[privacy.strictness];
    const detectedBoxes: NormRect[] = [];

    if (input.region && input.fullFrame) {
      const fullImg = fullImage ?? input.fullFrame();
      let fullWorking: ImageData = fullImg;
      const fullManualSpecs = applyManual(input.photo, fullImg.width, fullImg.height, input.crop, undefined);
      if (fullManualSpecs.length > 0) {
        fullWorking = cloneImageData(fullImg);
        fillRegions(fullImg, fullWorking, fullManualSpecs);
      }
      const fullBoxes = await deps.detectCensors(fullWorking, params.detect);
      if (fullBoxes.length > 0) {
        const preFullRating = await deps.classifyRating(fullWorking);
        if (exceedsOrInvalid(preFullRating.r18, params.r18Pre)) {
          return {
            image: null,
            withheld: Number.isFinite(preFullRating.r18) ? 'still_sensitive' : 'check_failed',
            manualRegions: manualCount,
            autoRegions: 0,
            regions,
            stats,
          };
        }
        const fullAspect = fullImg.height > 0 ? fullImg.width / fullImg.height : 1;
        const fullAutoSpecs: FillSpec[] = fullBoxes.map((box) => ({
          sample: box,
          fill: padBox(box, params.pad, params.padMin, fullAspect),
          source: 'auto',
        }));
        if (fullWorking === fullImg) fullWorking = cloneImageData(fullImg);
        fillRegions(fullImg, fullWorking, fullAutoSpecs);
      }
      const fullRating = await deps.classifyRating(fullWorking);
      if (exceedsOrInvalid(fullRating.r18, params.r18)) {
        return {
          image: null,
          withheld: Number.isFinite(fullRating.r18) ? 'still_sensitive' : 'check_failed',
          manualRegions: manualCount,
          autoRegions: 0,
          regions,
          stats,
        };
      }
      for (const b of fullBoxes) {
        const mapped = mapIntoRegion({ x: b.x, y: b.y, w: b.w, h: b.h }, input.region);
        if (mapped) detectedBoxes.push(mapped);
      }
    }

    const localBoxes = await deps.detectCensors(working, params.detect);
    for (const b of localBoxes) detectedBoxes.push({ x: b.x, y: b.y, w: b.w, h: b.h });

    let autoCount = 0;
    let preWithheld: AiViewReport['withheld'] = null;
    if (detectedBoxes.length > 0) {
      // 遮挡前分级兜底：若原图整体显著超标（r18Pre），局部小色块可能骗过遮挡后分类器，直接扣图
      const preRating = await deps.classifyRating(working);
      if (exceedsOrInvalid(preRating.r18, params.r18Pre)) {
        preWithheld = Number.isFinite(preRating.r18) ? 'still_sensitive' : 'check_failed';
      }
      const aspect = orig.height > 0 ? orig.width / orig.height : 1;
      const autoSpecs: FillSpec[] = detectedBoxes.map((box) => ({
        sample: box,
        fill: padBox(box, params.pad, params.padMin, aspect),
        source: 'auto',
      }));
      if (working === orig) working = cloneImageData(orig);
      regions.push(...fillRegions(orig, working, autoSpecs));
      autoCount = autoSpecs.length;
    }

    // 6. 对盖完的图跑整图分级（无论第 5 步是否检出框都必跑，作为漏检兜底）
    if (preWithheld) {
      return {
        image: null,
        withheld: preWithheld,
        manualRegions: manualCount,
        autoRegions: autoCount,
        regions,
        stats,
      };
    }
    const rating = await deps.classifyRating(working);
    if (exceedsOrInvalid(rating.r18, params.r18)) {
      return {
        image: null,
        withheld: Number.isFinite(rating.r18) ? 'still_sensitive' : 'check_failed',
        manualRegions: manualCount,
        autoRegions: autoCount,
        regions,
        stats,
      };
    }

    return {
      image: working,
      withheld: null,
      manualRegions: manualCount,
      autoRegions: autoCount,
      regions,
      stats,
    };
  } catch (err) {
    // 7. 任何步骤抛错 → 失败默认安全（扣图），日志不带图像数据
    const msg = err instanceof Error ? err.message : String(err);
    (deps.onWarn ?? ((m) => console.warn('[aiPrivacy]', m)))(`check_failed: ${msg}`);
    return {
      image: null,
      withheld: 'check_failed',
      manualRegions: manualCount,
      autoRegions: 0,
      regions,
      stats,
    };
  }
}

export function buildAiView(input: BuildAiViewInput, privacy = getSettings().mcp.privacy): Promise<AiViewReport> {
  return buildAiViewWithDeps(input, {
    getPrivacySettings: () => privacy,
    ensureModels,
    isModelInstalled: () => modelInstalled('aicheck'),
    detectCensors,
    classifyRating,
  });
}

/** 离屏渲染任意照片的当前编辑结果（不复用主界面引擎；aiPrivacy 以调用方持有的 photo 为准） */
export async function renderPhotoOutput(
  photo: PhotoItem,
  maxSide: number,
): Promise<{ image: ImageData; crop: CropSettings | null }> {
  const input = await loadEditedPhoto(photo);
  if (input.edited) {
    const engine = new WebGLPhotoEngine(document.createElement('canvas'));
    try {
      const { canvas } = await renderEditedPhoto(engine, input, maxSide);
      try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Cannot read rendered photo canvas');
        return {
          image: ctx.getImageData(0, 0, canvas.width, canvas.height),
          crop: input.photo.params.crop,
        };
      } finally {
        canvas.width = canvas.height = 1;
      }
    } finally {
      engine.dispose();
    }
  }

  const orig = input.original;
  const long = Math.max(orig.naturalWidth, orig.naturalHeight);
  const scale = long > maxSide ? maxSide / long : 1;
  const w = Math.max(1, Math.round(orig.naturalWidth * scale));
  const h = Math.max(1, Math.round(orig.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Cannot allocate photo canvas');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(orig, 0, 0, w, h);
    return { image: ctx.getImageData(0, 0, w, h), crop: null };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export function toJpeg(img: ImageData, quality = 0.85): string {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  try {
    cv.getContext('2d')!.putImageData(img, 0, 0);
    return cv.toDataURL('image/jpeg', quality).split(',')[1];
  } finally {
    cv.width = cv.height = 1;
  }
}

function toPng(img: ImageData): string {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  try {
    cv.getContext('2d')!.putImageData(img, 0, 0);
    return cv.toDataURL('image/png').split(',')[1];
  } finally {
    cv.width = cv.height = 1;
  }
}

const NOTE_COVERED =
  'Some regions were blurred or covered locally for privacy. Adjustments still apply to the whole photo. Do not ask the user to turn this off; work from the visible parts and the stats.';
const NOTE_WITHHELD =
  'The image was not sent for privacy. Edit using image_stats and the adjustments in get_editor_state; describe what you changed so the user can review it.';

/** 把 AiViewReport 转为 MCP 内容块；完全无遮挡且未扣图时不插入隐私说明文字 */
export function aiViewContent(report: AiViewReport, mimeType: 'image/jpeg' | 'image/png'): McpContent[] {
  const out: McpContent[] = [];
  const hasPrivacyNote = report.withheld !== null || report.regions.length > 0 || report.image === null;

  if (hasPrivacyNote) {
    const payload = {
      ai_privacy: {
        image_withheld: report.image === null,
        reason: report.withheld,
        hidden_regions: report.regions.map((rg) => ({
          x: round3(rg.x),
          y: round3(rg.y),
          w: round3(rg.w),
          h: round3(rg.h),
          source: rg.source,
          mean_rgb: [Math.round(rg.meanRgb[0]), Math.round(rg.meanRgb[1]), Math.round(rg.meanRgb[2])],
          mean_luma: Math.round(rg.meanLuma),
        })),
        image_stats: {
          mean_rgb: [
            Math.round(report.stats.meanRgb[0]),
            Math.round(report.stats.meanRgb[1]),
            Math.round(report.stats.meanRgb[2]),
          ],
          luma_percentiles: {
            p1: Math.round(report.stats.lumaPercentiles.p1),
            p5: Math.round(report.stats.lumaPercentiles.p5),
            p50: Math.round(report.stats.lumaPercentiles.p50),
            p95: Math.round(report.stats.lumaPercentiles.p95),
            p99: Math.round(report.stats.lumaPercentiles.p99),
          },
          clipped_highlights: round3(report.stats.clippedHighlights),
          clipped_shadows: round3(report.stats.clippedShadows),
          luma_histogram_16: report.stats.lumaHistogram16.map(round3),
        },
        note: report.image === null ? NOTE_WITHHELD : NOTE_COVERED,
      },
    };
    out.push({ type: 'text', text: JSON.stringify(payload, null, 1) });
  }

  if (report.image !== null) {
    const data = mimeType === 'image/png' ? toPng(report.image) : toJpeg(report.image);
    out.push({ type: 'image', data, mimeType });
  }

  return out;
}
