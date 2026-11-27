import type { GuideAction, SettingsTabKey } from './types';

export interface GuideHostState {
  hasPhoto: boolean;
  isDesktop: boolean;
  hasVrcPhoto: boolean;          // 当前照片带 VRChat 信息
  moduleMode?: 'library' | 'develop' | 'livecam' | 'more';
  mcpEnabled?: boolean;
}

export interface GuideHost {
  getState(): GuideHostState;
  run(action: GuideAction): void;              // 同步改 state；引导侧负责等渲染
  openManual(topicId?: string): void;
  openSettings(tab: SettingsTabKey): void;
}

export type MoreFeatureKey = 'comic' | 'card' | 'border';

let currentHost: GuideHost | null = null;
const stateListeners = new Set<() => void>();

export function subscribeGuideHostState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => { stateListeners.delete(listener); };
}

export function notifyGuideHostState(): void {
  stateListeners.forEach((listener) => listener());
}
let activateMore: ((feature: MoreFeatureKey) => void) | null = null;

export function registerGuideHost(host: GuideHost): () => void {
  currentHost = host;
  return () => { if (currentHost === host) currentHost = null; };
}

export function getGuideHost(): GuideHost | null {
  return currentHost;
}

/** 让 MoreFeaturesView 注册“切换到某个功能”的方法（仿 comicBridge） */
export function registerMoreFeatureActivator(fn: (feature: MoreFeatureKey) => void): () => void {
  activateMore = fn;
  return () => { if (activateMore === fn) activateMore = null; };
}

export function activateMoreFeature(feature: MoreFeatureKey): void {
  activateMore?.(feature);
}
