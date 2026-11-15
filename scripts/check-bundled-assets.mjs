import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const required = read('scripts/assets.manifest.json');
const optional = read('electron/optional-models.json');
for (const entry of [...required.copy, ...required.download]) {
  if (!fs.existsSync(path.join(root, 'dist', entry.dest.replace(/^public\//, '')))) throw new Error(`Missing bundled asset: ${entry.dest}`);
}
for (const model of optional) {
  for (const file of model.files) {
    if (fs.existsSync(path.join(root, 'dist', 'models', file.name))) throw new Error(`Optional model must not be bundled: ${file.name}`);
  }
}
console.log('Bundled runtime assets present; optional models excluded.');
