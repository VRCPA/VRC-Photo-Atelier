import React, { Profiler, startTransition, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryView } from '../src/components/LibraryView';
import { photoFromDiscovery } from '../src/workspace/workspace';
import { applyMetaPatches, indexPhotosByRel } from '../src/workspace/metaPatches';
import { updateSettings } from '../src/settings/settings';
import type { PhotoMetaPatch } from '../src/types/editor';
import '../src/styles/app.css';
updateSettings({ language: 'zh' });
const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const base = photoFromDiscovery({ rel: '0.png', name: 'photo-0.png', mtime: 1, size: 1, hasSidecar: false }, 'test');
const initial = Array.from({ length: 10000 }, (_, i) => ({ ...base, id: 'test|' + i, relPath: i + '.png', name: 'photo-' + i + '.png', mtime: i + 1,
  metaStatus: i % 2 ? 'ready' as const : 'pending' as const, thumbUrl: gif,
  vrc: { world: i % 2 ? 'World A' : 'Unknown world', takenAt: new Date(1700000000000 + i * 1000).toISOString(), sources: ['filename' as const] } }));
// App's discovery path prepares this index before any metadata batch is applied.
indexPhotosByRel(initial);
const timings: number[] = [];
const merges: number[] = [];
const noop = () => {};
const tags: import('../src/types/editor').TagDef[] = [];
function Harness() {
  const [photos, setPhotos] = useState(initial), [mode, setMode] = useState<'standard' | 'vrchat'>('standard');
  (window as any).__metaGallery = { timings, merges, photos, setMode,
    apply: (ids: number[], world = 'World A', takenAt?: string) => {
      const patches: PhotoMetaPatch[] = ids.map(i => ({ rel: i + '.png', size: 1, mtime: i + 1, status: 'ready',
        vrc: { world, takenAt: takenAt ?? initial[i].vrc.takenAt, sources: ['vrcx'] }, sidecar: null }));
      startTransition(() => setPhotos(previous => {
        const start = performance.now(), next = applyMetaPatches(previous, patches, indexPhotosByRel(previous));
        merges.push(performance.now() - start); return next;
      }));
    },
    unknown: () => setPhotos(previous => previous.map(photo => ({ ...photo, metaStatus: 'pending' }))),
    completeEmpty: () => setPhotos(previous => previous.map(photo => ({ ...photo, metaStatus: 'ready', vrc: null }))),
  };
  return <div style={{ display: 'flex', width: 1100, height: 700 }}><Profiler id="gallery" onRender={(_id, phase, duration) => { if (phase === 'update') timings.push(duration); }}>
    <LibraryView photos={photos} currentPhotoId="test|5001" workspace="test" tags={tags} dirtyCount={0} libraryMode={mode}
      onSelectPhoto={noop} onOpenPhoto={noop} onContextMenuPhoto={noop} onRefresh={noop} onRevealWorkspace={noop} onImport={noop} />
  </Profiler></div>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
