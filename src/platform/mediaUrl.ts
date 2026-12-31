import { MEDIA_SCHEME } from '../constants/brand';

export interface MediaOrigins {
  ws: string;
  thumb: string;
  app?: string;
}

export const DEFAULT_WS_ORIGIN = `${MEDIA_SCHEME}://ws`;
export const DEFAULT_THUMB_ORIGIN = `${MEDIA_SCHEME}://thumb`;
export const DEFAULT_APP_ORIGIN = 'app://local';

const stripTrailingSlashes = (value: string) => value.replace(/\/+$/, '');
const encodeRelPath = (rel: string) => rel.split('/').map(encodeURIComponent).join('/');

function hostMediaOrigin(): Partial<MediaOrigins> | undefined {
  return (globalThis as { vrcpa?: { mediaOrigin?: Partial<MediaOrigins> } }).vrcpa?.mediaOrigin;
}

export function getMediaOrigins(override?: Partial<MediaOrigins>): MediaOrigins {
  const host = hostMediaOrigin();
  const ws = stripTrailingSlashes(override?.ws || host?.ws || DEFAULT_WS_ORIGIN);
  const thumb = stripTrailingSlashes(override?.thumb || host?.thumb || DEFAULT_THUMB_ORIGIN);
  const app = override?.app ?? host?.app;
  return app ? { ws, thumb, app: stripTrailingSlashes(app) } : { ws, thumb };
}

export function wsFileUrl(rel: string, mtime = 0, override?: Pick<Partial<MediaOrigins>, 'ws'>): string {
  return `${getMediaOrigins(override).ws}/${encodeRelPath(rel)}?v=${mtime}`;
}

export function wsThumbUrl(
  rel: string,
  mtime = 0,
  fileSize?: number,
  override?: Pick<Partial<MediaOrigins>, 'thumb'>,
): string {
  return `${getMediaOrigins(override).thumb}/${encodeRelPath(rel)}?s=360${fileSize == null ? '' : `&fs=${fileSize}`}&v=${mtime}`;
}

/** Canonical workspace reference URL kept compatible with saved .vrcpacomic projects. */
export function canonicalWorkspaceMediaUrl(rel: string): string {
  return `${DEFAULT_WS_ORIGIN}/${encodeRelPath(rel)}`;
}

function extractWorkspaceRel(src: string, kind: 'ws' | 'thumb' | 'any'): string | null {
  if (typeof src !== 'string' || !src) return null;
  const origins = getMediaOrigins();
  const prefixes: string[] = [];
  if (kind === 'ws' || kind === 'any') {
    prefixes.push(
      `${origins.ws}/`,
      `${DEFAULT_WS_ORIGIN}/`,
      `${MEDIA_SCHEME}://localhost/ws/`,
      `http://${MEDIA_SCHEME}.localhost/ws/`,
      `https://${MEDIA_SCHEME}.localhost/ws/`,
    );
  }
  if (kind === 'thumb' || kind === 'any') {
    prefixes.push(
      `${origins.thumb}/`,
      `${DEFAULT_THUMB_ORIGIN}/`,
      `${MEDIA_SCHEME}://localhost/thumb/`,
      `http://${MEDIA_SCHEME}.localhost/thumb/`,
      `https://${MEDIA_SCHEME}.localhost/thumb/`,
    );
  }
  const clean = src.split(/[?#]/, 1)[0];
  for (const prefix of prefixes) {
    if (!clean.startsWith(prefix)) continue;
    const raw = clean.slice(prefix.length);
    if (!raw) return null;
    try {
      const parts = raw.split('/').map(decodeURIComponent);
      if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('\0') || p.includes('/') || p.includes('\\'))) {
        return null;
      }
      return parts.join('/');
    } catch {
      return null;
    }
  }
  return null;
}

export function isWorkspaceMediaUrl(src: string): boolean {
  return extractWorkspaceRel(src, 'any') !== null;
}

export function parseWorkspaceMediaRel(src: string): string | null {
  return extractWorkspaceRel(src, 'ws');
}

export function resolveAppAssetUrl(assetPath: string, desktop: boolean, appOrigin?: string): string {
  const norm = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
  if (!desktop) return norm;
  const origin = stripTrailingSlashes(appOrigin || hostMediaOrigin()?.app || DEFAULT_APP_ORIGIN);
  return `${origin}${norm}`;
}
