import { useSyncExternalStore } from 'react';
import rawMeta from '../../electron/about-meta.json';
import { license, version } from '../../package.json';
import { APP_NAME } from '../constants/brand';
import { vrcpa, type UpdateCheckResult } from '../platform/bridge';

export type RepoVisibility = 'private' | 'public';

export interface Contributor {
  login: string;
  githubId: number;
  profileUrl: string;
  avatarUrl: string;
}

export interface AboutMeta {
  repository: {
    owner: string;
    name: string;
    url: string;
    releasesUrl: string;
    visibility: RepoVisibility;
  };
  community: {
    discordUrl: string;
  };
  contributors: Contributor[];
}

export const APP_INFO = {
  name: APP_NAME,
  version,
  license,
} as const;

export const ABOUT_META: AboutMeta = rawMeta as AboutMeta;

/** Check GitHub Releases via main process (or return private-repo status in web preview). */
export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (vrcpa?.checkUpdate) return vrcpa.checkUpdate();
  if (ABOUT_META.repository.visibility !== 'public') {
    return {
      status: 'private-repo',
      currentVersion: APP_INFO.version,
      releasesUrl: ABOUT_META.repository.releasesUrl,
    };
  }
  return {
    status: 'error',
    currentVersion: APP_INFO.version,
    releasesUrl: ABOUT_META.repository.releasesUrl,
    message: 'desktop-only',
  };
}

export interface UpdateCheckState {
  checking: boolean;
  result: UpdateCheckResult | null;
}

let updateState: UpdateCheckState = { checking: false, result: null };
const updateListeners = new Set<() => void>();
let inFlightCheck: Promise<UpdateCheckResult> | null = null;
let inFlightManual = false;

function setUpdateState(next: UpdateCheckState) {
  updateState = next;
  updateListeners.forEach((l) => l());
}

export const getUpdateCheckState = (): UpdateCheckState => updateState;

export function subscribeUpdateCheck(fn: () => void) {
  updateListeners.add(fn);
  return () => {
    updateListeners.delete(fn);
  };
}

export function useUpdateCheckState(): UpdateCheckState {
  return useSyncExternalStore(subscribeUpdateCheck, getUpdateCheckState);
}

/**
 * Run a deduplicated update check and sync the result into shared UI state.
 * Silent checks (startup) only persist actionable results ('update-available',
 * or 'up-to-date' when no prior result exists) so transient offline/rate-limit
 * failures stay quiet.
 */
export function runUpdateCheck(opts?: {
  silent?: boolean;
  checker?: () => Promise<UpdateCheckResult>;
}): Promise<UpdateCheckResult> {
  const manual = !opts?.silent;
  if (manual) inFlightManual = true;
  if (inFlightCheck) return inFlightCheck;

  const checker = opts?.checker ?? checkForUpdates;
  setUpdateState({ ...updateState, checking: true });

  const run = (async (): Promise<UpdateCheckResult> => {
    let result: UpdateCheckResult;
    try {
      result = await checker();
    } catch (err) {
      result = {
        status: 'error',
        currentVersion: APP_INFO.version,
        releasesUrl: ABOUT_META.repository.releasesUrl,
        message: String((err as Error)?.message ?? err),
      };
    }

    const shouldPersist =
      inFlightManual ||
      result.status === 'update-available' ||
      (result.status === 'up-to-date' && updateState.result === null);

    setUpdateState({
      checking: false,
      result: shouldPersist ? result : updateState.result,
    });
    return result;
  })().finally(() => {
    inFlightCheck = null;
    inFlightManual = false;
  });

  inFlightCheck = run;
  return run;
}

export function shouldAutoCheckUpdate(opts: {
  isDesktop: boolean;
  enabled: boolean;
  visibility?: RepoVisibility;
}): boolean {
  return opts.isDesktop && opts.enabled && (opts.visibility ?? ABOUT_META.repository.visibility) === 'public';
}

export function resetUpdateCheckStateForTests() {
  inFlightCheck = null;
  inFlightManual = false;
  setUpdateState({ checking: false, result: null });
}
