import rawMeta from '../../electron/about-meta.json';
import { license, version } from '../../package.json';
import { APP_NAME } from '../constants/brand';
import { vrcpa, type UpdateCheckResult } from '../workspace/bridge';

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
