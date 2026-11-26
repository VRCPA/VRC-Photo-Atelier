import { liveCamActions } from './session';
import type { LiveCamResult } from './types';

export interface VcamOutputController {
  start(opts: { width: number; height: number; fps: number }): Promise<LiveCamResult>;
  stop(): Promise<void>;
  canSend(nowMs?: number): boolean;
  sendFrame(width: number, height: number, buffer: ArrayBuffer): boolean;
  dispose(): void;
}
export function createVcamOutputController(): VcamOutputController {
  let port: MessagePort | null = null;
  let enabled = false, started = false, disposed = false, listening = false;
  let seq = 0, inFlight: number | null = null, sentAt = -Infinity;
  let config = { width: 1920, height: 1080, fps: 30 };
  let generation = 0;
  const close = () => {
    if (port) { port.onmessage = null; port.onmessageerror = null; port.close(); }
    port = null; inFlight = null; sentAt = -Infinity;
  };
  const receive = (event: MessageEvent) => {
    if (event.source !== window || event.data?.__vrcpaLiveVcam !== 'port') return;
    const next = event.ports?.[0];
    if (!next) return;
    if (!enabled || disposed) { next.close(); return; }
    close(); port = next;
    next.onmessage = ({ data }) => { if (port === next && data?.ackSeq === inFlight) inFlight = null; };
    next.onmessageerror = () => { if (port === next) close(); };
    next.start();
  };
  const canSend = (nowMs = performance.now()) => {
    if (inFlight !== null && nowMs - sentAt >= 1500) inFlight = null;
    return enabled && started && !disposed && !!port && inFlight === null && nowMs - sentAt >= 1000 / config.fps - 2;
  };
  return {
    async start(opts) {
      if (disposed) return { ok: false, error: 'unsupported' };
      if (!listening) {
        window.addEventListener('message', receive);
        listening = true;
      }
      const token = ++generation;
      close(); config = { ...opts }; enabled = true; started = false;
      try {
        const result = await liveCamActions.vcamStart(opts);
        if (token !== generation) return { ok: false, error: 'busy' };
        started = result.ok;
        if (!result.ok) { enabled = false; close(); }
        return result;
      } catch {
        if (token !== generation) return { ok: false, error: 'busy' };
        enabled = false; close();
        return { ok: false, error: 'vcamUnavailable' };
      }
    },
    async stop() { generation++; enabled = false; started = false; close(); await liveCamActions.vcamStop(); },
    canSend,
    sendFrame(width, height, buffer) {
      if (!canSend() || width !== config.width || height !== config.height || buffer.byteLength !== width * height * 4) return false;
      const id = ++seq; inFlight = id; sentAt = performance.now();
      // MessagePortMain cannot deserialize transferred ArrayBuffers (Electron
      // #34905). Structured clone keeps the single-frame transport functional.
      try { port!.postMessage({ seq: id, width, height, buffer }); return true; }
      catch { close(); return false; }
    },
    dispose() {
      if (disposed) return;
      disposed = true; generation++; enabled = false; started = false; close();
      if (listening) window.removeEventListener('message', receive);
      listening = false;
      void liveCamActions.vcamStop().catch(() => {});
    },
  };
}
