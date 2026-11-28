import type { AiMaskKind, DevelopParams, MaskComponent } from '../types/editor';
import { maskAvailable } from './optionalModels';
import { aiGroupOf, getAiMask, getPeople } from './segmentation';

export const PORTRAIT_KINDS: AiMaskKind[] = ['faceSkin', 'bodySkin', 'sclera', 'iris', 'teeth'];

/** Pure param inspection: AI mask kinds referenced by params before checking optional model availability. */
export function rawDevelopMaskKinds(params: DevelopParams): AiMaskKind[] {
  const kinds = new Set<AiMaskKind>();
  const walk = (components: MaskComponent[]) => {
    for (const component of components) {
      if (component.type === 'ai' && component.aiKind) kinds.add(component.aiKind);
      if (component.children) walk(component.children);
    }
  };
  for (const mask of params.masks) if (mask.enabled) walk(mask.components);
  if (params.skinSmooth > 0 || params.skinUnify > 0 || params.skinWhiten > 0 || params.skinRuddy !== 0
    || params.faceSlim > 0 || params.eyeBrighten > 0 || params.teethWhiten > 0) {
    for (const kind of PORTRAIT_KINDS) kinds.add(kind);
  }
  if (params.bgBlur > 0) kinds.add('subject');
  if (params.raysAmount > 0) { kinds.add('subject'); kinds.add('sky'); }
  if (params.rimAmount > 0) kinds.add('subject');
  return [...kinds];
}

export function developMaskKinds(params: DevelopParams): AiMaskKind[] {
  return rawDevelopMaskKinds(params).filter(maskAvailable);
}

export async function loadDevelopMask(cacheKey: string, source: HTMLCanvasElement, kind: AiMaskKind) {
  const raw = await getAiMask(cacheKey, source, kind);
  const faces = aiGroupOf(kind) === 'people' ? (await getPeople(cacheKey, source)).faces : null;
  if (raw) {
    let count = 0;
    for (let i = 0; i < raw.data.length; i += 7) {
      if (raw.data[i] > 128 && ++count > 3) return { raw, faces };
    }
  }
  return { raw: null, faces };
}
