import { useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createDefaultParams } from '../src/constants/defaults';
import { createSpoutFrameSource } from '../src/livecam/frameSource';
import { useLiveEngine } from '../src/livecam/useLiveEngine';
import { createVcamOutputController } from '../src/livecam/vcamOutput';

const root = createRoot(document.getElementById('root')!);
const output = createVcamOutputController();
const sendFrame = output.sendFrame.bind(output);
const originalRaf = window.requestAnimationFrame.bind(window);
const originalPostMessage = MessagePort.prototype.postMessage;
let blockRaf = false;
let expectProbe = false;
let probePort: MessagePort | null = null;
let currentEngine: ReturnType<typeof useLiveEngine> | null = null;
let config = { width: 1920, height: 1080, fps: 30 };
let enabled = false;
let active = true;
let keepAlive = false;
let hidden = false;
let previewWidth = 320;
let previewHeight = 180;
const metrics = { starts: 0, stops: 0, frames: 0, retainedBuffers: 0, postArguments: 0, receivedAcks: 0, lastAckSeq: 0, probeAcks: 0, blockedRafRequests: 0 };

MessagePort.prototype.postMessage = function (message: unknown) {
  const data = message as { seq?: unknown; buffer?: unknown } | null;
  if (data?.buffer instanceof ArrayBuffer && typeof data.seq === 'number') metrics.postArguments = arguments.length;
  return Reflect.apply(originalPostMessage, this, Array.from(arguments));
};
const receiveProbe = (event: MessageEvent) => {
  if (event.source !== window || event.data?.__vrcpaLiveVcam !== 'port') return;
  if (!expectProbe) {
    event.ports[0].addEventListener('message', ({ data }) => {
      metrics.receivedAcks++;
      metrics.lastAckSeq = data?.ackSeq ?? -1;
    });
    return;
  }
  expectProbe = false;
  probePort = event.ports[0];
  probePort.onmessage = ({ data }) => { if (data?.probeAck) metrics.probeAcks++; };
  probePort.start();
  probePort.postMessage({ probe: 'scalar', value: 7 });
  const small = new Uint8Array([13, 29, 47, 255]);
  probePort.postMessage({ probe: 'buffer', buffer: small.buffer });
  small.fill(0);
  const large = new Uint8Array(1920 * 1080 * 4);
  large.set([13, 29, 47, 255]);
  probePort.postMessage({ probe: 'largeBuffer', buffer: large.buffer });
  // Main must receive the pre-mutation snapshot, while the renderer retains
  // both source buffers. This validates ownership with Electron's real clone.
  large.fill(0);
};
window.addEventListener('message', receiveProbe);

window.requestAnimationFrame = (callback) => {
  if (blockRaf) { metrics.blockedRafRequests++; return 0; }
  return originalRaf(callback);
};
output.sendFrame = (width, height, buffer) => {
  const sent = sendFrame(width, height, buffer);
  if (sent) {
    metrics.frames++;
    if (buffer.byteLength === width * height * 4) metrics.retainedBuffers++;
  }
  return sent;
};

function Fixture() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const source = useMemo(() => {
    const source = createSpoutFrameSource();
    const start = source.start.bind(source), stop = source.stop.bind(source);
    source.start = () => { metrics.starts++; return start(); };
    source.stop = () => { metrics.stops++; stop(); };
    return source;
  }, []);
  const params = useMemo(createDefaultParams, []);
  currentEngine = useLiveEngine({
    canvasRef, containerRef, source, params, bypass: false, active, keepAlive,
    output: enabled ? { ...config, enabled, controller: output } : null,
  });
  return <div ref={containerRef} hidden={hidden} style={{ width: previewWidth, height: previewHeight }}><canvas ref={canvasRef} /></div>;
}

function render() { flushSync(() => root.render(<Fixture />)); }

const pipeline = {
  expectProbe() { expectProbe = true; },
  async start(next: typeof config) {
    config = next;
    const result = await output.start(next);
    if (!result.ok) throw new Error(`Output start failed: ${result.error}`);
    enabled = true;
    keepAlive = true;
    render();
  },
  configureView(next: { active: boolean; keepAlive: boolean; hidden?: boolean; blockRaf?: boolean; width?: number; height?: number }) {
    active = next.active;
    keepAlive = next.keepAlive;
    hidden = next.hidden ?? false;
    blockRaf = next.blockRaf ?? false;
    previewWidth = next.width ?? previewWidth;
    previewHeight = next.height ?? previewHeight;
    render();
  },
  async stop() {
    enabled = false;
    keepAlive = false;
    await output.stop();
    render();
  },
  snapshot() {
    const engine = currentEngine?.getEngine();
    const canvas = engine?.getCanvas();
    return {
      ...metrics,
      crossOriginIsolated: window.crossOriginIsolated,
      hasFrame: currentEngine?.hasFrame ?? false,
      workSize: engine?.getWorkSize() ?? null,
      canvasSize: canvas ? { w: canvas.width, h: canvas.height } : null,
      hasEngine: !!engine,
      // Inspect resource lifetime, without exposing test APIs in the application.
      hasOutputResources: !!engine && Reflect.get(engine, 'liveOutputTex') !== null,
    };
  },
  unmount() {
    flushSync(() => root.unmount());
    output.dispose();
    probePort?.close();
    window.removeEventListener('message', receiveProbe);
    window.requestAnimationFrame = originalRaf;
    MessagePort.prototype.postMessage = originalPostMessage;
  },
};

Object.assign(window, { pipeline });
render();
