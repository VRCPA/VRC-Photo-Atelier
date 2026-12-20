require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const {
  normalizeWorkspaceKey,
  photoIdForRel,
  relFromPhotoId,
  getLastWorkspacePhoto,
  setLastWorkspacePhoto,
  clearLastWorkspacePhoto,
  resolveScanPhotoSelection,
} = require('../src/workspace/lastPhoto.ts');

function createMemoryStorage() {
  const map = new Map();
  let writes = 0;
  return {
    get writes() { return writes; },
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { writes++; map.set(key, String(value)); },
  };
}

// 1. Path normalization (Windows case-insensitive, POSIX case-sensitive)
assert.equal(normalizeWorkspaceKey('I:\\Photos\\VRChat\\'), 'i:/photos/vrchat');
assert.equal(normalizeWorkspaceKey('i:/photos/vrchat'), 'i:/photos/vrchat');
assert.equal(normalizeWorkspaceKey('C:\\'), 'c:/');
assert.equal(normalizeWorkspaceKey('\\\\NAS\\Photos\\'), '//nas/photos');
assert.equal(normalizeWorkspaceKey('/Users/Alice/Photos/'), '/Users/Alice/Photos');
assert.notEqual(normalizeWorkspaceKey('/Users/Alice/Photos'), normalizeWorkspaceKey('/Users/alice/Photos'));

// 2. Photo ID <-> relative path guard against cross-workspace bleed
assert.equal(photoIdForRel('C:\\WS', 'sub/a.png'), 'C:\\WS|sub/a.png');
assert.equal(relFromPhotoId('C:\\WS', 'C:\\WS|sub/a.png'), 'sub/a.png');
assert.equal(relFromPhotoId('C:\\WS', 'C:\\OTHER|sub/a.png'), null);
assert.equal(relFromPhotoId('C:\\WS', ''), null);

// 3. Persistence, LRU cap (32), deduplication, clearing, and malformed JSON resilience
const storage = createMemoryStorage();
assert.equal(getLastWorkspacePhoto('C:\\WS', storage), null);
setLastWorkspacePhoto('C:\\WS', '2026-10/pic13.png', storage);
assert.equal(getLastWorkspacePhoto('c:/ws/', storage), '2026-10/pic13.png');
const writesBeforeNoop = storage.writes;
setLastWorkspacePhoto('C:\\WS', '2026-10/pic13.png', storage);
assert.equal(storage.writes, writesBeforeNoop, 'identical latest entry avoids redundant storage writes');

for (let i = 0; i < 40; i++) {
  setLastWorkspacePhoto(`/ws/${i}`, `p${i}.png`, storage);
}
assert.equal(getLastWorkspacePhoto('/ws/0', storage), null, 'oldest entries beyond LRU cap are evicted');
assert.equal(getLastWorkspacePhoto('/ws/39', storage), 'p39.png');
assert.equal(getLastWorkspacePhoto('/ws/8', storage), 'p8.png');

clearLastWorkspacePhoto('/ws/39', storage);
assert.equal(getLastWorkspacePhoto('/ws/39', storage), null);

storage.setItem('vrcpa.lastPhotoByWorkspace.v1', '{not-json');
assert.equal(getLastWorkspacePhoto('/ws/8', storage), null, 'corrupted JSON degrades gracefully');

// 4. Streaming scan selection resolution
const ws = 'C:\\Photos';
const batch1 = [photoIdForRel(ws, '01.png'), photoIdForRel(ws, '02.png')];
const batch2 = [photoIdForRel(ws, '13.png'), photoIdForRel(ws, '14.png')];
const target = photoIdForRel(ws, '13.png');

// Fresh workspace (no saved photo): selects first photo immediately
assert.equal(resolveScanPhotoSelection('', batch1, null), batch1[0]);

// Warm/batch1 hit: picks saved photo instead of index 0
assert.equal(resolveScanPhotoSelection('', [...batch1, ...batch2], target), target);

// Cold multi-batch scan: waits on batch 1, resolves on batch 2
assert.equal(resolveScanPhotoSelection('', batch1, target), '');
assert.equal(resolveScanPhotoSelection('', batch2, target), target);

// User manual click during batch 1 overrides late batch 2 target
const userPicked = photoIdForRel(ws, '02.png');
assert.equal(resolveScanPhotoSelection(userPicked, batch2, target), userPicked);

console.log('✓ last-photo tests passed');
