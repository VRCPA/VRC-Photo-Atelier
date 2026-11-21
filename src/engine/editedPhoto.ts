import { developMaskKinds, loadDevelopMask } from '../ai/developMasks';
import { ensureModels } from '../ai/optionalModels';
import { createDefaultParams } from '../constants/defaults';
import { outputSize } from './geometry';
import { loadPhotoSource } from './imageLoader';
import { assertOverlayAssets, loadOverlayAssets } from './overlays';
import type { WebGLPhotoEngine } from './WebGLEngine';
import { ensureLutAssets } from '../lut/lutStore';
import type { PhotoItem } from '../types/editor';
import { hydratePhoto, rps } from '../workspace/workspace';

const defaultParams = JSON.stringify(createDefaultParams());

/** Load the photo's original image and hydrate saved Develop edits if needed. */
export async function loadEditedPhoto(photo: PhotoItem) {
  const [original, resolved] = await Promise.all([
    loadPhotoSource(photo.url, photo.name),
    photo.sidecarState === 'summary'
      ? rps?.readSidecar?.(photo.relPath!).then(sidecar => hydratePhoto(photo, sidecar))
      : photo,
  ]);
  if (!resolved) throw new Error('Saved photo adjustments could not be read');
  const edited = JSON.stringify(resolved.params) !== defaultParams;
  const size = edited
    ? outputSize(original.naturalWidth, original.naturalHeight, resolved.params.crop)
    : { w: original.naturalWidth, h: original.naturalHeight };
  return { original, photo: resolved, edited, size };
}

/** Render the photo with the same Develop adjustments, AI masks, LUTs, and overlays. */
export async function renderEditedPhoto(
  engine: WebGLPhotoEngine,
  input: Awaited<ReturnType<typeof loadEditedPhoto>>,
  maxSide?: number,
  signal?: AbortSignal,
) {
  const { original, photo } = input;
  const { params } = photo;
  engine.setImage(original);
  await Promise.all([ensureModels(), loadOverlayAssets(params.overlays)]);
  signal?.throwIfAborted();
  assertOverlayAssets(params.overlays);
  const source = engine.getSourceCanvas();
  const masks = await Promise.all(developMaskKinds(params).map(async kind => ({
    kind, ...await loadDevelopMask(photo.id, source, kind),
  })));
  signal?.throwIfAborted();
  for (const { kind, raw, faces } of masks) {
    if (raw) engine.setAiMask(kind, raw);
    if (faces) engine.setFaces(faces);
  }
  ensureLutAssets(params, engine);
  const size = engine.getOutputSize(params);
  const data = maxSide ? engine.renderPreview(params, maxSide) : engine.renderFull(params);
  const canvas = document.createElement('canvas');
  canvas.width = data.width;
  canvas.height = data.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot allocate the edited photo canvas');
  ctx.putImageData(data, 0, 0);
  return { canvas, size };
}
