import { rotationFromPointer } from '../src/engine/overlayTransform';
import type { OverlayLayer } from '../src/types/editor';
import {
  FRAME_DEFINITIONS,
  FRAME_PALETTES,
  buildPhotoMetaFields,
  extractPhotoMeta,
  getFrameDefinition,
} from '../src/engine/frames';
import { buildSidecar, photoFromEntry } from '../src/workspace/workspace';
import { WebGLPhotoEngine as WebGLEngine } from '../src/engine/WebGLEngine';
import { createDefaultParams, createMask, createMaskComponent, sanitizeParams } from '../src/constants/defaults';
import { createOverlay, loadOverlayAssets, rasterOverlay } from '../src/engine/overlays';
const results: string[] = [];
const assert = (ok: boolean, message: string) => { if (!ok) throw new Error(message); results.push(message); };
const pixel = (im: ImageData, x: number, y: number) => [...im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 4)];
const near = (a: number[], b: number[], tolerance = 4) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
try {
  const canvas = document.createElement('canvas'); document.body.append(canvas);
  const engine = new WebGLEngine(canvas);
  const src = document.createElement('canvas'); src.width = 256; src.height = 192;
  const ctx = src.getContext('2d')!; ctx.fillStyle = '#666666'; ctx.fillRect(0, 0, 256, 192); engine.setImage(src);
  const p = createDefaultParams();
  const baseline = engine.renderFull(p);
  const png = document.createElement('canvas'); png.width = 64; png.height = 64;
  const pc = png.getContext('2d')!; pc.fillStyle = '#ff0000'; pc.fillRect(0, 0, 64, 32); pc.fillStyle = '#0000ff'; pc.fillRect(0, 32, 64, 32); pc.clearRect(20, 20, 24, 24);
  const l = createOverlay('image', 'PNG'); l.src = png.toDataURL(); l.w = .5; l.h = .5;
  await loadOverlayAssets([l]); p.overlays = [l];
  const im = engine.renderFull(p);
  assert(near(pixel(im, 80, 60), [255, 0, 0, 255]), 'PNG top row has correct orientation');
  assert(near(pixel(im, 80, 130), [0, 0, 255, 255]), 'PNG bottom row has correct orientation');
  assert(near(pixel(im, 128, 96), pixel(baseline, 128, 96)), 'Transparent PNG pixels preserve photo');
  const preview = engine.renderPreview(p, 256);
  assert(near(pixel(preview, 80, 60), pixel(im, 80, 60)), 'Preview and export agree');
  engine.render(p, { view: { x: 0, y: 0, w: 1, h: 1, canvasW: 256, canvasH: 192 } });
  const gl = canvas.getContext('webgl2')!; const display = new Uint8Array(4); gl.readPixels(80, 192 - 1 - 60, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, display);
  assert(near([...display], [255, 0, 0, 255]), 'Viewport presents overlay in correct orientation');
  l.opacity = 50; const half = pixel(engine.renderFull(p), 80, 60);
  assert(half[0] > 160 && half[0] < 200 && half[1] > 40 && half[1] < 65, 'Opacity blends with developed photo');
  l.opacity = 100; l.visible = false;
  assert(near(pixel(engine.renderFull(p), 80, 60), pixel(baseline, 80, 60)), 'Hidden layer is absent from export'); l.visible = true;
  const cover = createOverlay('frame', 'Frame'); cover.w = .5; cover.h = .5; cover.stroke = '#00ff00'; cover.strokeWidth = 8;
  p.overlays = [l, cover];
  assert(pixel(engine.renderFull(p), 80, 60)[1] > 240, 'Upper layer covers lower layer');
  p.overlays = [cover, l];
  assert(pixel(engine.renderFull(p), 80, 60)[0] > 240, 'Reordering changes composition');
  p.overlays = [l];
  const m = createMask(createMaskComponent('radial', { cx: .32, cy: .32, rx: .15, ry: .18, feather: 0 }), 1, 'Occluder');
  p.masks = [m]; l.behindMaskId = m.id;
  assert(near(pixel(engine.renderFull(p), 80, 60), pixel(baseline, 80, 60)), 'Mask reveals original photo above overlay');
  m.inverted = true;
  assert(pixel(engine.renderFull(p), 80, 60)[0] > 240, 'Inverted mask reverses occlusion');
  m.enabled = false;
  assert(pixel(engine.renderFull(p), 80, 60)[0] > 240, 'Disabled mask does not occlude');
  p.masks = []; l.behindMaskId = null;
  l.rotation = 180;
  assert(pixel(engine.renderFull(p), 80, 60)[2] > 240, 'Layer rotation is applied'); l.rotation = 0;
  p.crop = { ...p.crop, rotate90: 90, x: .1, y: .1, w: .8, h: .8 };
  const cropped = engine.renderFull(p);
  assert(cropped.width === 154 && cropped.height === 205, 'Crop and rotation retain correct export dimensions');
  const restored = sanitizeParams(JSON.parse(JSON.stringify(p)));
  assert(restored.overlays?.[0].src === l.src && restored.overlays?.[0].w === .5, 'Embedded PNG and transforms survive save round trip');
  assert(sanitizeParams({}).overlays?.length === 0, 'Old sidecars load with an empty layer list');
  const photo = photoFromEntry({ rel: 'test.png', name: 'test.png', size: 1, mtime: 1, sidecar: null }, 'test');
  photo.params = restored; photo.history = [0, 1, 2].map(i => ({ id: String(i), label: 'edit', timestamp: '', params: restored }));
  photo.historyIndex = 2; photo.snapshots = [{ id: 'snap', name: 'snap', timestamp: '', params: restored }];
  const sidecar = buildSidecar(photo);
  assert(Object.keys(sidecar.overlayAssets ?? {}).length === 1, 'Sidecar stores PNG only once across edits, history and snapshots');
  const loaded = photoFromEntry({ rel: 'test.png', name: 'test.png', size: 1, mtime: 1, sidecar: JSON.parse(JSON.stringify(sidecar)) }, 'test');
  assert(loaded.params.overlays?.[0].src === l.src && loaded.history[1].params.overlays?.[0].src === l.src && loaded.snapshots[0].params.overlays?.[0].src === l.src, 'Save/reopen restores PNG in current edits, undo history and snapshots');
  assert(photo.params.overlays?.[0].src === l.src, 'Saving does not mutate live layer sources');
  const beforeLoad = createOverlay('image', 'unloaded');
  let rejected = false; try { engine.renderFull({ ...p, overlays: [beforeLoad] }); } catch { rejected = true; }
  assert(rejected, 'Export rejects unavailable images instead of silently omitting layers');
  const large = document.createElement('canvas'); large.width = 2200; large.height = 96;
  const lc = large.getContext('2d')!; lc.fillStyle = '#666666'; lc.fillRect(0, 0, 2200, 96); engine.setImage(large);
  const tileLayer = { ...l, w: 1, h: 1, x: .5, y: .5 };
  const tileParams = { ...createDefaultParams(), overlays: [tileLayer] };
  const tileOutput = engine.renderFull(tileParams);
  assert(near(pixel(tileOutput, 2047, 10), [255, 0, 0, 255]) && near(pixel(tileOutput, 2048, 10), [255, 0, 0, 255]), 'Full-size tiled export has no layer seam across tile boundaries');

  for (const kind of ['text', 'bubble', 'burst', 'surprise', 'anger', 'frame'] as const) {
    const art = createOverlay(kind, kind); art.text = 'Hello\n世界';
    for (const vertical of [false, true]) {
      art.vertical = vertical;
      const c = rasterOverlay(art, 512, 384, 4096)!;
      assert(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0), `${kind} artwork renders (${vertical ? 'vertical' : 'horizontal'})`);
    }
  }
  for (const def of FRAME_DEFINITIONS) {
    const style = def.id;
    const frame = { ...createOverlay('frame', style), frameStyle: style, ...FRAME_PALETTES[style] };
    for (const [rw, rh] of [[480, 360], [360, 480]] as const) {
      const art = rasterOverlay(frame, rw, rh, 4096)!;
      const pixels = art.getContext('2d')!.getImageData(0, 0, rw, rh);
      assert(pixels.data.some((v, i) => i % 4 === 3 && v > 0), `${style} frame has visible artwork (${rw}x${rh})`);
      assert(pixel(pixels, Math.floor(rw / 2), Math.floor(rh / 2))[3] === 0, `${style} frame leaves avatar area transparent (${rw}x${rh})`);
      if (def.category === 'camera' || (def.category === 'glass' && style !== 'simple')) {
        assert(pixels.data.some((v, i) => i % 4 === 3 && v > 15 && v < 210), `${style} frame renders translucent glass layers (${rw}x${rh})`);
      }
    }
    assert(sanitizeParams({ overlays: [frame] }).overlays?.[0].frameStyle === style, `${style} frame survives save sanitation`);
  }
  const themeLayer: OverlayLayer = { ...createOverlay('frame', 'theme'), frameStyle: 'hud' as const };
  const themed = { ...createDefaultParams(), overlays: [themeLayer] };
  const hud = engine.renderPreview(themed, 512);
  themeLayer.frameStyle = 'neon';
  const neon = engine.renderPreview(themed, 512);
  assert(hud.data.some((v, i) => v !== neon.data[i]), 'Switching frame theme invalidates cached artwork');

  // Interactive focus box, custom HUD fields, glass opacity, and photo metadata binding
  const focusLayer: OverlayLayer = {
    ...createOverlay('frame', 'phone'),
    frameStyle: 'phonePro',
    ...FRAME_PALETTES.phonePro,
    frameConfig: { focusX: 0.28, focusY: 0.32, showFocus: true },
  };
  const focusParams = { ...createDefaultParams(), overlays: [focusLayer] };
  const focusA = engine.renderPreview(focusParams, 512);
  focusLayer.frameConfig = { focusX: 0.72, focusY: 0.68, showFocus: true };
  const focusB = engine.renderPreview(focusParams, 512);
  assert(focusA.data.some((v, i) => v !== focusB.data[i]), 'Moving frame focus box invalidates cache and moves reticle');
  const savedFocus = sanitizeParams(JSON.parse(JSON.stringify(focusParams))).overlays?.[0].frameConfig;
  assert(savedFocus?.focusX === 0.72 && savedFocus?.focusY === 0.68 && savedFocus?.showFocus === true, 'Focus box coordinates survive save sanitation');

  const mirrorLayer: OverlayLayer = {
    ...createOverlay('frame', 'mirror'),
    frameStyle: 'mirrorless',
    ...FRAME_PALETTES.mirrorless,
  };
  const mirrorParams = { ...createDefaultParams(), overlays: [mirrorLayer] };
  const mirrorDefault = engine.renderPreview(mirrorParams, 512);
  mirrorLayer.frameConfig = {
    fields: {
      shutter: { enabled: false },
      aperture: { enabled: false },
      iso: { enabled: true, text: 'CUSTOM 400' },
      caption: { enabled: true, text: 'Rainy Tokyo' },
    },
  };
  const mirrorCustom = engine.renderPreview(mirrorParams, 512);
  assert(mirrorDefault.data.some((v, i) => v !== mirrorCustom.data[i]), 'Customizing and toggling frame HUD labels updates render');
  const savedFields = sanitizeParams(JSON.parse(JSON.stringify(mirrorParams))).overlays?.[0].frameConfig?.fields;
  assert(savedFields?.shutter?.enabled === false && savedFields?.caption?.text === 'Rainy Tokyo', 'Frame field overrides survive save sanitation');

  const teleLayer: OverlayLayer = {
    ...createOverlay('frame', 'telemetry'),
    frameStyle: 'actionTelemetry',
    ...FRAME_PALETTES.actionTelemetry,
  };
  const teleParams = { ...createDefaultParams(), overlays: [teleLayer] };
  const teleDefault = engine.renderPreview(teleParams, 512);
  teleLayer.frameConfig = {
    toggles: { sparkline: false, compass: true },
    params: { heading: 135, gAngle: 120, gaugeScale: 85, gaugeFill: 88 },
  };
  const teleCustom = engine.renderPreview(teleParams, 512);
  assert(teleDefault.data.some((v, i) => v !== teleCustom.data[i]), 'Customizing frame module toggles and gauge params updates render');
  const savedTele = sanitizeParams(JSON.parse(JSON.stringify(teleParams))).overlays?.[0].frameConfig;
  assert(
    savedTele?.toggles?.sparkline === false &&
      savedTele?.params?.heading === 135 &&
      savedTele?.params?.gAngle === 120,
    'Frame module toggles and gauge params survive save sanitation',
  );

  const polaroidLow = rasterOverlay({ ...createOverlay('frame', 'p1'), frameStyle: 'frostedPolaroid', ...FRAME_PALETTES.frostedPolaroid, frameConfig: { glassOpacity: 20 } }, 480, 360, 4096)!;
  const polaroidHigh = rasterOverlay({ ...createOverlay('frame', 'p2'), frameStyle: 'frostedPolaroid', ...FRAME_PALETTES.frostedPolaroid, frameConfig: { glassOpacity: 100 } }, 480, 360, 4096)!;
  const lowAlpha = pixel(polaroidLow.getContext('2d')!.getImageData(0, 0, 480, 360), 240, 345)[3];
  const highAlpha = pixel(polaroidHigh.getContext('2d')!.getImageData(0, 0, 480, 360), 240, 345)[3];
  assert(highAlpha > lowAlpha + 80 && highAlpha >= 240, 'Polaroid glass opacity scales from sheer glass to near-opaque mat');

  const vrcPhoto = {
    ...photoFromEntry({ rel: 'vrc.png', name: 'vrc.png', size: 1, mtime: 1, sidecar: null }, 'test'),
    vrc: { world: 'Starry Rooftop', author: 'Rom', takenAt: '2026-11-19T22:15:30', sources: ['vrchat' as const] },
  };
  const extracted = extractPhotoMeta(vrcPhoto);
  assert(extracted.world === 'Starry Rooftop' && extracted.author === 'Rom' && extracted.date === '2026·11·19' && extracted.time === '22:15:30', 'Photo metadata extractor reads VRChat world, author, date, and time');
  assert(extracted.camera === undefined && extracted.iso === undefined, 'Photo metadata extractor ignores placeholder EXIF defaults');
  const autoFilled = buildPhotoMetaFields(getFrameDefinition('frostedPolaroid').fields!, vrcPhoto);
  assert(autoFilled?.bottomLeft?.text === 'Starry Rooftop' && Boolean(autoFilled?.bottomRight?.text?.includes('2026·11·19')), 'Auto-fill maps photo world and timestamp onto frame fields');
  const center = { x: 300, y: 200 };
  assert(rotationFromPointer(0, 0, center, { x:300,y:250 }, false) === 90, 'Rotation handle turns around the layer center');
  assert(rotationFromPointer(0, 0, center, { x:300,y:500 }, false) === 90, 'Rotation is independent of pointer radius and canvas zoom');
  const wrap = rotationFromPointer(170, 170*Math.PI/180, {x:0,y:0}, {x:Math.cos(-170*Math.PI/180),y:Math.sin(-170*Math.PI/180)}, false);
  assert(Math.abs(wrap + 170) < .001, 'Rotation crosses the angle seam without a jump');
  assert(rotationFromPointer(0, 0, {x:0,y:0}, {x:Math.cos(.4),y:Math.sin(.4)}, true) === 30, 'Shift snaps rotation to 15-degree increments');
  assert(gl.getError() === gl.NO_ERROR, 'WebGL reports no errors');
  const showcase = FRAME_DEFINITIONS.filter(def => def.id !== 'simple');
  const cols = 4;
  const rows = Math.ceil(showcase.length / cols);
  const cellW = 340, cellH = 255, gapX = 24, gapY = 54, pad = 24;
  const gallery = document.createElement('canvas');
  gallery.width = pad * 2 + cols * cellW + (cols - 1) * gapX;
  gallery.height = pad * 2 + rows * (cellH + gapY);
  const gc = gallery.getContext('2d')!;
  gc.fillStyle = '#ececef';
  gc.fillRect(0, 0, gallery.width, gallery.height);
  showcase.forEach((def, i) => {
    const x = pad + (i % cols) * (cellW + gapX);
    const y = pad + Math.floor(i / cols) * (cellH + gapY);
    const grad = gc.createLinearGradient(x, y, x + cellW, y + cellH);
    if (def.previewTone === 'dark') {
      grad.addColorStop(0, '#1e304a');
      grad.addColorStop(0.55, '#3b4a67');
      grad.addColorStop(1, '#251e38');
    } else if (def.previewTone === 'glass') {
      grad.addColorStop(0, '#6e95b5');
      grad.addColorStop(0.55, '#c7b5ae');
      grad.addColorStop(1, '#5d7491');
    } else {
      grad.addColorStop(0, '#c9bfcf');
      grad.addColorStop(1, '#8fa9ac');
    }
    gc.fillStyle = grad;
    gc.fillRect(x, y, cellW, cellH);
    const art = rasterOverlay({ ...createOverlay('frame', def.id), frameStyle: def.id, ...FRAME_PALETTES[def.id] }, cellW * 2, cellH * 2, 4096)!;
    gc.drawImage(art, x, y, cellW, cellH);
    gc.fillStyle = '#25252b';
    gc.font = '600 15px sans-serif';
    gc.fillText(`${def.id} (${def.category})`, x, y + cellH + 24);
  });
  (window as any).__frameGallery = gallery.toDataURL('image/png');
  engine.dispose();
  (window as any).__testResult = { ok: true, results };
} catch (e) { (window as any).__testResult = { ok: false, results, error: String(e), stack: (e as Error).stack }; }
document.getElementById('result')!.textContent = JSON.stringify((window as any).__testResult, null, 2);
