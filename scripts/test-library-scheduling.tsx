import React from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryView } from '../src/components/LibraryView';
import { photoFromEntry } from '../src/workspace/workspace';
import { updateSettings } from '../src/settings/settings';
import { useThumbState } from '../src/components/library/useThumbState';
import '../src/styles/app.css';

const noop = () => {};
const root = createRoot(document.getElementById('root')!);
const events: unknown[] = [];
// bridge.ts reads this object when LibraryView is imported; mutate it for scheduling checks.
const bridge = (window as any).vrcpa;
if (bridge) bridge.setVisible = (range: unknown) => events.push({ range, at: performance.now() });
const photos = Array.from({ length: 10000 }, (_, i) => ({
  ...photoFromEntry({ name: `photo-${i}.png`, rel: `${i}.png`, mtime: i, size: 1, hasSidecar: false,
    sidecar: null, pngText: null }, 'fixture'),
  url: '', thumbUrl: `vrcpa://thumb/${i}.png?s=360&v=${i}`,
}));
const render = (theme: 'dark' | 'light', mode: 'standard' | 'vrchat' = 'standard') => {
  updateSettings({ theme, language: 'zh' });
  document.documentElement.classList.toggle('light', theme === 'light');
  root.render(<div style={{ display: 'flex', height: 700, width: 1100 }}><LibraryView photos={photos}
    currentPhotoId={photos[0].id} tags={[]} workspace="fixture" dirtyCount={0} libraryMode={mode}
    onSelectPhoto={noop} onOpenPhoto={noop} onContextMenuPhoto={noop} onRefresh={noop} onRevealWorkspace={noop} onImport={noop} /></div>);
};
function ThumbProbe({ src }: { src: string }) {
  const { state, ...image } = useThumbState(src);
  return <img {...image} src={src} alt="" data-thumb-state={state} />;
}
let probeRoot: ReturnType<typeof createRoot> | null = null;
const renderThumb = (src: string) => {
  if (!probeRoot) { const el = document.createElement('div'); document.body.append(el); probeRoot = createRoot(el); }
  probeRoot.render(<ThumbProbe src={src} />);
};
(window as any).__galleryTest = { events, render, photos, renderThumb, unmount: () => root.unmount() };
render('dark');
