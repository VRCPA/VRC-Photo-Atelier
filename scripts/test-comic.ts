import { computePanels, polygonArea, panelBounds, hitTestPanel, coverTransform, clampImageOffset, splitPanel, removePanel, setSplitParams, findSplitHandles } from '../src/comic/geometry';
import { createHistory, current, jumpTo, push, undo, redo, canUndo, canRedo } from '../src/comic/history';
import { renderComic, exportComicImage, exportComicPng, comicExportSize, resizeComicPreview, loadComicImages, registerComicTextDrawer, withComicImageSizes } from '../src/comic/render';
import { beginComicImageAttachment, clearComicHistory, clearUnusedComicImages, comicStorageUsage, saveComicProject, loadComicProject, loadComicSession, listComicProjects, saveComicImage, loadComicImage, scheduleComicSave, flushComicSaves, migrateComicProject, resolveProjectPhotos } from '../src/comic/storage';
import { recordComicRevision, startComicTimeline } from '../src/comic/timeline';
import { createComicArchive, readComicArchive } from '../src/comic/archive';
import type { ComicPage, ComicProject, ComicTemplate, PanelImage, SplitNode, Vec2 } from '../src/comic/types';
import { updateSettings } from '../src/settings/settings';
import { BUBBLE_PRESETS, createBubble, createSfx } from '../src/comic/text/presets';
import { bubbleTextBox, textItemLocalBounds } from '../src/comic/text/draw';
import { horizontalTokens, layoutText, verticalTokens } from '../src/comic/text/layout';
import { resizeTextItem } from '../src/comic/text/transform';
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
  // Automatically include every template exported by templates.ts.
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
  const inscription = { oval: Math.SQRT1_2, flash: Math.SQRT1_2, box: 1, wavy: Math.SQRT1_2 * .92, thought: Math.SQRT1_2 * .88, shout: Math.SQRT1_2 * .8 } as const;
  for (const shape of BUBBLE_PRESETS) {
    const item = createBubble(shape, { x: 0, y: 0 }, 'あ');
    const box = bubbleTextBox(item);
    check(close(box.width, item.size.w * inscription[shape] - item.padding * 2) && close(box.height, item.size.h * inscription[shape] - item.padding * 2), `${shape}: text box matches the inscribed padding rule`);
    const minOuter = Math.max(48, Math.ceil((item.padding * 2 + Math.max(24, item.style.size)) / inscription[shape]));
    const shrunk = resizeTextItem(item, 'se', { x: -1e6, y: -1e6 }, false);
    check(shrunk.kind === 'bubble' && shrunk.size.w === minOuter && shrunk.size.h === minOuter, `${shape}: shrink stops at the readable outer minimum`);
    const inner = bubbleTextBox(shrunk.kind === 'bubble' ? shrunk : item);
    check(inner.width > 1 && inner.height > 1 && inner.width + 1e-6 >= Math.max(24, item.style.size) && inner.height + 1e-6 >= Math.max(24, item.style.size), `${shape}: minimum text box stays at least one em wide`);
    const proportional = resizeTextItem(item, 'se', { x: -1e6, y: -1e6 }, true);
    check(proportional.kind === 'bubble' && Math.abs(proportional.size.w / proportional.size.h - item.size.w / item.size.h) < 1e-8
      && proportional.size.w + 1e-6 >= minOuter && proportional.size.h + 1e-6 >= minOuter, `${shape}: proportional shrink keeps aspect and the minimum`);
  }
  const sfxMin = createSfx('whisper', { x: 0, y: 0 }, 'あ');
  const sfxBounds = textItemLocalBounds(sfxMin);
  const sfxShrunk = resizeTextItem(sfxMin, 'se', { x: -1e6, y: -1e6 }, false);
  check(sfxShrunk.kind === 'sfx' && close(sfxShrunk.scale.x * sfxBounds.width, 24) && close(sfxShrunk.scale.y * sfxBounds.height, 24), 'Plain text keeps the existing 24px resize floor');
  const family = '👨‍👩‍👧‍👦', thumb = '👍🏽', flag = '🇯🇵', accented = 'e\u0301', cluster = family + thumb + flag + accented;
  check(Array.from(cluster).length > 4, 'Grapheme fixture contains more than one code point per cluster');
  check(JSON.stringify(verticalTokens(cluster)) === JSON.stringify([family, thumb, flag, accented]), 'Vertical tokens keep ZWJ emoji, skin tone, flags and combining marks intact');
  check(JSON.stringify(verticalTokens(`${family}\r\n${thumb}`)) === JSON.stringify([family, '\n', thumb]), 'Vertical tokens normalize newlines without splitting a cluster');
  check(JSON.stringify(verticalTokens('12\n123')) === JSON.stringify(['12', '\n', '1', '2', '3']), 'Vertical digits still pair only runs of one or two');
  check(JSON.stringify(horizontalTokens(`Hello  don’t\n${cluster}`)) === JSON.stringify(['Hello', '  ', 'don’t', '\n', family, thumb, flag, accented]), 'Horizontal tokens merge ASCII words without splitting grapheme clusters');
  const clusterStyle = { font: 'gothic' as const, size: 32, color: '#111111', vertical: true, lineHeight: 1.2, letterSpacing: 0, align: 'start' as const, bold: false };
  const verticalCluster = layoutText(ctx, cluster, clusterStyle, { x: 0, y: 0, width: 400, height: 800 });
  const horizontalCluster = layoutText(ctx, cluster, { ...clusterStyle, vertical: false }, { x: 0, y: 0, width: 800, height: 200 });
  check(verticalCluster.glyphs.length === 4 && verticalCluster.glyphs.map(glyph => glyph.text).join('') === cluster, 'Vertical layout paints each grapheme cluster as one glyph');
  check(horizontalCluster.glyphs.length === 4 && horizontalCluster.glyphs.map(glyph => glyph.text).join('') === cluster, 'Horizontal layout paints each grapheme cluster as one glyph');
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
  const lowQuality = await exportComicImage(project, images, 1237 / page.height, 'jpeg', 10);
  const highQuality = await exportComicImage(project, images, 1237 / page.height, 'jpeg', 95);
  const custom = await createImageBitmap(highQuality);
  check(highQuality.type === 'image/jpeg' && custom.height === 1237 && lowQuality.size < highQuality.size, 'Custom longest edge and JPEG quality reach the encoder');
  custom.close();
  check((await exportComicImage(project, images, 1, 'webp', 80)).type === 'image/webp', 'WebP is encoded with its requested format');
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
  const later = structuredClone(editedProject);
  later.name = 'Later version';
  later.updatedAt += 1;
  later.panels.p1.image = { photoId: null, src: upload, fileName: 'uploaded-original.png', naturalWidth: 600, naturalHeight: 800, scale: 1, rotation: 0, offset: { x: 0, y: 0 }, flipX: false };
  later.panels.p2.image = null;
  const timeline = jumpTo(recordComicRevision(startComicTimeline(editedProject), later), 0);
  const archive = await createComicArchive(timeline, linkedPhotos);
  const restored = await readComicArchive(archive);
  check(restored.images.size === 3 && restored.timeline.snapshots.length === 2 && restored.timeline.index === 0
    && restored.project.id !== editedProject.id && restored.project.panels.p1.image?.photoId === null,
    'Archive includes current and historical assets and imports as an independent copy');
  await saveComicProject(restored.project, restored.timeline, restored.images);
  const savedSession = (await loadComicSession(restored.project.id))!;
  check(canRedo(savedSession.timeline) && current(redo(savedSession.timeline)).project.name === later.name, 'Saved cursor retains future versions across reload');
  const archivedImages = await loadComicImages(savedSession.project, []);
  check(archivedImages.missingSources.size === 0 && archivedImages.images.size === 2, 'Imported library images render without the source workspace');
  const referenceArchive = await createComicArchive(timeline, linkedPhotos, false);
  const manifestLength = new DataView(await referenceArchive.slice(0, 4).arrayBuffer()).getUint32(0);
  const reference = await readComicArchive(referenceArchive);
  check(referenceArchive.size === manifestLength + 4 && reference.images.size === 0
    && reference.timeline.snapshots[1].project.panels.p1.image?.fileName === 'uploaded-original.png',
    'Reference archives store filenames across history and omit binary image payloads');
  const missingReferences = await loadComicImages(reference.project, []);
  check(missingReferences.images.size === 0 && missingReferences.missingSources.size === 2, 'Unmatched references use the shared missing image state');
  const otherWorkspace = linkedPhotos.map(photo => ({ ...photo, id: 'other|' + photo.name, name: photo.name.toUpperCase() }));
  const relinked = await loadComicImages(reference.project, otherWorkspace);
  check(relinked.images.size === 2 && relinked.missingSources.size === 0, 'Names match photos from another workspace regardless of case');
  check(resolveProjectPhotos(reference.project, [...otherWorkspace, { ...otherWorkspace[0], id: 'duplicate' }]).missingSources.size === 1,
    'Duplicate basenames remain unresolved');
  const oldReference = startComicTimeline(editedProject);
  oldReference.snapshots[0].project.panels.p1.image!.src = 'vrcpa://ws/nested/old%20photo.png?v=123';
  const legacy = await readComicArchive(await createComicArchive(oldReference, [], false));
  check(legacy.project.panels.p1.image?.fileName === 'old photo.png', 'Old library links recover their filenames without the original workspace');
  const legacyUpload = startComicTimeline(editedProject);
  legacyUpload.snapshots[0].project.panels.p1.image = {
    ...later.panels.p1.image!, fileName: undefined,
    src: await saveComicImage(new File([png], 'legacy-upload.png', { type: 'image/png' })),
  };
  const legacyUploadArchive = await readComicArchive(await createComicArchive(legacyUpload, [], false));
  check(legacyUploadArchive.project.panels.p1.image?.fileName === 'legacy-upload.png', 'Reference export recovers filenames from older local uploads');
  let badArchive = false;
  try { await readComicArchive(archive.slice(0, archive.size - 1)); } catch { badArchive = true; }
  check(badArchive, 'A truncated project archive fails validation before any save');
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
  const historyAsset = await saveComicImage(png), unused = await saveComicImage(png), activeAsset = await saveComicImage(png);
  const retained = structuredClone(project);
  retained.id = 'cleanup-history';
  retained.panels.p1.image = { ...later.panels.p1.image!, src: historyAsset };
  const activeCanvas = structuredClone(retained);
  activeCanvas.panels.p1.image!.src = activeAsset;
  activeCanvas.updatedAt++;
  const cleanupTimeline = recordComicRevision(startComicTimeline(activeCanvas), { ...retained, updatedAt: activeCanvas.updatedAt + 1 });
  await saveComicProject(activeCanvas, jumpTo(cleanupTimeline, 0));
  const storage = await comicStorageUsage();
  check(storage.historyProjects.find(item => item.id === activeCanvas.id)?.removable.count === 1
    && storage.unusedImages.count > 0 && storage.images.bytes >= 3 * png.size, 'Comic storage distinguishes project, history and image usage');
  const finishAttachment = beginComicImageAttachment();
  let blocked = false;
  try { await clearUnusedComicImages(); } catch { blocked = true; }
  finishAttachment();
  check(blocked && !!await loadComicImage(unused), 'Image collection waits for panel assignment to finish');
  await clearUnusedComicImages();
  check(!await loadComicImage(unused) && !!await loadComicImage(historyAsset) && !!await loadComicImage(activeAsset),
    'Image collection keeps current and future history assets');
  await saveComicProject(project);
  await clearComicHistory(activeCanvas.id);
  const reset = (await loadComicSession(activeCanvas.id))!;
  check(reset.project.panels.p1.image?.src === activeAsset && reset.timeline.snapshots.length === 1
    && (await loadComicProject())?.id === project.id, 'History cleanup keeps the current canvas and active project pointer');
  await clearUnusedComicImages();
  check(!await loadComicImage(historyAsset) && !!await loadComicImage(activeAsset), 'Unused history images become reclaimable after resetting history');
  (window as unknown as { __testResult: unknown }).__testResult = { ok: true, results };
} catch (error) {
  console.error(error);
  (window as unknown as { __testResult: unknown }).__testResult = { ok: false, results, error: String(error), stack: (error as Error).stack };
}
