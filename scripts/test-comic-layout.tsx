import { createRoot } from 'react-dom/client';
import '../src/styles/app.css';
import { ComicEditor } from '../src/components/comic/ComicEditor';
import { COMIC_TEMPLATES, createComicProject } from '../src/comic/templates';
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
  check(true, 'Extreme edits retain minimum dimensions and area for every affected descendant in all 14 templates');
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
  await saveComicProject(initial);
  const api = {
    checks, controller: getComicController, load: loadComicProject,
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
