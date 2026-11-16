import { computePanels, panelBounds } from '../src/comic/geometry';
import { COMIC_TEMPLATES, createComicProject, renderTemplateThumb } from '../src/comic/templates';
import { exportComicPng, renderComic } from '../src/comic/render';
import { bubblePath } from '../src/comic/text/shapes';
import { createBubble, createSfx, BUBBLE_PRESETS } from '../src/comic/text/presets';
import { drawTextItem, hitTestTextItem, textItemBounds } from '../src/comic/text/draw';
import { layoutText, loadComicFonts, verticalTokens } from '../src/comic/text/layout';
import { moveTextItem, resizeTextItem, rotateTextItem } from '../src/comic/text/transform';
import type { ComicProject } from '../src/comic/types';

const dataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result as string); r.onerror = reject; r.readAsDataURL(blob); });

export async function runComicFeatureChecks() {
  const results: string[] = [], previews: { id: string; png: string }[] = [];
  const check = (ok: unknown, label: string) => { if (!ok) throw new Error(label); results.push(label); };
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  check(COMIC_TEMPLATES.length >= 14, 'At least 14 templates are available');
  for (const template of COMIC_TEMPLATES) {
    const project = createComicProject(template), polys = computePanels(project.page, project.layout);
    const minEdge = Math.min(...[...polys.values()].flatMap(poly => poly.map((p, i) => Math.hypot(p.x - poly[(i + 1) % poly.length].x, p.y - poly[(i + 1) % poly.length].y))));
    check(minEdge >= project.page.width * .08, `${template.id}: shortest edge >= 8% of page width (${minEdge.toFixed(1)} px)`);
    project.texts = [...polys].map(([id, poly]) => {
      const bounds = panelBounds(poly), center = poly.reduce((sum, p) => ({ x: sum.x + p.x / poly.length, y: sum.y + p.y / poly.length }), { x: 0, y: 0 });
      const item = createSfx('whisper', center, id); item.rotation = 0; item.style.size = Math.min(60, bounds.width / 6); return item;
    });
    previews.push({ id: template.id, png: await dataUrl(await exportComicPng(project, new Map())) });
    const thumb = renderTemplateThumb(template, 160);
    check(thumb.width === 160 && renderTemplateThumb(template, 160) === thumb, `${template.id}: cached shared-renderer thumbnail`);
  }
  const bubble = createBubble('oval', { x: 400, y: 400 }, '「コーラ〜、よかったねっ。12」');
  await loadComicFonts([bubble.style]);
  const vertical = layoutText(ctx, bubble.text, bubble.style, { x: 0, y: 0, width: 360, height: 600 });
  check(vertical.glyphs.find(g => g.text === 'ー')?.rotation === Math.PI / 2, 'Vertical prolonged sound mark rotates 90 degrees');
  check(vertical.glyphs.find(g => g.text === '〜')?.rotation === Math.PI / 2, 'Vertical wave dash rotates 90 degrees');
  check(vertical.glyphs.some(g => g.text === '12' && g.centered && g.rotation === 0), 'Two ASCII digits share an upright vertical cell');
  check(verticalTokens('123').length === 3, 'Long digit runs stay one digit per vertical cell');
  const comma = vertical.glyphs.find(g => g.text === '、')!, quote = vertical.glyphs.find(g => g.text === '「')!;
  check(comma.x !== quote.x && quote.rotation === Math.PI / 2, 'Comma offsets and rotated Japanese quotes are represented in layout');
  const tiny = layoutText(ctx, '長いセリフを小さな枠に入れます。', bubble.style, { x: 0, y: 0, width: 30, height: 30 });
  check(tiny.overflow && bubble.style.size === 48, 'Overflow is reported without shrinking font size');
  const kinsoku = layoutText(ctx, '日本。次', bubble.style, { x: 0, y: 0, width: 200, height: 100 });
  const firstInColumn = kinsoku.glyphs.filter((g, i, all) => !all.slice(0, i).some(other => other.column === g.column));
  check(!firstInColumn.some(g => /^[、。）」』]/.test(g.text)), 'Automatic vertical wrapping avoids forbidden column-leading punctuation');
  const horizontal = layoutText(ctx, 'Hello world こんにちは。', { ...bubble.style, vertical: false }, { x: 0, y: 0, width: 180, height: 500 });
  check(horizontal.glyphs.every(g => Number.isFinite(g.x) && Number.isFinite(g.y)), 'Mixed Latin/CJK wrapping remains finite');
  for (const shape of BUBBLE_PRESETS) for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4, item = createBubble(shape, { x: 400, y: 400 }); item.size = { w: 280, h: 220 };
    item.tail = { tip: { x: 400 + Math.cos(angle) * 300, y: 400 + Math.sin(angle) * 300 }, baseWidth: 45 };
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, 800, 800);
    ctx.save(); ctx.translate(400, 400); const path = bubblePath(item); ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#000000'; ctx.lineWidth = 4; ctx.fill(path); ctx.stroke(path); ctx.restore();
    if (!hitTestTextItem(item, item.center)) throw new Error(`${shape} center not hittable`);
    if (hitTestTextItem(item, { x: 790, y: 790 })) throw new Error(`${shape} outside hit`);
    if (shape !== 'thought') {
      // The former contour/tail junction lies inside the merged outline, not on a stroked seam.
      const normalized = Math.atan2((item.tail.tip.y - 400) / 110, (item.tail.tip.x - 400) / 140);
      const px = Math.round(400 + Math.cos(normalized) * 140), py = Math.round(400 + Math.sin(normalized) * 110);
      const pixel = ctx.getImageData(px, py, 1, 1).data;
      if (pixel[0] < 180 || pixel[3] < 180) throw new Error(`${shape} tail seam in direction ${i}`);
    }
  }
  check(true, 'Six bubble contours and eight tail directions render/hit-test without a seam at the tail root');
  const nearThought = createBubble('thought', { x: 400, y: 400 }); nearThought.size = { w: 280, h: 220 }; nearThought.tail = { tip: { x: 560, y: 400 }, baseWidth: 40 };
  ctx.clearRect(0, 0, 800, 800); ctx.save(); ctx.translate(400, 400); ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#000000'; ctx.lineWidth = 4;
  const nearPath = bubblePath(nearThought); ctx.fill(nearPath); ctx.stroke(nearPath); ctx.restore();
  check(ctx.getImageData(536, 400, 1, 1).data[0] > 220, 'Short thought tails keep their circles outside the body contour');
  const moved = moveTextItem(bubble, { x: 10, y: 20 });
  const altMoved = moveTextItem(bubble, { x: 10, y: 20 }, true);
  check(moved.kind === 'bubble' && moved.tail?.tip.x === bubble.tail!.tip.x && altMoved.kind === 'bubble' && altMoved.tail!.tip.x === bubble.tail!.tip.x + 10, 'Body movement keeps tail anchored; Alt follows the body');
  const resized = resizeTextItem(bubble, 'se', { x: 200, y: 100 }, true);
  check(resized.kind === 'bubble' && Math.abs(resized.size.w / resized.size.h - bubble.size.w / bubble.size.h) < 1e-8, 'Shift resize preserves bubble aspect ratio');
  const rotated = rotateTextItem(bubble, { x: 400, y: 200 }, { x: 500, y: 230 }, true);
  check(Math.abs(rotated.rotation / (Math.PI / 12) - Math.round(rotated.rotation / (Math.PI / 12))) < 1e-8, 'Rotation reuses overlay helper with 15 degree snapping');
  const effect = createSfx('pressure', { x: 400, y: 400 }); effect.rotation = .3; effect.scale = { x: 1.3, y: .8 };
  const bounds = textItemBounds(effect);
  check(bounds.width > 0 && bounds.height > 0 && hitTestTextItem(effect, effect.center), 'Effect bounds and hit-test include skew, scale and rotation');
  ctx.clearRect(0, 0, 800, 800); drawTextItem(ctx, effect); const first = ctx.getImageData(0, 0, 800, 800).data.slice();
  ctx.clearRect(0, 0, 800, 800); drawTextItem(ctx, effect);
  check(ctx.getImageData(0, 0, 800, 800).data.every((v, i) => v === first[i]), 'Seeded effect jitter is deterministic across redraws');
  const textPage = createTextSample(); await loadComicFonts(textPage.texts.map(item => item.style));
  const preview = document.createElement('canvas'); preview.width = textPage.page.width; preview.height = textPage.page.height;
  renderComic(preview.getContext('2d')!, textPage, { scale: 1, images: new Map() });
  const png = await exportComicPng(textPage, new Map()), decoded = await createImageBitmap(png);
  const output = document.createElement('canvas'); output.width = preview.width; output.height = preview.height; output.getContext('2d')!.drawImage(decoded, 0, 0); decoded.close();
  const a = preview.getContext('2d')!.getImageData(0, 0, preview.width, preview.height).data;
  check(output.getContext('2d')!.getImageData(0, 0, preview.width, preview.height).data.every((v, i) => v === a[i]), 'Bubble/SFX preview and PNG export are pixel-identical');
  return { ok: true, results, previews };
}

export function createTextSample(): ComicProject {
  const project = createComicProject(COMIC_TEMPLATES[0]);
  project.page = { ...project.page, width: 1700, height: 1850, margin: 30, gutter: 0, border: { width: 0, color: '#111111' } };
  project.layout = { kind: 'leaf', panelId: 'p1' }; project.panels = { p1: { id: 'p1', image: null, fill: '#e5e5e5' } };
  project.texts = BUBBLE_PRESETS.map((shape, i) => {
    const item = createBubble(shape, { x: 285 + (i % 3) * 565, y: 420 + Math.floor(i / 3) * 735 }, '「コーラ〜、\nよかったねっ。\n12」');
    item.size = { w: 450, h: 590 }; item.style.size = shape === 'shout' ? 38 : 44;
    if (item.tail) item.tail.tip = { x: item.center.x - 185, y: item.center.y + 340 };
    return item;
  });
  project.texts.push(createSfx('impact', { x: 320, y: 1660 }), createSfx('pressure', { x: 850, y: 1660 }), createSfx('burst', { x: 1380, y: 1660 }));
  return project;
}
