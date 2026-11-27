import React from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryView } from '../src/components/LibraryView';
import { Filmstrip } from '../src/components/Filmstrip';
import { photoFromEntry } from '../src/workspace/workspace';
import '../src/styles/app.css';

const root = createRoot(document.getElementById('root')!);
const noop = () => {};
const photos = Array.from({ length: 10000 }, (_, i) => ({
  ...photoFromEntry({ name: `photo-${i}.png`, rel: `${i}.png`, mtime: i, size: 1 } as any, 'test'),
  url: '', thumbUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
}));
const wait = () => new Promise(r => setTimeout(r, 150));
const check = (value: unknown, message: string) => { if (!value) throw new Error(message); };
async function run() {
  const library = (items = photos, mode: 'standard' | 'vrchat' = 'standard') => root.render(
    <div style={{ display: 'flex', height: 600, width: 1100 }}><LibraryView photos={items} currentPhotoId={null}
      tags={[]} workspace="test" dirtyCount={0} libraryMode={mode as any} onSelectPhoto={noop}
      onOpenPhoto={noop} onContextMenuPhoto={noop} onRefresh={noop} onRevealWorkspace={noop} onImport={noop} /></div>);
  library(); await wait();
  const count = document.querySelectorAll('.library-grid-card').length;
  check(count > 0 && count < 50, '10k catalog should mount fewer than 50 cards');
  const scroll = document.querySelector('.library-grid-view')!;
  scroll.scrollTop = scroll.scrollHeight; await wait();
  check(document.querySelector('[title="9999.png"]'), `last photo must be reachable: scroll=${scroll.scrollTop}/${scroll.scrollHeight}/${scroll.clientHeight}, titles=${Array.from(document.querySelectorAll('.library-card-title')).map(e => e.getAttribute('title')).join(',')}`);
  library(photos.slice(0, 2)); await wait();
  check(document.querySelectorAll('.library-grid-card').length === 2, 'shrinking results must not leave a blank grid');
  library(photos, 'vrchat'); await wait();
  check(document.querySelectorAll('.library-folder-card').length === 1, 'ungrouped folder should render');
  const strip = (id: string, items = photos) => root.render(<div style={{ width: 1100 }}><Filmstrip photos={items} currentPhotoId={id}
    onSelectPhoto={noop} onUpdatePhotoMeta={noop} onContextMenu={noop} tags={[]} tagFilter="all" onChangeTagFilter={noop}
    minRatingFilter={0} onChangeRatingFilter={noop} flagFilter="all" onChangeFlagFilter={noop} colorFilter="all"
    onChangeColorFilter={noop} onCopySettings={noop} onPasteSettings={noop} hasCopiedSettings={false}
    onImportClick={noop} /></div>);
  strip(photos[0].id); await wait();
  const stripCount = document.querySelectorAll('.film-card').length;
  check(stripCount > 0 && stripCount < 25, 'filmstrip must bound DOM count');
  const filmScroll = document.querySelector<HTMLDivElement>('.filmstrip-scroll')!;
  const wheel = (init: WheelEventInit) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    filmScroll.querySelector('.film-thumb img')!.dispatchEvent(event);
    return event;
  };
  check(wheel({ deltaY: 1220 }).defaultPrevented && filmScroll.scrollLeft > 1000, 'mouse wheel over a thumbnail must scroll the strip horizontally');
  await wait();
  check(Number(document.querySelector('.film-index')?.textContent) > 1 && document.querySelectorAll('.film-card').length < 25, 'wheel scrolling must advance the virtual thumbnail range without mounting the full catalog');
  const beforeReverse = filmScroll.scrollLeft;
  wheel({ deltaY: -120 });
  check(filmScroll.scrollLeft < beforeReverse, 'reverse wheel must scroll left');
  for (const init of [{ deltaY: 120, shiftKey: true }, { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE }, { deltaY: 1, deltaMode: WheelEvent.DOM_DELTA_PAGE }]) {
    const before = filmScroll.scrollLeft;
    check(wheel(init).defaultPrevented && filmScroll.scrollLeft > before + 1, 'shift-wheel, line and page deltas must scroll horizontally');
  }
  const beforeNative = filmScroll.scrollLeft;
  for (const init of [{ deltaX: 120 }, { deltaX: 120, deltaY: 10 }, { deltaY: 120, ctrlKey: true }, { deltaY: 120, metaKey: true }]) {
    check(!wheel(init).defaultPrevented && filmScroll.scrollLeft === beforeNative, 'horizontal trackpad gestures and zoom modifiers must retain native handling');
  }
  strip(photos[9999].id); await wait();
  check(document.querySelector('.film-card.is-current .film-index')?.textContent === '10000', 'selected last photo must scroll into view');
  filmScroll.scrollLeft = filmScroll.scrollWidth;
  check(!wheel({ deltaY: 120 }).defaultPrevented, 'wheel at the end must not consume an unscrollable event');
  filmScroll.scrollLeft = 0;
  check(!wheel({ deltaY: -120 }).defaultPrevented, 'wheel at the start must not consume an unscrollable event');
  strip(photos[0].id, photos.slice(0, 2)); await wait();
  check(!wheel({ deltaY: 120 }).defaultPrevented && filmScroll.scrollLeft === 0, 'a short strip must not consume wheel input');
  strip(photos[0].id); await wait();
  return { ok: true, catalogSize: photos.length, mountedLibraryCards: count, mountedFilmstripCards: stripCount };
}
run().then(result => (window as any).__testResult = result).catch(error => (window as any).__testResult = { ok: false, error: String(error) });
