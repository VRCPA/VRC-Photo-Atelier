import { Button } from '@heroui/react';
import { Settings2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from '../components/ui';
import { useT, type DictKey } from '../i18n';
import type { GuideAnchorId } from './anchors';
import { getGuideHost, subscribeGuideHostState } from './bridge';
import { findTopic, isGuideActive, moveGuideStep, stopGuide, useGuideState } from './store';
import { guideText, renderGuideText } from './text';
import type { GuidePlacement, GuideStep, GuideTopic } from './types';

const EDGE = 12;
const GAP = 12;
const DIRECTIONS = ['right', 'left', 'bottom', 'top'] as const;
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const MODAL = '.modal__backdrop:not([data-exiting="true"]) :is([role="dialog"], [role="alertdialog"])';
const FLOATING_MENU = '.ctx-menu, .tag-filter-pop, [role="menu"]:not([data-exiting="true"]), [role="listbox"]:not([data-exiting="true"])';

type Direction = typeof DIRECTIONS[number];
type Box = { left: number; top: number; right: number; bottom: number };
type RenderedBox = { element: Element; rect: Box };
type Target = RenderedBox & { boxes: RenderedBox[]; hintKey?: DictKey };
type Spotlight = Box & { radius: number; targetCenterX: number; targetCenterY: number; hintKey?: Target['hintKey'] };
type Position = { left: number; top: number; height: number; maxHeight: number; direction?: Direction; arrow?: number };

const width = (box: Box) => box.right - box.left;
const height = (box: Box) => box.bottom - box.top;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const viewport = (): Box => ({
  left: 0, top: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight,
});
const sameBox = (a: Box, b: Box) =>
  Math.abs(a.left - b.left) < 0.25 && Math.abs(a.top - b.top) < 0.25
  && Math.abs(a.right - b.right) < 0.25 && Math.abs(a.bottom - b.bottom) < 0.25;

function renderedBoxes(element: Element): RenderedBox[] {
  if (element.matches('[hidden], [inert]')) return [];
  const style = getComputedStyle(element);
  if (style.display === 'contents') return Array.from(element.children).flatMap(renderedBoxes);
  if (style.visibility !== 'visible') return [];
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? [{ element, rect }] : [];
}

function findTarget(id: GuideAnchorId): Target | null {
  for (const element of document.querySelectorAll(`[data-guide="${id}"]`)) {
    if (element.closest('[hidden], [inert]')) continue;
    const boxes = renderedBoxes(element);
    const [first, ...remaining] = boxes;
    if (!first) continue;
    // A display:contents anchor uses the union of its rendered children's boxes.
    const rect = remaining.reduce((union, { rect: box }) => ({
      left: Math.min(union.left, box.left), top: Math.min(union.top, box.top),
      right: Math.max(union.right, box.right), bottom: Math.max(union.bottom, box.bottom),
    }), first.rect);
    return { element, rect, boxes };
  }
  return null;
}

function findStepTarget({ target, fallback }: GuideStep): Target | null {
  if (target === null) return null;
  const primary = findTarget(target);
  if (primary || !fallback) return primary;
  const alternate = findTarget(fallback.target);
  return alternate && { ...alternate, hintKey: fallback.hintKey };
}

function targetView({ element, rect }: RenderedBox): { visible: Box; shouldScroll: boolean } {
  const visible = viewport();
  let shouldScroll = false;
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { display, overflowX, overflowY } = getComputedStyle(parent);
    if (display === 'contents' || (overflowX === 'visible' && overflowY === 'visible')) continue;
    const box = parent.getBoundingClientRect();
    const left = box.left + parent.clientLeft;
    const top = box.top + parent.clientTop;
    const right = left + parent.clientWidth;
    const bottom = top + parent.clientHeight;
    if (overflowX !== 'visible') {
      visible.left = Math.max(visible.left, left);
      visible.right = Math.min(visible.right, right);
      shouldScroll ||= /^(auto|scroll)$/.test(overflowX) && parent.scrollWidth > parent.clientWidth
        && (rect.left < left || rect.right > right);
    }
    if (overflowY !== 'visible') {
      visible.top = Math.max(visible.top, top);
      visible.bottom = Math.min(visible.bottom, bottom);
      shouldScroll ||= /^(auto|scroll)$/.test(overflowY) && parent.scrollHeight > parent.clientHeight
        && (rect.top < top || rect.bottom > bottom);
    }
  }
  visible.left = Math.max(visible.left, rect.left);
  visible.top = Math.max(visible.top, rect.top);
  visible.right = Math.min(visible.right, rect.right);
  visible.bottom = Math.min(visible.bottom, rect.bottom);
  return { visible, shouldScroll };
}

function makeSpotlight(target: Target, visible: Box, padding: number): Spotlight {
  const bounds = viewport();
  const rawRadius = getComputedStyle(target.element).borderTopLeftRadius.split(' ')[0];
  const radius = parseFloat(rawRadius) * (rawRadius.endsWith('%') ? width(target.rect) / 100 : 1);
  return {
    left: Math.max(0, visible.left - padding), top: Math.max(0, visible.top - padding),
    right: Math.min(bounds.right, visible.right + padding), bottom: Math.min(bounds.bottom, visible.bottom + padding),
    radius: clamp(radius || 0, 6, 16),
    targetCenterX: (target.rect.left + target.rect.right) / 2,
    targetCenterY: (target.rect.top + target.rect.bottom) / 2,
    hintKey: target.hintKey,
  };
}

function cardPosition(element: HTMLElement, target: Spotlight | null, placement: GuidePlacement): Position {
  const { right, bottom } = viewport();
  const cardWidth = element.offsetWidth;
  const maxHeight = Math.min(bottom * 0.6, bottom - EDGE * 2);
  const inner = element.querySelector<HTMLElement>('.guide-card-inner')!;
  const content = inner.querySelector<HTMLElement>('.guide-card-scroll')!;
  const cardHeight = Math.min(maxHeight, inner.scrollHeight + content.scrollHeight - content.clientHeight);
  const size = { maxHeight, height: cardHeight };
  const centeredLeft = (right - cardWidth) / 2;
  if (!target) return { left: centeredLeft, top: Math.max(EDGE, bottom - 96 - cardHeight), ...size };

  const x = (target.left + target.right) / 2;
  const y = (target.top + target.bottom) / 2;
  const centerLeft = clamp(x - cardWidth / 2, EDGE, right - EDGE - cardWidth);
  const centerTop = clamp(y - cardHeight / 2, EDGE, bottom - EDGE - cardHeight);
  const leftArrow = clamp(x - centerLeft, 16, cardWidth - 16);
  const topArrow = clamp(y - centerTop, 16, cardHeight - 16);
  const candidates: Record<Direction, Position> = {
    right: { left: target.right + GAP, top: centerTop, ...size, arrow: topArrow, direction: 'right' },
    left: { left: target.left - GAP - cardWidth, top: centerTop, ...size, arrow: topArrow, direction: 'left' },
    bottom: { left: centerLeft, top: target.bottom + GAP, ...size, arrow: leftArrow, direction: 'bottom' },
    top: { left: centerLeft, top: target.top - GAP - cardHeight, ...size, arrow: leftArrow, direction: 'top' },
  };
  const order = placement === 'auto' ? DIRECTIONS : [placement, ...DIRECTIONS];
  for (const side of order) {
    const candidate = candidates[side];
    const coversCenter = candidate.left <= target.targetCenterX && target.targetCenterX <= candidate.left + cardWidth
      && candidate.top <= target.targetCenterY && target.targetCenterY <= candidate.top + cardHeight;
    if (!coversCenter && candidate.left >= EDGE && candidate.left + cardWidth <= right - EDGE
      && candidate.top >= EDGE && candidate.top + cardHeight <= bottom - EDGE) return candidate;
  }

  // Fit inside the bottom of a large highlight when possible. Keep its center clear
  // even when the card needs a shorter scrolling area or has to sit above the center.
  const safeY = target.targetCenterY;
  const lowerTop = Math.max(EDGE, safeY + GAP);
  const targetRoom = target.bottom - EDGE - lowerTop;
  if (width(target) >= cardWidth && targetRoom >= Math.min(cardHeight, 160)) {
    const fit = Math.min(cardHeight, targetRoom);
    return { left: centerLeft, top: target.bottom - EDGE - fit, maxHeight: fit, height: fit };
  }
  const lowerRoom = bottom - EDGE - lowerTop;
  const upperRoom = Math.min(bottom - EDGE, safeY - GAP) - EDGE;
  if (lowerRoom >= cardHeight || lowerRoom >= upperRoom) {
    const fit = Math.min(cardHeight, lowerRoom);
    return { left: centerLeft, top: clamp(target.bottom - EDGE - fit, lowerTop, bottom - EDGE - fit), maxHeight: fit, height: fit };
  }
  const fit = Math.max(0, Math.min(cardHeight, upperRoom));
  return { left: centerLeft, top: EDGE + upperRoom - fit, maxHeight: fit, height: fit };
}

export function GuideRunner() {
  const state = useGuideState();
  const topic = state.topicId && findTopic(state.topicId)?.topic;
  if (!topic || !topic.steps[state.stepIndex]) return null;
  return <ActiveGuide key={topic.id} topic={topic} state={state} step={topic.steps[state.stepIndex]} />;
}

function ActiveGuide({ topic, state, step }: { topic: GuideTopic; state: ReturnType<typeof useGuideState>; step: GuideStep }) {
  const t = useT();
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);
  const [hasOpenModal, setHasOpenModal] = useState(() => !!document.querySelector(MODAL));
  const [retry, setRetry] = useState(0);
  const [slow, setSlow] = useState(false);
  const [position, setPosition] = useState<Position>();
  const lastPosition = useRef<Position | undefined>(undefined);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [moving, setMoving] = useState(false);
  const [resolved, setResolved] = useState<{ state: typeof state; retry: number }>();
  const pending = resolved?.state !== state || resolved.retry !== retry;
  const shownIndex = pending && resolved ? resolved.state.stepIndex : state.stepIndex;
  const shownStep = topic.steps[shownIndex];
  const text = guideText(topic);
  const { title, body } = text.steps[shownStep.id] ?? { title: text.title, body: '' };
  const progress = { i: shownIndex + 1, n: topic.steps.length };
  const last = shownIndex === topic.steps.length - 1;
  const missing = !pending && step.target !== null && spotlight === null;
  const placement = step.placement ?? 'auto';

  useLayoutEffect(() => {
    const check = () => setHasOpenModal(!!document.querySelector(MODAL));
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-exiting', 'role'] });
    check();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (pending || hasOpenModal || shownStep.advanceWhen !== 'enterDevelop') return;
    const advance = () => {
      const host = getGuideHost()?.getState();
      if (host?.moduleMode === 'develop' && host.hasPhoto) moveGuideStep(state, 1);
    };
    advance();
    return subscribeGuideHostState(advance);
  }, [state, pending, hasOpenModal, shownStep]);

  const placeCard = useCallback((target: Spotlight | null, side: GuidePlacement) => {
    if (!card.current) return;
    const layout = cardPosition(card.current, target, side);
    const previous = lastPosition.current;
    if (previous && previous.left === layout.left && previous.top === layout.top
      && previous.height === layout.height && previous.maxHeight === layout.maxHeight
      && previous.direction === layout.direction && previous.arrow === layout.arrow) return;
    lastPosition.current = layout;
    setPosition(layout);
  }, []);

  useLayoutEffect(() => {
    // Measure again as soon as the newly revealed or translated copy is in the DOM.
    if (!pending) placeCard(spotlight, placement);
  }, [pending, spotlight, placement, title, body, missing, last, placeCard]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (hasOpenModal) return;
    root.classList.add('guide-active');
    next.current?.focus({ preventScroll: true });
    return () => root.classList.remove('guide-active');
  }, [hasOpenModal]);

  useEffect(() => () => {
    // Restore focus after the card is gone, unless a new guide or a modal took over.
    if (!isGuideActive() && !document.querySelector(MODAL)) {
      document.querySelector<HTMLElement>('button[data-guide="top-manual"]')?.focus({ preventScroll: true });
    }
  }, []);

  useLayoutEffect(() => {
    if (hasOpenModal) return;
    const token = ++sequence.current;
    let frame = 0;
    let followTimer = 0;
    let moveTimer = 0;
    let observer: ResizeObserver | undefined;
    let observed = new Set<Element>();
    let lastBox: Spotlight | null | undefined;
    let searching = true;
    const unsubscribeHost = subscribeGuideHostState(() => { if (!searching) follow(); });
    const slowTimer = window.setTimeout(() => setSlow(true), 150);
    const current = () => sequence.current === token;
    const onFrame = (callback: FrameRequestCallback) => {
      frame = requestAnimationFrame((time) => {
        frame = 0;
        if (current()) callback(time);
      });
    };

    const measure = () => {
      if (!card.current) return;
      const target = findStepTarget(step);
      const elements = new Set(target ? target.boxes.map(({ element }) => element) : []);
      for (const element of observed) if (!elements.has(element)) observer?.unobserve(element);
      for (const element of elements) if (!observed.has(element)) observer?.observe(element);
      observed = elements;
      const visible = target ? targetView(target).visible : null;
      const box = target && visible && width(visible) > 0 && height(visible) > 0
        ? makeSpotlight(target, visible, step.padding ?? 6) : null;
      if (lastBox !== box && !(box && lastBox && box.radius === lastBox.radius && box.hintKey === lastBox.hintKey
        && Math.abs(box.targetCenterX - lastBox.targetCenterX) < 0.25
        && Math.abs(box.targetCenterY - lastBox.targetCenterY) < 0.25 && sameBox(box, lastBox))) {
        lastBox = box;
        setSpotlight(box);
      }
      placeCard(lastBox ?? null, placement);
    };
    const follow = () => { if (!frame && current()) onFrame(measure); };
    const reveal = () => {
      searching = false;
      window.clearTimeout(slowTimer);
      setSlow(false);
      setMoving(!!step.target);
      moveTimer = window.setTimeout(() => setMoving(false), 200);
      setResolved({ state, retry });
      measure();
      observer = new ResizeObserver(follow);
      observer.observe(document.body);
      const content = card.current?.querySelector('.guide-card-scroll');
      if (content) observer.observe(content);
      for (const element of observed) observer.observe(element);
      window.addEventListener('resize', follow);
      document.addEventListener('scroll', follow, true);
      followTimer = window.setInterval(follow, 500);
      follow();
    };
    let deadline: number;
    const search = (time: number) => {
      if (!step.target) return reveal();
      const target = findStepTarget(step);
      if (!target) {
        if (time >= deadline) reveal();
        else onFrame(search);
        return;
      }
      const scrollTarget = target.boxes.find((box) => targetView(box).shouldScroll);
      if (!scrollTarget) return reveal();
      const reducedMotion = matchMedia(REDUCED_MOTION).matches;
      scrollTarget.element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
      let previous = target.rect;
      let stableFrames = 0;
      const settle = (now: number) => {
        const nextTarget = findStepTarget(step);
        if (!nextTarget) return search(now);
        stableFrames = sameBox(previous, nextTarget.rect) ? stableFrames + 1 : 0;
        previous = nextTarget.rect;
        if ((stableFrames >= 2 && (reducedMotion || now - time >= 50)) || now >= time + 800) reveal();
        else onFrame(settle);
      };
      onFrame(settle);
    };

    setMoving(false);
    setSlow(false);
    onFrame(() => {
      // Resuming after a modal only remeasures: preparation may close overlays or change modules.
      if (resolved?.state !== state || resolved.retry !== retry) {
        for (const action of step.prepare ?? []) getGuideHost()?.run(action);
      }
      onFrame(() => onFrame((time) => {
        deadline = time + 1500;
        search(time);
      }));
    });
    return () => {
      ++sequence.current;
      cancelAnimationFrame(frame);
      window.clearTimeout(slowTimer);
      window.clearTimeout(moveTimer);
      window.clearInterval(followTimer);
      observer?.disconnect();
      unsubscribeHost();
      if (!searching) {
        window.removeEventListener('resize', follow);
        document.removeEventListener('scroll', follow, true);
      }
    };
  }, [state, step, retry, placement, placeCard, hasOpenModal]);

  useLayoutEffect(() => {
    if (!pending && card.current?.contains(document.activeElement)) next.current?.focus({ preventScroll: true });
  }, [pending]);

  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const focused = document.activeElement;
      if (event.defaultPrevented || event.isComposing || document.querySelector(MODAL)) return;
      if (event.key === 'Escape' && !focused?.closest('input, textarea, [contenteditable]') && !document.querySelector(FLOATING_MENU)) {
        event.preventDefault();
        event.stopPropagation();
        stopGuide();
        return;
      }
      if (!card.current?.contains(focused) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : null;
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      if (!pending && !event.repeat) moveGuideStep(state, direction);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [state, pending]);

  if (hasOpenModal) return null;

  const hole = spotlight && {
    x: spotlight.left, y: spotlight.top, width: width(spotlight), height: height(spotlight), rx: spotlight.radius,
  };
  return createPortal(
    <div className="guide-layer">
      <svg aria-hidden="true" className="guide-spotlight" data-moving={moving || undefined} width="100%" height="100%">
        <defs>
          <mask id={`${id}-mask`} x="0" y="0" width="100%" height="100%" maskUnits="userSpaceOnUse">
            <rect width="100%" height="100%" fill="white" />
            {hole && <rect className="guide-hole" {...hole} fill="black" />}
          </mask>
        </defs>
        <rect width="100%" height="100%" className="guide-scrim" opacity={hole ? 1 : 0.5} mask={hole ? `url(#${id}-mask)` : undefined} />
        {hole && <rect className="guide-hole guide-outline" {...hole} fill="none" />}
      </svg>
      <section
        ref={card}
        className="guide-card"
        role="dialog"
        aria-modal="false"
        aria-labelledby={`${id}-title`}
        data-direction={position?.direction}
        style={position && {
          left: `clamp(${EDGE}px, ${position.left}px, calc(100vw - var(--guide-card-width) - ${EDGE}px))`,
          top: `clamp(${EDGE}px, ${position.top}px, calc(100vh - min(60vh, ${position.height}px) - ${EDGE}px))`,
          maxHeight: `min(60vh, ${position.maxHeight}px)`,
          transform: 'none',
        }}
      >
        <div className="guide-card-inner">
          <div className="guide-card-heading">
            <span className="guide-progress">{t('guide.progress', progress)}</span>
            {pending && slow && <span className="guide-progress" role="status">{t('sb.checking')}</span>}
            <IconButton icon={<X size={16} />} label={t('guide.endTip')} onPress={stopGuide} />
          </div>
          <div className="guide-card-scroll">
            <h2 className="guide-card-title" id={`${id}-title`}>{title}</h2>
            {spotlight?.hintKey && <p className="guide-card-fallback guide-card-hint form-hint is-wrap">{t(spotlight.hintKey)}</p>}
            <p className="guide-card-body">{renderGuideText(body)}</p>
            {shownStep.links?.map(link => <p key={link.href}><a className="button button--sm button--secondary" href={link.href} target="_blank" rel="noreferrer">{link.label} ↗</a></p>)}
            {shownStep.secondaryAction?.type === 'openSettings' && (
              <Button size="sm" variant="secondary" onPress={() => {
                const action = shownStep.secondaryAction;
                if (action) getGuideHost()?.openSettings(action.tab);
              }}><Settings2 size={14} />{t(shownStep.secondaryAction.labelKey)}</Button>
            )}
            {missing && (
              <div className="guide-card-missing">
                <p className="guide-card-hint form-hint is-wrap">{t('guide.targetMissing')}</p>
                <Button size="sm" variant="ghost" onPress={() => {
                  next.current?.focus({ preventScroll: true });
                  setRetry((value) => value + 1);
                }}>{t('guide.relocate')}</Button>
              </div>
            )}
          </div>
          <div className="guide-card-actions">
            {last ? (
              <Button size="sm" variant="ghost" className="guide-card-return" aria-disabled={pending || undefined} onPress={() => {
                if (pending) return;
                stopGuide();
                if (!shownStep.primaryFinishAction) getGuideHost()?.openManual(topic.id);
              }}>{t(shownStep.primaryFinishAction ? 'guide.done' : 'guide.backToManual')}</Button>
            ) : <Button size="sm" variant="ghost" className="guide-card-end" onPress={stopGuide}>{t('guide.end')}</Button>}
            <Button size="sm" variant="secondary" isDisabled={shownIndex === 0} aria-disabled={pending || undefined}
              onPress={() => { if (!pending) moveGuideStep(state, -1); }}>{t('guide.prev')}</Button>
            <Button ref={next} size="sm" variant="primary" aria-disabled={pending || undefined}
              onPress={() => {
                if (pending) return;
                if (last && shownStep.primaryFinishAction?.type === 'openManual') {
                  stopGuide();
                  getGuideHost()?.openManual();
                } else moveGuideStep(state, 1);
              }}>{t(last ? shownStep.primaryFinishAction?.labelKey ?? 'guide.done' : 'guide.next')}</Button>
          </div>
        </div>
        {position?.direction && <span aria-hidden="true" className="guide-card-arrow" style={{ '--guide-arrow': `${position.arrow}px` } as CSSProperties} />}
      </section>
      <div className="guide-announcement" aria-live="polite" aria-atomic="true">
        {!pending && t('guide.announce', { ...progress, title })}
      </div>
    </div>,
    document.body,
  );
}
