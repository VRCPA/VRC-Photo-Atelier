import React from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryView } from '../src/components/LibraryView';
import { photoFromDiscovery } from '../src/workspace/workspace';
import { updateSettings } from '../src/settings/settings';
import type { MetaProgress } from '../src/workspace/bridge';
import type { PhotoItem } from '../src/types/editor';
import '../src/styles/app.css';

const noop = () => {};
const root = createRoot(document.getElementById('root')!);

function paint(color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 240;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 360, 240);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(24, 24, 120, 16);
  return canvas.toDataURL('image/jpeg', 0.85);
}

const loaded = [paint('#3d5a73'), paint('#8c6a4a'), paint('#2f6b5a')];

function photo(index: number, patch: Partial<PhotoItem>): PhotoItem {
  const base = photoFromDiscovery({
    name: `VRChat_2024-01-01_12-00-0${index}_1920x1080.png`,
    rel: `shot-${index}.png`,
    size: 1000 + index,
    mtime: index,
    hasSidecar: false,
  }, 'fixture');
  return {
    ...base,
    vrc: { ...(base.vrc ?? {}), world: index % 2 ? '星光天文台' : 'The Black Cat', sources: ['filename'] },
    ...patch,
  };
}

const photos = (hang: string): PhotoItem[] => [
  photo(0, { metaStatus: 'pending', thumbUrl: hang }),
  photo(1, { metaStatus: 'pending', thumbUrl: hang }),
  photo(2, { metaStatus: 'ready', thumbUrl: loaded[0], savedEdits: true }),
  photo(3, { metaStatus: 'error', thumbUrl: 'data:image/png;base64,aaaa' }),
  photo(4, { metaStatus: 'ready', thumbUrl: loaded[1], vrc: { world: '星光天文台', sources: ['filename'] } }),
  photo(5, { metaStatus: 'pending', thumbUrl: loaded[2] }),
  photo(6, { metaStatus: 'ready', thumbUrl: hang, vrc: null }),
  photo(7, { metaStatus: 'error', thumbUrl: loaded[0] }),
];

export type CaptureScene = 'reading' | 'errors' | 'overlay-before' | 'overlay-after';

let generation = 0;

function render(theme: 'dark' | 'light', language: 'zh' | 'ja' | 'en', scene: CaptureScene, hang: string) {
  updateSettings({ theme, language, libraryMode: 'standard' });
  const rootEl = document.documentElement;
  rootEl.dataset.theme = theme;
  rootEl.classList.toggle('dark', theme === 'dark');
  rootEl.classList.toggle('light', theme === 'light');
  rootEl.lang = language === 'ja' ? 'ja' : language === 'zh' ? 'zh-CN' : 'en';
  const mixed = photos(hang);
  const world = { world: '星光天文台', sources: ['filename'] as const };
  const items = scene === 'overlay-before'
    ? mixed.map(item => ({ ...item, metaStatus: 'pending' as const, thumbUrl: hang, vrc: { ...world } }))
    : scene === 'overlay-after'
      ? mixed.map((item, index) => ({ ...item, metaStatus: 'ready' as const, thumbUrl: loaded[index % loaded.length], vrc: { ...world }, savedEdits: index === 2 }))
      : mixed;
  const meta: MetaProgress = scene === 'errors'
    ? { done: items.length, total: items.length, errors: 2 }
    : { done: 4200, total: 10000, errors: 0 };
  const loadState = { status: 'done' as const, loaded: items.length, skipped: 0, limited: false };
  root.render(
    <LibraryView
      key={++generation}
      photos={items}
      currentPhotoId={items[2].id}
      tags={[]}
      workspace="fixture"
      dirtyCount={0}
      libraryMode="standard"
      loadState={loadState}
      metaProgress={meta}
      onSelectPhoto={noop}
      onOpenPhoto={noop}
      onContextMenuPhoto={noop}
      onRefresh={noop}
      onRevealWorkspace={noop}
      onImport={noop}
    />,
  );
}

function renderAlbum(phase: 'loading' | 'arrived', hang: string, done: number) {
  updateSettings({ theme: 'dark', language: 'zh', libraryMode: 'standard' });
  const rootEl = document.documentElement;
  rootEl.dataset.theme = 'dark';
  rootEl.classList.add('dark');
  rootEl.classList.remove('light');
  rootEl.lang = 'zh-CN';
  const world = { world: '星光天文台', sources: ['filename'] as const };
  const items = Array.from({ length: 10000 }, (_, index) => photo(index, {
    metaStatus: 'pending',
    thumbUrl: phase === 'arrived' && index < 40 ? loaded[index % loaded.length] : hang,
    vrc: world,
  }));
  const meta: MetaProgress = { done, total: 10000, errors: 0 };
  const loadState = { status: 'done' as const, loaded: items.length, skipped: 0, limited: false };
  root.render(
    <LibraryView
      key={++generation}
      photos={items}
      currentPhotoId={null}
      tags={[]}
      workspace="10k"
      dirtyCount={0}
      libraryMode="standard"
      loadState={loadState}
      metaProgress={meta}
      onSelectPhoto={noop}
      onOpenPhoto={noop}
      onContextMenuPhoto={noop}
      onRefresh={noop}
      onRevealWorkspace={noop}
      onImport={noop}
    />,
  );
}

(window as unknown as { __todo19: { render: typeof render; renderAlbum: typeof renderAlbum; rects: () => unknown } }).__todo19 = {
  render,
  renderAlbum,
  rects: () => [...document.querySelectorAll('.library-grid-card')].map(card => {
    const box = card.getBoundingClientRect();
    const button = card.querySelector('.library-card-thumb-retry .button, .library-card-thumb-retry button');
    const buttonBox = button?.getBoundingClientRect();
    return {
      top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height),
      buttonOverflow: buttonBox ? buttonBox.right > box.right + 1 || buttonBox.left < box.left - 1 : false,
    };
  }),
};
