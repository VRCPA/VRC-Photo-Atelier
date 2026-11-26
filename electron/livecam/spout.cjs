/**
 * Spout 收流与帧通道（主进程：@napolab/texture-bridge + Electron sharedTexture 零拷贝）
 *
 * - 懒加载原生模块（仅首次 start() 时 require，缺失不影响软件启动）
 * - 零拷贝路径：onSharedTexture → sharedTexture.importSharedTexture → closeNativeHandle → sendSharedTexture
 * - 模拟模式（VRCPA_LIVECAM_FAKE_SPOUT=1）：生成 1280×720@30fps 测试图案经 MessageChannelMain 走同一背压通道
 * - 严格背压：在途帧 ≤ 1，渲染端 release() 发出 livecam:frameAck 后才允许发下一帧
 */
'use strict';

const PREFERRED_SENDER_KEYWORDS = Object.freeze(['VRCSender', 'VRChat']);
const FRAME_PORT_CHANNEL = 'livecam:framePort';
const DISCOVER_INTERVAL_MS = 1000;
const STALE_FRAME_MS = 2500;
const ACK_WATCHDOG_MS = 1500;
const FAKE_WIDTH = 1280;
const FAKE_HEIGHT = 720;
const FAKE_FPS = 30;

const IDLE_STATUS = Object.freeze({
  state: 'off',
  sender: null,
  width: 0,
  height: 0,
  fps: 0,
  error: null,
});

/**
 * 发送端选择规则（纯函数）：
 * 1) 优先名字包含 preferred 中任一关键词（不区分大小写，默认 ['VRCSender', 'VRChat']）
 * 2) 否则若只有一个发送端则选它
 * 3) 否则返回 null（等待）
 * @param {Array<string | { name?: string }>} senders
 * @param {string | readonly string[]} [preferred]
 * @returns {string | null}
 */
function selectSender(senders, preferred = PREFERRED_SENDER_KEYWORDS) {
  if (!Array.isArray(senders) || senders.length === 0) return null;
  const names = senders
    .map((s) => (typeof s === 'string' ? s : s && typeof s.name === 'string' ? s.name : ''))
    .filter(Boolean);
  if (names.length === 0) return null;
  const needles = (Array.isArray(preferred) ? preferred : [preferred])
    .map((p) => String(p || '').toLowerCase())
    .filter(Boolean);
  for (const needle of needles) {
    const hit = names.find((n) => n.toLowerCase().includes(needle));
    if (hit) return hit;
  }
  return names.length === 1 ? names[0] : null;
}

/**
 * 1 秒滑动窗口 FPS 统计器（纯函数逻辑，支持注入时钟）。
 * @param {number} [windowMs]
 * @param {() => number} [now]
 */
function createFpsCounter(windowMs = 1000, now = () => Date.now()) {
  const times = [];
  function prune(t) {
    while (times.length > 0 && t - times[0] > windowMs) times.shift();
  }
  return {
    record() {
      const t = now();
      times.push(t);
      prune(t);
      return times.length;
    },
    fps() {
      prune(now());
      return times.length;
    },
    reset() {
      times.length = 0;
    },
  };
}

/**
 * 背压调度器（在途帧 ≤ 1，待发队列最多保留最新 1 帧，旧帧自动释放）。
 */
function createBackpressureScheduler() {
  let inFlight = false;
  let pending = null;
  let dropped = 0;

  return {
    /**
     * 新帧到达。若空闲立即派发；若在途，则替换 pending（并释放被顶掉的旧帧）。
     * @template T
     * @param {T} item
     * @param {(old: T) => void} [release]
     * @returns {{ action: 'dispatch', item: T } | { action: 'buffered' }}
     */
    push(item, release) {
      if (!inFlight) {
        inFlight = true;
        return { action: 'dispatch', item };
      }
      if (pending !== null) {
        dropped += 1;
        if (release) release(pending);
      }
      pending = item;
      return { action: 'buffered' };
    },
    /** 渲染端释放当前帧后调用；若有积压的最新帧则返回派发。 */
    ack() {
      if (pending !== null) {
        const next = pending;
        pending = null;
        inFlight = true;
        return { action: 'dispatch', item: next };
      }
      inFlight = false;
      return { action: 'idle' };
    },
    /** 丢弃策略（适用于原生回调不缓冲句柄时直接释放）：在途则直接计数丢帧 */
    tryAcquire() {
      if (inFlight) {
        dropped += 1;
        return false;
      }
      inFlight = true;
      return true;
    },
    clear(release) {
      if (pending !== null) {
        if (release) release(pending);
        pending = null;
      }
      inFlight = false;
    },
    stats() {
      return { inFlight, hasPending: pending !== null, dropped };
    },
  };
}

/* ---------------- 5×7 点阵数字（用于 FAKE_SPOUT 测试图案帧号） ---------------- */
const DIGITS_5X7 = [
  [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e], // 0
  [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e], // 1
  [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f], // 2
  [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e], // 3
  [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02], // 4
  [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e], // 5
  [0x0e, 0x10, 0x1e, 0x11, 0x11, 0x11, 0x0e], // 6
  [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08], // 7
  [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e], // 8
  [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c], // 9
];

const BAR_COLORS = [
  [217, 217, 217],
  [212, 195, 59],
  [59, 201, 212],
  [64, 200, 87],
  [200, 68, 196],
  [212, 68, 68],
  [61, 88, 212],
];

/**
 * 构建可复用测试图案生成器（彩条 + 灰度渐变 + 移动方块 + 帧号）。
 */
function createFakePatternGenerator(width = FAKE_WIDTH, height = FAKE_HEIGHT) {
  const base = new Uint8Array(width * height * 4);
  const barH = Math.round(height * 0.65);
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    if (y < barH) {
      for (let x = 0; x < width; x++) {
        const idx = Math.min(BAR_COLORS.length - 1, Math.floor((x * BAR_COLORS.length) / width));
        const c = BAR_COLORS[idx];
        const o = rowOff + x * 4;
        base[o] = c[0];
        base[o + 1] = c[1];
        base[o + 2] = c[2];
        base[o + 3] = 255;
      }
    } else {
      for (let x = 0; x < width; x++) {
        const g = Math.round((x / Math.max(1, width - 1)) * 245 + 8);
        const o = rowOff + x * 4;
        base[o] = g;
        base[o + 1] = g;
        base[o + 2] = g;
        base[o + 3] = 255;
      }
    }
  }

  function fillRect(buf, rx, ry, rw, rh, r, g, b) {
    const x0 = Math.max(0, rx);
    const y0 = Math.max(0, ry);
    const x1 = Math.min(width, rx + rw);
    const y1 = Math.min(height, ry + rh);
    for (let y = y0; y < y1; y++) {
      let o = (y * width + x0) * 4;
      for (let x = x0; x < x1; x++, o += 4) {
        buf[o] = r;
        buf[o + 1] = g;
        buf[o + 2] = b;
        buf[o + 3] = 255;
      }
    }
  }

  return function render(frameNo) {
    const ab = new ArrayBuffer(base.byteLength);
    const buf = new Uint8Array(ab);
    buf.set(base);

    // 移动的橙色方块（带白边）
    const box = Math.max(48, Math.round(Math.min(width, height) * 0.14));
    const travel = Math.max(1, width - box);
    const phase = (frameNo * 12) % (travel * 2);
    const bx = phase <= travel ? phase : travel * 2 - phase;
    const by = Math.round(height * 0.5 - box * 0.5);
    fillRect(buf, bx, by, box, box, 255, 255, 255);
    fillRect(buf, bx + 4, by + 4, box - 8, box - 8, 255, 107, 53);

    // 左上角深底 + 5×7 点阵帧号
    const digits = String(frameNo).padStart(5, '0');
    const scale = 4;
    const padX = 24;
    const padY = 24;
    fillRect(buf, padX - 10, padY - 10, digits.length * 6 * scale + 20, 7 * scale + 20, 16, 18, 22);
    for (let d = 0; d < digits.length; d++) {
      const glyph = DIGITS_5X7[digits.charCodeAt(d) - 48];
      if (!glyph) continue;
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if (bits & (1 << (4 - col))) {
            fillRect(buf, padX + (d * 6 + col) * scale, padY + row * scale, scale, scale, 255, 255, 255);
          }
        }
      }
    }
    return ab;
  };
}

/**
 * 创建 Spout 收流控制器。
 * @param {{
 *   getWindow?: () => import('electron').BrowserWindow | null,
 *   onStatus?: (s: any) => void,
 *   platform?: string,
 *   env?: NodeJS.ProcessEnv,
 *   loadNative?: () => any,
 *   electron?: any,
 *   now?: () => number,
 * }} [opts]
 */
function createSpout(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const getWindow = opts.getWindow ?? (() => null);
  const onStatus = opts.onStatus ?? (() => {});
  const now = opts.now ?? (() => Date.now());
  const discoverIntervalMs = opts.discoverIntervalMs ?? DISCOVER_INTERVAL_MS;
  const loadNative = opts.loadNative ?? (() => require('@napolab/texture-bridge'));
  const fake1080p = env.VRCPA_LIVECAM_FAKE_SPOUT === '1080p';

  let electronApi = opts.electron ?? null;
  function getElectron() {
    if (!electronApi) electronApi = require('electron');
    return electronApi;
  }

  let current = { ...IDLE_STATUS };
  let nativeMod = null;
  let probeLoadFailed = false;
  let running = false;
  let disposed = false;
  let receiver = null;
  let attachedSender = null;
  let discoverTimer = null;
  let fakeTimer = null;
  let fakePort = null;
  let seq = 0;
  let lastFrameAt = 0;
  let lastDispatchAt = 0;
  let lastFpsReported = 0;

  const scheduler = createBackpressureScheduler();
  const fpsCounter = createFpsCounter(1000, now);

  function setStatus(patch) {
    const next = { ...current, ...patch };
    if (
      next.state === current.state &&
      next.sender === current.sender &&
      next.width === current.width &&
      next.height === current.height &&
      next.fps === current.fps &&
      next.error === current.error
    ) {
      return;
    }
    current = next;
    onStatus({ ...current });
  }

  function detachReceiver() {
    if (receiver) {
      try { receiver.onSharedTexture(null); } catch { /* ignore */ }
      try { receiver.stop(); } catch { /* ignore */ }
      receiver = null;
    }
    attachedSender = null;
    scheduler.clear();
    fpsCounter.reset();
    lastFrameAt = 0;
    lastDispatchAt = 0;
    lastFpsReported = 0;
  }

  function closeFakeMode() {
    if (fakeTimer) {
      clearInterval(fakeTimer);
      fakeTimer = null;
    }
    if (fakePort) {
      try { fakePort.close(); } catch { /* ignore */ }
      fakePort = null;
    }
    scheduler.clear();
    fpsCounter.reset();
  }

  function clearTimers() {
    if (discoverTimer) {
      clearInterval(discoverTimer);
      discoverTimer = null;
    }
  }

  function checkWatchdog() {
    if (scheduler.stats().inFlight && lastDispatchAt > 0 && now() - lastDispatchAt > ACK_WATCHDOG_MS) {
      scheduler.clear();
    }
  }

  function startFakeStream() {
    const win = getWindow();
    if (!win || win.isDestroyed()) {
      setStatus({ state: 'error', sender: null, width: 0, height: 0, fps: 0, error: 'spoutUnavailable' });
      return { ok: false, error: 'spoutUnavailable' };
    }
    const { MessageChannelMain } = getElectron();
    const { port1, port2 } = new MessageChannelMain();
    fakePort = port1;
    win.webContents.postMessage(FRAME_PORT_CHANNEL, null, [port2]);
    port1.start();

    const width = fake1080p ? 1920 : FAKE_WIDTH;
    const height = fake1080p ? 1080 : FAKE_HEIGHT;
    const renderPattern = createFakePatternGenerator(width, height);
    const intervalMs = Math.round(1000 / FAKE_FPS);

    setStatus({
      state: 'receiving',
      sender: 'FakeSpout',
      width,
      height,
      fps: 0,
      error: null,
    });

    const emitFakeFrame = () => {
      if (!running || !fakePort) return;
      checkWatchdog();
      if (!scheduler.tryAcquire()) return;
      seq += 1;
      lastDispatchAt = now();
      const buffer = renderPattern(seq);
      try {
        fakePort.postMessage({ seq, width, height, buffer });
        const fps = fpsCounter.record();
        if (fps !== lastFpsReported || current.state !== 'receiving') {
          lastFpsReported = fps;
          setStatus({ state: 'receiving', sender: 'FakeSpout', width, height, fps, error: null });
        }
      } catch {
        scheduler.clear();
      }
    };

    emitFakeFrame();
    fakeTimer = setInterval(emitFakeFrame, intervalMs);
    if (typeof fakeTimer.unref === 'function') fakeTimer.unref();
    return { ok: true };
  }

  function attachToSender(senderName) {
    if (!nativeMod || !running) return;
    detachReceiver();
    const { sharedTexture } = getElectron();
    let rec;
    try {
      rec = new nativeMod.TextureReceiver(senderName);
    } catch {
      setStatus({ state: 'waiting', sender: null, width: 0, height: 0, fps: 0, error: null });
      return;
    }

    receiver = rec;
    attachedSender = senderName;
    lastFrameAt = now();
    setStatus({ state: 'waiting', sender: senderName, width: 0, height: 0, fps: 0, error: null });

    try {
      rec.onSharedTexture((frame) => {
        if (!running || receiver !== rec) {
          try { nativeMod.closeNativeHandle(frame.handle); } catch { /* ignore */ }
          return;
        }
        checkWatchdog();
        if (!scheduler.tryAcquire()) {
          try { nativeMod.closeNativeHandle(frame.handle); } catch { /* ignore */ }
          return;
        }
        const win = getWindow();
        if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
          try { nativeMod.closeNativeHandle(frame.handle); } catch { /* ignore */ }
          scheduler.ack();
          return;
        }

        let imported = null;
        try {
          imported = sharedTexture.importSharedTexture({
            textureInfo: {
              codedSize: { width: frame.width, height: frame.height },
              pixelFormat: frame.pixelFormat,
              handle: { ntHandle: frame.handle },
              timestamp: Math.round(performance.now() * 1000),
            },
          });
        } catch {
          scheduler.ack();
        } finally {
          // 无论 import 是否成功，必须释放一次 NT HANDLE（所有权契约）
          try { nativeMod.closeNativeHandle(frame.handle); } catch { /* ignore */ }
        }

        if (!imported) return;

        seq += 1;
        const frameSeq = seq;
        lastFrameAt = now();
        lastDispatchAt = lastFrameAt;
        const fps = fpsCounter.record();
        if (
          current.state !== 'receiving' ||
          current.width !== frame.width ||
          current.height !== frame.height ||
          Math.abs(fps - lastFpsReported) >= 1
        ) {
          lastFpsReported = fps;
          setStatus({
            state: 'receiving',
            sender: senderName,
            width: frame.width,
            height: frame.height,
            fps,
            error: null,
          });
        }

        sharedTexture
          .sendSharedTexture(
            { frame: win.webContents.mainFrame, importedSharedTexture: imported },
            { seq: frameSeq, width: frame.width, height: frame.height },
          )
          .catch(() => ackFrame(frameSeq))
          .finally(() => {
            try { imported.release(); } catch { /* ignore */ }
          });
      });
    } catch {
      detachReceiver();
      setStatus({ state: 'error', sender: null, width: 0, height: 0, fps: 0, error: 'spoutUnavailable' });
    }
  }

  function pollSenders() {
    if (!running || !nativeMod) return;
    let senders = [];
    try {
      senders = nativeMod.listSenders() || [];
    } catch {
      senders = [];
    }

    if (receiver && attachedSender) {
      const stillPresent = senders.some((s) => (typeof s === 'string' ? s : s?.name) === attachedSender);
      const stale = lastFrameAt > 0 && now() - lastFrameAt > STALE_FRAME_MS;
      if (!stillPresent || (stale && !receiver.isConnected())) {
        detachReceiver();
        setStatus({ state: 'waiting', sender: null, width: 0, height: 0, fps: 0, error: null });
      } else {
        // 刷新滑动窗口 fps（发送端暂停推帧时 fps 归零）
        const fps = fpsCounter.fps();
        if (fps !== lastFpsReported && current.state === 'receiving') {
          lastFpsReported = fps;
          setStatus({ fps });
        }
        return;
      }
    }

    const picked = selectSender(senders);
    if (picked) {
      attachToSender(picked);
    } else {
      setStatus({ state: 'waiting', sender: null, width: 0, height: 0, fps: 0, error: null });
    }
  }

  async function start() {
    if (disposed) return { ok: false, error: 'spoutUnavailable' };
    if (platform !== 'win32') return { ok: false, error: 'unsupported' };
    if (running) return { ok: true };

    running = true;
    setStatus({ state: 'starting', sender: null, width: 0, height: 0, fps: 0, error: null });

    if (env.VRCPA_LIVECAM_FAKE_SPOUT === '1' || fake1080p) {
      const result = startFakeStream();
      if (!result.ok) running = false;
      return result;
    }

    // 懒加载原生模块
    if (!nativeMod) {
      try {
        nativeMod = loadNative();
      } catch {
        running = false;
        setStatus({ state: 'error', sender: null, width: 0, height: 0, fps: 0, error: 'spoutUnavailable' });
        return { ok: false, error: 'spoutUnavailable' };
      }
    }

    pollSenders();
    discoverTimer = setInterval(pollSenders, discoverIntervalMs);
    if (typeof discoverTimer.unref === 'function') discoverTimer.unref();
    return { ok: true };
  }

  async function stop() {
    if (!running && current.state === 'off') return;
    running = false;
    clearTimers();
    closeFakeMode();
    detachReceiver();
    setStatus({ ...IDLE_STATUS });
  }

  function ackFrame(frameSeq) {
    if (!running || frameSeq !== seq) return;
    scheduler.ack();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    running = false;
    clearTimers();
    closeFakeMode();
    detachReceiver();
    current = { ...IDLE_STATUS };
  }

  function probeSender() {
    if (disposed || platform !== 'win32') return null;
    if (env.VRCPA_LIVECAM_FAKE_SPOUT === '1' || fake1080p) {
      if (current.state === 'receiving') return current.sender || 'FakeSpout';
      return env.VRCPA_LIVECAM_FAKE_SPOUT_READY === '1' ? 'FakeSpout' : null;
    }
    if (!nativeMod) {
      if (probeLoadFailed) return null;
      try {
        nativeMod = loadNative();
      } catch {
        probeLoadFailed = true;
        return null;
      }
    }
    try {
      return selectSender(nativeMod.listSenders() || []);
    } catch {
      return null;
    }
  }

  return {
    status: () => ({ ...current }),
    probeSender,
    start,
    stop,
    ackFrame,
    dispose,
  };
}

module.exports = {
  PREFERRED_SENDER_KEYWORDS,
  FRAME_PORT_CHANNEL,
  selectSender,
  createFpsCounter,
  createBackpressureScheduler,
  createFakePatternGenerator,
  createSpout,
};
