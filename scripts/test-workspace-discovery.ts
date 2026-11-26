import { vrcpa } from '../src/platform/bridge';
import { buildSidecar, photoFromDiscovery, savePhotoSidecar, wsThumbUrl } from '../src/workspace/workspace';
import { createDefaultParams } from '../src/constants/defaults';
import { parseVrcMeta, readPngTextChunks } from '../src/vrchat/metadata';
import type { WorkspaceEntry } from '../src/types/editor';

const check = (value: unknown, message: string) => { if (!value) throw new Error(message); };
async function run() {
  const checks: string[] = [];
  const entry: WorkspaceEntry = { rel: 'folder/capture.png', name: 'VRChat_2026-11-17_12-34-56.123_1920x1080.png',
    mtime: 1234.5678, size: 100, hasSidecar: true };
  const photo = photoFromDiscovery(entry, 'fixture');
  check(photo.width === 1920 && photo.height === 1080 && photo.metaStatus === 'pending', 'discovery dimensions/status');
  check(photo.sidecarState === 'summary' && photo.history.length === 1 && photo.rating === 0 && !photo.metaDirty, 'safe defaults before summary');
  check(photo.vrc?.sources.join() === 'filename' && !photo.vrc.world, 'filename-only metadata');
  check(wsThumbUrl(entry.rel, entry.mtime).endsWith('v=1234.5678'), 'mtime precision');
  check(photoFromDiscovery({ ...entry, name: 'ordinary.png', hasSidecar: false }, 'fixture').width === 0, 'unknown dimensions');
  checks.push('Lightweight pending entries, filename dimensions/date, safe defaults, precise cache version');
  let writes = 0;
  const bridge = { saveSidecar: async () => { writes++; return 'saved'; } };
  {
    let rejected = false;
    try { await savePhotoSidecar(photo, bridge); } catch { rejected = true; }
    check(rejected && writes === 0, 'summary must hydrate before save');
    let blocked = false;
    try { buildSidecar(photo); } catch { blocked = true; }
    check(blocked, 'other serialization paths also protected');
  }
  check(await savePhotoSidecar({ ...photo, sidecarState: 'none' }, bridge) && writes === 1, 'new sidecar can be created');
  checks.push('Unhydrated sidecars cannot be serialized or written; fresh photos can save');
  const params = createDefaultParams(); params.exposure = 1.25;
  const restored = photoFromDiscovery({ ...entry, sidecar: { rating: 5, width: 800, height: 600, params,
    history: [{ id: 'first', params: createDefaultParams() }, { id: 'edit', params }], historyIndex: 1,
    snapshots: [{ id: 'snapshot', name: 'saved', params }] }, pngText: { Description: JSON.stringify({
      application: 'VRCX', world: { name: '夜の世界', id: 'wrld_fixture' }, author: { displayName: '撮影者' }, players: [{ displayName: '好友 🦊' }],
    }) } }, 'fixture');
  check(restored.metaStatus === 'ready' && restored.sidecarState === 'full' && restored.rating === 5, 'legacy full status');
  check(restored.history.length === 2 && restored.historyIndex === 1 && restored.snapshots.length === 1 && restored.params.exposure === 1.25, 'full history preserved');
  check(restored.vrc?.world === '夜の世界' && restored.vrc.players?.[0] === '好友 🦊', 'legacy VRCX preserved');
  check(photoFromDiscovery({ ...entry, sidecar: null }, 'fixture').metaStatus === 'ready', 'explicit legacy null remains compatible');
  checks.push('Old bridges restore full edits, history, snapshots, rating and VRChat metadata');
  check(vrcpa === null, 'webpage has no desktop bridge');
  const xml = '<x:xmpmeta xmlns:x="adobe:ns:meta/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:vrc="http://ns.vrchat.com/vrc/1.0/"><xmp:CreatorTool>VRChat</xmp:CreatorTool><vrc:WorldDisplayName>Web world</vrc:WorldDisplayName><vrc:AuthorID>usr_fixture</vrc:AuthorID></x:xmpmeta>';
  const text = new TextEncoder().encode('XML:com.adobe.xmp\0\0\0\0\0' + xml);
  const bytes = new Uint8Array(8 + 12 + text.length + 12);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer); view.setUint32(8, text.length);
  bytes.set(new TextEncoder().encode('iTXt'), 12); bytes.set(text, 16);
  bytes.set(new TextEncoder().encode('IDAT'), 8 + 12 + text.length + 4);
  const file = new File([bytes], entry.name, { type: 'image/png' });
  const parsed = parseVrcMeta(readPngTextChunks(await file.slice(0, 65536).arrayBuffer()), file.name);
  check(parsed?.world === 'Web world' && parsed.authorId === 'usr_fixture', 'web File PNG metadata path');
  checks.push('Web File/slice PNG metadata extraction remains functional without vrcpa');
  return { ok: true, checks };
}
run().then(result => (window as any).__testResult = result).catch(error => (window as any).__testResult = { ok: false, error: String(error) });
