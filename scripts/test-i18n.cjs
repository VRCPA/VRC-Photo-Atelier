'use strict';
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const { en } = require('../src/i18n/en.ts');
const { zh } = require('../src/i18n/zh.ts');
const { zh_Hant } = require('../src/i18n/zh-Hant.ts');
const { ja } = require('../src/i18n/ja.ts');
const { monthLabel } = require('../src/i18n/index.ts');

const LOCALES = { en, zh, 'zh-Hant': zh_Hant, ja };

// Intentionally locale-specific placeholder sets (English uses monthName; CJK uses numeric month).
const PLACEHOLDER_EXCEPTIONS = new Set(['lib.monthLabel']);

function placeholders(str) {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
}

test('en, zh, zh-Hant, and ja dictionaries share exact key sets with non-empty values', () => {
  const baseKeys = Object.keys(en);
  const baseSet = new Set(baseKeys);
  assert.ok(baseKeys.length > 0, 'en dictionary is non-empty');

  for (const [code, dict] of Object.entries(LOCALES)) {
    const keys = Object.keys(dict);
    const keySet = new Set(keys);
    const missing = baseKeys.filter((k) => !keySet.has(k));
    const extra = keys.filter((k) => !baseSet.has(k));
    assert.deepEqual(missing, [], `${code} missing keys compared to en`);
    assert.deepEqual(extra, [], `${code} has extra keys not in en`);

    const empty = keys.filter((k) => typeof dict[k] !== 'string' || dict[k].trim().length === 0);
    assert.deepEqual(empty, [], `${code} has empty translation strings`);
  }
});

test('translation placeholders match across en, zh, zh-Hant, and ja', () => {
  const mismatches = [];
  for (const key of Object.keys(en)) {
    if (PLACEHOLDER_EXCEPTIONS.has(key)) continue;
    const expected = placeholders(en[key]);
    for (const code of ['zh', 'zh-Hant', 'ja']) {
      const actual = placeholders(LOCALES[code][key]);
      if (actual !== expected) {
        mismatches.push(`${key}: en={${expected}} vs ${code}={${actual}}`);
      }
    }
  }
  assert.deepEqual(mismatches, [], 'placeholder mismatch across locales');
});

test('monthLabel formats all 12 months cleanly across en, zh, zh-Hant, and ja without raw placeholders', () => {
  const expectedEn = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  for (let m = 1; m <= 12; m++) {
    const padded = String(m).padStart(2, '0');
    assert.equal(monthLabel(m, 'en'), expectedEn[m - 1]);
    assert.equal(monthLabel(padded, 'en'), expectedEn[m - 1]);
    assert.equal(monthLabel(m, 'zh'), `${m}月`);
    assert.equal(monthLabel(padded, 'zh'), `${m}月`);
    assert.equal(monthLabel(m, 'zh-Hant'), `${m}月`);
    assert.equal(monthLabel(padded, 'zh-Hant'), `${m}月`);
    assert.equal(monthLabel(m, 'ja'), `${m}月`);
    assert.equal(monthLabel(padded, 'ja'), `${m}月`);
    for (const code of ['en', 'zh', 'zh-Hant', 'ja']) {
      assert.doesNotMatch(monthLabel(padded, code), /\{\w+\}/);
    }
  }
  assert.equal(monthLabel(0, 'en'), '0');
  assert.equal(monthLabel(13, 'en'), '13');
  assert.equal(monthLabel('invalid', 'en'), 'invalid');
});

test('lib.monthLabel is only formatted through src/i18n helper', () => {
  const srcRoot = path.resolve(__dirname, '../src');
  const i18nDir = path.join(srcRoot, 'i18n') + path.sep;
  const directUsages = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !full.startsWith(i18nDir)) {
        const content = fs.readFileSync(full, 'utf8');
        if (content.includes('lib.monthLabel')) {
          directUsages.push(path.relative(srcRoot, full));
        }
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(directUsages, [], 'use monthLabel() instead of calling t("lib.monthLabel", ...) directly');
});
