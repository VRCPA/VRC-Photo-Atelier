const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
require('./test-ts-loader.cjs');
const { licenseText, collectMitPackages } = require('./licenses-plugin.ts');

function fixture(t, files, version = '1.0.0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcpa-license-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

test('preserves all licenses, historical terms, third party notices and license directories', t => {
  const dir = fixture(t, { LICENSE: 'primary terms', 'LICENSE-MIT': 'historical terms',
    NOTICE: 'attribution', 'THIRD-PARTY-NOTICES': 'native terms', 'licenses/nested.txt': 'nested terms',
    'README.md': 'not a license' });
  const text = licenseText(dir, 'fixture');
  for (const part of ['primary terms', 'historical terms', 'attribution', 'native terms', 'nested terms']) assert.ok(text.includes(part));
  assert.ok(!text.includes('not a license'));
});

test('MIT fallbacks are version specific and do not silently license upgrades', t => {
  const correct = fixture(t, {}, '1.1.1');
  assert.match(licenseText(correct, 'standardwebhooks'), /Copyright \(c\) 2023 Svix/);
  assert.equal(licenseText(fixture(t, {}, '99.0.0'), 'standardwebhooks'), null);
  assert.equal(licenseText(fixture(t, {}, '99.0.0'), 'client-only'), null);
});

test('About menu has complete offline terms for missing MIT packages and historical SDK contributions', () => {
  const list = collectMitPackages();
  for (const pkg of list) {
    assert.ok(pkg.text.includes('Permission is hereby granted'), `${pkg.name} MIT text`);
    assert.ok(pkg.text.includes('THE SOFTWARE IS PROVIDED'), `${pkg.name} warranty disclaimer`);
  }
  const marker = list.find(p => p.name === 'client-only');
  assert.ok(marker);
  assert.equal(marker.copyright, null, 'do not invent a copyright holder');
  assert.match(marker.text, /not a recovered upstream notice/);
  assert.match(list.find(p => p.name === 'standardwebhooks').text, /2023 Svix/);
  const sdk = list.find(p => p.name === '@anthropic-ai/sdk');
  assert.match(sdk.license, /Apache-2.0/);
  assert.match(sdk.text, /\[LICENSE-MIT\]/);
  assert.match(sdk.text, /\[LICENSE\]/);
  assert.ok(list.some(p => p.name === 'onnxruntime-common'));
  if (process.platform === 'win32') assert.ok(list.some(p => p.name === '@napolab/texture-bridge-win32-x64-msvc'));
});
