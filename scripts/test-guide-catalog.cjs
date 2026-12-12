const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const locales = ['zh', 'zh-Hant', 'ja', 'en'];

// Ordered topics, requirements, and settings tabs for the built-in manual.
const expectedCatalog = {
  purpose: [['purpose-edit', 'desktop'], ['purpose-vl2', 'desktop'], ['purpose-vl2-tour', 'desktop']],
  start: [
    ['start-quickstart'],
    ['start-overview'],
    ['start-workspace', 'desktop'],
    ['start-save', 'desktop', 'saving'],
  ],
  library: [
    ['library-browse', 'photo', 'general'],
    ['library-filter', 'photo'],
    ['library-marks', 'photo', 'general'],
    ['library-vrc-info', 'vrcPhoto'],
    ['library-vrc-import', 'desktop', 'general'],
  ],
  develop: [
    ['develop-view', 'photo'],
    ['develop-presets', 'photo'],
    ['develop-auto', 'photo'],
    ['develop-global', 'photo'],
    ['develop-crop', 'photo'],
    ['develop-mask', 'photo'],
    ['develop-layers', 'photo'],
    ['develop-snapshots', 'photo'],
    ['develop-light', 'photo'],
    ['develop-copy-paste', 'photo'],
  ],
  export: [
    ['export-photo', 'photo', 'export'],
    ['export-x-split', 'photo'],
    ['export-lut', 'photo'],
    ['export-shadowban', 'desktop', 'mcp'],
  ],
  more: [
    ['more-comic-layout'],
    ['more-comic-content'],
    ['more-comic-project'],
    ['more-card'],
    ['more-border'],
  ],
  settings: [
    ['settings-general', undefined, 'general'],
    ['settings-extra', 'desktop', 'extra'],
    ['settings-livecam', 'desktop', 'extra'],
    ['settings-mcp', 'desktop', 'mcp'],
    ['settings-storage', 'desktop', 'storage'],
    ['settings-shortcuts', undefined, 'shortcuts'],
  ],
};

const lengths = {
  zh: { title: 14, summary: 70, howTo: 40, stepTitle: 14, body: 80 },
  'zh-Hant': { title: 14, summary: 70, howTo: 40, stepTitle: 14, body: 80 },
  ja: { title: 18, summary: 90, howTo: 50, stepTitle: 18, body: 100 },
  en: { title: 32, summary: 220, howTo: 120, stepTitle: 36, body: 220 },
};

const sections = {
  left: ['presets', 'snapshots', 'history'],
  right: ['basic', 'portrait', 'curve', 'hsl', 'grading', 'fx', 'light', 'detail', 'effects'],
};

const interfaceKeys = [
  'manual', 'manualTip', 'title', 'nav', 'search', 'noResult', 'summary', 'howTo', 'tips',
  'start', 'stepCount', 'openSettings', 'req.photo', 'req.photoLink', 'req.desktop', 'req.vrcPhoto',
  'prev', 'next', 'done', 'end', 'endTip', 'progress', 'backToManual', 'targetMissing',
  'relocate', 'tourLabel', 'announce', 'openMcpSettings', 'openManual',
].map((key) => 'guide.' + key).concat('keys.manual');

function loadGuide() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-guide-catalog-'));
  const bundle = path.join(directory, 'guide.cjs');
  try {
    buildSync({
      stdin: {
        contents: [
          "export { GUIDE_CATALOG } from './src/guide/catalog';",
          "export { GUIDE_ANCHORS } from './src/guide/anchors';",
          "import { zh } from './src/i18n/zh';",
          "import { zh_Hant } from './src/i18n/zh-Hant';",
          "import { ja } from './src/i18n/ja';",
          "import { en } from './src/i18n/en';",
          "export const i18n = { zh, 'zh-Hant': zh_Hant, ja, en };",
        ].join('\n'),
        resolveDir: root,
        loader: 'ts',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: bundle,
      logLevel: 'silent',
    });
    return require(bundle);
  } finally {
    if (fs.existsSync(bundle)) fs.unlinkSync(bundle);
    fs.rmdirSync(directory);
  }
}

const guide = loadGuide();
const { GUIDE_CATALOG, GUIDE_ANCHORS } = guide;
const topics = GUIDE_CATALOG.flatMap((category) => category.topics);

function acceptsAction(action) {
  if (!action || typeof action !== 'object') return false;
  const keys = Object.keys(action).sort().join(',');
  switch (action.type) {
    case 'module':
      return keys === 'mode,type' && ['library', 'develop', 'more'].includes(action.mode);
    case 'tool':
      return keys === 'tool,type' && ['develop', 'crop', 'mask', 'layers'].includes(action.tool);
    case 'section':
      return keys === 'key,side,type' && Object.hasOwn(sections, action.side)
        && sections[action.side].includes(action.key);
    case 'more':
      return keys === 'feature,type' && ['comic', 'card', 'border'].includes(action.feature);
    case 'showLutPresets':
    case 'enterLiveCam':
    case 'closeOverlays':
      return keys === 'type';
    default:
      return false;
  }
}

function checkCopy(errors, value, label, locale, limit) {
  const name = label + ' / ' + locale;
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(name + ' / expected nonempty text');
    return;
  }
  if (value.trim() !== value) errors.push(name + ' / leading or trailing whitespace');
  if ((value.match(/`/g)?.length ?? 0) % 2 !== 0) errors.push(name + ' / unpaired backtick');
  const length = [...value].length;
  if (limit !== undefined && length > limit) errors.push(name + ' / length ' + length + ' / limit ' + limit);
  if (/\p{Extended_Pictographic}/u.test(value)) errors.push(name + ' / emoji');
  if (locale !== 'en' && /[!！]/u.test(value)) errors.push(name + ' / exclamation mark');
  const banned = locale === 'zh' ? /新手|小白|高级用户/u
    : locale === 'zh-Hant' ? /新手|小白|高級用戶/u
    : locale === 'en' ? /beginner|newbie|simply|easily/i
    : null;
  const match = banned?.exec(value);
  if (match) errors.push(name + ' / banned wording: ' + match[0]);
}

function readSourceAnchors() {
  const result = new Set();
  const src = path.join(root, 'src');
  for (const entry of fs.readdirSync(src, { recursive: true })) {
    if (!entry.endsWith('.tsx')) continue;
    const file = ts.createSourceFile(entry, fs.readFileSync(path.join(src, entry), 'utf8'), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'guideAnchor') {
        const [id] = node.arguments;
        if (id && ts.isStringLiteral(id)) result.add(id.text);
      }
      if (ts.isJsxAttribute(node) && ['guideId', 'data-guide'].includes(node.name.getText(file))) {
        const value = node.initializer;
        if (value && ts.isStringLiteral(value)) result.add(value.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  return result;
}

test('catalog matches the agreed categories, topics, requirements and settings tabs', () => {
  assert.deepEqual(GUIDE_CATALOG.map((category) => category.id), Object.keys(expectedCatalog));
  for (const category of GUIDE_CATALOG) {
    assert.deepEqual(category.topics.map((topic) => topic.id), expectedCatalog[category.id].map(([id]) => id), category.id);
    for (const [index, [id, requirement, settingsTab]] of expectedCatalog[category.id].entries()) {
      const topic = category.topics[index];
      assert.deepEqual(topic.requires ?? [], requirement ? [requirement] : [], id + ' requirements');
      assert.equal(topic.settingsTab, settingsTab, id + ' settings tab');
    }
  }
  assert.equal(new Set(topics.map((topic) => topic.id)).size, topics.length, 'duplicate topic ID');
});

test('the LUT tour opens the LUT category and highlights its dedicated import button', () => {
  const [importStep] = topics.find(({ id }) => id === 'export-lut').steps;
  assert.equal(importStep.id, 'import');
  assert.equal(importStep.target, 'left-lut-import');
  assert.ok(importStep.prepare?.some(({ type }) => type === 'showLutPresets'));
});

test('the Split for X tour walks through crop tool, X-split controls, stage framing and export', () => {
  const topic = topics.find(({ id }) => id === 'export-x-split');
  assert.ok(topic, 'missing export-x-split topic');
  assert.deepEqual(topic.steps.map((step) => step.target), [
    'dock-tools',
    'dock-crop-xsplit',
    'stage',
    'top-export',
  ]);
  for (const step of topic.steps.slice(0, 3)) {
    assert.ok(step.prepare?.some((action) => action.type === 'tool' && action.tool === 'crop'), step.id);
  }
});

test('steps have unique IDs, known targets and valid preparation actions', () => {
  const knownAnchors = new Set(GUIDE_ANCHORS);
  assert.equal(knownAnchors.size, GUIDE_ANCHORS.length, 'duplicate anchor ID');
  for (const topic of topics) {
    assert.ok(Array.isArray(topic.steps), topic.id + ' steps must be an array');
    assert.ok(topic.steps.length <= (topic.id === 'purpose-vl2-tour' ? 18 : 8), topic.id + ' exceeds its step budget');
    assert.ok(topic.steps.length || topic.settingsTab, topic.id + ' has neither steps nor a settings tab');
    assert.equal(new Set(topic.steps.map((step) => step.id)).size, topic.steps.length, topic.id + ' has duplicate step IDs');
    for (const step of topic.steps) {
      const label = topic.id + ' / ' + step.id;
      assert.match(step.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, label);
      assert.ok(step.target === null || knownAnchors.has(step.target), label + ' / unknown target: ' + step.target);
      if (step.fallback) {
        assert.ok(step.target && step.target !== step.fallback.target, label + ' / fallback needs a distinct primary target');
        assert.ok(knownAnchors.has(step.fallback.target), label + ' / unknown fallback target: ' + step.fallback.target);
      }
      if (step.advanceWhen !== undefined) assert.equal(step.advanceWhen, 'enterDevelop', label);
      if (step.secondaryAction) {
        assert.equal(step.secondaryAction.type, 'openSettings', label);
        assert.ok(['general', 'saving', 'storage', 'export', 'extra', 'mcp', 'shortcuts', 'about'].includes(step.secondaryAction.tab), label);
      }
      if (step.primaryFinishAction) {
        assert.equal(step.primaryFinishAction.type, 'openManual', label);
        assert.equal(step, topic.steps.at(-1), label + ' / finish action belongs to the last step');
      }
      if (step.prepare === undefined) continue;
      assert.ok(Array.isArray(step.prepare), label + ' prepare must be an array');
      for (const action of step.prepare) {
        assert.ok(acceptsAction(action), label + ' / invalid action: ' + JSON.stringify(action));
      }
    }
  }
});

test('comic guides point to the template starter when editor controls require a project', () => {
  const editorOnly = new Set([
    'comic-template', 'comic-stage', 'comic-layout-mode', 'comic-inspector', 'comic-bubble',
    'comic-sfx', 'comic-history-tab', 'comic-new', 'comic-export',
  ]);
  for (const topic of topics.filter((entry) => entry.id.startsWith('more-comic-'))) {
    for (const step of topic.steps) {
      if (editorOnly.has(step.target)) {
        assert.equal(step.fallback?.target, 'comic-template-start', topic.id + ' / ' + step.id);
      }
    }
  }
});

test('content is complete and follows the copy rules in all four languages', () => {
  const errors = [];
  for (const category of GUIDE_CATALOG) {
    for (const locale of locales) checkCopy(errors, category.title?.[locale], category.id + ' / category title', locale);
  }
  for (const topic of topics) {
    const stepIds = topic.steps.map((step) => step.id).sort();
    for (const locale of locales) {
      const copy = topic.text?.[locale];
      const label = topic.id + ' / ' + locale;
      if (!copy) {
        errors.push(label + ' / missing translation');
        continue;
      }
      const limits = lengths[locale];
      for (const field of ['title', 'summary']) checkCopy(errors, copy[field], topic.id + ' / ' + field, locale, limits[field]);
      for (const [field, min, max] of [['howTo', 2, 5], ['tips', 0, 3]]) {
        const entries = field === 'tips' && copy.tips === undefined ? [] : copy[field];
        if (!Array.isArray(entries) || entries.length < min || entries.length > max) {
          errors.push(label + ' / ' + field + ' / expected ' + min + '–' + max + ' entries');
        }
        if (Array.isArray(entries)) entries.forEach((item, index) =>
          checkCopy(errors, item, topic.id + ' / ' + field + '[' + index + ']', locale, limits[field]));
      }
      const steps = copy.steps;
      if (!steps || typeof steps !== 'object' || Array.isArray(steps)
          || JSON.stringify(Object.keys(steps).sort()) !== JSON.stringify(stepIds)) {
        errors.push(label + ' / step text keys must match: ' + stepIds.join(', '));
      }
      for (const id of stepIds) {
        checkCopy(errors, steps?.[id]?.title, topic.id + ' / ' + id + '.title', locale, limits.stepTitle);
        checkCopy(errors, steps?.[id]?.body, topic.id + ' / ' + id + '.body', locale, limits.body);
      }
    }
  }
  assert.equal(errors.length, 0, errors.join('\n'));
});

test('all declared anchors exist in TSX; unused anchors are reported', (t) => {
  const used = new Set(topics.flatMap((topic) =>
    topic.steps.flatMap((step) => [step.target, step.fallback?.target])).filter(Boolean));
  const present = readSourceAnchors();
  const unused = GUIDE_ANCHORS.filter((id) => !used.has(id));
  if (unused.length) t.diagnostic('Unused guide anchors: ' + unused.join(', '));
  assert.deepEqual(GUIDE_ANCHORS.filter((id) => !present.has(id)), [], 'anchors missing from TSX');
  assert.deepEqual([...used].filter((id) => !present.has(id)), [], 'step targets missing from TSX');
});

test('guide interface strings exist in all locale dictionaries', () => {
  const errors = [];
  const keys = new Set(interfaceKeys);
  for (const topic of topics) {
    for (const step of topic.steps) {
      if (step.fallback) keys.add(step.fallback.hintKey);
      if (step.secondaryAction) keys.add(step.secondaryAction.labelKey);
      if (step.primaryFinishAction) keys.add(step.primaryFinishAction.labelKey);
    }
  }
  for (const locale of locales) {
    Object.keys(guide.i18n[locale]).filter(key => key.startsWith('guide.')).forEach(key => keys.add(key));
    for (const key of keys) checkCopy(errors, guide.i18n[locale][key], key, locale);
  }
  assert.equal(errors.length, 0, errors.join('\n'));
});

test('onboarding copy has exactly the agreed keys in all four locales', () => {
  const errors = [];
  const keys = ['title', 'subtitle', 'stepIndicator', 'enhance.title', 'enhance.desc', 'vl2.title', 'vl2.desc', 'vl2.unavailable',
    'self.title', 'self.desc', 'autoCopy.title', 'autoCopy.desc', 'autoCopy.overlapHint', 'autoCopy.readyHint',
    'autoCopy.skip', 'autoCopy.continue', 'autoCopy.back', 'replay', 'replayDesc', 'replayBtn'].map(key => 'onboarding.' + key).sort();
  for (const locale of locales) {
    assert.deepEqual(Object.keys(guide.i18n[locale]).filter(key => key.startsWith('onboarding.')).sort(), keys);
    for (const key of keys) checkCopy(errors, guide.i18n[locale][key], key, locale);
  }
  assert.deepEqual(errors, []);
});

test('quick start preserves the four-step onboarding contract', () => {
  const topic = topics.find(({ id }) => id === 'start-quickstart');
  assert.equal(topic.requires, undefined);
  assert.deepEqual(topic.steps, [
    { id: 'open-photo', target: 'lib-first-card', fallback: { target: 'top-import', hintKey: 'guide.quickstart.openPhotoFallback' }, prepare: [{ type: 'module', mode: 'library' }], advanceWhen: 'enterDevelop' },
    { id: 'presets', target: 'left-presets', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
    { id: 'mcp', target: 'top-mcp', fallback: { target: 'top-settings', hintKey: 'guide.quickstart.mcpFallback' }, secondaryAction: { type: 'openSettings', tab: 'mcp', labelKey: 'guide.openMcpSettings' } },
    { id: 'manual', target: 'top-manual', primaryFinishAction: { type: 'openManual', labelKey: 'guide.openManual' } },
  ]);
});

test('VL2 walkthrough covers camera and motion controls on their visible tabs', () => {
  const tour = GUIDE_CATALOG.flatMap(c => c.topics).find(t => t.id === 'purpose-vl2-tour');
  const camera = ['print', 'vcam', 'camera-focus', 'visible', 'resolution', 'fixes'];
  const shots = ['bookmarks', 'path', 'curve', 'motion', 'lock', 'shots', 'play'];
  for (const [tab, keys] of [['camera', camera], ['shots', shots]]) {
    for (const key of keys) {
      const step = tour.steps.find(s => s.id === key);
      assert.equal(step?.target, 'livecam-' + key);
      assert.equal(step?.livecamTab, tab);
      for (const locale of locales) assert.ok(tour.text[locale].steps[key].body.length > 20);
    }
  }
  assert.equal(tour.steps.at(-1).livecamTab, 'grade');
});

test('VL2 setup provides direct plugin, product and documentation links', () => {
  const setup = GUIDE_CATALOG.flatMap(c => c.topics).find(t => t.id === 'purpose-vl2');
  assert.deepEqual(setup.steps.flatMap(s => (s.links ?? []).map(l => l.href)), [
    'https://github.com/sukiromu52/VRCPA_For_Unity/releases',
    'https://booth.pm/ja/items/2280136',
    'https://vlens2.logilabo.dev/',
  ]);
});
