import { loadDevelopMask, rawDevelopMaskKinds } from '../ai/developMasks';
import { ensureModels, maskAvailable } from '../ai/optionalModels';
import { aiCacheKey, pinAiCache } from '../ai/segmentation';
import { createDefaultParams } from '../constants/defaults';
import { outputSize } from '../engine/geometry';
import { loadPhotoSource } from '../engine/imageLoader';
import { assertOverlayAssets, loadOverlayAssets } from '../engine/overlays';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import { ensureLutAssets } from '../lut/lutStore';
import type { PhotoItem } from '../types/editor';
import { vrcpa } from '../platform/bridge';
import { restoreSidecarParams } from '../workspace/workspace';

const defaultParams = JSON.stringify(createDefaultParams());

/** Load the photo's original image and resolve saved Develop params without parsing full history. */
export async function loadEditedPhoto(photo: PhotoItem) {
  const [original, resolved] = await Promise.all([
    loadPhotoSource(photo.url, photo.name),
    photo.sidecarState === 'summary'
      ? vrcpa?.readSidecar?.(photo.relPath!).then(sidecar => {
          const params = restoreSidecarParams(sidecar);
          return params ? { ...photo, params } : null;
        })
      : photo,
  ]);
  if (!resolved) throw new Error('Saved photo adjustments could not be read');
  const paramsJson = JSON.stringify(resolved.params);
  const edited = paramsJson !== defaultParams;
  const size = edited
    ? outputSize(original.naturalWidth, original.naturalHeight, resolved.params.crop)
    : { w: original.naturalWidth, h: original.naturalHeight };
  return { original, photo: resolved, edited, paramsJson, size };
}

export interface RenderEditedPhotoOptions {
  /** Skip AI mask inference (for fast first-pass previews that upgrade asynchronously). */
  skipAiMasks?: boolean;
}

/** Render the photo with the same Develop adjustments, AI masks, LUTs, and overlays. */
export async function renderEditedPhoto(
  engine: WebGLPhotoEngine,
  input: Awaited<ReturnType<typeof loadEditedPhoto>>,
  maxSide?: number,
  signal?: AbortSignal,
  opts?: RenderEditedPhotoOptions,
) {
  const { original, photo } = input;
  const { params } = photo;
  const cacheKey = aiCacheKey(photo);
  const unpin = pinAiCache(cacheKey);
  try {
    engine.setImage(original);
    const rawKinds = opts?.skipAiMasks ? [] : rawDevelopMaskKinds(params);
    await Promise.all([
      rawKinds.length > 0 ? ensureModels() : Promise.resolve(),
      loadOverlayAssets(params.overlays),
    ]);
    signal?.throwIfAborted();
    assertOverlayAssets(params.overlays);
    const neededKinds = rawKinds.length > 0 ? rawKinds.filter(maskAvailable) : [];
    if (neededKinds.length > 0) {
      const source = engine.getSourceCanvas();
      const masks = await Promise.all(neededKinds.map(async kind => ({
        kind, ...await loadDevelopMask(cacheKey, source, kind),
      })));
      signal?.throwIfAborted();
      for (const { kind, raw, faces } of masks) {
        if (raw) engine.setAiMask(kind, raw);
        if (faces) engine.setFaces(faces);
      }
    }
    ensureLutAssets(params, engine);
    const data = maxSide ? engine.renderPreview(params, maxSide) : engine.renderFull(params);
    const canvas = document.createElement('canvas');
    canvas.width = data.width;
    canvas.height = data.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Cannot allocate the edited photo canvas');
    ctx.putImageData(data, 0, 0);
    // Always return true full-res cropped output dimensions even when the preview engine caps maxWorkDim.
    return { canvas, size: input.size };
  } finally {
    unpin();
  }
}
