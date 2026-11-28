import React from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryView } from '../src/components/LibraryView';
import { Filmstrip } from '../src/components/Filmstrip';
import { photoFromEntry } from '../src/workspace/workspace';
import { createPhotoStore, useCatalogVersion, useDirtyCount, useHasUnsettledMeta, usePhoto, type PhotoStore } from '../src/state/photoStore';
import type { PhotoItem } from '../src/types/editor';
import '../src/styles/app.css';

const root = createRoot(document.getElementById('root')!);
const noop = () => {};
const photos = Array.from({ length: 10000 }, (_, i) => ({
  ...photoFromEntry({ name: `photo-${i}.png`, rel: `${i}.png`, mtime: i, size: 1 } as any, 'test'),
  url: '', thumbUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
}));
const wait = () => new Promise(r => setTimeout(r, 150));
const check = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const stripTags = [{ id: 'fixture', name: 'Fixture', color: 'blue' }];
interface StripHarnessProps {
  photoStore: PhotoStore;
  id: string;
  tick?: number;
  minRating?: number;
  tagFilter?: string;
}
function StripHarness({ photoStore, id, tick = 0, minRating = 0, tagFilter = 'all' }: StripHarnessProps) {
  const catalogVersion = useCatalogVersion(photoStore);
  return <div style={{ width: 1100 }} data-parent-tick={tick}>
    <Filmstrip photoStore={photoStore} catalogVersion={catalogVersion} currentPhotoId={id}
      onSelectPhoto={noop} onUpdatePhotoMeta={noop} onContextMenu={noop} tags={stripTags} tagFilter={tagFilter} onChangeTagFilter={noop}
      minRatingFilter={minRating} onChangeRatingFilter={noop} flagFilter="all" onChangeFlagFilter={noop} colorFilter="all"
      onChangeColorFilter={noop} onCopySettings={noop} onPasteSettings={noop} hasCopiedSettings={false}
      onImportClick={noop} />
  </div>;
}

async function checkSelectors() {
  const track = (items: PhotoItem[]) => {
    const base = createPhotoStore(items);
    let subscriptions = 0;
    const store: PhotoStore = { ...base, subscribe(listener) {
      subscriptions++;
      const off = base.subscribe(listener);
      return () => { subscriptions--; off(); };
    } };
    return { store, active: () => subscriptions };
  };
  const first = track(photos.slice(0, 2));
  const second = track([{ ...photos[1], name: 'second-store.png', metaStatus: 'pending' }]);
  let renders = 0;
  function Probe({ store, id }: { store: PhotoStore; id: string }) {
    const photo = usePhoto(store, id);
    const dirty = useDirtyCount(store);
    const unsettled = useHasUnsettledMeta(store);
    const catalog = useCatalogVersion(store);
    renders++;
    return <output id="selector-result">{JSON.stringify({ id: photo?.id, name: photo?.name, exposure: photo?.params.exposure, dirty, unsettled, catalog })}</output>;
  }
  const value = () => JSON.parse(document.querySelector('#selector-result')!.textContent!);
  root.render(<Probe store={first.store} id={photos[0].id} />); await wait();
  check(value().id === photos[0].id && value().dirty === 0 && !value().unsettled, 'selectors must read the initial snapshot');
  const mountedRenders = renders;
  first.store.update(photos[1].id, p => ({ ...p, params: { ...p.params, exposure: 1 } })); await wait();
  check(renders === mountedRenders, 'unrelated parameter edits must not rerender photo or primitive selectors');
  root.render(<Probe store={first.store} id={photos[1].id} />); await wait();
  check(value().id === photos[1].id && value().exposure === 1, 'changing the selected ID must read its latest photo');
  first.store.update(photos[1].id, p => ({ ...p, pendingEdit: true, metaStatus: 'error' })); await wait();
  check(value().dirty === 1 && value().unsettled, 'dirty and unsettled selectors must react to store changes');
  root.render(<Probe store={second.store} id={photos[1].id} />); await wait();
  check(value().name === 'second-store.png' && value().unsettled && first.active() === 0, 'changing stores must replace the snapshot and remove old subscriptions');
  function MountGap() {
    React.useLayoutEffect(() => {
      first.store.update(photos[0].id, p => ({ ...p, name: 'changed-before-subscribe.png' }));
    }, []);
    return <Probe store={first.store} id={photos[0].id} />;
  }
  root.render(<MountGap />); await wait();
  check(value().name === 'changed-before-subscribe.png', 'an update between rendering and subscribing must not be missed');
  root.render(<></>); await wait();
  check(first.active() === 0 && second.active() === 0, 'unmounting selectors must release every subscription');
  return ['selected photo', 'primitive snapshots', 'ID switch', 'store switch', 'mount gap', 'unsubscribe'];
}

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
  const photoStore = createPhotoStore(photos);
  const getPhotos = photoStore.get;
  let catalogReads = 0;
  photoStore.get = () => { catalogReads++; return getPhotos(); };
  const strip = (id: string, items?: PhotoItem[], filters: { minRating?: number; tagFilter?: string; tick?: number } = {}) => {
    if (items) photoStore.set(items);
    root.render(<StripHarness photoStore={photoStore} id={id} {...filters} />);
  };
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
  strip(photos[0].id, photos); await wait();

  // The parent remains free to rerender; edit-only store updates must not rebuild the catalog.
  const current = photos[0].id, neighbor = photos[1].id;
  const card = (id: string) => Array.from(document.querySelectorAll('.film-card')).find(el =>
    el.querySelector('.film-filename')?.textContent?.trim() === photoStore.find(id)?.name);
  const badge = (id: string) => card(id)?.querySelector('.film-badge');
  const editReads = catalogReads;
  for (let i = 0; i < 8; i++) {
    photoStore.update(current, p => ({ ...p, params: { ...p.params, exposure: i / 10 }, pendingEdit: true }));
    strip(current, undefined, { tick: i + 1 });
    await wait();
  }
  check(badge(current)?.classList.contains('is-unsaved'), 'the current visible photo must show an unsaved badge');
  photoStore.update(neighbor, p => ({ ...p, params: { ...p.params, exposure: 1 }, pendingEdit: true })); await wait();
  check(badge(neighbor)?.classList.contains('is-unsaved'), 'a non-current visible photo must update its unsaved badge independently');
  photoStore.update(current, p => ({ ...p, history: [...p.history, { ...p.history[0], id: 'current-edit', params: p.params }], historyIndex: 1, pendingEdit: false })); await wait();
  check(badge(current)?.classList.contains('is-unsaved'), 'committing an edit must preserve the dirty badge');
  photoStore.set(previous => previous.map(p => {
    if (p.id === current) return { ...p, savedHistoryId: 'current-edit' };
    if (p.id === neighbor) return { ...p, history: [...p.history, { ...p.history[0], id: 'neighbor-edit', params: p.params }], historyIndex: 1, pendingEdit: false, savedHistoryId: 'neighbor-edit' };
    return p;
  })); await wait();
  check(badge(current)?.textContent === '±' && badge(neighbor)?.textContent === '±', 'saving current and non-current photos must replace unsaved dots with edited badges');
  photoStore.update(current, p => ({ ...p, historyIndex: 0 })); await wait();
  check(badge(current)?.classList.contains('is-unsaved'), 'undo away from a saved edit must show dirty state');
  photoStore.update(current, p => ({ ...p, historyIndex: 1 })); await wait();
  check(badge(current)?.textContent === '±' && !badge(current)?.classList.contains('is-unsaved'), 'redo to a saved edit must restore the clean edited badge');
  photoStore.set(previous => previous.map(p => p.id === current || p.id === neighbor
    ? { ...p, historyIndex: 0, savedHistoryId: p.history[0].id, pendingEdit: false } : p)); await wait();
  check(!badge(current) && !badge(neighbor), 'saving original history must clear both visible badges');
  check(catalogReads === editReads, `edit, history, save and parent updates must not reread or filter the catalog: ${editReads} -> ${catalogReads}`);

  filmScroll.scrollLeft = 2440; await wait();
  const browsingLeft = filmScroll.scrollLeft;
  photoStore.update(photos[20].id, p => ({ ...p, rating: 2 })); await wait();
  check(Math.abs(filmScroll.scrollLeft - browsingLeft) < 1, 'rating a non-current photo must preserve a manually scrolled browsing position');

  // A catalog change must invalidate the cached list, including while scrolled near the end.
  filmScroll.scrollLeft = filmScroll.scrollWidth; await wait();
  photoStore.update(current, p => ({ ...p, rating: 5, tags: ['fixture'] }));
  photoStore.update(neighbor, p => ({ ...p, rating: 5, tags: ['fixture'] }));
  strip(photos[9999].id, undefined, { minRating: 4 }); await wait();
  check(document.querySelectorAll('.film-card').length > 0 && document.querySelectorAll('.film-card').length <= 2, 'shortening a filtered catalog while scrolled must not leave a blank viewport');
  filmScroll.scrollLeft = 0; await wait();
  check(document.querySelectorAll('.film-card').length === 2, 'the rating filter must include both rated photos');
  photoStore.update(current, p => ({ ...p, rating: 0 })); await wait();
  check(document.querySelectorAll('.film-card').length === 1 && !!card(neighbor), 'rating changes must update membership without a parent render');
  const third = photos[2].id;
  photoStore.update(third, p => ({ ...p, rating: 5 })); await wait();
  check(document.querySelectorAll('.film-card').length === 2, 'newly matching photos must enter the cached list');
  strip(neighbor, undefined, { minRating: 4, tagFilter: 'fixture' }); await wait();
  check(document.querySelectorAll('.film-card').length === 1, 'tag filters must use the current catalog');
  photoStore.update(third, p => ({ ...p, tags: ['fixture'] })); await wait();
  check(document.querySelectorAll('.film-card').length === 2, 'tag updates must invalidate filtering');
  photoStore.update(third, p => ({ ...p, metaStatus: 'pending' })); await wait();
  check(!card(third) && document.querySelectorAll('.film-card').length === 1, 'unsettled metadata must leave active filter results');
  photoStore.update(third, p => ({ ...p, metaStatus: 'ready' })); await wait();
  check(!!card(third), 'settled metadata must reenter filter results');
  const changedThumb = photos[2].thumbUrl + '#changed';
  photoStore.update(third, p => ({ ...p, name: 'updated-catalog-name.png', thumbUrl: changedThumb })); await wait();
  check(card(third)?.querySelector('img')?.getAttribute('src') === changedThumb, 'name and thumbnail changes must update cached film cards');
  check(catalogReads > editReads, 'catalog changes must actually reread the photo list');
  const selectorChecks = await checkSelectors();
  strip(photos[0].id, photos); await wait();
  return { ok: true, catalogSize: photos.length, mountedLibraryCards: count, mountedFilmstripCards: stripCount,
    editOnlyCatalogReads: 0, catalogInvalidationChecks: ['rating', 'tags', 'metaStatus', 'name', 'thumbUrl', 'filter shrink'],
    badgeChecks: ['current dirty', 'non-current dirty', 'commit', 'save', 'undo', 'redo'], selectorChecks };
}
run().then(result => (window as any).__testResult = result).catch(error => (window as any).__testResult = { ok: false, error: String(error) });
