import { useSyncExternalStore } from 'react';
import { GUIDE_CATALOG } from './catalog';
import type { GuideCategory, GuideTopic } from './types';

interface GuideState {
  topicId: string | null;
  stepIndex: number;
}

const idleState: GuideState = { topicId: null, stepIndex: 0 };
let state = idleState;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): GuideState {
  return state;
}

function setState(nextState: GuideState): void {
  if (state === nextState) return;
  state = nextState;
  listeners.forEach((listener) => listener());
}

export function startGuide(topicId: string): void {
  const entry = findTopic(topicId);
  if (!entry?.topic.steps.length) return;
  setState({ topicId, stepIndex: 0 });
}

export function stopGuide(): void {
  setState(idleState);
}

export function isGuideActive(): boolean {
  return state.topicId !== null;
}

export function moveGuideStep(expected: GuideState, direction: -1 | 1): void {
  if (state !== expected || !expected.topicId) return;
  const entry = findTopic(expected.topicId);
  const stepIndex = expected.stepIndex + direction;
  if (!entry || stepIndex < 0) return;
  if (stepIndex === entry.topic.steps.length) stopGuide();
  else setState({ topicId: expected.topicId, stepIndex });
}

export function useGuideState(): GuideState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function findTopic(topicId: string): { category: GuideCategory; topic: GuideTopic } | null {
  for (const category of GUIDE_CATALOG) {
    const topic = category.topics.find((entry) => entry.id === topicId);
    if (topic) return { category, topic };
  }
  return null;
}
