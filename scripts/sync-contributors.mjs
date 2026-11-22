/**
 * Sync repository contributors from GitHub API into electron/about-meta.json
 * in GitHub's default contribution-count order (excluding bot accounts).
 *
 * Usage:
 *   node scripts/sync-contributors.mjs [--dry-run] [--strict]
 *
 * Environment:
 *   GITHUB_TOKEN or GH_TOKEN — required while repository.visibility !== 'public';
 *   optional (higher rate limit) once public.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGES = 5;

function safeGitHubProfileUrl(candidate, login) {
  const fallback = `https://github.com/${encodeURIComponent(login)}`;
  if (typeof candidate !== 'string') return fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' && parsed.hostname === 'github.com' && parsed.pathname.length > 1) {
      return parsed.href;
    }
  } catch {
    /* fallback below */
  }
  return fallback;
}

/**
 * Filter non-human accounts and sort by contribution count descending
 * (preserving GitHub's default order on ties).
 */
export function normalizeContributors(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const ranked = [];

  for (let index = 0; index < raw.length; index++) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    if (item.type && item.type !== 'User') continue;
    const login = typeof item.login === 'string' ? item.login.trim() : '';
    const githubId = Number(item.id);
    if (!login || login.toLowerCase().endsWith('[bot]') || !Number.isInteger(githubId) || githubId <= 0) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const contributions = Number.isFinite(Number(item.contributions)) ? Number(item.contributions) : 0;
    ranked.push({
      index,
      contributions,
      entry: {
        login,
        githubId,
        profileUrl: safeGitHubProfileUrl(item.html_url, login),
        avatarUrl: `https://avatars.githubusercontent.com/u/${githubId}?v=4&s=96`,
      },
    });
  }

  ranked.sort((a, b) => (b.contributions - a.contributions) || (a.index - b.index));
  return ranked.map((r) => r.entry);
}

function nextLink(linkHeader) {
  if (typeof linkHeader !== 'string') return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/i.exec(part);
    if (match) return match[1];
  }
  return null;
}

export async function fetchGitHubContributors({ owner, name, token = '', fetcher = fetch }) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'VRC-Photo-Atelier-Build',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const collected = [];
  let url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contributors?per_page=100`;

  for (let page = 0; page < MAX_PAGES && url; page++) {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`GitHub API HTTP ${response.status}`);
    }
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error('Unexpected GitHub contributors payload');
    collected.push(...batch);
    url = nextLink(response.headers?.get?.('link'));
  }

  return normalizeContributors(collected);
}

export async function syncContributors({
  metaPath = fileURLToPath(new URL('../electron/about-meta.json', import.meta.url)),
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  dryRun = false,
  strict = false,
  fetcher = fetch,
  log = console.log,
  warn = console.warn,
} = {}) {
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const { owner, name, visibility } = meta.repository;

  if (visibility !== 'public' && !token) {
    const msg = '[sync-contributors] Private repository without GITHUB_TOKEN; keeping existing contributors.';
    if (strict) throw new Error(msg);
    log(msg);
    return { status: 'skipped', contributors: meta.contributors };
  }

  try {
    const contributors = await fetchGitHubContributors({ owner, name, token, fetcher });
    if (!contributors.length) {
      const msg = '[sync-contributors] GitHub returned no contributors; keeping existing list.';
      if (strict) throw new Error(msg);
      warn(msg);
      return { status: 'empty', contributors: meta.contributors };
    }

    const changed = JSON.stringify(meta.contributors) !== JSON.stringify(contributors);
    if (!dryRun && changed) {
      const updated = { ...meta, contributors };
      fs.writeFileSync(metaPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');
    }
    log(`[sync-contributors] Synced ${contributors.length} contributor(s)${dryRun ? ' (dry-run)' : changed ? '' : ' (unchanged)'}.`);
    return { status: changed ? 'updated' : 'unchanged', contributors };
  } catch (err) {
    if (strict) throw err;
    warn(`[sync-contributors] Could not fetch contributors (${err.message || err}); keeping existing list.`);
    return { status: 'fallback', contributors: meta.contributors, error: err.message || String(err) };
  }
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const args = new Set(process.argv.slice(2));
  await syncContributors({
    dryRun: args.has('--dry-run') || args.has('--check'),
    strict: args.has('--strict'),
  });
}
