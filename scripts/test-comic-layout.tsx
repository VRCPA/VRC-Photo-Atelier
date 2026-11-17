import { createRoot } from 'react-dom/client';
import '../src/styles/app.css';
import { ComicEditor } from '../src/components/comic/ComicEditor';
import { COMIC_STARTER_TEMPLATE, COMIC_TEMPLATES, createComicProject } from '../src/comic/templates';
import { addPanelToProject, panelAdditionAvailability, PANEL_SIDES } from '../src/comic/panelAdd';
import { computePanels, findSplitHandles, panelBounds, polygonArea, coverTransform } from '../src/comic/geometry';
import { splitDragPatch, updateProjectSplit } from '../src/comic/layoutEdit';
import { loadComicImages, exportComicPng, renderComic } from '../src/comic/render';
import { loadComicProject, saveComicImage, saveComicProject } from '../src/comic/storage';
import { getComicController } from '../src/mcp/comicBridge';
import { updateSettings } from '../src/settings/settings';

async function main() {
  const checks: string[] = [];
  const check = (ok: unknown, label: string) => { if (!ok) throw new Error(label); checks.push(label); };
  for (const template of COMIC_TEMPLATES) {
    const project = createComicProject(template), before = computePanels(project.page, project.layout);
    for (const handle of findSplitHandles(project.page, project.layout)) {
      const zero = splitDragPatch(handle, 'start', { x: 0, y: 0 });
      check(Math.abs(zero.ratio! - handle.ratio) < 1e-6 && Math.abs(zero.tilt! - handle.tilt) < 1e-6, `${template.id}/${handle.path}: clipped endpoint mapping round-trips`);
      for (const patch of [{ ratio: .05 }, { ratio: .95 }, { tilt: -.5 }, { tilt: .5 }]) {
        const next = updateProjectSplit(project, handle.path, patch), after = computePanels(next.page, next.layout);
        for (const id of handle.panelIds) {
          const b = panelBounds(before.get(id)!), a = panelBounds(after.get(id)!);
          if (a.width + .001 < Math.min(48, b.width) || a.height + .001 < Math.min(48, b.height) || polygonArea(after.get(id)!) + .001 < Math.min(48 * 48, polygonArea(before.get(id)!))) throw new Error('A descendant became too small');
        }
      }
    }
  }
  check(true, `Extreme edits retain minimum dimensions and area for every affected descendant in all ${COMIC_TEMPLATES.length} templates`);
  const starter = createComicProject(COMIC_STARTER_TEMPLATE);
  starter.panels.p1.image = { photoId: null, src: 'test-image', naturalWidth: 1400, naturalHeight: 1000, scale: 1.5, offset: { x: 1e5, y: -1e5 }, rotation: .2, flipX: true };
  const starterStamp = JSON.stringify(starter);
  for (const side of PANEL_SIDES) {
    const added = addPanelToProject(starter, 'p1', side)!;
    check(!!added && added.project.panels.p1.image?.src === 'test-image' && added.project.panels[added.panelId].image === null, `${side}: original content retained and neighbor starts empty`);
    const poly = computePanels({ ...starter.page, gutter: 0 }, added.project.layout), original = panelBounds(poly.get('p1')!), neighbor = panelBounds(poly.get(added.panelId)!);
    check(side === 'left' ? neighbor.x < original.x : side === 'right' ? neighbor.x > original.x : side === 'top' ? neighbor.y < original.y : neighbor.y > original.y, `${side}: new panel appears on the requested side`);
    const area = [...poly.values()].reduce((sum, polygon) => sum + polygonArea(polygon), 0);
    check(Math.abs(area - (starter.page.width - starter.page.margin * 2) * (starter.page.height - starter.page.margin * 2)) < .001, `${side}: panels fill the fixed page without changing its dimensions`);
    const tilted = updateProjectSplit(added.project, added.path, { ratio: .4, tilt: .25 });
    const handle = findSplitHandles(tilted.page, tilted.layout)[0], dx = handle.end.x - handle.start.x, dy = handle.end.y - handle.start.y, length = Math.hypot(dx, dy);
    const distances = [...computePanels(tilted.page, tilted.layout).values()].map(polygon => {
      const found: number[] = [];
      polygon.forEach((a, i) => { const b = polygon[(i + 1) % polygon.length]; if (Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx) < .001) found.push(((a.x - handle.start.x) * -dy + (a.y - handle.start.y) * dx) / length); });
      return found.sort((a, b) => Math.abs(a) - Math.abs(b))[0];
    });
    check(distances.length === 2 && Math.abs(Math.abs(distances[0] - distances[1]) - starter.page.gutter) < .001, `${side}: tilting preserves parallel neighboring edges and exact gutter width`);
  }
  check(JSON.stringify(starter) === starterStamp, 'Directional additions leave the source document immutable');
  const first = addPanelToProject(starter, 'p1', 'right')!, unaffected = computePanels(first.project.page, first.project.layout).get('p1');
  const nested = addPanelToProject(first.project, first.panelId, 'bottom')!;
  check(JSON.stringify(computePanels(nested.project.page, nested.project.layout).get('p1')) === JSON.stringify(unaffected), 'Nested additions leave neighboring regions in place');
  check(!addPanelToProject({ ...starter, page: { ...starter.page, width: 180, height: 180 } }, 'p1', 'left'), 'Tiny panels cannot split into unusable regions');
  const capped = { ...starter, panels: Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`p${i + 1}`, { id: `p${i + 1}`, image: null, fill: '#eee' }])) };
  check(!Object.values(panelAdditionAvailability(capped, 'p1')).some(Boolean), 'All directions disable at the 64-panel limit');
  const initial = createComicProject(COMIC_TEMPLATES[3], 'Layout editing');
  initial.page = { ...initial.page, width: 1800, height: 1800 };
  check(updateProjectSplit(initial, [1, 1, 1], { ratio: .3 }) === initial && updateProjectSplit(initial, [], { tilt: NaN }) === initial, 'Invalid paths and non-finite values do not change the project');
  const source = document.createElement('canvas'); source.width = 1400; source.height = 1000;
  const c = source.getContext('2d')!, gradient = c.createLinearGradient(0, 0, 1400, 1000);
  gradient.addColorStop(0, '#ecc18c'); gradient.addColorStop(.45, '#5f9a9d'); gradient.addColorStop(1, '#233e59'); c.fillStyle = gradient; c.fillRect(0, 0, 1400, 1000);
  c.fillStyle = '#ffe5b4'; c.beginPath(); c.arc(1020, 250, 125, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#234d59'; c.beginPath(); c.moveTo(0, 1000); c.lineTo(550, 230); c.lineTo(1100, 1000); c.fill();
  c.fillStyle = '#162f40'; c.beginPath(); c.moveTo(600, 1000); c.lineTo(1100, 500); c.lineTo(1400, 1000); c.fill();
  const src = await saveComicImage(await new Promise<Blob>(resolve => source.toBlob(blob => resolve(blob!))));
  Object.values(initial.panels).forEach((panel, index) => { panel.image = { src, photoId: null, naturalWidth: 1400, naturalHeight: 1000, scale: 1.4, rotation: index * .13, flipX: index % 2 === 0, offset: { x: 10000, y: -10000 } }; });
  const edited = updateProjectSplit(initial, [], { ratio: .35, tilt: .3 });
  for (const [id, poly] of computePanels(edited.page, edited.layout)) {
    const image = edited.panels[id].image!, tr = coverTransform(image, panelBounds(poly)), cos = Math.cos(tr.rotation), sin = Math.sin(tr.rotation);
    check(poly.every(p => { const x = p.x - tr.center.x, y = p.y - tr.center.y; return Math.abs(x * cos + y * sin) <= tr.width / 2 + .001 && Math.abs(-x * sin + y * cos) <= tr.height / 2 + .001; }), `Resizing keeps rotated/mirrored image ${id} covered and clamps its stored crop`);
  }
  updateSettings({ language: 'zh', theme: 'dark', autoSaveEnabled: false });
  document.documentElement.dataset.theme = 'dark';
  if (!new URLSearchParams(location.search).has('restore')) await saveComicProject(initial);
  const api = {
    checks, controller: getComicController, load: loadComicProject,
    fixtureFile: async () => new File([await new Promise<Blob>(resolve => source.toBlob(blob => resolve(blob!)))], 'panel-fixture.png', { type: 'image/png' }),
    point: (id: string) => {
      const p = getComicController()!.snapshot().project!, poly = computePanels(p.page, p.layout).get(id)!;
      const r = document.querySelector('.comic-canvas')!.getBoundingClientRect(), scale = Math.min((r.width - 48) / p.page.width, (r.height - 48) / p.page.height);
      const center = poly.reduce((sum, v) => ({ x: sum.x + v.x / poly.length, y: sum.y + v.y / poly.length }), { x: 0, y: 0 });
      return { x: r.left + (r.width - p.page.width * scale) / 2 + (center.x * .8 + poly[0].x * .2) * scale, y: r.top + (r.height - p.page.height * scale) / 2 + (center.y * .8 + poly[0].y * .2) * scale };
    },
    appearance: (language: 'zh' | 'ja' | 'en', theme: 'light' | 'dark') => { updateSettings({ language, theme }); document.documentElement.dataset.theme = theme; },
    reset: () => getComicController()!.apply(structuredClone(initial), null),
    geometry: () => { const p = getComicController()!.snapshot().project!; return findSplitHandles(p.page, p.layout); },
    exportMatches: async () => {
      const p = getComicController()!.snapshot().project!, { images } = await loadComicImages(p, []), canvas = document.createElement('canvas');
      canvas.width = p.page.width; canvas.height = p.page.height; const ctx = canvas.getContext('2d')!;
      renderComic(ctx, p, { scale: 1, images }); const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const bitmap = await createImageBitmap(await exportComicPng(p, images)); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0); bitmap.close();
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data.every((value, index) => value === pixels[index]);
    },
  };
  (window as any).__layoutTest = api;
  createRoot(document.getElementById('root')!).render(<div style={{ height: '100vh', padding: 8, background: 'var(--app-bg)' }}><ComicEditor photos={[]} /></div>);
}
main().catch(error => { (window as any).__layoutError = String(error.stack ?? error); });
