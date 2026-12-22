import type { ComicPage, ComicProject, ComicTextItem, TextStyle, Vec2 } from '../comic/types';
import { computePanels, findSplitHandles, panelBounds, setSplitParams } from '../comic/geometry';
import { COMIC_TEMPLATES, getTemplate } from '../comic/templates';
import { BUBBLE_PRESETS, SFX_PRESETS, createTextPreset, type TextPreset } from '../comic/text/presets';
import { moveTextItem } from '../comic/text/transform';
import { drawTextItem } from '../comic/text/draw';
import { comicExportSize, comicImageKey, exportComicPng, loadComicImages, renderComic, withComicImageSizes } from '../comic/render';
import { loadComicFonts } from '../comic/text/layout';
import { writeComicPng } from '../comic/export';
import { comicPhotoLookup, usesComicLibraryPhoto } from '../comic/photoReferences';
import { beginComicImageAttachment } from '../comic/storage';
import { duplicateText, leafIds, mergeProject, moveTextLayer, orderedPanelIds, projectFromTemplate, reconcileLayout, splitProject, withPage, withPanelImage } from '../components/comic/editorModel';
import { panelImageFromFile, panelImageFromPhoto } from '../components/comic/PanelPicker';
import { detectSystemFonts } from '../components/comic/systemFonts';
import { t, type DictKey } from '../i18n';
import type { ModuleMode, PhotoItem } from '../types/editor';
import { vrcpa, type McpContent, type McpToolResult } from '../platform/bridge';
import { hydratePhoto } from '../workspace/workspace';
import { getSettings } from '../settings/settings';
import { aiViewContent, applyManualToImage, averageColorImage, buildAiView } from '../ai/aiPrivacy/redact';
import { resolveAiPrivacyMode } from '../ai/aiPrivacy/pure';
import { activateComicFeature, getComicController, type ComicController } from './comicBridge';

type Args = Record<string, unknown>;
const text = (value: unknown): McpContent => ({ type: 'text', text: JSON.stringify(value, null, 1) });
const sleep = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));
const photoId = (photo: PhotoItem) => photo.relPath ?? photo.name;
const deg = (value: number) => value * 180 / Math.PI;
const rad = (value: number) => value * Math.PI / 180;
function object(value: unknown, label: string, keys?: readonly string[]): Args {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const result = value as Args;
  if (keys) for (const key of Object.keys(result)) if (!keys.includes(key)) throw new Error(`Unknown ${label} field: ${key}`);
  return result;
}
function num(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be a finite number from ${min} to ${max}`);
  return value;
}
function str(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label} must be a string of at most ${max} characters`);
  return value;
}
function choice<T extends string>(value: unknown, label: string, options: readonly T[]): T {
  if (typeof value !== 'string' || !options.includes(value as T)) throw new Error(`${label} must be one of: ${options.join(', ')}`);
  return value as T;
}
function bool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label} must be a boolean`);
  return value;
}
function color(value: unknown, label: string): string {
  const result = str(value, label, 96);
  if (!CSS.supports('color', result) || /var\(|currentcolor|^\s*(inherit|initial|unset|revert|revert-layer)\s*$/i.test(result)) throw new Error(`${label} must be a concrete CSS color`);
  return result;
}
function point(value: unknown, label: string): Vec2 {
  const p = object(value, label, ['x', 'y']);
  return { x: num(p.x, `${label}.x`, -32768, 32768), y: num(p.y, `${label}.y`, -32768, 32768) };
}
function stylePatch(base: TextStyle, value: unknown): TextStyle {
  const patch = object(value, 'style', ['font', 'family', 'size', 'color', 'vertical', 'lineHeight', 'letterSpacing', 'align', 'bold']);
  const next = { ...base };
  if (patch.font !== undefined) { next.font = choice(patch.font, 'font', ['gothic', 'mincho', 'rounded', 'heavy']); next.family = ''; }
  if (patch.family !== undefined) next.family = str(patch.family, 'family').trim();
  if (patch.size !== undefined) next.size = num(patch.size, 'size', 1, 2048);
  if (patch.color !== undefined) next.color = color(patch.color, 'color');
  if (patch.vertical !== undefined) next.vertical = bool(patch.vertical, 'vertical');
  if (patch.bold !== undefined) next.bold = bool(patch.bold, 'bold');
  if (patch.lineHeight !== undefined) next.lineHeight = num(patch.lineHeight, 'lineHeight', .5, 4);
  if (patch.letterSpacing !== undefined) next.letterSpacing = num(patch.letterSpacing, 'letterSpacing', -100, 200);
  if (patch.align !== undefined) next.align = choice(patch.align, 'align', ['start', 'center', 'end']);
  return next;
}
function textPatch(item: ComicTextItem, value: unknown): ComicTextItem {
  const common = ['text', 'center', 'rotation', 'style', 'fill', 'stroke_color', 'stroke_width'];
  const extra = item.kind === 'bubble' ? ['shape', 'size', 'padding', 'tail', 'move_tail'] : ['scale', 'skew_x', 'outer_stroke', 'shadow', 'jitter'];
  const patch = object(value, 'properties', [...common, ...extra]);
  const moveTail = patch.move_tail === undefined ? false : bool(patch.move_tail, 'move_tail');
  let next = structuredClone(item);
  if (patch.center !== undefined) {
    const center = point(patch.center, 'center');
    next = moveTextItem(next, { x: center.x - next.center.x, y: center.y - next.center.y }, moveTail);
  }
  if (patch.text !== undefined) next.text = str(patch.text, 'text', 10000);
  if (patch.rotation !== undefined) next.rotation = rad(num(patch.rotation, 'rotation', -360, 360));
  if (patch.style !== undefined) next.style = stylePatch(next.style, patch.style);
  if (patch.fill !== undefined) next.fill = color(patch.fill, 'fill');
  if (next.kind === 'bubble') {
    if (patch.shape !== undefined) next.shape = choice(patch.shape, 'shape', BUBBLE_PRESETS);
    if (patch.size !== undefined) { const size = object(patch.size, 'size', ['w', 'h']); next.size = { w: num(size.w, 'size.w', 16, 16384), h: num(size.h, 'size.h', 16, 16384) }; }
    if (patch.padding !== undefined) next.padding = num(patch.padding, 'padding', 0, 1000);
    if (patch.stroke_color !== undefined) next.stroke = color(patch.stroke_color, 'stroke_color');
    if (patch.stroke_width !== undefined) next.strokeWidth = num(patch.stroke_width, 'stroke_width', 0, 200);
    if (patch.tail !== undefined) {
      const tail = patch.tail === null ? null : object(patch.tail, 'tail', ['tip', 'base_width']);
      next.tail = tail ? { tip: point(tail.tip, 'tail.tip'), baseWidth: num(tail.base_width, 'tail.base_width', 1, 2000) } : null;
    }
  } else {
    if (patch.stroke_color !== undefined) next.stroke.color = color(patch.stroke_color, 'stroke_color');
    if (patch.stroke_width !== undefined) next.stroke.width = num(patch.stroke_width, 'stroke_width', 0, 200);
    if (patch.scale !== undefined) { const scale = object(patch.scale, 'scale', ['x', 'y']); next.scale = { x: num(scale.x, 'scale.x', .05, 20), y: num(scale.y, 'scale.y', .05, 20) }; }
    if (patch.skew_x !== undefined) next.skewX = rad(num(patch.skew_x, 'skew_x', -75, 75));
    if (patch.jitter !== undefined) next.jitter = num(patch.jitter, 'jitter', 0, 200);
    if (patch.outer_stroke !== undefined) {
      const stroke = patch.outer_stroke === null ? null : object(patch.outer_stroke, 'outer_stroke', ['color', 'width']);
      next.outerStroke = stroke ? { color: color(stroke.color, 'outer_stroke.color'), width: num(stroke.width, 'outer_stroke.width', 0, 200) } : null;
    }
    if (patch.shadow !== undefined) {
      const shadow = patch.shadow === null ? null : object(patch.shadow, 'shadow', ['color', 'dx', 'dy']);
      next.shadow = shadow ? { color: color(shadow.color, 'shadow.color'), dx: num(shadow.dx, 'shadow.dx', -4096, 4096), dy: num(shadow.dy, 'shadow.dy', -4096, 4096) } : null;
    }
  }
  return next;
}
function textInfo(item: ComicTextItem) {
  const base = { text_id: item.id, kind: item.kind, text: item.text, center: item.center, rotation: deg(item.rotation), style: item.style, fill: item.fill };
  if (item.kind === 'bubble') {
    const ctx = document.createElement('canvas').getContext('2d');
    return { ...base, shape: item.shape, size: item.size, padding: item.padding, stroke_color: item.stroke, stroke_width: item.strokeWidth,
      tail: item.tail ? { tip: item.tail.tip, base_width: item.tail.baseWidth } : null, overflow: ctx ? drawTextItem(ctx, item).overflow : null };
  }
  return { ...base, scale: item.scale, skew_x: deg(item.skewX), stroke_color: item.stroke.color, stroke_width: item.stroke.width,
    outer_stroke: item.outerStroke, shadow: item.shadow, jitter: item.jitter ?? 0 };
}
function state() {
  const snapshot = getComicController()?.snapshot();
  const p = snapshot?.project;
  const findPhoto = comicPhotoLookup(snapshot?.photos ?? []);
  const polys = p ? computePanels(p.page, p.layout) : new Map<string, Vec2[]>();
  return { ready: snapshot?.ready ?? false, active: snapshot?.active ?? false, saved: snapshot?.saved ?? false, save_error: snapshot?.saveError ?? false,
    can_undo: snapshot?.canUndo ?? false, can_redo: snapshot?.canRedo ?? false, selection: snapshot?.selection ?? null,
    project: p ? { project_id: p.id, name: p.name, template_id: p.templateId, page: p.page, layout: p.layout,
      splits: findSplitHandles(p.page, p.layout),
      panels: orderedPanelIds(p).map(id => {
        const panel = p.panels[id], image = panel.image;
        const library = image && usesComicLibraryPhoto(image);
        const photo = image && findPhoto(image);
        return { panel_id: id, polygon: polys.get(id), bounds: panelBounds(polys.get(id)!), fill: panel.fill,
          image: image ? { photo_id: photo ? photoId(photo) : null, source: library ? 'library' : 'upload', available: library ? !!photo : null,
            scale: image.scale, offset: image.offset, rotation: deg(image.rotation), flip_x: image.flipX, natural_width: image.naturalWidth, natural_height: image.naturalHeight } : null };
      }), texts: p.texts.map(textInfo), updated_at: p.updatedAt } : null };
}

/** Comic tools share the parent agent's queue and the mounted editor's history. */
export function createComicTools(setModule: (mode: ModuleMode) => void): Record<string, (args: Args) => Promise<McpToolResult>> {
  const ready = async (edit = false): Promise<ComicController> => {
    if (edit) {
      if (document.querySelector('.modal__backdrop [role="dialog"]')) throw new Error('Close the open dialog before editing the comic through MCP.');
      setModule('more'); activateComicFeature();
    }
    for (let i = 0; i < 250; i++) {
      const c = getComicController(), s = c?.snapshot();
      if (c && s?.ready && (!edit || s.active)) { if (edit) c.finishEditing(); return getComicController()!; }
      await sleep();
    }
    throw new Error('Comic editor is not ready.');
  };
  const project = (c: ComicController) => { const p = c.snapshot().project; if (!p) throw new Error('No comic project. Call comic_create_project with an ID from comic_list_templates.'); return p; };
  const panel = (p: ComicProject, value: unknown) => { const id = str(value, 'panel_id'); if (!p.panels[id]) throw new Error(`Unknown panel_id: ${id}`); return id; };
  const template = (value: unknown) => { const item = getTemplate(str(value, 'template_id')); if (!item) throw new Error('Unknown template_id. Use comic_list_templates.'); return item; };
  const done = async (extra: Args = {}): Promise<McpToolResult> => {
    await getComicController()!.save(); await sleep();
    return { content: [text({ ok: true, ...extra, ...state() })] };
  };
  return {
    async comic_get_state() { await ready(); return { content: [text(state())] }; },
    async comic_list_templates() {
      return { content: [text({ templates: COMIC_TEMPLATES.map(item => ({ template_id: item.id, name: t(item.nameKey as DictKey), category: item.category, page: item.page, panel_count: leafIds(item.layout).length, layout: item.layout })) })] };
    },
    async comic_list_fonts() {
      let families = detectSystemFonts();
      if (vrcpa?.listFonts) { try { families = [...new Set([...families, ...await vrcpa.listFonts()])]; } catch { /* Detected candidates remain available. */ } }
      return { content: [text({ presets: ['gothic', 'mincho', 'rounded', 'heavy'], system_families: families.sort((a, b) => a.localeCompare(b)), note: 'System fonts are device-specific. Preset fallback stacks are kept. No browser permission is requested.' })] };
    },
    async comic_create_project(a) {
      const item = template(a.template_id), name = a.name === undefined ? undefined : str(a.name, 'name');
      const keep = a.keep_images === undefined ? false : bool(a.keep_images, 'keep_images');
      const c = await ready(true); await c.create(item, keep, name); return done();
    },
    async comic_set_template(a) {
      const item = template(a.template_id), keep = a.keep_images === undefined ? true : bool(a.keep_images, 'keep_images');
      const c = await ready(true), previous = project(c), next = projectFromTemplate(item, previous, keep);
      next.id = previous.id; next.name = previous.name; next.texts = structuredClone(previous.texts);
      c.apply(next, null); return done();
    },
    async comic_update_page(a) {
      const c = await ready(true), p = project(c), nextPage: ComicPage = structuredClone(p.page);
      const patch = a.page === undefined ? {} : object(a.page, 'page', ['width', 'height', 'background', 'margin', 'gutter', 'border']);
      if (patch.width !== undefined) nextPage.width = num(patch.width, 'width', 100, 8192);
      if (patch.height !== undefined) nextPage.height = num(patch.height, 'height', 100, 8192);
      if (patch.margin !== undefined) nextPage.margin = num(patch.margin, 'margin', 0, 4000);
      if (nextPage.margin * 2 >= Math.min(nextPage.width, nextPage.height)) throw new Error('margin must be less than half the shortest page side');
      if (patch.gutter !== undefined) nextPage.gutter = num(patch.gutter, 'gutter', 0, 1000);
      if (patch.background !== undefined) nextPage.background = color(patch.background, 'background');
      if (patch.border !== undefined) {
        const border = object(patch.border, 'border', ['width', 'color']);
        if (border.width !== undefined) nextPage.border.width = num(border.width, 'border.width', 0, 200);
        if (border.color !== undefined) nextPage.border.color = color(border.color, 'border.color');
      }
      const next = withPage(p, nextPage);
      if (a.name !== undefined) next.name = str(a.name, 'name');
      c.apply(next); return done();
    },
    async comic_set_panel_image(a) {
      const c = await ready(true), p = project(c), id = panel(p, a.panel_id);
      let image = p.panels[id].image ? structuredClone(p.panels[id].image) : null;
      if (a.photo_id === null) image = null;
      else if (a.photo_id !== undefined) {
        const externalId = str(a.photo_id, 'photo_id', 4096), photo = c.snapshot().photos.find(entry => photoId(entry) === externalId);
        if (!photo) throw new Error('Unknown photo_id. Use list_photos; filesystem paths and URLs are not accepted.');
        image = await panelImageFromPhoto(photo);
        const current = getComicController()?.snapshot();
        if (!current?.active || current.project?.id !== p.id || current.project.updatedAt !== p.updatedAt) throw new Error('Comic changed while loading the image. Read its state and retry.');
      }
      const transform = ['scale', 'offset', 'rotation', 'flip_x'].some(key => a[key] !== undefined);
      if (!image && transform) throw new Error('Cannot transform an empty panel. Supply photo_id first.');
      if (image) {
        if (a.scale !== undefined) image.scale = num(a.scale, 'scale', 1, 8);
        if (a.offset !== undefined) image.offset = point(a.offset, 'offset');
        if (a.rotation !== undefined) image.rotation = rad(num(a.rotation, 'rotation', -360, 360));
        if (a.flip_x !== undefined) image.flipX = bool(a.flip_x, 'flip_x');
      }
      const next = withPanelImage(p, id, image);
      if (a.fill !== undefined) next.panels[id].fill = color(a.fill, 'fill');
      c.apply(next, { kind: 'panel', id }); return done();
    },
    async comic_import_image(a) {
      const mime = choice(a.mime_type, 'mime_type', ['image/png', 'image/jpeg', 'image/webp']);
      const data = str(a.data, 'data', 4 * 1024 * 1024);
      if (!data.length || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('data must be raw base64 image bytes, without a data URL prefix');
      let binary: string;
      try { binary = atob(data); } catch { throw new Error('Invalid base64 image'); }
      if (binary.length > 3 * 1024 * 1024) throw new Error('MCP image imports are limited to 3 MiB. Import larger files through the UI/library.');
      const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
      const signature = mime === 'image/png' ? bytes.subarray(0, 8).join(',') === '137,80,78,71,13,10,26,10'
        : mime === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
      if (!signature) throw new Error('Image bytes do not match mime_type');
      const name = a.filename === undefined ? 'comic-image' : str(a.filename, 'filename');
      const c = await ready(true), p = project(c), id = panel(p, a.panel_id);
      const finishAttachment = beginComicImageAttachment();
      try {
        const image = await panelImageFromFile(new File([bytes], name, { type: mime }), 64 * 1024 * 1024);
        const current = getComicController()?.snapshot();
        if (!current?.active || current.project?.id !== p.id || current.project.updatedAt !== p.updatedAt) throw new Error('Comic changed while importing the image. Read its state and retry.');
        c.apply(withPanelImage(p, id, image), { kind: 'panel', id }); return await done();
      } finally { finishAttachment(); }
    },
    async comic_swap_panel_images(a) {
      const c = await ready(true), p = project(c), first = panel(p, a.panel_id), second = panel(p, a.target_panel_id);
      if (first === second) throw new Error('Choose two different panels to swap.');
      const firstImage = p.panels[first].image, secondImage = p.panels[second].image;
      const next = withPanelImage(withPanelImage(p, first, secondImage), second, firstImage);
      c.apply(next, { kind: 'panel', id: second }); return done();
    },
    async comic_split_panel(a) {
      const dir = choice(a.direction, 'direction', ['h', 'v']);
      const c = await ready(true), p = project(c), id = panel(p, a.panel_id);
      if (leafIds(p.layout).length >= 64) throw new Error('At most 64 panels are supported through MCP.');
      const next = splitProject(p, id, dir);
      c.apply(withPage(next, next.page), null); return done();
    },
    async comic_merge_panel(a) {
      const c = await ready(true), p = project(c), id = panel(p, a.panel_id);
      if (leafIds(p.layout).length < 2) throw new Error('Cannot remove the only panel.');
      const next = mergeProject(p, id);
      c.apply(withPage(next, next.page), null); return done();
    },
    async comic_update_split(a) {
      if (!Array.isArray(a.path) || a.path.length > 64 || !a.path.every(value => value === 0 || value === 1)) throw new Error('path must be an array of 0/1 child indices');
      const path = a.path as (0 | 1)[], patch: { ratio?: number; tilt?: number } = {};
      if (a.ratio !== undefined) patch.ratio = num(a.ratio, 'ratio', .05, .95);
      if (a.tilt !== undefined) patch.tilt = num(a.tilt, 'tilt', -.5, .5);
      const c = await ready(true), p = project(c);
      if (!findSplitHandles(p.page, p.layout).some(split => JSON.stringify(split.path) === JSON.stringify(path))) throw new Error('Unknown split path. Use comic_get_state.project.splits.');
      const next = reconcileLayout(p, setSplitParams(p.layout, path, patch));
      c.apply(withPage(next, next.page)); return done();
    },
    async comic_add_text(a) {
      const preset = choice(a.preset, 'preset', [...BUBBLE_PRESETS, ...SFX_PRESETS]);
      const c = await ready(true), p = project(c);
      if (p.texts.length >= 200) throw new Error('At most 200 text items are supported through MCP.');
      const center = { x: p.page.width / 2, y: p.page.height / 2 };
      const item = textPatch(createTextPreset(preset as TextPreset, center, str(a.text, 'text', 10000)), a.properties ?? {});
      c.apply({ ...p, texts: [...p.texts, item] }, { kind: 'text', id: item.id }); return done({ text_id: item.id });
    },
    async comic_update_text(a) {
      const c = await ready(true), p = project(c), id = str(a.text_id, 'text_id'), item = p.texts.find(entry => entry.id === id);
      if (!item) throw new Error(`Unknown text_id: ${id}`);
      const updated = textPatch(item, a.properties);
      c.apply({ ...p, texts: p.texts.map(entry => entry.id === id ? updated : entry) }, { kind: 'text', id }); return done();
    },
    async comic_text_layer(a) {
      const action = choice(a.action, 'action', ['up', 'down', 'top', 'bottom', 'duplicate', 'delete']);
      const c = await ready(true), p = project(c), id = str(a.text_id, 'text_id');
      if (!p.texts.some(item => item.id === id)) throw new Error(`Unknown text_id: ${id}`);
      if (action === 'delete') c.apply({ ...p, texts: p.texts.filter(item => item.id !== id) }, null);
      else if (action === 'duplicate') {
        if (p.texts.length >= 200) throw new Error('At most 200 text items are supported through MCP.');
        const copy = duplicateText(p, id)!; c.apply(copy.project, { kind: 'text', id: copy.id }); return done({ text_id: copy.id });
      } else c.apply(moveTextLayer(p, id, action), { kind: 'text', id });
      return done();
    },
    async comic_select(a) {
      const kind = choice(a.kind, 'kind', ['panel', 'text', 'none']), c = await ready(true), p = project(c);
      if (kind === 'none') c.select(null);
      else {
        const id = str(a.id, 'id');
        if (kind === 'panel') panel(p, id);
        else if (!p.texts.some(item => item.id === id)) throw new Error(`Unknown text id: ${id}`);
        c.select({ kind, id });
      }
      await sleep(); return { content: [text(state())] };
    },
    async comic_undo(a) {
      const steps = a.steps === undefined ? 1 : num(a.steps, 'steps', 1, 50); if (!Number.isInteger(steps)) throw new Error('steps must be an integer');
      const c = await ready(true); let doneSteps = 0; while (doneSteps < steps && c.undo()) doneSteps++;
      return done({ steps: doneSteps });
    },
    async comic_redo(a) {
      const steps = a.steps === undefined ? 1 : num(a.steps, 'steps', 1, 50); if (!Number.isInteger(steps)) throw new Error('steps must be an integer');
      const c = await ready(true); let doneSteps = 0; while (doneSteps < steps && c.redo()) doneSteps++;
      return done({ steps: doneSteps });
    },
    async comic_save() { await ready(true); return done(); },
    async comic_get_preview(a) {
      const max = a.max_size === undefined ? 1024 : num(a.max_size, 'max_size', 256, 2048);
      const c = await ready(), p = structuredClone(project(c));
      const photos = c.snapshot().photos;
      const privacy = getSettings().mcp.privacy;
      const { images, sizes, missingSources } = await loadComicImages(p, photos, { maxSide: max });
      const findPhoto = comicPhotoLookup(photos);
      const sourcePhotos = new Map<string, PhotoItem>();
      const tempCanvases: HTMLCanvasElement[] = [];
      try {
        for (const panel of Object.values(p.panels)) {
          const panelImg = panel.image;
          if (!panelImg || !usesComicLibraryPhoto(panelImg)) continue;
          const key = comicImageKey(panelImg);
          if (sourcePhotos.has(key) || !images.has(key)) continue;
          let photo = findPhoto(panelImg);
          if (!photo) continue;
          if (photo.sidecarState === 'summary') {
            if (!photo.relPath || !vrcpa?.readSidecar) throw new Error('Cannot read photo privacy settings');
            photo = hydratePhoto(photo, await vrcpa.readSidecar(photo.relPath));
          }
          sourcePhotos.set(key, photo);
        }
        // 有单张手动覆盖时，逐个检查仍选用自动模式的来源，避免手动照片被整页模型复查。
        const checkPage = privacy.auto && ![...sourcePhotos.values()].some(photo => photo.aiPrivacy?.mode === 'manual');
        for (const [key, source] of images) {
          const photo = sourcePhotos.get(key);
          const mode = resolveAiPrivacyMode(privacy, photo?.aiPrivacy);
          const checkSource = mode === 'auto' && (!checkPage || photo?.aiPrivacy?.mode === 'auto');
          if (!checkSource && mode !== 'blocked' && !photo?.aiPrivacy?.rects.length) continue;
          const edited = source instanceof HTMLCanvasElement;
          const srcW = edited ? source.width : source.naturalWidth;
          const srcH = edited ? source.height : source.naturalHeight;
          const scale = Math.min(1, max / Math.max(srcW, srcH));
          const w = Math.max(1, Math.round(srcW * scale));
          const h = Math.max(1, Math.round(srcH * scale));
          const panelCanvas = document.createElement('canvas');
          panelCanvas.width = w;
          panelCanvas.height = h;
          tempCanvases.push(panelCanvas);
          const pctx = panelCanvas.getContext('2d', { willReadFrequently: true });
          if (!pctx) throw new Error('Cannot allocate comic panel preview');
          pctx.drawImage(source, 0, 0, w, h);
          const image = pctx.getImageData(0, 0, w, h);
          const crop = edited && photo ? photo.params.crop : null;
          const redacted = checkSource
            ? (await buildAiView({ image, photo: photo ?? null, crop }, privacy)).image ?? averageColorImage(image)
            : photo ? applyManualToImage(image, photo, crop) : null;
          if (redacted) {
            pctx.putImageData(redacted, 0, 0);
            images.set(key, panelCanvas);
          }
        }
        await loadComicFonts(p.texts.map(item => item.style));
        const scale = max / Math.max(p.page.width, p.page.height), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(p.page.width * scale)); canvas.height = Math.max(1, Math.round(p.page.height * scale));
        try {
          const ctx = checkPage ? canvas.getContext('2d', { willReadFrequently: true }) : canvas.getContext('2d');
          if (!ctx) throw new Error('Cannot allocate comic preview');
          renderComic(ctx, withComicImageSizes(p, sizes), { images, scale });
          if (!checkPage) {
            return {
              content: [
                text({ project_id: p.id, width: canvas.width, height: canvas.height, missing_images: missingSources.size }),
                { type: 'image', mimeType: 'image/png', data: canvas.toDataURL('image/png').split(',')[1] },
              ],
            };
          }
          const report = await buildAiView({ image: ctx.getImageData(0, 0, canvas.width, canvas.height), photo: null, crop: null }, privacy);
          return {
            content: [
              text({ project_id: p.id, width: canvas.width, height: canvas.height, missing_images: missingSources.size }),
              ...aiViewContent(report, 'image/png'),
            ],
          };
        } finally { canvas.width = canvas.height = 1; }
      } finally {
        for (const cv of tempCanvases) cv.width = cv.height = 1;
      }
    },
    async comic_export_png(a) {
      const scale = a.scale === undefined ? 2 : num(a.scale, 'scale', .25, 4);
      const filename = a.filename === undefined ? '' : str(a.filename, 'filename');
      const location = a.location === undefined ? 'ask' : choice(a.location, 'location', ['ask', 'workspace']);
      const c = await ready(true), p = structuredClone(project(c)), { images, sizes, missingSources } = await loadComicImages(p, c.snapshot().photos);
      if (missingSources.size) throw new Error(`${missingSources.size} comic image(s) are missing. Relink them before exporting.`);
      const size = comicExportSize(p, scale), blob = await exportComicPng(withComicImageSizes(p, sizes), images, scale);
      const result = await writeComicPng(blob, filename || p.name, location);
      await c.save();
      // Do not expose absolute output paths to the client.
      return { content: [text({ status: result.status, name: 'name' in result ? result.name : null, width: size.width, height: size.height, scale: size.scale })] };
    },
  };
}
