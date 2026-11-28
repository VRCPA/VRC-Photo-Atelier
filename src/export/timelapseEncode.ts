import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { loadDevelopMask, rawDevelopMaskKinds } from '../ai/developMasks';
import { ensureModels, maskAvailable } from '../ai/optionalModels';
import { aiCacheKey, pinAiCache } from '../ai/segmentation';
import { loadPhotoSource } from '../engine/imageLoader';
import { assertOverlayAssets, loadOverlayAssets } from '../engine/overlays';
import { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { ensureLutAssets } from '../lut/lutStore';
import type { DevelopParams, PhotoItem } from '../types/editor';
import {
  createGlassScratch,
  disposeGlassScratch,
  drawCompareChrome,
  drawTimelapseBadge,
  type GlassScratch,
} from './liquidGlass';
import {
  buildTimelapsePlan,
  computeTimelapseSize,
  sampleTimelapseFrame,
  type TimelapseFrameState,
  type TimelapseOptions,
  type TimelapsePlan,
  type TimelapseStageKind,
} from './timelapsePlan';

export type StageLabelResolver = (kind: TimelapseStageKind, customName?: string) => string;

export interface TimelapseRenderContext {
  engine: WebGLPhotoEngine;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scratch: GlassScratch;
  width: number;
  height: number;
  /** 低通平滑亮度状态，防止视频播放过程中玻璃底色临界闪烁 */
  smoothedLuma?: number;
}

export interface TimelapseFrameDrawOptions {
  opts: TimelapseOptions;
  resolveLabel: StageLabelResolver;
  quality: 'preview' | 'export';
}

/** 准备离屏 WebGL 引擎（加载原图、AI 蒙版、LUT、叠加层资源），供预览与导出共用 */
export async function prepareTimelapseEngine(
  photo: PhotoItem,
  params: DevelopParams,
  maxWorkDim: number,
  signal?: AbortSignal,
): Promise<WebGLPhotoEngine> {
  const cacheKey = aiCacheKey(photo);
  const unpin = pinAiCache(cacheKey);
  let engine: WebGLPhotoEngine | null = null;
  try {
    const img = await loadPhotoSource(photo.url, photo.name);
    signal?.throwIfAborted();
    engine = new WebGLPhotoEngine(document.createElement('canvas'), { maxWorkDim });
    engine.setImage(img);
    const rawKinds = rawDevelopMaskKinds(params);
    await Promise.all([
      rawKinds.length > 0 ? ensureModels() : Promise.resolve(),
      loadOverlayAssets(params.overlays),
    ]);
    signal?.throwIfAborted();
    assertOverlayAssets(params.overlays);
    const neededKinds = rawKinds.length > 0 ? rawKinds.filter(maskAvailable) : [];
    if (neededKinds.length > 0) {
      const source = engine.getSourceCanvas();
      const masks = await Promise.all(
        neededKinds.map(async (kind) => ({
          kind,
          ...(await loadDevelopMask(cacheKey, source, kind)),
        })),
      );
      signal?.throwIfAborted();
      for (const { kind, raw, faces } of masks) {
        if (raw) engine.setAiMask(kind, raw);
        if (faces) engine.setFaces(faces);
      }
    }
    ensureLutAssets(params, engine);
    return engine;
  } catch (err) {
    engine?.dispose();
    throw err;
  } finally {
    unpin();
  }
}

/** 将单个时间轴帧绘制到 2D 合成画布（预览播放器与 MP4 离屏编码器完全共用，保证像素一致） */
export function drawTimelapseFrame(
  rc: TimelapseRenderContext,
  frame: TimelapseFrameState,
  drawOpts: TimelapseFrameDrawOptions,
): void {
  const { engine, canvas, ctx, width, height, scratch } = rc;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  if (frame.crossfade) {
    const glFrom = engine.renderFrameToCanvas(frame.crossfade.fromParams, width, height, {
      bypass: false,
      splitPos: -1,
      lutWeight: frame.crossfade.fromLutWeight,
    });
    ctx.globalAlpha = 1;
    ctx.drawImage(glFrom, 0, 0, width, height);

    const glTo = engine.renderFrameToCanvas(frame.params, width, height, {
      bypass: false,
      splitPos: -1,
      lutWeight: frame.lutWeight,
    });
    ctx.save();
    ctx.globalAlpha = frame.crossfade.alpha;
    ctx.drawImage(glTo, 0, 0, width, height);
    ctx.restore();
  } else {
    const glCanvas = engine.renderFrameToCanvas(frame.params, width, height, {
      bypass: frame.bypass,
      splitPos: frame.splitPos,
      lutWeight: frame.lutWeight,
    });
    ctx.globalAlpha = 1;
    ctx.drawImage(glCanvas, 0, 0, width, height);
  }

  // 结尾对比扫过：绘制极简液态玻璃细分割线（不压盖角标）
  if (frame.splitPos > 0.004 && frame.splitPos < 0.996) {
    drawCompareChrome(ctx, width, height, {
      splitPos: frame.splitPos,
      lineWidth: 'thin',
      lineStyle: 'glass',
      showHandle: false,
      showLabels: false,
      labelPosition: 'top',
      beforeText: '',
      afterText: '',
      quality: drawOpts.quality,
      scratch,
    });
  }

  // Apple Liquid Glass 步骤悬浮胶囊
  if (drawOpts.opts.showBadge && frame.badgeAlpha > 0.005) {
    const label = drawOpts.resolveLabel(frame.stageKind, frame.stageCustomName);
    const prevLabel = frame.prevStageKind
      ? drawOpts.resolveLabel(frame.prevStageKind, frame.prevStageCustomName)
      : undefined;
    const counter =
      drawOpts.opts.showStepCounter && frame.stepIndex > 0 && frame.totalSteps > 0
        ? `${String(frame.stepIndex).padStart(2, '0')} / ${String(frame.totalSteps).padStart(2, '0')}`
        : undefined;

    const measured = drawTimelapseBadge(ctx, width, height, {
      label,
      prevLabel,
      transition: frame.labelTransition,
      counter,
      overallProgress: frame.overallProgress,
      stageProgress: frame.stageProgress,
      alpha: frame.badgeAlpha,
      position: drawOpts.opts.badgePosition,
      style: drawOpts.opts.badgeStyle,
      quality: drawOpts.quality,
      luma: rc.smoothedLuma,
      scratch,
    });
    // 低通平滑，避免逐帧明暗抖动
    rc.smoothedLuma = rc.smoothedLuma === undefined ? measured : rc.smoothedLuma * 0.85 + measured * 0.15;
  }
}

export interface TimelapseExportProgress {
  frame: number;
  totalFrames: number;
  percent: number;
  etaSec: number | null;
}

export interface TimelapseExportResult {
  blob: Blob;
  ext: 'mp4' | 'webm';
  width: number;
  height: number;
  durationSec: number;
  totalFrames: number;
}

interface ResolvedCodec {
  muxerCodec: 'avc' | 'vp9';
  config: VideoEncoderConfig;
}

async function resolveVideoEncoderConfig(
  width: number,
  height: number,
  fps: number,
): Promise<ResolvedCodec | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const pixels = width * height;
  const bitrate = Math.round(Math.max(4_500_000, Math.min(28_000_000, pixels * fps * 0.22)));
  const avcLevel = pixels > 1920 * 1080 ? '33' : fps > 30 ? '2a' : '28';
  const candidates: Array<{ muxerCodec: 'avc' | 'vp9'; codec: string; avc?: { format: 'avc' } }> = [
    { muxerCodec: 'avc', codec: `avc1.6400${avcLevel}`, avc: { format: 'avc' } },
    { muxerCodec: 'avc', codec: `avc1.4d00${avcLevel}`, avc: { format: 'avc' } },
    { muxerCodec: 'avc', codec: `avc1.4200${avcLevel}`, avc: { format: 'avc' } },
    { muxerCodec: 'vp9', codec: 'vp09.00.41.08' },
  ];
  const accelModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const cand of candidates) {
    for (const hardwareAcceleration of accelModes) {
      const config: VideoEncoderConfig = {
        codec: cand.codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration,
        ...(cand.avc ? { avc: cand.avc } : {}),
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support.supported) {
          return { muxerCodec: cand.muxerCodec, config: support.config ?? config };
        }
      } catch {
        // 尝试下一个候选编码器
      }
    }
  }
  return null;
}

/** 降级兜底：无 WebCodecs 编码器支持时使用 MediaRecorder 输出 WebM */
async function fallbackMediaRecorderExport(
  rc: TimelapseRenderContext,
  plan: TimelapsePlan,
  drawOpts: TimelapseFrameDrawOptions,
  onProgress?: (p: TimelapseExportProgress) => void,
  signal?: AbortSignal,
): Promise<TimelapseExportResult> {
  if (typeof MediaRecorder === 'undefined' || !rc.canvas.captureStream) {
    throw new Error('Video encoding is not supported in this environment');
  }
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
    MediaRecorder.isTypeSupported(m),
  );
  if (!mime) throw new Error('No supported video MIME type');

  const stream = rc.canvas.captureStream(plan.fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: Math.round(Math.max(4_000_000, Math.min(20_000_000, rc.width * rc.height * plan.fps * 0.18))),
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (ev) => reject(new Error(String((ev as unknown as { error?: Error }).error ?? 'MediaRecorder error')));
  });

  recorder.start();
  const startedAt = performance.now();
  const frameMs = 1000 / plan.fps;
  try {
    for (let i = 0; i < plan.totalFrames; i++) {
      signal?.throwIfAborted();
      const tSec = i / plan.fps;
      const frame = sampleTimelapseFrame(plan, tSec);
      drawTimelapseFrame(rc, frame, drawOpts);
      const elapsed = (performance.now() - startedAt) / 1000;
      const eta = i > 4 ? ((plan.totalFrames - i - 1) * elapsed) / (i + 1) : null;
      onProgress?.({
        frame: i + 1,
        totalFrames: plan.totalFrames,
        percent: Math.round(((i + 1) / plan.totalFrames) * 100),
        etaSec: eta,
      });
      const targetElapsedMs = (i + 1) * frameMs;
      const wait = targetElapsedMs - (performance.now() - startedAt);
      if (wait > 2) await new Promise((r) => setTimeout(r, wait));
      else await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((tr) => tr.stop());
  }
  await stopped;
  signal?.throwIfAborted();
  return {
    blob: new Blob(chunks, { type: 'video/webm' }),
    ext: 'webm',
    width: rc.width,
    height: rc.height,
    durationSec: plan.durationSec,
    totalFrames: plan.totalFrames,
  };
}

/**
 * 离屏逐帧导出修图过程视频：
 *  - 主通道：WebCodecs VideoEncoder (H.264 / VP9) + mp4-muxer (Fast-Start .mp4)，非实时零掉帧
 *  - 兜底通道：MediaRecorder (.webm)
 */
export async function exportTimelapseVideo(args: {
  photo: PhotoItem;
  params: DevelopParams;
  outWidth: number;
  outHeight: number;
  options: TimelapseOptions;
  resolveLabel: StageLabelResolver;
  onProgress?: (progress: TimelapseExportProgress) => void;
  signal?: AbortSignal;
}): Promise<TimelapseExportResult> {
  const { photo, params, outWidth, outHeight, options, resolveLabel, onProgress, signal } = args;
  const plan = buildTimelapsePlan(params, options);
  const { width, height } = computeTimelapseSize(outWidth, outHeight, options.resolution);

  // 工作纹理上限只需覆盖输出长边 2×（上限 4096），既锐利又显著加速离屏渲染
  const maxWorkDim = Math.min(4096, Math.max(2048, Math.max(width, height) * 2));
  const engine = await prepareTimelapseEngine(photo, params, maxWorkDim, signal);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    engine.dispose();
    throw new Error('Cannot allocate timelapse output canvas');
  }
  const scratch = createGlassScratch();
  const rc: TimelapseRenderContext = { engine, canvas, ctx, scratch, width, height };
  const drawOpts: TimelapseFrameDrawOptions = { opts: options, resolveLabel, quality: 'export' };

  try {
    const resolved = await resolveVideoEncoderConfig(width, height, plan.fps);
    if (!resolved) {
      return await fallbackMediaRecorderExport(rc, plan, drawOpts, onProgress, signal);
    }

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: resolved.muxerCodec,
        width,
        height,
        frameRate: plan.fps,
      },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let encoderError: Error | null = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    encoder.configure(resolved.config);

    const frameDurationUs = Math.round(1_000_000 / plan.fps);
    const keyInterval = plan.fps * 2;
    const startedAt = performance.now();

    try {
      for (let i = 0; i < plan.totalFrames; i++) {
        signal?.throwIfAborted();
        if (encoderError) throw encoderError;

        // 背压保护：避免高速渲染导致编码队列堆积占用显存
        while (encoder.encodeQueueSize > 6) {
          signal?.throwIfAborted();
          if (encoderError) throw encoderError;
          await new Promise((r) => setTimeout(r, 8));
        }

        const tSec = i / plan.fps;
        const frame = sampleTimelapseFrame(plan, tSec);
        drawTimelapseFrame(rc, frame, drawOpts);

        const vf = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        try {
          encoder.encode(vf, { keyFrame: i % keyInterval === 0 });
        } finally {
          vf.close();
        }

        const elapsed = (performance.now() - startedAt) / 1000;
        const eta = i >= 6 ? ((plan.totalFrames - i - 1) * elapsed) / (i + 1) : null;
        onProgress?.({
          frame: i + 1,
          totalFrames: plan.totalFrames,
          percent: Math.round(((i + 1) / plan.totalFrames) * 100),
          etaSec: eta,
        });

        // 定期让出主线程，保证取消按钮与进度 UI 丝滑响应
        if (i % 3 === 2) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      signal?.throwIfAborted();
      await encoder.flush();
      if (encoderError) throw encoderError;
      muxer.finalize();
    } finally {
      if (encoder.state !== 'closed') {
        try {
          encoder.close();
        } catch {
          /* ignore */
        }
      }
    }

    return {
      blob: new Blob([target.buffer], { type: 'video/mp4' }),
      ext: 'mp4',
      width,
      height,
      durationSec: plan.durationSec,
      totalFrames: plan.totalFrames,
    };
  } finally {
    disposeGlassScratch(scratch);
    canvas.width = canvas.height = 0;
    engine.dispose();
  }
}
