const assert = require('node:assert/strict');
const { test } = require('node:test');
const { renderToStaticMarkup } = require('react-dom/server');
require('./test-ts-loader.cjs');

const { setPreviewLocale, getLocale } = require('../src/i18n/index.ts');
const { categoryTitle, guideText, renderGuideText } = require('../src/guide/text.ts');

test('guide copy is plain text except for paired shortcuts', () => {
  const render = (input) => renderToStaticMarkup(renderGuideText(input));
  assert.equal(render('Open <img> & edit'), 'Open &lt;img&gt; &amp; edit');
  assert.equal(render('Press `F1`.'), 'Press <kbd class="vrcpa-kbd">F1</kbd>.');
  assert.equal(render('`Ctrl+S` or `Ctrl+Shift+S`'), '<kbd class="vrcpa-kbd">Ctrl+S</kbd> or <kbd class="vrcpa-kbd">Ctrl+Shift+S</kbd>');
  assert.equal(render('Press `F1'), 'Press `F1');
  assert.equal(render('`F1` then `Esc'), '<kbd class="vrcpa-kbd">F1</kbd> then `Esc');
  assert.equal(render(''), '');
});

test('guide copy and category titles prefer the current locale, then English, then Chinese', () => {
  const originalLocale = getLocale();
  const copy = (title) => ({ title, summary: '', howTo: [], steps: {} });
  try {
    setPreviewLocale('ja');
    const text = { ja: copy('日本語'), en: copy('English'), zh: copy('中文') };
    assert.strictEqual(guideText({ text }), text.ja);
    assert.strictEqual(guideText({ text: { en: text.en, zh: text.zh } }), text.en);
    assert.strictEqual(guideText({ text: { zh: text.zh } }), text.zh);
    assert.equal(categoryTitle({ title: { ja: '日本語', en: 'English', zh: '中文' } }), '日本語');
    assert.equal(categoryTitle({ title: { en: 'English', zh: '中文' } }), 'English');
    assert.equal(categoryTitle({ title: { zh: '中文' } }), '中文');
  } finally {
    setPreviewLocale(originalLocale);
  }
});
