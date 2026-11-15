import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
const lock = JSON.parse(fs.readFileSync(new URL('package-lock.json', root), 'utf8'));
const version = pkg.version;
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`Invalid package version: ${version}`);
}
if (lock.version !== version || lock.packages?.['']?.version !== version) {
  throw new Error('package.json and package-lock.json versions differ. Use npm version <version> --no-git-tag-version.');
}
if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF_TYPE === 'tag') {
  const expected = `v${version}`;
  if (process.env.GITHUB_REF_NAME !== expected) {
    throw new Error(`Tag ${process.env.GITHUB_REF_NAME} does not match package version. Expected ${expected}.`);
  }
}
console.log(`Version OK: ${version} (${fileURLToPath(root)})`);

