import { vrcpa } from '../workspace/bridge';
import type { LiveCamResult } from './types';

export interface RgbaPixels {
  kind: 'rgba8';
  data: Uint8Array;
}

export interface LiveFrame {
  seq: number;
  width: number;
  height: number;
  image: TexImageSource | RgbaPixels;
  /** 用完必须调用：释放 VideoFrame/ImageBitmap，并让主进程发送下一帧（背压） */
  release(): void;
}

export interface FrameSource {
  start(): Promise<LiveCamResult>;
  stop(): void;
  /** 只投递最新帧；回调内不得长时间持有 frame，旧帧由 source 自动 release */
  onFrame(cb: (frame: LiveFrame) => void): () => void;
  getStats(): { fps: number; dropped: number };
}

/** Spout 实时帧来源（零拷贝 VideoFrame 与 FAKE_SPOUT MessagePort RGBA 共用此入口） */
export function createSpoutFrameSource(): FrameSource {
  const listeners = new Set<(frame: LiveFrame) => void>();
  let active = false;
  let port: MessagePort | null = null;
  let pending: LiveFrame | null = null;
  let dropped = 0;
  const timestamps: number[] = [];

  function recordFrame() {
    const now = performance.now();
    timestamps.push(now);
    while (timestamps.length > 0 && now - timestamps[0] > 1000) timestamps.shift();
  }

  function deliver(frame: LiveFrame) {
    if (!active || listeners.size === 0) {
      frame.release();
      return;
    }
    if (pending) {
      dropped += 1;
      pending.release();
      pending = null;
    }
    pending = frame;
    recordFrame();
    for (const cb of listeners) {
      cb(frame);
    }
  }

  const onWindowMessage = (event: MessageEvent) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as {
      __vrcpaLiveFrame?: string;
      seq?: number;
      width?: number;
      height?: number;
      frame?: VideoFrame;
    };

    if (msg.__vrcpaLiveFrame === 'vf' && msg.frame) {
      const vf = msg.frame;
      const seq = typeof msg.seq === 'number' ? msg.seq : 0;
      const width = typeof msg.width === 'number' && msg.width > 0 ? msg.width : vf.displayWidth || vf.codedWidth;
      const height = typeof msg.height === 'number' && msg.height > 0 ? msg.height : vf.displayHeight || vf.codedHeight;
      let released = false;
      const liveFrame: LiveFrame = {
        seq,
        width,
        height,
        image: vf,
        release() {
          if (released) return;
          released = true;
          if (pending === liveFrame) pending = null;
          try { vf.close(); } catch { /* ignore */ }
          vrcpa?.livecam?.frameAck(seq);
        },
      };
      deliver(liveFrame);
      return;
    }

    if (msg.__vrcpaLiveFrame === 'port') {
      const incoming = event.ports?.[0];
      if (!incoming) return;
      if (port) {
        try { port.close(); } catch { /* ignore */ }
      }
      port = incoming;
      port.onmessage = (pe: MessageEvent) => {
        const d = pe.data as { seq?: number; width?: number; height?: number; buffer?: ArrayBuffer } | null;
        if (!d || !(d.buffer instanceof ArrayBuffer) || !d.width || !d.height) {
          vrcpa?.livecam?.frameAck(d?.seq ?? 0);
          return;
        }
        const seq = typeof d.seq === 'number' ? d.seq : 0;
        let released = false;
        const liveFrame: LiveFrame = {
          seq,
          width: d.width,
          height: d.height,
          image: { kind: 'rgba8', data: new Uint8Array(d.buffer) },
          release() {
            if (released) return;
            released = true;
            if (pending === liveFrame) pending = null;
            vrcpa?.livecam?.frameAck(seq);
          },
        };
        deliver(liveFrame);
      };
      port.start();
    }
  };

  return {
    async start(): Promise<LiveCamResult> {
      const api = vrcpa?.livecam;
      if (!api) return { ok: false, error: 'unsupported' };
      if (active) return { ok: true };
      active = true;
      dropped = 0;
      timestamps.length = 0;
      window.addEventListener('message', onWindowMessage);
      const res = await api.previewStart();
      if (!res.ok) {
        active = false;
        window.removeEventListener('message', onWindowMessage);
      }
      return res;
    },
    stop(): void {
      if (!active) return;
      active = false;
      window.removeEventListener('message', onWindowMessage);
      if (port) {
        port.onmessage = null;
        try { port.close(); } catch { /* ignore */ }
        port = null;
      }
      if (pending) {
        pending.release();
        pending = null;
      }
      timestamps.length = 0;
      void vrcpa?.livecam?.previewStop().catch(() => {});
    },
    onFrame(cb: (frame: LiveFrame) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    getStats() {
      const now = performance.now();
      while (timestamps.length > 0 && now - timestamps[0] > 1000) timestamps.shift();
      return { fps: timestamps.length, dropped };
    },
  };
}

const BARS = ['#d9d9d9', '#d4c33b', '#3bc9d4', '#40c857', '#c844c4', '#d44444', '#3d58d4'];

/** 纯渲染端测试图案源（彩条 + 灰度渐变 + 移动方块 + 帧号），供开发、性能测试与预览页使用 */
export function createTestPatternSource(opts?: { width?: number; height?: number; fps?: number }): FrameSource {
  const width = Math.max(64, Math.round(opts?.width ?? 1280));
  const height = Math.max(64, Math.round(opts?.height ?? 720));
  const targetFps = Math.max(1, Math.min(120, opts?.fps ?? 30));
  const intervalMs = Math.max(4, Math.round(1000 / targetFps));

  const listeners = new Set<(frame: LiveFrame) => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let seq = 0;
  let dropped = 0;
  let inFlight: LiveFrame | null = null;
  const timestamps: number[] = [];

  let offscreen: OffscreenCanvas | null = null;
  let fallbackCanvas: HTMLCanvasElement | null = null;
  let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;

  function ensureCanvas() {
    if (ctx) return;
    if (typeof OffscreenCanvas !== 'undefined') {
      offscreen = new OffscreenCanvas(width, height);
      ctx = offscreen.getContext('2d');
    } else if (typeof document !== 'undefined') {
      fallbackCanvas = document.createElement('canvas');
      fallbackCanvas.width = width;
      fallbackCanvas.height = height;
      ctx = fallbackCanvas.getContext('2d');
    }
  }

  function drawPattern(frameNo: number) {
    ensureCanvas();
    if (!ctx) return;
    const barW = width / BARS.length;
    const barH = Math.round(height * 0.65);
    for (let i = 0; i < BARS.length; i++) {
      ctx.fillStyle = BARS[i];
      ctx.fillRect(Math.floor(i * barW), 0, Math.ceil(barW) + 1, barH);
    }
    const grad = ctx.createLinearGradient(0, 0, width, 0);
    grad.addColorStop(0, '#09090b');
    grad.addColorStop(0.5, '#7f7f88');
    grad.addColorStop(1, '#fafafa');
    ctx.fillStyle = grad;
    ctx.fillRect(0, barH, width, height - barH);

    const boxSize = Math.max(48, Math.round(Math.min(width, height) * 0.14));
    const travel = Math.max(1, width - boxSize);
    const phase = (frameNo * 12) % (travel * 2);
    const bx = phase <= travel ? phase : travel * 2 - phase;
    const by = Math.round(height * 0.5 - boxSize * 0.5);
    ctx.fillStyle = '#ff6b35';
    ctx.fillRect(bx, by, boxSize, boxSize);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, Math.round(boxSize * 0.04));
    ctx.strokeRect(bx, by, boxSize, boxSize);

    const fontSize = Math.max(20, Math.round(height * 0.045));
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(24, 24, Math.round(fontSize * 11), Math.round(fontSize * 1.6));
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${fontSize}px monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText(`TEST #${String(frameNo).padStart(5, '0')} ${width}x${height}`, 36, 24 + Math.round(fontSize * 0.85));
  }

  function produceFrame() {
    if (!running || listeners.size === 0) return;
    seq += 1;
    drawPattern(seq);

    let image: TexImageSource;
    let bitmap: ImageBitmap | null = null;
    if (offscreen) {
      bitmap = offscreen.transferToImageBitmap();
      image = bitmap;
    } else if (fallbackCanvas) {
      image = fallbackCanvas;
    } else {
      return;
    }

    if (inFlight) {
      dropped += 1;
      inFlight.release();
      inFlight = null;
    }

    let released = false;
    const frame: LiveFrame = {
      seq,
      width,
      height,
      image,
      release() {
        if (released) return;
        released = true;
        if (inFlight === frame) inFlight = null;
        if (bitmap) {
          bitmap.close();
          bitmap = null;
        }
      },
    };
    inFlight = frame;

    const now = performance.now();
    timestamps.push(now);
    while (timestamps.length > 0 && now - timestamps[0] > 1000) timestamps.shift();

    for (const cb of listeners) {
      cb(frame);
    }
  }

  return {
    async start(): Promise<LiveCamResult> {
      if (running) return { ok: true };
      running = true;
      produceFrame();
      timer = setInterval(produceFrame, intervalMs);
      return { ok: true };
    },
    stop(): void {
      running = false;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      if (inFlight) {
        inFlight.release();
        inFlight = null;
      }
      timestamps.length = 0;
    },
    onFrame(cb: (frame: LiveFrame) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    getStats() {
      const now = performance.now();
      while (timestamps.length > 0 && now - timestamps[0] > 1000) timestamps.shift();
      return { fps: timestamps.length, dropped };
    },
  };
}
