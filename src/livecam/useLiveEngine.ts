import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { fitContainSize, type ViewportView } from '../engine/geometry';
import { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { ensureLutAssets } from '../lut/lutStore';
import type { DevelopParams } from '../types/editor';
import type { FrameSource, LiveFrame } from './frameSource';

export interface UseLiveEngineOptions {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  containerRef: RefObject<HTMLElement | null>;   // 用于适应窗口尺寸（ResizeObserver）
  source: FrameSource | null;                    // null = 预览关闭，不收帧
  params: DevelopParams;                         // 调用方已 restrictLiveParams
  bypass: boolean;
  active: boolean;                               // 页面可见；false 时暂停渲染并 stop source
}

export interface LiveEngineState {
  hasFrame: boolean;                             // 本次预览会话已收到至少一帧
  frameSize: { w: number; h: number } | null;
  histogram: ReturnType<WebGLPhotoEngine['computeHistogram']> | null;  // ≤ 4 次/秒
  renderMs: number;                              // 最近 1 秒平均 GPU 提交耗时
  getEngine: () => WebGLPhotoEngine | null;      // 供 ensureLutAssets 使用
}

const DEFAULT_WORK_DIM = 1920;
const ADAPTIVE_LOW_DIM = 1280;
const HIST_MIN_INTERVAL_MS = 250; // ≤ 4 次/秒

export function useLiveEngine({
  canvasRef,
  containerRef,
  source,
  params,
  bypass,
  active,
}: UseLiveEngineOptions): LiveEngineState {
  const engineRef = useRef<WebGLPhotoEngine | null>(null);
  const paramsRef = useRef<DevelopParams>(params);
  const bypassRef = useRef<boolean>(bypass);
  const containerSizeRef = useRef<{ w: number; h: number }>({ w: 1, h: 1 });
  const frameSizeRef = useRef<{ w: number; h: number } | null>(null);
  const hasFrameRef = useRef<boolean>(false);
  const pendingFrameRef = useRef<LiveFrame | null>(null);
  const rafRef = useRef<number>(0);
  const dirtyRef = useRef<boolean>(false);

  const [hasFrame, setHasFrame] = useState(false);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number } | null>(null);
  const [histogram, setHistogram] = useState<ReturnType<WebGLPhotoEngine['computeHistogram']> | null>(null);
  const [renderMs, setRenderMs] = useState(0);

  paramsRef.current = params;
  bypassRef.current = bypass;

  const getEngine = useCallback(() => engineRef.current, []);

  // 记录最近 2 秒渲染耗时样本，用于 1 秒均值上报与 2s/5s 性能自适应
  const samplesRef = useRef<Array<{ t: number; ms: number }>>([]);
  const workCapRef = useRef<number>(DEFAULT_WORK_DIM);
  const below10SinceRef = useRef<number | null>(null);
  const lastHistAtRef = useRef<number>(0);
  const lastMetricPushAtRef = useRef<number>(0);

  const renderOnceRef = useRef<() => void>(() => {});
  renderOnceRef.current = () => {
    rafRef.current = 0;
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas) {
      if (pendingFrameRef.current) {
        pendingFrameRef.current.release();
        pendingFrameRef.current = null;
      }
      return;
    }

    const frame = pendingFrameRef.current;
    pendingFrameRef.current = null;
    const cont = containerSizeRef.current;
    const dpr = window.devicePixelRatio || 1;
    if (frame) {
      try {
        const fitted = fitContainSize(cont.w, cont.h, frame.width, frame.height);
        const visibleEdge = Math.max(fitted.w, fitted.h) * dpr;
        const viewWorkDim = Math.max(ADAPTIVE_LOW_DIM, Math.ceil(visibleEdge / 128) * 128);
        engine.setMaxWorkDim(Math.min(workCapRef.current, viewWorkDim));
        engine.setFrame(frame.image, frame.width, frame.height);
        const prevSize = frameSizeRef.current;
        if (!prevSize || prevSize.w !== frame.width || prevSize.h !== frame.height) {
          const nextSize = { w: frame.width, h: frame.height };
          frameSizeRef.current = nextSize;
          setFrameSize(nextSize);
        }
        if (!hasFrameRef.current) {
          hasFrameRef.current = true;
          setHasFrame(true);
        }
      } finally {
        frame.release();
      }
    }

    if (!hasFrameRef.current || !frameSizeRef.current) return;

    const currentParams = paramsRef.current;
    const curSize = frameSizeRef.current;
    const fitted = fitContainSize(cont.w, cont.h, curSize.w, curSize.h);

    if (canvas.style.width !== `${fitted.w}px`) canvas.style.width = `${fitted.w}px`;
    if (canvas.style.height !== `${fitted.h}px`) canvas.style.height = `${fitted.h}px`;

    const view: ViewportView = {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      canvasW: Math.max(1, Math.round(fitted.w * dpr)),
      canvasH: Math.max(1, Math.round(fitted.h * dpr)),
    };

    try {
      ensureLutAssets(currentParams, engine);
      const readyHistogram = engine.pollLiveHistogram();
      if (readyHistogram) setHistogram(readyHistogram);
      const t0 = performance.now();
      engine.render(currentParams, { bypass: bypassRef.current, view });
      const elapsed = performance.now() - t0;

      const now = performance.now();
      const samples = samplesRef.current;
      samples.push({ t: now, ms: elapsed });
      while (samples.length > 0 && now - samples[0].t > 2000) samples.shift();

      // 最近 1 秒平均耗时上报给状态（每 ~250ms 刷一次 UI）
      if (now - lastMetricPushAtRef.current >= 250) {
        let sum1s = 0;
        let count1s = 0;
        for (let i = samples.length - 1; i >= 0; i--) {
          if (now - samples[i].t > 1000) break;
          sum1s += samples[i].ms;
          count1s++;
        }
        const avg1s = count1s > 0 ? sum1s / count1s : elapsed;
        setRenderMs(Math.round(avg1s * 10) / 10);
        lastMetricPushAtRef.current = now;
      }

      // 性能自适应：最近 2 秒平均 > 20ms 降到 1280；< 10ms 持续 5 秒升回 1920
      if (samples.length >= 6 && now - samples[0].t >= 1800) {
        let sum2s = 0;
        for (const s of samples) sum2s += s.ms;
        const avg2s = sum2s / samples.length;
        if (avg2s > 20 && workCapRef.current > ADAPTIVE_LOW_DIM) {
          workCapRef.current = ADAPTIVE_LOW_DIM;
          below10SinceRef.current = null;
        } else if (avg2s < 10 && workCapRef.current < DEFAULT_WORK_DIM) {
          if (below10SinceRef.current === null) below10SinceRef.current = now;
          else if (now - below10SinceRef.current >= 5000) {
            workCapRef.current = DEFAULT_WORK_DIM;
            below10SinceRef.current = null;
          }
        } else if (avg2s >= 10) {
          below10SinceRef.current = null;
        }
      }

      // 直方图节流 ≤ 4 次/秒
      if (now - lastHistAtRef.current >= HIST_MIN_INTERVAL_MS) {
        lastHistAtRef.current = now;
        engine.requestLiveHistogram();
      }
    } catch (err) {
      console.error('Live engine render error:', err);
    }

    if (dirtyRef.current || pendingFrameRef.current) {
      dirtyRef.current = false;
      rafRef.current = requestAnimationFrame(() => renderOnceRef.current());
    }
  };

  const scheduleRender = useCallback(() => {
    if (!engineRef.current) return;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => renderOnceRef.current());
    } else {
      dirtyRef.current = true;
    }
  }, []);

  // 监听容器尺寸变化
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const r = el.getBoundingClientRect();
      containerSizeRef.current = {
        w: Math.max(1, r.width),
        h: Math.max(1, r.height),
      };
      scheduleRender();
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerRef, active, source, scheduleRender]);

  // 引擎与帧源生命周期：只在 active && source 时创建；离开页面或关闭预览立即 dispose
  useEffect(() => {
    setHasFrame(false);
    setFrameSize(null);
    setHistogram(null);
    setRenderMs(0);
    if (!active || !source) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let engine: WebGLPhotoEngine | null = null;
    try {
      engine = new WebGLPhotoEngine(canvas, { maxWorkDim: DEFAULT_WORK_DIM });
    } catch (err) {
      console.error('Live WebGL init error:', err);
      return;
    }

    engineRef.current = engine;
    workCapRef.current = DEFAULT_WORK_DIM;
    samplesRef.current = [];
    below10SinceRef.current = null;
    lastHistAtRef.current = 0;
    lastMetricPushAtRef.current = 0;
    hasFrameRef.current = false;
    frameSizeRef.current = null;
    const unsub = source.onFrame((frame) => {
      if (pendingFrameRef.current) pendingFrameRef.current.release();
      pendingFrameRef.current = frame;
      scheduleRender();
    });

    void source.start();

    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      dirtyRef.current = false;
      unsub();
      source.stop();
      if (pendingFrameRef.current) {
        pendingFrameRef.current.release();
        pendingFrameRef.current = null;
      }
      engine?.dispose();
      if (engineRef.current === engine) engineRef.current = null;
      hasFrameRef.current = false;
      frameSizeRef.current = null;
    };
  }, [active, source, canvasRef, scheduleRender]);

  // 参数或原图切换时无新帧也重绘最后一帧
  useEffect(() => {
    if (!active || !source || !hasFrameRef.current) return;
    scheduleRender();
  }, [params, bypass, active, source, scheduleRender]);

  return {
    hasFrame,
    frameSize,
    histogram,
    renderMs,
    getEngine,
  };
}
