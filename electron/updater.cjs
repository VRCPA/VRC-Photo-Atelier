/**
 * GitHub Releases update checker (main-process service).
 * While repository.visibility !== 'public', check() returns 'private-repo'
 * immediately without hitting the GitHub API. Flip visibility to 'public' in
 * electron/about-meta.json once the repository is public to enable live checks.
 */

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const REQUEST_TIMEOUT_MS = 10_000;

function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Compare two SemVer strings (`a` vs `b`).
 * Returns 1 if a > b, -1 if a < b, 0 if equal, or null if either is invalid.
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (!aPre.length && !bPre.length) return 0;
  if (!aPre.length) return 1;
  if (!bPre.length) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    if (aPre[i] === bPre[i]) continue;
    const aNum = /^\d+$/.test(aPre[i]);
    const bNum = /^\d+$/.test(bPre[i]);
    if (aNum && bNum) return Number(aPre[i]) > Number(bPre[i]) ? 1 : -1;
    if (aNum !== bNum) return aNum ? -1 : 1;
    return aPre[i] > bPre[i] ? 1 : -1;
  }
  return 0;
}

function safeReleaseUrl(candidate, repoUrl, fallback) {
  if (typeof candidate !== 'string') return fallback;
  try {
    const parsed = new URL(candidate);
    const repo = new URL(repoUrl);
    const prefix = repo.pathname.replace(/\/$/, '') + '/';
    if (parsed.protocol === 'https:' && parsed.origin === repo.origin && parsed.pathname.startsWith(prefix)) {
      return parsed.href;
    }
  } catch {
    /* fall through to canonical releases URL */
  }
  return fallback;
}

function createUpdateChecker({ currentVersion, meta, fetcher = fetch }) {
  const repo = meta.repository;
  const releasesUrl = repo.releasesUrl;

  async function check() {
    if (repo.visibility !== 'public') {
      return {
        status: 'private-repo',
        currentVersion,
        releasesUrl,
      };
    }

    const endpoint = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/releases/latest`;
    try {
      const response = await fetcher(endpoint, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Rom-Photo-Studio/${currentVersion}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (response.status === 404) {
        return { status: 'no-release', currentVersion, releasesUrl };
      }
      if (response.status === 403 || response.status === 429) {
        return { status: 'rate-limited', currentVersion, releasesUrl };
      }
      if (!response.ok) {
        return { status: 'error', currentVersion, releasesUrl, message: `HTTP ${response.status}` };
      }

      const payload = await response.json();
      const rawTag = typeof payload?.tag_name === 'string' ? payload.tag_name.trim() : '';
      const latestVersion = rawTag.replace(/^v/i, '');
      const cmp = compareSemver(latestVersion, currentVersion);
      if (cmp === null) {
        return { status: 'error', currentVersion, releasesUrl, message: 'Invalid release version' };
      }

      const releaseUrl = safeReleaseUrl(payload?.html_url, repo.url, releasesUrl);
      const publishedAt = typeof payload?.published_at === 'string' ? payload.published_at : null;
      const releaseName = typeof payload?.name === 'string' && payload.name.trim() ? payload.name.trim() : rawTag;

      if (cmp > 0) {
        return {
          status: 'update-available',
          currentVersion,
          latestVersion,
          releaseUrl,
          publishedAt,
          releaseName,
        };
      }

      return {
        status: 'up-to-date',
        currentVersion,
        latestVersion,
        releaseUrl,
        publishedAt,
      };
    } catch (err) {
      return {
        status: 'error',
        currentVersion,
        releasesUrl,
        message: String((err && err.message) || err).slice(0, 200),
      };
    }
  }

  return { check };
}

module.exports = { compareSemver, createUpdateChecker };
