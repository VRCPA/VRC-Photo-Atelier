'use strict';
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const meta = require('../locales/meta.json');
const electronL10n = require('../electron/l10n.cjs');
const { monthLabel } = require('../src/i18n/index.ts');

const LOCALE_CODES = meta.locales.map((l) => l.code);
const BUNDLES = Object.fromEntries(
  LOCALE_CODES.map((code) => [code, require(`../locales/${code}.json`)]),
);
const LOCALES = Object.fromEntries(LOCALE_CODES.map((code) => [code, BUNDLES[code].ui]));
const en = LOCALES.en;

// Intentionally locale-specific placeholder sets (English uses monthName; CJK uses numeric month).
const PLACEHOLDER_EXCEPTIONS = new Set(['lib.monthLabel']);

function placeholders(str) {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
}

test('locales/meta.json defines valid locale metadata and matching JSON bundles', () => {
  assert.ok(Array.isArray(meta.locales) && meta.locales.length > 0, 'locales/meta.json has locales');
  assert.ok(LOCALE_CODES.includes(meta.defaultLocale), 'defaultLocale is listed in meta.locales');
  assert.equal(new Set(LOCALE_CODES).size, LOCALE_CODES.length, 'locale codes are unique');
  for (const entry of meta.locales) {
    assert.ok(typeof entry.code === 'string' && entry.code.trim(), 'locale code non-empty');
    assert.ok(typeof entry.native === 'string' && entry.native.trim(), `${entry.code} native label non-empty`);
    assert.ok(typeof entry.english === 'string' && entry.english.trim(), `${entry.code} english label non-empty`);
    assert.ok(typeof entry.tag === 'string' && entry.tag.trim(), `${entry.code} BCP-47 tag non-empty`);
    assert.ok(
      typeof entry.shadowbanLanguage === 'string' && entry.shadowbanLanguage.trim(),
      `${entry.code} shadowbanLanguage non-empty`,
    );
    assert.deepEqual(electronL10n[entry.code], BUNDLES[entry.code].electron, `electron/l10n.cjs matches locales/${entry.code}.json`);
  }
});

test('all locale ui dictionaries share exact key sets with non-empty values', () => {
  const baseKeys = Object.keys(en);
  const baseSet = new Set(baseKeys);
  assert.ok(baseKeys.length > 0, 'en ui dictionary is non-empty');

  for (const [code, dict] of Object.entries(LOCALES)) {
    const keys = Object.keys(dict);
    const keySet = new Set(keys);
    const missing = baseKeys.filter((k) => !keySet.has(k));
    const extra = keys.filter((k) => !baseSet.has(k));
    assert.deepEqual(missing, [], `${code} missing ui keys compared to en`);
    assert.deepEqual(extra, [], `${code} has extra ui keys not in en`);

    const empty = keys.filter((k) => typeof dict[k] !== 'string' || dict[k].trim().length === 0);
    assert.deepEqual(empty, [], `${code} has empty ui translation strings`);
  }
});

test('all locale electron dictionaries share exact key sets, non-empty values, and matching placeholders', () => {
  const enElectron = BUNDLES.en.electron;
  const baseKeys = Object.keys(enElectron);
  const baseSet = new Set(baseKeys);
  assert.ok(baseKeys.length > 0, 'en electron dictionary is non-empty');

  const mismatches = [];
  for (const code of LOCALE_CODES) {
    const dict = BUNDLES[code].electron;
    const keys = Object.keys(dict);
    const keySet = new Set(keys);
    assert.deepEqual(baseKeys.filter((k) => !keySet.has(k)), [], `${code} missing electron keys compared to en`);
    assert.deepEqual(keys.filter((k) => !baseSet.has(k)), [], `${code} has extra electron keys not in en`);
    assert.deepEqual(
      keys.filter((k) => typeof dict[k] !== 'string' || dict[k].trim().length === 0),
      [],
      `${code} has empty electron translation strings`,
    );
    if (code === 'en') continue;
    for (const key of baseKeys) {
      const expected = placeholders(enElectron[key]);
      const actual = placeholders(dict[key]);
      if (actual !== expected) {
        mismatches.push(`electron.${key}: en={${expected}} vs ${code}={${actual}}`);
      }
    }
  }
  assert.deepEqual(mismatches, [], 'electron placeholder mismatch across locales');
});

test('ui translation placeholders match across all locales', () => {
  const mismatches = [];
  for (const key of Object.keys(en)) {
    if (PLACEHOLDER_EXCEPTIONS.has(key)) continue;
    const expected = placeholders(en[key]);
    for (const code of LOCALE_CODES) {
      if (code === 'en') continue;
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
    for (const code of LOCALE_CODES) {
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
