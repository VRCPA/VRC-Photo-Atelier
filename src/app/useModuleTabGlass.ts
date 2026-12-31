import { useEffect, useId, useRef } from 'react';
import type { ModuleMode } from '../types/editor';

const isMode = (key: string | undefined): key is ModuleMode =>
  key === 'library' || key === 'develop' || key === 'livecam' || key === 'more';

const GLASS_PAD_X = 4;
const GLASS_PAD_Y = 7;
const SETTLE_MIN_MS = 380;
const SETTLE_MAX_MS = 580;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smoothstep = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * WebKit / Safari / macOS WKWebView drops `backdrop-filter: url("#...")` at paint time.
 * Fall back cleanly to pure CSS frosted blur highlight on non-Chromium WebKit engines (DG-3).
 */
export function supportsSvgBackdropFilter(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  cssSupports: ((prop: string, val: string) => boolean) | undefined =
    typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS.supports.bind(CSS) : undefined,
): boolean {
  const isWebKitOnly = /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg\//i.test(ua);
  if (isWebKitOnly) return false;
  if (!cssSupports) return false;
  return cssSupports('backdrop-filter', 'url("#test")');
}

/** Own pointer gestures only; HeroUI retains keyboard and accessibility semantics. */
export function useModuleTabGlass(selected: ModuleMode, liveCamEnabled: boolean, commit: (mode: ModuleMode) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<SVGFEImageElement>(null);
  const filterId = `module-glass-${useId().replace(/:/g, '')}`;
  const busy = useRef(false);
  const selectedRef = useRef(selected);
  const cancelRef = useRef<() => void>(() => {});
  selectedRef.current = selected;

  useEffect(() => { cancelRef.current(); }, [selected]);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let session: { id: number; tab: HTMLElement; x: number; y: number; width: number; offset: number; dragging: boolean } | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let suppressTimer: ReturnType<typeof setTimeout> | undefined;
    let rafId = 0;
    let lastFrame = 0;
    let settleStartedAt = 0;
    let settleBudgetMs = SETTLE_MIN_MS;
    let lastMapKey = '';
    let suppressClick = false;

    // Spring-simulated glass lens state (positions are relative to `root`).
    const spring = {
      x: 0, vx: 0, tx: 0,
      y: 0,
      w: 0, vw: 0, tw: 0,
      h: 0,
      lift: 0, vlift: 0, tlift: 0,
      rubber: 0,
      phase: '' as '' | 'dragging' | 'settling',
    };

    const tabs = () => Array.from(root.querySelectorAll<HTMLElement>('[role="tab"]'))
      .filter(tab => tab.getAttribute('aria-disabled') !== 'true');
    const selectedTab = () => tabs().find(tab => tab.dataset.module === selectedRef.current);

    // The WebVideo host scales the whole studio. Keep lens geometry and pointer
    // coordinates in CSS pixels so its transform does not apply the scale twice.
    const scale = () => root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth || 1 : 1;
    const bounds = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      const s = scale();
      return { left: box.left / s, right: box.right / s, top: box.top / s,
        bottom: box.bottom / s, width: box.width / s, height: box.height / s };
    };

    const prepareRefraction = (width: number, height: number) => {
      if (!supportsSvgBackdropFilter()) {
        root.dataset.glassFallback = 'css';
        root.style.setProperty('--module-glass-refraction', 'blur(18px)');
        return;
      }
      delete root.dataset.glassFallback;
      const w = Math.ceil(width + GLASS_PAD_X * 2);
      const h = Math.ceil(height + GLASS_PAD_Y * 2);
      const key = `${w}x${h}`;
      if (key === lastMapKey) {
        root.style.setProperty('--module-glass-refraction', `url("#${filterId}")`);
        return;
      }
      // Smooth convex meniscus normal map: C1-continuous from flat center to steep outer edge.
      // Flat center keeps labels 100% sharp; curved rim bends and disperses RGB channels.
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const pixels = ctx.createImageData(w, h);
      const radius = h / 2;
      const rimWidth = Math.min(11.5, radius * 0.54);
      for (let y = 0; y < h; y++) {
        const dy = y + 0.5 - radius;
        for (let x = 0; x < w; x++) {
          const cx = clamp(x + 0.5, radius, w - radius);
          const dx = x + 0.5 - cx;
          const dist = Math.hypot(dx, dy);
          const depth = radius - dist;
          let bend = 0;
          if (depth > 0 && depth < rimWidth) {
            const u = 1 - depth / rimWidth;
            const aa = depth < 0.85 ? depth / 0.85 : 1;
            bend = Math.pow(u, 2.15) * aa;
          }
          const nx = dist > 0 ? dx / dist : 0;
          const ny = dist > 0 ? dy / dist : 0;
          const i = (y * w + x) * 4;
          pixels.data[i] = clamp(Math.round(128 - nx * bend * 124), 0, 255);
          pixels.data[i + 1] = clamp(Math.round(128 - ny * bend * 124), 0, 255);
          pixels.data[i + 2] = 128;
          pixels.data[i + 3] = 255;
        }
      }
      ctx.putImageData(pixels, 0, 0);
      // Percentages resolve against the zero-sized SVG viewport, not the glass.
      // Use the map's pixel size so its neutral centre produces no displacement.
      mapRef.current?.setAttribute('width', String(w));
      mapRef.current?.setAttribute('height', String(h));
      mapRef.current?.setAttribute('href', canvas.toDataURL());
      lastMapKey = key;
      root.style.setProperty('--module-glass-refraction', `url("#${filterId}")`);
    };

    const clearPreview = () => tabs().forEach(tab => delete tab.dataset.glassTarget);

    const stopLoop = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      lastFrame = 0;
    };

    const centerDist = () => Math.abs((spring.x + spring.w / 2) - (spring.tx + spring.tw / 2));

    const applyVisuals = () => {
      const w = Math.max(1, spring.w);
      const h = Math.max(1, spring.h);
      const baseSx = w / (w + GLASS_PAD_X * 2);
      const baseSy = h / (h + GLASS_PAD_Y * 2);
      // Lift interpolates from settled pill size (0) to floating lens size (1, with slight overshoot).
      const liftSx = baseSx + (1 - baseSx) * spring.lift;
      const liftSy = baseSy + (1 - baseSy) * spring.lift;
      // Velocity- and overscroll-driven jelly squash-and-stretch (volume-conserving).
      const speed = Math.abs(spring.vx);
      const stretch = clamp(speed * 0.00014 + Math.abs(spring.rubber) * 0.0045, 0, 0.085);
      const sx = liftSx * (1 + stretch);
      const sy = liftSy / (1 + stretch * 0.85);
      const visLift = clamp(spring.lift, 0, 1);
      // Only reveal the settled indicator in-place once the glass lens approaches target center and melts down.
      const dist = centerDist();
      const arrived = smoothstep(1 - dist / 24);
      const landing = smoothstep(1 - visLift / 0.72);
      const indicatorOpacity = spring.phase === 'settling' ? arrived * landing : 0;

      root.style.setProperty('--module-glass-x', `${spring.x.toFixed(2)}px`);
      root.style.setProperty('--module-glass-y', `${spring.y.toFixed(2)}px`);
      root.style.setProperty('--module-glass-width', `${w.toFixed(2)}px`);
      root.style.setProperty('--module-glass-height', `${h.toFixed(2)}px`);
      root.style.setProperty('--module-glass-sx', sx.toFixed(4));
      root.style.setProperty('--module-glass-sy', sy.toFixed(4));
      root.style.setProperty('--module-glass-lift', visLift.toFixed(3));
      root.style.setProperty('--module-glass-indicator-opacity', indicatorOpacity.toFixed(3));
    };

    const hide = () => {
      stopLoop();
      spring.phase = '';
      spring.vx = 0;
      spring.vw = 0;
      spring.vlift = 0;
      spring.rubber = 0;
      delete root.dataset.glassPhase;
      clearPreview();
    };

    const stepSpring = (now: number) => {
      rafId = 0;
      if (!spring.phase) return;
      const dt = lastFrame ? Math.min(0.032, (now - lastFrame) / 1000) : 1 / 60;
      lastFrame = now;

      const isDrag = spring.phase === 'dragging';
      const kx = isDrag ? 460 : 200;
      const dx = isDrag ? 30 : 23;
      const kl = isDrag ? 320 : 105;
      const dl = isDrag ? 19 : 19;

      // Semi-implicit Euler integration (stable at dt <= 0.032s)
      spring.vx += ((spring.tx - spring.x) * kx - spring.vx * dx) * dt;
      spring.x += spring.vx * dt;

      spring.vw += ((spring.tw - spring.w) * 240 - spring.vw * 24) * dt;
      spring.w += spring.vw * dt;

      // During settling, keep the lens buoyed proportionally to remaining center-to-center distance,
      // then gently sink into the track as it nears the target center.
      const dist = centerDist();
      const targetLift = isDrag
        ? spring.tlift
        : clamp(dist / Math.max(52, spring.tw * 0.72), 0, 0.92);
      spring.vlift += ((targetLift - spring.lift) * kl - spring.vlift * dl) * dt;
      spring.lift += spring.vlift * dt;

      if (!isDrag) {
        spring.rubber *= Math.max(0, 1 - dt * 14);
      }

      applyVisuals();

      const atRest =
        dist < 0.35 &&
        Math.abs(spring.vx) < 2.5 &&
        Math.abs(spring.tw - spring.w) < 0.35 &&
        Math.abs(targetLift - spring.lift) < 0.012 &&
        Math.abs(spring.vlift) < 0.05;

      if (!isDrag) {
        if (atRest || now - settleStartedAt >= settleBudgetMs) {
          hide();
          return;
        }
        rafId = requestAnimationFrame(stepSpring);
      } else if (!atRest) {
        rafId = requestAnimationFrame(stepSpring);
      }
    };

    const ensureLoop = () => {
      if (!rafId && spring.phase) {
        lastFrame = performance.now();
        rafId = requestAnimationFrame(stepSpring);
      }
    };

    const snap = (tab?: HTMLElement, fromTab?: HTMLElement) => {
      if (!tab) { hide(); return; }
      const box = bounds(root);
      const target = bounds(tab);

      if (prefersReducedMotion()) {
        hide();
        return;
      }

      // If coming from a short click on a different tab, launch a light liquid-glass glide.
      if (!spring.phase) {
        if (!fromTab || fromTab === tab) { hide(); return; }
        const origin = bounds(fromTab);
        prepareRefraction(origin.width, origin.height);
        spring.x = origin.left - box.left;
        spring.y = origin.top - box.top;
        spring.w = origin.width;
        spring.h = origin.height;
        spring.vx = 0;
        spring.vw = 0;
        spring.lift = 0.25;
        spring.vlift = 3.8; // gentle upward liquid swell mid-flight
        spring.rubber = 0;
      }

      spring.phase = 'settling';
      spring.tx = target.left - box.left;
      spring.y = target.top - box.top;
      spring.tw = target.width;
      spring.h = target.height;
      spring.tlift = 0;
      const initialDist = centerDist();
      settleBudgetMs = clamp(SETTLE_MIN_MS + initialDist * 0.75, SETTLE_MIN_MS, SETTLE_MAX_MS);
      settleStartedAt = performance.now();
      root.dataset.glassPhase = 'settling';
      clearPreview();
      applyVisuals();
      ensureLoop();
    };

    const release = () => {
      clearTimeout(holdTimer);
      clearTimeout(suppressTimer);
      if (suppressClick) {
        suppressTimer = setTimeout(() => { suppressClick = false; }, 120);
      }
      const previous = session;
      session = null;
      busy.current = false;
      if (previous && root.hasPointerCapture(previous.id)) root.releasePointerCapture(previous.id);
    };
    const cancel = () => {
      if (!session) return;
      release();
      snap(selectedTab());
    };
    cancelRef.current = cancel;

    const nearest = (x: number) => tabs().reduce<HTMLElement | undefined>((best, tab) => {
      const box = bounds(tab), prior = best ? bounds(best) : undefined;
      return !prior || Math.abs(x - box.left - box.width / 2) < Math.abs(x - prior.left - prior.width / 2) ? tab : best;
    }, undefined);

    const moveGlass = (x: number, immediate = false) => {
      if (!session) return;
      const box = bounds(root), origin = bounds(session.tab);
      const left = x - box.left - session.offset;
      const max = Math.max(3, box.width - session.width - 3);
      const clamped = clamp(left, 3, max);
      const reduced = prefersReducedMotion();
      const rubber = reduced ? 0 : clamp((left - clamped) * 0.22, -14, 14);
      spring.tx = clamped + rubber;
      spring.y = origin.top - box.top;
      spring.tw = session.width;
      spring.h = origin.height;
      spring.rubber = rubber;
      if (immediate || reduced) {
        spring.x = spring.tx;
        spring.w = spring.tw;
        if (reduced) {
          spring.lift = 1;
          spring.vx = 0;
          spring.vlift = 0;
        }
        applyVisuals();
      }
      if (!reduced) ensureLoop();
      clearPreview();
      const target = nearest(box.left + clamped + session.width / 2);
      if (target) target.dataset.glassTarget = 'true';
    };

    const down = (event: PointerEvent) => {
      if (!event.isPrimary) { cancel(); return; }
      if (event.button !== 0) return;
      const tab = (event.target as Element).closest<HTMLElement>('[role="tab"]');
      if (!tab || !tabs().includes(tab)) return;
      // Prevent HeroUI's press-start selection: selection must wait for release.
      event.preventDefault();
      event.stopPropagation();
      cancel();
      hide();
      clearTimeout(suppressTimer);
      suppressClick = true;
      busy.current = true;
      const box = bounds(tab);
      const x = event.clientX / scale(), y = event.clientY / scale();
      session = { id: event.pointerId, tab, x, y,
        width: box.width, offset: x - box.left, dragging: false };
      root.setPointerCapture(event.pointerId);
      // Eligibility is fixed at pointer down; holding an inactive option is just a click.
      if (tab.dataset.module !== selectedRef.current) return;
      holdTimer = setTimeout(() => {
        if (!session) return;
        const origin = bounds(session.tab);
        prepareRefraction(session.width, origin.height);
        session.dragging = true;
        spring.phase = 'dragging';
        spring.vx = 0;
        spring.vw = 0;
        spring.lift = prefersReducedMotion() ? 1 : 0.15;
        spring.vlift = prefersReducedMotion() ? 0 : 1.8;
        spring.tlift = 1;
        spring.rubber = 0;
        root.dataset.glassPhase = 'dragging';
        moveGlass(session.x, true);
      }, 280);
    };

    const move = (event: PointerEvent) => {
      if (!session || event.pointerId !== session.id) return;
      event.preventDefault();
      event.stopPropagation();
      const x = event.clientX / scale(), y = event.clientY / scale();
      if (session.dragging) moveGlass(x);
      else if (Math.hypot(x - session.x, y - session.y) > 8) cancel();
    };

    const up = (event: PointerEvent) => {
      if (!session || event.pointerId !== session.id) return;
      event.preventDefault();
      event.stopPropagation();
      const box = bounds(root);
      const x = event.clientX / scale(), y = event.clientY / scale();
      const previousSelected = selectedTab();
      const wasDragging = session.dragging;
      let target: HTMLElement | undefined;
      if (wasDragging) {
        moveGlass(x);
        if (y >= box.top - 56 && y <= box.bottom + 56) {
          target = tabs().find(tab => tab.dataset.glassTarget);
        }
      } else {
        const hit = bounds(session.tab);
        if (x >= hit.left && x <= hit.right && y >= hit.top && y <= hit.bottom) target = session.tab;
      }
      // Keep the guard active while focus events pass through React Aria.
      target?.focus({ preventScroll: true });
      release();
      snap(target ?? previousSelected, wasDragging ? undefined : previousSelected);
      if (isMode(target?.dataset.module)) commit(target.dataset.module);
    };

    const click = (event: MouseEvent) => {
      if (suppressClick && event.detail > 0) {
        suppressClick = false;
        clearTimeout(suppressTimer);
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const key = (event: KeyboardEvent) => {
      if (!session) return;
      cancel();
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
    };
    const lost = (event: PointerEvent) => { if (event.pointerId === session?.id) cancel(); };
    const context = (event: Event) => { if (session) event.preventDefault(); };
    const visibility = () => { if (document.hidden) cancel(); };
    const resize = new ResizeObserver(cancel);
    resize.observe(root);
    root.addEventListener('pointerdown', down, true);
    root.addEventListener('pointermove', move, true);
    root.addEventListener('pointerup', up, true);
    root.addEventListener('pointercancel', lost);
    root.addEventListener('lostpointercapture', lost);
    root.addEventListener('click', click, true);
    root.addEventListener('contextmenu', context);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clearTimeout(suppressTimer);
      suppressClick = false;
      release();
      hide();
      resize.disconnect();
      cancelRef.current = () => {};
      root.removeEventListener('pointerdown', down, true);
      root.removeEventListener('pointermove', move, true);
      root.removeEventListener('pointerup', up, true);
      root.removeEventListener('pointercancel', lost);
      root.removeEventListener('lostpointercapture', lost);
      root.removeEventListener('click', click, true);
      root.removeEventListener('contextmenu', context);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [liveCamEnabled, commit, filterId]);

  return { ref, mapRef, filterId, onSelectionChange: (key: React.Key) => {
    if (!busy.current && typeof key === 'string' && isMode(key)) commit(key);
  } };
}
