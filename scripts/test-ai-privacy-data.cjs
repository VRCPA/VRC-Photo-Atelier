require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDefaultParams } = require('../src/constants/defaults.ts');
const { sanitizeSettings, DEFAULT_SETTINGS, MCP_TERMS_VERSION } = require('../src/settings/settings.ts');
const {
  buildSidecar,
  hydratePhoto,
  photoFromEntry,
  sameAiPrivacy,
  sanitizeAiPrivacy,
} = require('../src/workspace/workspace.ts');

function makePhoto(extra = {}) {
  const params = createDefaultParams();
  return {
    id: 'ws|sample.png',
    name: 'sample.png',
    relPath: 'sample.png',
    url: 'vrcpa://ws/sample.png?v=1',
    thumbUrl: 'vrcpa://thumb/sample.png?s=360&v=1',
    width: 1920,
    height: 1080,
    meta: { camera: '-', lens: '-', iso: 0, shutter: '-', aperture: '-', focalLength: '-', format: 'PNG' },
    rating: 3,
    flag: 'picked',
    colorLabel: 'blue',
    tags: [],
    tagDefs: [],
    params,
    history: [{ id: 'init-sample.png', label: 'Open photo', timestamp: '', params }],
    historyIndex: 0,
    snapshots: [],
    savedHistoryId: 'init-sample.png',
    metaDirty: false,
    pendingEdit: false,
    metaStatus: 'ready',
    sidecarState: 'full',
    ...extra,
  };
}

test('sanitizeAiPrivacy handles invalid inputs, clamping, min size, max 32, rounding, and strict boolean block', () => {
  assert.equal(sanitizeAiPrivacy(null), undefined);
  assert.equal(sanitizeAiPrivacy(undefined), undefined);
  assert.equal(sanitizeAiPrivacy('invalid'), undefined);
  assert.equal(sanitizeAiPrivacy([]), undefined);
  assert.equal(sanitizeAiPrivacy({ rects: [], block: false }), undefined);
  assert.equal(sanitizeAiPrivacy({ rects: [], block: 'true' }), undefined);
  assert.equal(sanitizeAiPrivacy({ rects: [], block: 1 }), undefined);

  // Out-of-bounds clamping, tiny rect filtering, finite number checks, 4-decimal rounding
  const cleaned = sanitizeAiPrivacy({
    rects: [
      { x: -0.2, y: -0.1, w: 0.34567, h: 1.5 }, // x->0, y->0, w->0.3457, h->1
      { x: 0.9, y: 0.8, w: 0.5, h: 0.5 },       // w->0.1, h->0.2
      { x: 0.1, y: 0.1, w: 0.0049, h: 0.2 },    // too narrow -> dropped
      { x: 0.1, y: 0.1, w: 0.2, h: 0.0049 },    // too short -> dropped
      { x: 0.998, y: 0.1, w: 0.1, h: 0.1 },     // clamped w=0.002 < 0.005 -> dropped
      { x: NaN, y: 0.1, w: 0.2, h: 0.2 },       // non-finite -> dropped
      { x: 0.1, y: Infinity, w: 0.2, h: 0.2 },  // non-finite -> dropped
      { x: '0.1', y: 0.1, w: 0.2, h: 0.2 },     // non-number -> dropped
      null,
    ],
    block: 'true',
  });
  assert.deepEqual(cleaned, {
    rects: [
      { x: 0, y: 0, w: 0.3457, h: 1 },
      { x: 0.9, y: 0.8, w: 0.1, h: 0.2 },
    ],
    block: false,
  });

  // Cap at 32 rects
  const many = Array.from({ length: 40 }, (_, i) => ({ x: 0.01 * (i % 10), y: 0.1, w: 0.05, h: 0.05 }));
  const capped = sanitizeAiPrivacy({ rects: many, block: true });
  assert.equal(capped.rects.length, 32);
  assert.equal(capped.block, true);

  // Block-only setting is preserved
  assert.deepEqual(sanitizeAiPrivacy({ rects: [], block: true }), { rects: [], block: true });
  assert.deepEqual(sanitizeAiPrivacy({ rects: [], block: true, mode: 'auto' }), { rects: [], block: true });
  assert.equal(sanitizeAiPrivacy({ rects: [], block: false, mode: 'invalid' }), undefined);
});

test('sameAiPrivacy compares normalized values', () => {
  assert.equal(sameAiPrivacy(undefined, { rects: [], block: false }), true);
  assert.equal(
    sameAiPrivacy(
      { rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }], block: false },
      { rects: [{ x: 0.10001, y: 0.2, w: 0.3, h: 0.4 }], block: false }
    ),
    true
  );
  assert.equal(
    sameAiPrivacy(
      { rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }], block: false },
      { rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }], block: true }
    ),
    false
  );
});

test('sidecar roundtrip preserves aiPrivacy through buildSidecar, photoFromEntry, and hydratePhoto', () => {
  const aiPrivacy = {
    rects: [{ x: 0.1234, y: 0.2345, w: 0.3, h: 0.25 }],
    block: true,
  };
  const photo = makePhoto({ aiPrivacy });
  const sidecar = buildSidecar(photo);
  assert.deepEqual(sidecar.aiPrivacy, aiPrivacy);

  const restored = photoFromEntry(
    { rel: 'sample.png', name: 'sample.png', size: 100, mtime: 1, hasSidecar: true, sidecar },
    'ws'
  );
  assert.deepEqual(restored.aiPrivacy, aiPrivacy);

  const summaryPhoto = makePhoto({ sidecarState: 'summary', aiPrivacy: undefined });
  const hydrated = hydratePhoto(summaryPhoto, sidecar);
  assert.deepEqual(hydrated.aiPrivacy, aiPrivacy);

  for (const mode of ['auto', 'manual']) {
    const explicit = { rects: [], block: false, mode };
    const saved = buildSidecar(makePhoto({ aiPrivacy: explicit }));
    assert.deepEqual(hydratePhoto(summaryPhoto, saved).aiPrivacy, explicit);
    assert.equal(sameAiPrivacy(undefined, explicit), false);
  }
});

test('photos without aiPrivacy produce byte-identical sidecar JSON to pre-feature schema', () => {
  const fixedNow = '2026-11-20T00:00:00.000Z';
  const origToISO = Date.prototype.toISOString;
  Date.prototype.toISOString = () => fixedNow;
  try {
    const base = makePhoto();
    const emptyPrivacy = makePhoto({ aiPrivacy: { rects: [], block: false } });
    const scBase = buildSidecar(base);
    const scEmpty = buildSidecar(emptyPrivacy);
    assert.equal('aiPrivacy' in scBase, false);
    assert.equal('aiPrivacy' in scEmpty, false);

    // Construct reference legacy sidecar object (without aiPrivacy) with exact key order
    const expected = {
      overlayAssets: {},
      app: 'VRC Photo Atelier',
      version: 1,
      file: base.name,
      savedAt: fixedNow,
      width: base.width,
      height: base.height,
      rating: base.rating,
      flag: base.flag,
      colorLabel: base.colorLabel,
      tags: [],
      tagDefs: [],
      params: base.params,
      history: base.history,
      historyIndex: base.historyIndex,
      snapshots: base.snapshots,
    };
    assert.equal(JSON.stringify(scBase), JSON.stringify(expected));
    assert.equal(JSON.stringify(scEmpty), JSON.stringify(expected));
  } finally {
    Date.prototype.toISOString = origToISO;
  }
});

test('settings default and sanitize mcp.privacy cleanly without bumping MCP_TERMS_VERSION', () => {
  assert.equal(MCP_TERMS_VERSION, 2);
  assert.deepEqual(DEFAULT_SETTINGS.mcp.privacy, { auto: false, strictness: 'light' });

  // Legacy config without privacy field
  const legacy = sanitizeSettings({ mcp: { enabled: true, port: 39517, consentVersion: 2 } });
  assert.deepEqual(legacy.mcp.privacy, { auto: false, strictness: 'light' });

  // Invalid strictness & non-boolean auto
  const bad = sanitizeSettings({ mcp: { privacy: { auto: 'yes', strictness: 'extreme' } } });
  assert.deepEqual(bad.mcp.privacy, { auto: false, strictness: 'light' });

  // Valid strict config
  const strict = sanitizeSettings({ mcp: { privacy: { auto: true, strictness: 'strict' } } });
  assert.deepEqual(strict.mcp.privacy, { auto: true, strictness: 'strict' });
  const light = sanitizeSettings({ mcp: { privacy: { auto: true, strictness: 'light' } } });
  assert.deepEqual(light.mcp.privacy, { auto: true, strictness: 'light' });
  const oldOff = sanitizeSettings({ mcp: { privacy: { auto: false, strictness: 'standard' } } });
  assert.deepEqual(oldOff.mcp.privacy, { auto: false, strictness: 'standard' });
  const oldManual = sanitizeSettings({ mcp: { privacy: { auto: false, strictness: 'manual' } } });
  assert.deepEqual(oldManual.mcp.privacy, { auto: false, strictness: 'light' });
  const oldAuto = sanitizeSettings({ mcp: { privacy: { auto: true } } });
  assert.deepEqual(oldAuto.mcp.privacy, { auto: true, strictness: 'standard' });
  const manualStrict = sanitizeSettings({ mcp: { privacy: { auto: false, strictness: 'strict' } } });
  assert.deepEqual(manualStrict.mcp.privacy, { auto: false, strictness: 'strict' });
});
