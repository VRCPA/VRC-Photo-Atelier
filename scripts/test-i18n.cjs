'use strict';
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const { en } = require('../src/i18n/en.ts');
const { zh } = require('../src/i18n/zh.ts');
const { ja } = require('../src/i18n/ja.ts');

const LOCALES = { en, zh, ja };

// Intentionally locale-specific placeholder sets (English uses monthName; CJK uses numeric month).
const PLACEHOLDER_EXCEPTIONS = new Set(['lib.monthLabel']);

function placeholders(str) {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
}

test('en, zh, and ja dictionaries share exact key sets with non-empty values', () => {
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

test('translation placeholders match across en, zh, and ja', () => {
  const mismatches = [];
  for (const key of Object.keys(en)) {
    if (PLACEHOLDER_EXCEPTIONS.has(key)) continue;
    const expected = placeholders(en[key]);
    for (const code of ['zh', 'ja']) {
      const actual = placeholders(LOCALES[code][key]);
      if (actual !== expected) {
        mismatches.push(`${key}: en={${expected}} vs ${code}={${actual}}`);
      }
    }
  }
  assert.deepEqual(mismatches, [], 'placeholder mismatch across locales');
});
