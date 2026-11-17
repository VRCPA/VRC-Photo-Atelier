import type { ComicPage, ComicProject, ComicTemplate, SplitNode } from './types';
import { computePanels } from './geometry';
import { renderComic } from './render';

const leaf = (panelId: string): SplitNode => ({ kind: 'leaf', panelId });
const split = (dir: 'h' | 'v', ratio: number, tilt: number, a: SplitNode, b: SplitNode): SplitNode => ({ kind: 'split', dir, ratio, tilt, children: [a, b] });
function stackH(nodes: SplitNode[], tilts: number[] = [], weights = nodes.map(() => 1)): SplitNode {
  if (nodes.length === 1) return nodes[0];
  return split('h', weights[0] / weights.reduce((a, b) => a + b, 0), tilts[0] ?? 0,
    nodes[0], stackH(nodes.slice(1), tilts.slice(1), weights.slice(1)));
}
const row = (right: string, left: string, tilt = 0) => split('v', .5, tilt, leaf(left), leaf(right));
const collage: ComicPage = { width: 1800, height: 2546, background: '#ffffff', margin: 60, gutter: 24, border: { width: 6, color: '#000000' } };
const yonkoma: ComicPage = { ...collage, width: 900, height: 2900, margin: 50, gutter: 30, border: { width: 5, color: '#000000' } };
const template = (id: string, nameKey: string, layout: SplitNode, page = collage, category: ComicTemplate['category'] = 'collage'): ComicTemplate => ({ id, nameKey, layout, page: structuredClone(page), category });

/** Descriptive templates. Child order is geometric; panel IDs follow right-to-left reading order. */
export const COMIC_STARTER_TEMPLATE = template('collage-custom', 'comic.tpl.custom', leaf('p1'));

export const COMIC_TEMPLATES: ComicTemplate[] = [
  template('collage-slash-2', 'comic.tpl.slash2', split('h', .5, .2, leaf('p1'), leaf('p2'))),
  template('collage-slash-3', 'comic.tpl.slash3', stackH([leaf('p1'), leaf('p2'), leaf('p3')], [.13, -.16])),
  template('collage-hero-3', 'comic.tpl.hero3', split('h', .6, .04, leaf('p1'), row('p2', 'p3', -.16))),
  template('collage-burst-4', 'comic.tpl.burst4', split('h', .48, .14, row('p1', 'p2', -.16), row('p3', 'p4', .17))),
  template('collage-stair-4', 'comic.tpl.stair4', stackH(['p1', 'p2', 'p3', 'p4'].map(leaf), [.045, .06, .09], [1, 1.15, .9, 1.1])),
  template('collage-action-5', 'comic.tpl.action5', split('h', .57, -.08,
    split('v', .3, .09, leaf('p2'), leaf('p1')),
    split('v', 1 / 3, -.06, leaf('p5'), split('v', .5, .12, leaf('p4'), leaf('p3'))))),
  template('collage-dramatic-6', 'comic.tpl.dramatic6', stackH([row('p1', 'p2', .1), row('p3', 'p4', -.12), row('p5', 'p6', .1)], [.055, -.09])),
  template('collage-grid-6', 'comic.tpl.grid6', stackH([row('p1', 'p2'), row('p3', 'p4'), row('p5', 'p6')])),
  template('collage-wide-4', 'comic.tpl.wide4', split('h', .48, .09, row('p1', 'p2', -.12), row('p3', 'p4', .12)), { ...collage, width: 2546, height: 1800 }),
  template('yonkoma-classic', 'comic.tpl.yk.classic', stackH(['p1', 'p2', 'p3', 'p4'].map(leaf)), yonkoma, 'yonkoma'),
  template('yonkoma-slant', 'comic.tpl.yk.slant', stackH(['p1', 'p2', 'p3', 'p4'].map(leaf), [.06, -.06, .06]), yonkoma, 'yonkoma'),
  template('yonkoma-climax', 'comic.tpl.yk.climax', stackH(['p1', 'p2', 'p3', 'p4'].map(leaf), [0, .065, -.09], [1, 1, 1.6, 1]), yonkoma, 'yonkoma'),
  template('yonkoma-split', 'comic.tpl.yk.split', stackH([leaf('p1'), row('p2', 'p3', .1), leaf('p4'), leaf('p5')], [.02, -.03, .02]), yonkoma, 'yonkoma'),
  template('yonkoma-double', 'comic.tpl.yk.double', split('v', .5, 0,
    stackH(['p5', 'p6', 'p7', 'p8'].map(leaf)), stackH(['p1', 'p2', 'p3', 'p4'].map(leaf))), { ...yonkoma, width: 1800 }, 'yonkoma'),
  COMIC_STARTER_TEMPLATE,
];

/** Find a template by stable ID. */
export function getTemplate(id: string): ComicTemplate | undefined { return COMIC_TEMPLATES.find(item => item.id === id); }

/** Create a detached empty document; suitable for history and persistence. */
export function createComicProject(item: ComicTemplate, name = ''): ComicProject {
  const page: ComicPage = { ...collage, ...structuredClone(item.page) };
  const layout = structuredClone(item.layout);
  return { version: 1, id: crypto.randomUUID(), name, templateId: item.id, page, layout,
    panels: Object.fromEntries([...computePanels(page, layout).keys()].map(id => [id, { id, image: null, fill: '#eeeeee' }])), texts: [], updatedAt: Date.now() };
}

const thumbnails = new Map<string, HTMLCanvasElement>();
/** Cache thumbnails drawn by the same renderer as full-size output (no text or editing decorations). */
export function renderTemplateThumb(item: ComicTemplate, width: number): HTMLCanvasElement {
  const w = Math.min(1024, Math.max(32, Math.round(width)));
  const key = JSON.stringify([item, w]);
  const cached = thumbnails.get(key); if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = Math.round(w * item.page.height / item.page.width);
  renderComic(canvas.getContext('2d')!, createComicProject(item), { scale: w / item.page.width, images: new Map() });
  thumbnails.set(key, canvas);
  if (thumbnails.size > 64) thumbnails.delete(thumbnails.keys().next().value!);
  return canvas;
}
