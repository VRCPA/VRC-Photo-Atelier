/** Shared preview/cache budgets. Keep this module independent of React and the DOM. */
export interface MemoryProfile {
  readonly lowMemory: boolean;
  readonly developMaxWorkDim: number;
  readonly aiCacheMaxBytes: number;
  readonly aiMaskEdge: number;
  readonly aiWorkerIdleMs: number;
  readonly aiForceSingleThread: boolean;
  readonly aiPreferLiteScene: boolean;
  readonly mediapipeIdleMs: number;
  readonly keepDevelopEngineAlive: boolean;
  readonly suspendDevelopDuringExport: boolean;
  readonly hydrateNeighbors: boolean;
  readonly borderPreviewCacheMax: number;
  readonly borderEngineIdleMs: number;
  readonly thumbnailConcurrency: number;
  readonly thumbnailCacheBytes: number;
  readonly thumbnailWorkerIdleMs: number;
  readonly thumbnailDestroyAllOnIdle: boolean;
}

export const NORMAL_MEMORY_PROFILE: MemoryProfile = Object.freeze({
  lowMemory: false,
  developMaxWorkDim: 10240,
  aiCacheMaxBytes: 256 * 1024 * 1024,
  aiMaskEdge: 2048,
  aiWorkerIdleMs: 60_000,
  aiForceSingleThread: false,
  aiPreferLiteScene: false,
  mediapipeIdleMs: 120_000,
  keepDevelopEngineAlive: true,
  suspendDevelopDuringExport: false,
  hydrateNeighbors: true,
  borderPreviewCacheMax: 3,
  borderEngineIdleMs: 30_000,
  thumbnailConcurrency: 2,
  thumbnailCacheBytes: 32 * 1024 * 1024,
  thumbnailWorkerIdleMs: 60_000,
  thumbnailDestroyAllOnIdle: false,
});

export const LOW_MEMORY_PROFILE: MemoryProfile = Object.freeze({
  lowMemory: true,
  developMaxWorkDim: 2560,
  aiCacheMaxBytes: 64 * 1024 * 1024,
  aiMaskEdge: 1024,
  aiWorkerIdleMs: 15_000,
  aiForceSingleThread: true,
  aiPreferLiteScene: true,
  mediapipeIdleMs: 15_000,
  keepDevelopEngineAlive: false,
  suspendDevelopDuringExport: true,
  hydrateNeighbors: false,
  borderPreviewCacheMax: 1,
  borderEngineIdleMs: 5_000,
  thumbnailConcurrency: 1,
  thumbnailCacheBytes: 8 * 1024 * 1024,
  thumbnailWorkerIdleMs: 10_000,
  thumbnailDestroyAllOnIdle: true,
});

/** Callers pass getSettings().lowMemoryMode so pure Node consumers need no browser bridge. */
export function getMemoryProfile(lowMemory: boolean): MemoryProfile {
  return lowMemory ? LOW_MEMORY_PROFILE : NORMAL_MEMORY_PROFILE;
}
