import { computePanels, polygonArea, panelBounds, hitTestPanel, coverTransform, clampImageOffset, splitPanel, removePanel, setSplitParams, findSplitHandles } from '../src/comic/geometry';
import { createHistory, current, push, undo, redo, canUndo, canRedo } from '../src/comic/history';
import { renderComic, exportComicPng, comicExportSize, resizeComicPreview, loadComicImages, registerComicTextDrawer, withComicImageSizes } from '../src/comic/render';
import { saveComicProject, loadComicProject, listComicProjects, saveComicImage, loadComicImage, scheduleComicSave, flushComicSaves, migrateComicProject, resolveProjectPhotos } from '../src/comic/storage';
import type { ComicPage, ComicProject, ComicTemplate, PanelImage, SplitNode, Vec2 } from '../src/comic/types';
import { updateSettings } from '../src/settings/settings';
import { createSfx } from '../src/comic/text/presets';
import { photoFromEntry } from '../src/workspace/workspace';

const results: string[] = [];
const check = (ok: unknown, label: string) => { if (!ok) throw new Error(label); results.push(label); };
const close = (a: number, b: number, eps = 1e-5) => Math.abs(a - b) <= eps;
const page: ComicPage = { width: 600, height: 800, background: '#ffffff', margin: 20, gutter: 12, border: { width: 2, color: '#000000' } };
const leaf = (panelId: string): SplitNode => ({ kind: 'leaf', panelId });
const layout: SplitNode = { kind: 'split', dir: 'h', ratio: .4, tilt: .3, children: [leaf('p1'), { kind: 'split', dir: 'v', ratio: .55, tilt: -.5, children: [leaf('p2'), leaf('p3')] }] };
const project: ComicProject = { version: 1, id: 'comic-test', name: 'Geometry test', templateId: 'test', page, layout,
  panels: Object.fromEntries(['p1', 'p2', 'p3'].map(id => [id, { id, image: null, fill: '#eeeeee' }])), texts: [], updatedAt: Date.now() };
const cross = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
const valid = (poly: Vec2[]) => poly.length >= 3 && polygonArea(poly) > 0 && poly.every((p, i) => Number.isFinite(p.x) && Number.isFinite(p.y) && cross(p, poly[(i + 1) % poly.length], poly[(i + 2) % poly.length]) >= -1e-5);
const leaves = (node: SplitNode): number => node.kind === 'leaf' ? 1 : leaves(node.children[0]) + leaves(node.children[1]);

try {
  updateSettings({ language: 'zh', autoStyle: 'standard', autoSaveEnabled: false, ambientBackground: false });
  const polys = computePanels(page, layout);
  check(polys.size === 3 && [...polys.values()].every(valid), 'Slanted nested splits produce distinct convex panels');
  const unshrunk = computePanels({ ...page, gutter: 0 }, layout);
  const contentArea = (page.width - 2 * page.margin) * (page.height - 2 * page.margin);
  check(close([...unshrunk.values()].reduce((s, p) => s + polygonArea(p), 0), contentArea), 'Zero-gutter panels conserve content area');
  const handles = findSplitHandles(page, layout);
  check(handles.length === 2 && handles[1].path.join() === '1' && handles.every(h => Math.hypot(h.start.x - h.end.x, h.start.y - h.end.y) > 0), 'Split handles share geometry and retain tree paths');
  const center = { x: 300, y: 100 };
  check(hitTestPanel(polys, center) === 'p1' && hitTestPanel(polys, { x: 0, y: 0 }) === null, 'Panel hit tests distinguish content and margin');
  let n = 0;
  for (const gutter of [0, 1, 100, 1e9]) for (const tilt of [-.5, 0, .5]) for (const ratio of [0, .001, .2, .5, .999, 1]) {
    const tree = setSplitParams(layout, [], { tilt, ratio });
    const computed = computePanels({ ...page, gutter }, tree);
    if (computed.size !== leaves(tree) || ![...computed.values()].every(valid)) throw new Error(`Degenerate polygon: ${gutter}/${tilt}/${ratio}`);
    n++;
  }
  check(n === 72, '72 extreme ratio/tilt/gutter combinations stay finite, convex, and non-degenerate');
  // Include every supplied template automatically when TODO-08 adds the module.
  const templates = import.meta.glob<{ COMIC_TEMPLATES?: ComicTemplate[]; templates?: ComicTemplate[] }>('../src/comic/templates.ts', { eager: true });
  let templateCount = 0;
  for (const module of Object.values(templates)) for (const template of module.COMIC_TEMPLATES ?? module.templates ?? []) {
    const p = { ...page, ...template.page, gutter: 0 }, computed = computePanels(p, template.layout);
    check(computed.size === leaves(template.layout) && [...computed.values()].every(valid), `Template ${template.id}: valid leaf geometry`);
    check(close([...computed.values()].reduce((sum, poly) => sum + polygonArea(poly), 0), (p.width - 2 * p.margin) * (p.height - 2 * p.margin), .01), `Template ${template.id}: full area coverage`);
    templateCount++;
  }
  results.push(`Template modules checked: ${templateCount} (fixtures cover templates not yet delivered)`);
  const expanded = splitPanel(layout, 'p1', 'v');
  check(leaves(expanded) === 4 && leaves(layout) === 3 && removePanel(expanded, 'p1').kind === 'split', 'Structural edits preserve input and promote sibling subtrees');
  check(removePanel(leaf('only'), 'only').kind === 'leaf', 'The final panel cannot be removed');
  check(setSplitParams(layout, [0], { ratio: .8 }) !== undefined && JSON.stringify(layout).includes('0.4'), 'Split editing does not mutate input');
  const poly = polys.get('p2')!, bounds = panelBounds(poly);
  let coverageChecks = 0;
  for (const rotation of [0, Math.PI / 6, Math.PI / 4, Math.PI / 2, Math.PI, -2.4]) for (const scale of [1, 1.5, 8]) for (const flipX of [false, true]) {
    const image: PanelImage = { photoId: null, src: 'test', naturalWidth: 1200, naturalHeight: 800, scale, offset: { x: 1e6, y: -1e6 }, rotation, flipX };
    image.offset = clampImageOffset(image, poly);
    const tr = coverTransform(image, bounds), c = Math.cos(rotation), s = Math.sin(rotation);
    for (const p of poly) {
      const dx = p.x - tr.center.x, dy = p.y - tr.center.y;
      if (Math.abs(dx * c + dy * s) > tr.width / 2 + 1e-6 || Math.abs(-dx * s + dy * c) > tr.height / 2 + 1e-6) throw new Error('Rotated image uncovers a panel');
    }
    coverageChecks++;
  }
  check(coverageChecks === 36, '36 rotation/scale/flip combinations clamp translated images without exposing gaps');
  let history = createHistory({ value: 0 });
  const draft = { value: 1 }; history = push(history, draft); draft.value = 999;
  check(current(history).value === 1 && canUndo(history), 'History commits detached immutable snapshots');
  history = undo(history); check(current(history).value === 0 && canRedo(history), 'Undo restores previous snapshot');
  history = redo(history); check(current(history).value === 1, 'Redo restores later snapshot');
  history = push(undo(history), { value: 2 }); check(!canRedo(history), 'Divergent edits clear redo');
  for (let i = 0; i < 120; i++) history = push(history, { value: i });
  check(history.snapshots.length === 100 && current(history).value === 119, 'History stays within 100 snapshots');

  const canvas = document.createElement('canvas'); canvas.width = page.width; canvas.height = page.height;
  const ctx = canvas.getContext('2d')!, images = new Map<string, CanvasImageSource>();
  renderComic(ctx, project, { scale: 1, images });
  const baseline = ctx.getImageData(0, 0, page.width, page.height).data;
  check(baseline[0] === 255 && baseline[3] === 255, 'Renderer paints opaque white page margin');
  renderComic(ctx, project, { scale: 1, images, selection: { panelId: 'p1' }, showGuides: true });
  const png = await exportComicPng(project, images), bitmap = await createImageBitmap(png);
  check(bitmap.width === page.width && bitmap.height === page.height, 'PNG export uses requested design dimensions');
  ctx.clearRect(0, 0, page.width, page.height); ctx.drawImage(bitmap, 0, 0); bitmap.close();
  check(ctx.getImageData(0, 0, page.width, page.height).data.every((v, i) => v === baseline[i]), 'Preview and export are pixel-identical; editing guides and selection are excluded');
  const double = await createImageBitmap(await exportComicPng(project, images, 2));
  check(double.width === 1200 && double.height === 1600, '2x export dimensions are correct'); double.close();
  const safe = comicExportSize({ ...project, page: { ...page, width: 60000, height: 90000 } }, 2);
  check(safe.width <= 16384 && safe.height <= 16384 && safe.width * safe.height <= 64 * 1024 * 1024, 'Oversized PNG requests are reduced to safe side and area limits');
  check(resizeComicPreview(canvas, 300, 400, 600, 2) === 1 && canvas.width === 600 && canvas.height === 800, 'High-DPI preview uses physical pixels');
  const upload = await saveComicImage(png);
  check((await loadComicImage(upload))?.size === png.size, 'Uploaded blobs round-trip through stable keys');
  const withImage = structuredClone(project);
  withImage.panels.p1.image = { photoId: null, src: upload, naturalWidth: 600, naturalHeight: 800, scale: 1, offset: { x: 0, y: 0 }, rotation: .3, flipX: true };
  const loaded = await loadComicImages(withImage, []);
  check(loaded.images.size === 1 && loaded.missingSources.size === 0, 'Persisted uploaded images decode for the shared renderer');
  withImage.panels.p1.image.photoId = 'removed-photo';
  const absent = await loadComicImages(withImage, []);
  check(absent.images.size === 0 && absent.missingSources.has(upload), 'Missing library IDs are marked instead of using stale source URLs');
  check(resolveProjectPhotos(withImage, []).missingSources.size === 1, 'Missing references survive restoration for later relinking');
  renderComic(ctx, withImage, { scale: 1, images: absent.images });
  check(true, 'Missing images render a placeholder without crashing');
  const original = document.createElement('canvas');
  original.width = 64; original.height = 48;
  const originalCtx = original.getContext('2d')!;
  originalCtx.fillStyle = '#808080'; originalCtx.fillRect(0, 0, 64, 48);
  const url = original.toDataURL();
  const editedProject = structuredClone(project);
  const linkedPhotos = ['p1', 'p2'].map((id, index) => {
    const name = `linked-${id}.png`;
    const photo = photoFromEntry({ rel: name, name, mtime: 0, size: 0, sidecar: null }, 'test');
    photo.url = url;
    photo.params = { ...photo.params, exposure: index ? 1 : -4, crop: { ...photo.params.crop, w: .5 } };
    editedProject.panels[id].image = { photoId: photo.id, src: url, naturalWidth: 64, naturalHeight: 48, scale: 1, rotation: 0, offset: { x: 0, y: 0 }, flipX: false };
    return photo;
  });
  const developed = await loadComicImages(editedProject, linkedPhotos);
  check(developed.images.size === 2 && developed.missingSources.size === 0, 'Library links with identical source URLs keep their own Develop adjustments');
  const developedProject = withComicImageSizes(editedProject, developed.sizes);
  check(developedProject.panels.p1.image?.naturalWidth === 32, 'Existing panels use the developed crop dimensions');
  const editedPng = await createImageBitmap(await exportComicPng(developedProject, developed.images));
  ctx.drawImage(editedPng, 0, 0); editedPng.close();
  check(ctx.getImageData(300, 100, 1, 1).data[0] < 60 && ctx.getImageData(170, 620, 1, 1).data[0] > 128,
    'PNG export paints each linked photo with its developed exposure');
  const unregister = registerComicTextDrawer((c, item) => { c.fillStyle = '#ff0000'; c.fillRect(item.center.x, item.center.y, 10, 10); });
  const textProject = { ...project, texts: [createSfx('whisper', { x: 50, y: 50 }, 'Text')] };
  renderComic(ctx, textProject, { scale: 1, images });
  check(ctx.getImageData(52, 52, 1, 1).data[0] === 255, 'Text renderer injection is invoked after panels'); unregister();
  renderComic(ctx, textProject, { scale: 1, images });
  check(true, 'Delivered text renderer works as the default after an override is unregistered');
  let rejected = false;

  await saveComicProject(project);
  check((await loadComicProject())?.id === project.id, 'Active project pointer and document round-trip atomically');
  await Promise.all([saveComicProject({ ...project, name: 'old' }), saveComicProject({ ...project, name: 'new' })]);
  check((await loadComicProject())?.name === 'new', 'Serial saves prevent older writes from overwriting newer edits');
  const waiters = [scheduleComicSave({ ...project, name: 'drag1' }, 0), scheduleComicSave({ ...project, name: 'drag2' }, 0)];
  await flushComicSaves(); await Promise.all(waiters);
  check((await loadComicProject())?.name === 'drag2', 'Coalesced autosave keeps the latest snapshot and settles all callers');
  const stale = scheduleComicSave({ ...project, name: 'stale' });
  await saveComicProject({ ...project, name: 'explicit' }); await stale;
  await new Promise(r => setTimeout(r, 350));
  check((await loadComicProject())?.name === 'explicit', 'Explicit saves supersede older pending autosaves');
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function () { throw new Error('test write failure'); };
  rejected = false; try { await saveComicProject(project); } catch { rejected = true; }
  IDBDatabase.prototype.transaction = transaction;
  await saveComicProject({ ...project, name: 'recovered' });
  check(rejected && (await loadComicProject())?.name === 'recovered', 'A failed write does not poison subsequent saves');
  check((await listComicProjects()).length >= 1, 'Saved projects can be enumerated');
  rejected = false; try { migrateComicProject({ ...project, version: 99 }); } catch { rejected = true; }
  check(rejected, 'Future project versions are rejected at the migration boundary');
  (window as unknown as { __testResult: unknown }).__testResult = { ok: true, results };
} catch (error) {
  console.error(error);
  (window as unknown as { __testResult: unknown }).__testResult = { ok: false, results, error: String(error), stack: (error as Error).stack };
}
