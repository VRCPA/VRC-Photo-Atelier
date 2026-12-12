const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
require('./test-ts-loader.cjs');
const meta = require('../electron/about-meta.json');
const { compareSemver, createUpdateChecker } = require('../electron/updater.cjs');
const { DEFAULT_SETTINGS, sanitizeSettings } = require('../src/settings/settings.ts');
const {
  getUpdateCheckState,
  resetUpdateCheckStateForTests,
  runUpdateCheck,
  shouldAutoCheckUpdate,
} = require('../src/about/aboutMeta.ts');

const syncModuleUrl = pathToFileURL(path.resolve(__dirname, 'sync-contributors.mjs')).href;

test('compareSemver orders stable and prerelease versions', () => {
  assert.equal(compareSemver('0.0.1', '0.0.1'), 0);
  assert.equal(compareSemver('v1.2.3', '1.2.3'), 0);
  assert.equal(compareSemver('0.0.2', '0.0.1'), 1);
  assert.equal(compareSemver('0.0.1', '0.0.2'), -1);
  assert.equal(compareSemver('1.10.0', '1.2.0'), 1);
  assert.equal(compareSemver('1.2.0', '1.2.0-beta.1'), 1);
  assert.equal(compareSemver('1.2.0-beta.2', '1.2.0-beta.1'), 1);
  assert.equal(compareSemver('1.2.0-beta.10', '1.2.0-beta.2'), 1);
  assert.equal(compareSemver('not-a-version', '1.0.0'), null);
});

test('about-meta.json has expected repository, Discord, and contributor metadata', () => {
  assert.equal(meta.repository.owner, 'VRCPA');
  assert.equal(meta.repository.name, 'VRC-Photo-Atelier');
  assert.equal(meta.repository.url, 'https://github.com/VRCPA/VRC-Photo-Atelier');
  assert.equal(meta.repository.releasesUrl, 'https://github.com/VRCPA/VRC-Photo-Atelier/releases');
  assert.equal(meta.repository.visibility, 'public');
  assert.equal(meta.community.discordUrl, 'https://discord.gg/zJNsnX5q7Q');
  assert.ok(Array.isArray(meta.contributors) && meta.contributors.length >= 1);
  for (const c of meta.contributors) {
    assert.ok(c.profileUrl.startsWith('https://github.com/'), 'contributor profileUrl must be GitHub HTTPS');
    assert.ok(c.avatarUrl.startsWith('https://avatars.githubusercontent.com/'), 'contributor avatarUrl must be GitHub avatar HTTPS');
    assert.equal('role' in c, false, 'contributors must not carry manual role labels');
  }
});

test('sync-contributors filters bots, ranks by contributions, and writes normalized entries', async () => {
  const { normalizeContributors, syncContributors } = await import(syncModuleUrl);

  const normalized = normalizeContributors([
    { login: 'alice', id: 2, type: 'User', contributions: 12, html_url: 'https://github.com/alice' },
    { login: 'dependabot[bot]', id: 99, type: 'Bot', contributions: 999, html_url: 'https://github.com/apps/dependabot' },
    { login: 'sukiromu52', id: 155564655, type: 'User', contributions: 54, html_url: 'https://evil.example/x' },
    { login: 'bob', id: 3, type: 'User', contributions: 12, html_url: 'https://github.com/bob' },
  ]);
  assert.deepEqual(normalized, [
    {
      login: 'sukiromu52',
      githubId: 155564655,
      profileUrl: 'https://github.com/sukiromu52',
      avatarUrl: 'https://avatars.githubusercontent.com/u/155564655?v=4&s=96',
    },
    {
      login: 'alice',
      githubId: 2,
      profileUrl: 'https://github.com/alice',
      avatarUrl: 'https://avatars.githubusercontent.com/u/2?v=4&s=96',
    },
    {
      login: 'bob',
      githubId: 3,
      profileUrl: 'https://github.com/bob',
      avatarUrl: 'https://avatars.githubusercontent.com/u/3?v=4&s=96',
    },
  ]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-sync-contrib-'));
  const tmpMeta = path.join(tmpDir, 'about-meta.json');
  try {
    const privateMeta = { ...meta, repository: { ...meta.repository, visibility: 'private' } };
    fs.writeFileSync(tmpMeta, JSON.stringify(privateMeta, null, 2) + '\n', 'utf8');

    // Private repo without token skips without fetching.
    let fetched = false;
    const skipped = await syncContributors({
      metaPath: tmpMeta,
      token: '',
      log: () => {},
      warn: () => {},
      fetcher: async () => {
        fetched = true;
        throw new Error('should not fetch');
      },
    });
    assert.equal(skipped.status, 'skipped');
    assert.equal(fetched, false);

    // Private repo with token (e.g. GitHub Actions release workflow) fetches and updates,
    // and supplements stale /contributors cache with real-time /commits authors.
    let authHeader = '';
    const requestedUrls = [];
    const updated = await syncContributors({
      metaPath: tmpMeta,
      token: 'ghs_test_token',
      log: () => {},
      warn: () => {},
      fetcher: async (url, opts) => {
        requestedUrls.push(url);
        authHeader = opts.headers.Authorization;
        if (url === 'https://api.github.com/repos/VRCPA/VRC-Photo-Atelier/contributors?per_page=100') {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => [
              { login: 'sukiromu52', id: 155564655, type: 'User', contributions: 60, html_url: 'https://github.com/sukiromu52' },
              { login: 'helper', id: 42, type: 'User', contributions: 5, html_url: 'https://github.com/helper' },
            ],
          };
        }
        assert.equal(url, 'https://api.github.com/repos/VRCPA/VRC-Photo-Atelier/commits?per_page=100');
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => [
            { author: { login: 'sukiromu52', id: 155564655, type: 'User', html_url: 'https://github.com/sukiromu52' } },
            { author: { login: 'blufish1234', id: 97332474, type: 'User', html_url: 'https://github.com/blufish1234' } },
            { author: { login: 'dependabot[bot]', id: 99, type: 'Bot', html_url: 'https://github.com/apps/dependabot' } },
            { author: null },
          ],
        };
      },
    });
    assert.equal(authHeader, 'Bearer ghs_test_token');
    assert.equal(updated.status, 'updated');
    assert.deepEqual(requestedUrls, [
      'https://api.github.com/repos/VRCPA/VRC-Photo-Atelier/contributors?per_page=100',
      'https://api.github.com/repos/VRCPA/VRC-Photo-Atelier/commits?per_page=100',
    ]);
    const saved = JSON.parse(fs.readFileSync(tmpMeta, 'utf8'));
    assert.deepEqual(saved.contributors.map((c) => c.login), ['sukiromu52', 'helper', 'blufish1234']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('private repository returns private-repo without performing network requests', async () => {
  let called = false;
  const privateMeta = { ...meta, repository: { ...meta.repository, visibility: 'private' } };
  const checker = createUpdateChecker({
    currentVersion: '0.0.1',
    meta: privateMeta,
    fetcher: async () => {
      called = true;
      throw new Error('should not fetch');
    },
  });
  const result = await checker.check();
  assert.equal(called, false);
  assert.deepEqual(result, {
    status: 'private-repo',
    currentVersion: '0.0.1',
    releasesUrl: meta.repository.releasesUrl,
  });
});

test('public repository detects available updates and sanitizes release URLs', async () => {
  const publicMeta = { ...meta, repository: { ...meta.repository, visibility: 'public' } };
  const checker = createUpdateChecker({
    currentVersion: '0.0.1',
    meta: publicMeta,
    fetcher: async (url) => {
      assert.equal(url, 'https://api.github.com/repos/VRCPA/VRC-Photo-Atelier/releases/latest');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v0.2.0',
          name: 'VRCPA 0.2.0',
          html_url: 'https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v0.2.0',
          published_at: '2026-11-20T00:00:00Z',
        }),
      };
    },
  });
  const result = await checker.check();
  assert.deepEqual(result, {
    status: 'update-available',
    currentVersion: '0.0.1',
    latestVersion: '0.2.0',
    releaseUrl: 'https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v0.2.0',
    publishedAt: '2026-11-20T00:00:00Z',
    releaseName: 'VRCPA 0.2.0',
  });

  const untrustedUrlChecker = createUpdateChecker({
    currentVersion: '0.0.1',
    meta: publicMeta,
    fetcher: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v0.2.0',
        html_url: 'https://evil.example/phish',
      }),
    }),
  });
  const sanitized = await untrustedUrlChecker.check();
  assert.equal(sanitized.status, 'update-available');
  assert.equal(sanitized.releaseUrl, publicMeta.repository.releasesUrl);
});

test('public repository reports up-to-date, no-release, rate-limited, and error cleanly', async () => {
  const publicMeta = { ...meta, repository: { ...meta.repository, visibility: 'public' } };

  const upToDate = await createUpdateChecker({
    currentVersion: '1.0.0',
    meta: publicMeta,
    fetcher: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tag_name: 'v1.0.0', html_url: publicMeta.repository.releasesUrl }),
    }),
  }).check();
  assert.equal(upToDate.status, 'up-to-date');

  const noRelease = await createUpdateChecker({
    currentVersion: '1.0.0',
    meta: publicMeta,
    fetcher: async () => ({ ok: false, status: 404 }),
  }).check();
  assert.equal(noRelease.status, 'no-release');

  const rateLimited = await createUpdateChecker({
    currentVersion: '1.0.0',
    meta: publicMeta,
    fetcher: async () => ({ ok: false, status: 403 }),
  }).check();
  assert.equal(rateLimited.status, 'rate-limited');

  const networkError = await createUpdateChecker({
    currentVersion: '1.0.0',
    meta: publicMeta,
    fetcher: async () => { throw new Error('ECONNREFUSED'); },
  }).check();
  assert.equal(networkError.status, 'error');
  assert.match(networkError.message, /ECONNREFUSED/);
});

test('autoCheckUpdate setting defaults to true and sanitizes invalid values', () => {
  assert.equal(DEFAULT_SETTINGS.autoCheckUpdate, true);
  assert.equal(sanitizeSettings({}).autoCheckUpdate, true);
  assert.equal(sanitizeSettings({ autoCheckUpdate: false }).autoCheckUpdate, false);
  assert.equal(sanitizeSettings({ autoCheckUpdate: 'no' }).autoCheckUpdate, true);
});

test('shouldAutoCheckUpdate only enables automatic checks on desktop public builds when toggled on', () => {
  assert.equal(shouldAutoCheckUpdate({ isDesktop: true, enabled: true, visibility: 'public' }), true);
  assert.equal(shouldAutoCheckUpdate({ isDesktop: false, enabled: true, visibility: 'public' }), false);
  assert.equal(shouldAutoCheckUpdate({ isDesktop: true, enabled: false, visibility: 'public' }), false);
  assert.equal(shouldAutoCheckUpdate({ isDesktop: true, enabled: true, visibility: 'private' }), false);
});

test('runUpdateCheck deduplicates requests and keeps silent startup failures out of UI state', async () => {
  resetUpdateCheckStateForTests();

  // Silent failure does not pollute About panel state.
  const silentErr = await runUpdateCheck({
    silent: true,
    checker: async () => ({ status: 'rate-limited', currentVersion: '1.0.2', releasesUrl: meta.repository.releasesUrl }),
  });
  assert.equal(silentErr.status, 'rate-limited');
  assert.equal(getUpdateCheckState().checking, false);
  assert.equal(getUpdateCheckState().result, null);

  // Silent update-available updates shared state for badge + About panel.
  const silentAvail = await runUpdateCheck({
    silent: true,
    checker: async () => ({
      status: 'update-available',
      currentVersion: '1.0.2',
      latestVersion: '1.1.0',
      releaseUrl: 'https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v1.1.0',
      publishedAt: '2026-12-09T00:00:00Z',
      releaseName: 'v1.1.0',
    }),
  });
  assert.equal(silentAvail.status, 'update-available');
  assert.equal(getUpdateCheckState().result?.status, 'update-available');

  // Deduplicates concurrent silent + manual check, and upgrades to persist error.
  resetUpdateCheckStateForTests();
  let calls = 0;
  let releaseCheck;
  const pendingChecker = () => {
    calls += 1;
    return new Promise((resolve) => {
      releaseCheck = resolve;
    });
  };
  const p1 = runUpdateCheck({ silent: true, checker: pendingChecker });
  const p2 = runUpdateCheck({ silent: false, checker: pendingChecker });
  assert.equal(calls, 1);
  assert.equal(getUpdateCheckState().checking, true);
  releaseCheck({ status: 'error', currentVersion: '1.0.2', releasesUrl: meta.repository.releasesUrl, message: 'offline' });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, 'error');
  assert.equal(r2.status, 'error');
  assert.equal(getUpdateCheckState().checking, false);
  assert.equal(getUpdateCheckState().result?.status, 'error');
  resetUpdateCheckStateForTests();
});
